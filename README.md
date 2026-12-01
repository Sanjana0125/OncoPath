# OncoPath: Precision Oncology Drug Sensitivity Platform
> **Pathways. Predictions. Better Therapies.**

A full-stack, enterprise-grade precision oncology web application combining deep learning drug sensitivity predictions, Monte Carlo uncertainty estimation, SHAP pathway explainability, mandatory user authentication, personalized MongoDB prediction history persistence, and interactive exploration of the Genomics of Drug Sensitivity in Cancer (GDSC) benchmark.

Built upon the peer-reviewed computational biology framework established by **Tang & Gottlieb (2021)** (*Explainable drug sensitivity prediction through cancer pathway enrichment*, Scientific Reports).

---

## 🏛️ System Architecture

```
                      ┌─────────────────────────────────────────┐
                      │            React 19 Frontend            │ (Port 3000)
                      │    Modern Biomedical Research Portal    │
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

---

## 🔐 Authentication & Personalized History Architecture

1. **Mandatory User Authentication**:
   - Access to the OncoPath platform requires authentication; guest access is strictly disabled.
   - Upon opening the platform, unauthenticated researchers are directed to the OncoPath Sign In / Register portal.
   - Passwords are encrypted using **bcrypt** (salt rounds = 10) and never stored in plaintext.
   - Sessions are secured via **JSON Web Tokens (JWT)** issued as `HttpOnly`, `SameSite: Lax` cookies (`oncopath_token`) with dual Bearer token header interoperability and a 7-day expiration.
   - Authentication routes are protected with **rate limiting** (30 requests / 15 minutes) to safeguard against brute-force attacks.
2. **Personalized Prediction History & Data Isolation**:
   - Each saved prediction (single drug-cell pair or ranking batch) is tied to the authenticated user's unique `userId`.
   - All history queries (`find`, `deleteOne`, `deleteMany`) enforce strict filtering by `userId: req.user.id`, guaranteeing complete multi-tenant data privacy: no researcher can view or delete another user's clinical predictions, even via direct API requests.
   - Users can view, revisit, download (PDF / CSV), and delete individual or all prediction records.

---

## 🔬 Scientific & Machine Learning Pipeline

1. **Target Response Scale**: The model predicts response as $y = -\log_{10}(\text{IC}_{50}\text{ in }\mu\text{M})$.
   - **Directionality**: Because of the negative logarithm, **higher values denote lower concentration** required to inhibit 50% cellular viability, indicating **greater drug sensitivity**.
   - **Estimated $\text{IC}_{50}$ ($\mu\text{M}$)**: Converted via the inverse transformation $\text{IC}_{50} = 10^{-y}\,\mu\text{M}$.
2. **Drug-Specific Calibrated Classification**:
   - $\text{Predicted Response} \ge Q_{75} \implies$ **Sensitive**
   - $\text{Predicted Response} \le Q_{25} \implies$ **Resistant**
   - $Q_{25} < \text{Predicted Response} < Q_{75} \implies$ **Intermediate**
   - *Thresholds ($Q_{25}, Q_{75}$) are drug-specific derived from the GDSC benchmark distribution, reflecting the unique pharmacological window of each compound.*
3. **Stochastic Uncertainty (Monte Carlo Dropout)**:
   - 30 stochastic forward passes with active dropout ($p = 0.10$) keeping model weights frozen.
   - Computes empirical mean $\hat{\mu}$, sample standard deviation $\sigma$ ($N-1$ degrees of freedom), and approximate 95% uncertainty interval $[\hat{\mu} - 1.96\sigma, \hat{\mu} + 1.96\sigma]$.
   - Classifies epistemic spread into `Stable` ($\sigma < 0.1500$), `Moderately Stable` ($0.1500 \le \sigma < 0.2050$), or `Variable` ($\sigma \ge 0.2050$).
4. **SHAP Pathway Explainability**:
   - `shap.DeepExplainer` grounded on a 200-sample representative background distribution across multiple drugs and cell lines (`shap_background.pt`), decomposing deterministic inference (`eval()`).
   - Feature attributions satisfy local accuracy across all 1,031 input features: $E[f(x)] + \sum \phi_i = f(x)$.
   - Positive SHAP contributions (green) push predicted response toward sensitivity; negative contributions (red) push toward resistance.
5. **Standardized Drug Ranking**:
   - Cross-drug comparisons are normalized via drug baseline $Z$-scores: $Z = \frac{\hat{y} - \mu_{\text{drug}}}{\sigma_{\text{drug}}}$.
   - Higher positive $Z$-scores denote greater sensitivity relative to the drug's typical efficacy across cell lines.
6. **Model Evaluation Scope & Limitations**:
   - Published **PathDSP 10-Fold Cross-Validation** metrics (Tang & Gottlieb, 2021: $\text{MAE} = 0.24 \pm 0.02$, $\text{RMSE} = 0.35 \pm 0.02$, $R^2 = 0.92$, $\text{PCC} = 0.96$) and **OncoPath Reproduced Model Evaluation** metrics ($\text{MSE} = 0.1818$, $\text{RMSE} = 0.4263$, $\text{MAE} = 0.3156$, $R^2 = 0.8746$, $\text{PCC} = 0.9353$) come from separate evaluation runs and do **not** establish a controlled performance improvement over the base PathDSP paper.
   - Raw per-fold CV logs and optimizer/training loop scripts are external to this inference runtime bundle, which deploys the frozen checkpoint (`PathDSP_run.FNN.cv_10best_model.pt`).
   - All predictions reflect computational GDSC cancer cell-line modeling for research and educational use only and do not constitute clinical treatment recommendations.

---

## 🗄️ MongoDB Collections & API Endpoints

### MongoDB Collections
* **`users`**: Stores researcher credentials:
  - `_id`: ObjectId
  - `name`: String (Researcher name and title)
  - `email`: String (Unique index, lowercase)
  - `passwordHash`: String (Bcrypt salt rounds 10)
  - `createdAt`: Date
  - `lastLogin`: Date
* **`predictions`**: Stores personalized predictions and ranking batches:
  - `_id`: ObjectId
  - `userId`: String (Owner user ID)
  - `userEmail`: String
  - `userName`: String
  - `type`: String (`'single'` or `'ranking'`)
  - `drug`: String (Compound name)
  - `cell`: String (Cell line ID)
  - `mean`: Number ($-\log_{10}(\text{IC}_{50})$)
  - `estimated_ic50_um`: Number ($10^{-y}\,\mu\text{M}$)
  - `actual_ic50`: Number or null
  - `z_score`: Number or null
  - `sensitivity_label`: String (`'Sensitive'`, `'Intermediate'`, `'Resistant'`)
  - `uncertainty_level`: String (`'low'`, `'moderate'`, `'high'`)
  - `uncertainty_label`: String (`'Stable'`, `'Moderately Stable'`, `'Variable'`)
  - `std`: Number ($\sigma$ from 30 MC Dropout passes)
  - `lower_ci`, `upper_ci`: Numbers (95% uncertainty interval)
  - `residual`: Number or null ($|y - \hat{y}|$)
  - `thresholds`: `{ q25, q75 }` (Drug-specific reference cutoffs)
  - `meta`: `{ tissue, cancer_type, model_name }`
  - `ranking_meta`: Object (For ranking batches: mode, target, direction, items)
  - `timestamp`: Date (Indexed descending)

### REST API Endpoints

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public (Rate-limited) | Register researcher with name, email, password |
| `POST` | `/api/auth/login` | Public (Rate-limited) | Authenticate user, set HttpOnly cookie, return JWT |
| `POST` | `/api/auth/logout` | Public | Clear session cookie |
| `GET` | `/api/auth/me` | Protected | Verify session & fetch user profile |
| `POST` | `/api/predict` | Protected | 30-pass MC Dropout prediction (auto-saves to user history) |
| `POST` | `/api/explain` | Protected | Compute SHAP DeepExplainer pathway attributions |
| `GET` | `/api/rank/:cell` | Protected | Rank drugs for cell line by standardized Z-score |
| `GET` | `/api/rank-cells/:drug` | Protected | Rank cell lines for drug by predicted response |
| `POST` | `/api/compare` | Protected | Multi-drug comparison on cell line |
| `POST` | `/api/compare-cells` | Protected | Multi-cell comparison for drug |
| `GET` | `/api/history` | Protected | Fetch authenticated user's prediction history |
| `POST` | `/api/history` | Protected | Save prediction or ranking batch to user history |
| `DELETE`| `/api/history/:id` | Protected | Delete specific prediction item owned by user |
| `DELETE`| `/api/history` | Protected | Clear authenticated user's prediction history |
| `GET` | `/api/stats` | Public | Telemetry & pipeline health |
| `GET` | `/api/drugs` | Public | List of 144 compounds |
| `GET` | `/api/cells` | Public | List of 319 cancer cell line models |

---

## 🚀 Quick Start Guide

### Prerequisites
- Node.js (v18+)
- Python (v3.10+) with PyTorch and SHAP
- MongoDB (running locally on port 27017 or remote Atlas URI)

### Environment Configuration (`server/.env`)
```ini
PORT=5000
PYTHON_SERVICE_URL=http://localhost:8000
MONGODB_URI=mongodb://localhost:27017/oncopath
JWT_SECRET=oncopath_precision_oncology_jwt_secret_key_2026_secure_biomedical
```

### 1. Start Python Model Service (Port 8000)
```powershell
cd model_service
python main.py
```

### 2. Start Node.js Express Backend (Port 5000)
```powershell
cd server
node index.js
```

### 3. Start React Frontend (Port 3000)
```powershell
cd client
npm start
```
*Access the platform at `http://localhost:3000` — the login portal will greet you directly.*

---

## 🧪 Automated Test Verification

Run all test suites from the project root:

```powershell
# 1. Authentication, JWT, Bcrypt & User History Isolation tests
node --test tests/test_auth_and_history.js

# 2. Backend scientific logic & ranking tests
node --test tests/test_scientific_backend.js

# 3. MongoDB connection, CRUD & offline resilience tests
node --test tests/test_mongodb_integration.js

# 4. PyTorch FNN model, MC Dropout & SHAP validation
python tests/test_scientific_model.py

# 5. React client unit tests
cd client
npm test -- --watchAll=false
```

---

## 📚 Academic Citation & Research Foundation

> **Tang, Y. C., & Gottlieb, A. (2021).** Explainable drug sensitivity prediction through cancer pathway enrichment. *Scientific Reports*, 11(1), 3128. https://doi.org/10.1038/s41598-021-82612-7
