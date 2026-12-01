from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Optional
import torch
import numpy as np
import shap
import os
import threading
from myModel import FNN

N_INPUTS = 1031
BASE = os.path.dirname(os.path.abspath(__file__))

MODEL_PATH = os.path.join(BASE, "PathDSP_run.FNN.cv_10best_model.pt")
BG_PATH    = os.path.join(BASE, "shap_background.pt")

app = FastAPI(title="PathDSP Model Service")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Thread lock to prevent race conditions during concurrent predictions and SHAP backward passes
model_lock = threading.Lock()

# --- 1. Load model for inference (no SHAP hooks) ---
model = FNN(N_INPUTS)
state = torch.load(MODEL_PATH, map_location="cpu")
model.load_state_dict(state)
model.eval()

# --- 2. Load dedicated model for SHAP explanations ---
# (Keeps DeepExplainer hooks completely isolated from inference & MC-Dropout passes)
explain_model = FNN(N_INPUTS)
explain_model.load_state_dict(state)
explain_model.eval()

# --- 3. Load SHAP background ---
background = torch.load(BG_PATH, map_location="cpu")
explainer  = shap.DeepExplainer(explain_model, background)

# Compute baseline expected value from background
with torch.no_grad():
    _bg_preds = model(background).detach().numpy().flatten()
BASE_VALUE = float(_bg_preds.mean())

# ---- Pydantic models ----
class PredictRequest(BaseModel):
    features: list[float]

class BatchPredictRequest(BaseModel):
    features_list: list[list[float]]

class ExplainRequest(BaseModel):
    features: list[float]
    limit: Optional[int] = 100   # None = return all; integer = top-N by |shap|


def _to_tensor(features):
    if len(features) != N_INPUTS:
        raise HTTPException(400, f"Expected {N_INPUTS} features, got {len(features)}")
    return torch.tensor([features], dtype=torch.float32)


# ---- Routes ----

# Empirically calibrated MC Dropout stability cutoffs across 500 diverse GDSC benchmark samples (30 passes, p=0.10):
#   ~75th percentile (73.4% < 0.1500) -> Stable
#   75th-95th percentile (21.0% in [0.1500, 0.2050)) -> Moderately Stable
#   >= 95th percentile cutoff (0.2050, 5.6% >= 0.2050) -> Variable
MC_STD_LOW_CUTOFF = 0.1500
MC_STD_CUTOFF     = 0.2050


def classify_uncertainty(std_val: float):
    if std_val < MC_STD_LOW_CUTOFF:
        return "low", "Stable"
    elif std_val < MC_STD_CUTOFF:
        return "moderate", "Moderately Stable"
    return "high", "Variable"


@app.get("/health")
def health():
    return {
        "status": "ok",
        "n_inputs": N_INPUTS,
        "base_value": BASE_VALUE,
        "target": "-log10(IC50)",
        "concentration_units": "micromolar (µM)",
        "dropout_p": 0.10,
        "mc_passes": 30,
        "bg_samples": int(background.shape[0]),
    }


# --- 3. Basic single prediction (used internally for fast rankings) ---
@app.post("/predict")
def predict(req: PredictRequest):
    x = _to_tensor(req.features)
    with model_lock:
        with torch.no_grad():
            pred = model(x).item()
    return {"predicted_log_ic50": pred}


# --- 4. BATCH prediction — feeds rankings without N sequential HTTP calls ---
@app.post("/predict_batch")
def predict_batch(req: BatchPredictRequest):
    if not req.features_list:
        return {"predictions": []}
    for fl in req.features_list:
        if len(fl) != N_INPUTS:
            raise HTTPException(400, f"Each feature vector must have {N_INPUTS} values")
    x = torch.tensor(req.features_list, dtype=torch.float32)
    with model_lock:
        with torch.no_grad():
            preds = model(x).detach().numpy().flatten().tolist()
    return {"predictions": preds}


# --- 5. Prediction with MC-Dropout Confidence & Approximate Uncertainty Interval ---
@app.post("/predict_with_confidence")
def predict_with_confidence(req: PredictRequest, n_passes: int = 30):
    x = _to_tensor(req.features)

    with model_lock:
        model.train()   # keep dropout active for stochastic forward passes
        with torch.no_grad():
            preds = np.array([model(x).item() for _ in range(n_passes)])
        model.eval()

    mean       = float(preds.mean())
    std        = float(preds.std(ddof=1)) if n_passes > 1 else float(preds.std())
    lower_ci   = mean - 1.96 * std
    upper_ci   = mean + 1.96 * std
    uncertainty_level, uncertainty_label = classify_uncertainty(std)

    return {
        "mean":                   mean,
        "std":                    std,
        "lower_ci":               lower_ci,
        "upper_ci":               upper_ci,
        "n_passes":               n_passes,
        "uncertainty_level":      uncertainty_level,
        "uncertainty_label":      uncertainty_label,
        "uncertainty_thresholds": {"low_max": MC_STD_LOW_CUTOFF, "high_min": MC_STD_CUTOFF},
        "base_value":             BASE_VALUE,
        "target":                 "-log10(IC50)",
        "cutoff_threshold":       MC_STD_CUTOFF,
    }


# --- 6. SHAP Explanations (configurable limit) ---
@app.post("/explain")
def explain(req: ExplainRequest):
    global explainer
    x = _to_tensor(req.features)

    with model_lock:
        explain_model.eval()
        try:
            shap_values = explainer.shap_values(x)
            vals = np.array(shap_values).flatten()   # shape: (N_INPUTS,)
        except Exception:
            # Re-initialize explainer to clear any corrupted PyTorch hook buffers
            explain_model.eval()
            explainer = shap.DeepExplainer(explain_model, background)
            shap_values = explainer.shap_values(x)
            vals = np.array(shap_values).flatten()

        # Deterministic predicted value from clean prediction model
        with torch.no_grad():
            pred_val = float(model(x).item())

    # Full attribution sum across all 1031 features
    total_shap_sum = float(vals.sum())
    additivity_residual = float(pred_val - (BASE_VALUE + total_shap_sum))

    # Sort all features by absolute SHAP magnitude
    sorted_indices = np.argsort(-np.abs(vals))

    # Apply limit
    limited_indices = sorted_indices[:req.limit] if req.limit is not None else sorted_indices

    # Contribution of top features vs remaining features
    top_shap_sum = float(vals[limited_indices].sum())
    other_shap_sum = total_shap_sum - top_shap_sum

    return {
        "base_value":          BASE_VALUE,
        "predicted_value":     pred_val,
        "total_features":      N_INPUTS,
        "total_shap_sum":      total_shap_sum,
        "top_shap_sum":        top_shap_sum,
        "other_shap_sum":      other_shap_sum,
        "additivity_residual": additivity_residual,
        "top_features": [
            {"index": int(i), "shap_value": float(vals[i])} for i in limited_indices
        ],
    }

if __name__ == "__main__":
    import uvicorn
    import socket

    def is_port_in_use(port: int) -> bool:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            return s.connect_ex(('127.0.0.1', port)) == 0

    port = int(os.environ.get("PORT", 8000))
    host = os.environ.get("HOST", "0.0.0.0" if "PORT" in os.environ else "127.0.0.1")
    if is_port_in_use(port) and "PORT" not in os.environ:
        print(f"Port {port} is already in use by another process. Automatically using port 8001...")
        port = 8001

    print(f"Starting PathDSP Model Service on http://{host}:{port} ...")
    uvicorn.run(app, host=host, port=port)

