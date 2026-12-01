# OncoPath — Explainable Drug Sensitivity Prediction for Precision Oncology

## 1. Project Overview

OncoPath is a research-oriented web platform for exploring anti-cancer drug sensitivity across human cancer cell lines. Built on the PathDSP deep learning framework (Tang & Gottlieb, 2021), it uses a pre-trained Feedforward Neural Network (FNN) model across **37,732 GDSC drug–cell line pairs** (**144** compounds, **319** cell lines, and **1,031** pathway-enrichment and chemical features).

While the original PathDSP model provides drug sensitivity regression and SHAP feature importance, OncoPath extends it into an interactive web application with drug-specific $Q_{25}/Q_{75}$ response classification, 30-pass Monte Carlo (MC) Dropout uncertainty estimation, interactive SHAP pathway visualizations, ranking and comparison workflows, user authentication, and saved prediction history.

## 2. Key Features

- **Drug Sensitivity Prediction & Uncertainty:** Predicts $-\log_{10}(\text{IC}_{50})$, estimated $\text{IC}_{50}$ ($\mu\text{M}$ / $\text{nM}$), measured GDSC drug response when available, MC standard deviation, approximate 95% uncertainty interval, and threshold overlap notes.
- **Interactive SHAP Explainability:** Extends PathDSP's SHAP explainability with interactive driver charts, waterfall decomposition across all 1,031 features, and biological pathway interpretation.
- **Drug & Cell Line Ranking:** Ranks compounds for a selected cell line using drug baseline $Z$-scores and ranks cell lines for a selected compound.
- **Side-by-Side Comparison:** Compares multiple tested drugs or cell lines with batch processing, `Select All` / `Clear All`, pagination, and full CSV export.
- **User Accounts, History & Reports:** Secures individual researcher history via JWT authentication and MongoDB persistence, with downloadable CSV and PDF reports.

## 3. System Architecture

```
                      ┌─────────────────────────────────────────┐
                      │            React 19 Frontend            │ (Port 3000)
                      │        Research Web Interface           │
                      │  Mandatory Authentication & Dashboards  │
                      └────────────────────┬────────────────────┘
                                           │ REST / JSON (JWT + Cookie)
                                           ▼
                      ┌─────────────────────────────────────────┐
                      │          Node.js / Express API          │ (Port 5000)
                      │   JWT Auth Middleware + Rate Limiting   │
                      │      In-Memory GDSC Cache + Routing     │
                      └─────────────┬─────────────────────┬─────┘
                                    │                     │
                       HTTP (Proxy) │                     │ Native Driver
                                    ▼                     ▼
          ┌───────────────────────────────────┐  ┌───────────────────────────────────┐
          │       FastAPI Model Service       │  │        MongoDB Database           │
          │    PyTorch 4-Layer Deep FNN       │  │    Collections: users,            │
          │   30-Pass MC Dropout + SHAP       │  │                 predictions       │
          │             (Port 8000)           │  │      (mongodb://localhost:27017)  │
          └───────────────────────────────────┘  └───────────────────────────────────┘
```

## 4. Technologies Used

- **Frontend:** React 19, Recharts, React Select, `html2pdf.js`
- **Backend API:** Node.js (v18+), Express 5, `bcryptjs`, `jsonwebtoken`, `cookie-parser`, `express-rate-limit`
- **ML Inference Service:** Python (3.10+), FastAPI, Uvicorn, PyTorch, SHAP (`DeepExplainer`), NumPy, Pydantic
- **Database:** MongoDB (local instance or MongoDB Atlas)

## 5. Model Performance Evaluation

| Evaluation Scope | MAE | MSE | RMSE | R² | PCC | Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Published PathDSP — 10-Fold CV** (Tang & Gottlieb, 2021) | 0.24 ± 0.02 | — | 0.35 ± 0.02 | 0.92 | 0.96 | Original *Scientific Reports* benchmark |
| **OncoPath — Reproduced Model Evaluation** | 0.3156 | 0.1818 | 0.4263 | 0.8746 | 0.9353 | Metrics reported in the OncoPath study |

OncoPath extends the PathDSP framework with drug-specific sensitivity classification, Monte Carlo Dropout uncertainty estimation and an interactive research platform. The reported metrics represent separate model evaluations.

## 6. Dataset Download

The processed GDSC feature matrix (`input.txt`, ~593 MB; ~192.83 MB compressed) exceeds GitHub's 100 MB file limit and is excluded from this repository:
1. Download `input.zip` from the PathDSP Zenodo archive: **https://zenodo.org/records/7532963**
2. Extract `input.zip` and place `input.txt` in the project root (`PathDSP_Project/input.txt`), or keep `input.zip` in the project root / configure `DATA_URL` for automatic extraction at startup.

## 7. Installation and Local Setup

**Prerequisites:** Node.js v18+, Python 3.10+, and MongoDB running locally on port `27017` (or a MongoDB Atlas URI).

```powershell
# Install Python ML service, Node backend, and React frontend dependencies
pip install -r model_service/requirements.txt
cd server
npm install
cd ..\client
npm install
cd ..
```

Create `server/.env` (never commit `.env` files; generate a unique secret before any deployment):
```ini
PORT=5000
PYTHON_SERVICE_URL=http://localhost:8000
MONGODB_URI=mongodb://localhost:27017/oncopath
JWT_SECRET=<generate_random_64_char_secret>
```
> **Security Note:** If `server/.env` previously used any publicly shared example secret, replace `JWT_SECRET` using `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` before deployment.

**One-Click Windows Startup:** Run [start_all.bat](start_all.bat) to launch FastAPI (`8000`), Express (`5000`), and React (`3000`).  
Detailed schemas, API routes, formulas, and test commands are documented in [docs/TECHNICAL_DOCUMENTATION.md](docs/TECHNICAL_DOCUMENTATION.md).

## 8. Research Limitations

- **Exploratory Research Only:** Predictions reflect computational *in vitro* GDSC cancer cell-line modeling and are **not** intended for clinical patient treatment decisions.
- **Inference Scope:** Model training scripts, optimizer states, and raw per-fold cross-validation logs are external to this runtime bundle, which serves the pre-trained model weights (`PathDSP_run.FNN.cv_10best_model.pt`).
- **Uncertainty Approximation:** MC Dropout intervals ($\hat{\mu} \pm 1.96\sigma$) summarize spread across 30 repeated dropout passes rather than clinically calibrated confidence intervals.

## 9. References

1. Tang, Y. C., & Gottlieb, A. (2021). Explainable drug sensitivity prediction through cancer pathway enrichment. *Scientific Reports*, 11(1), 3128. https://doi.org/10.1038/s41598-021-82612-7
2. Original PathDSP Repository: https://github.com/TangYiChing/PathDSP
3. Original PathDSP Input Dataset Archive: https://zenodo.org/records/7532963
