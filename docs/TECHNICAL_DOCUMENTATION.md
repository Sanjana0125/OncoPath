# OncoPath Technical Documentation

This document contains the full engineering specifications, authentication security model, scientific calculations, database schemas, API routes, deployment loader behavior, and automated test suite commands for OncoPath.

---

## 1. Authentication & Security Architecture

1. **Mandatory Authentication:** Guest access is disabled; unauthenticated visitors are directed to Sign In / Register.
2. **Password Hashing:** User passwords are salted and hashed with `bcryptjs` (`10` salt rounds); plaintext passwords are never stored.
3. **JWT Session Transport:**
   - Signed JSON Web Tokens (`7d` expiration) are issued via `HttpOnly` cookies (`oncopath_token`) alongside Bearer header support (`Authorization: Bearer <token>`).
   - Development uses `sameSite: 'lax'`, `secure: false`. When `NODE_ENV=production`, cookies use `sameSite: 'none'`, `secure: true` behind `trust proxy = 1`, and `JWT_SECRET` is strictly required at startup.
   - **Secret Rotation Notice:** An earlier commit of `README.md` displayed an example secret string (`oncopath_precision_oncology_jwt_secret_key_2026_secure_biomedical`). Replace any instance of that value in local `server/.env` and generate a fresh cryptographic secret before deploying to cloud environments:
     ```powershell
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
4. **Rate Limiting & CORS:** Auth endpoints (`/api/auth/register`, `/api/auth/login`) enforce 30 requests per 15-minute window via `express-rate-limit`. In production, `FRONTEND_URL` restricts allowed CORS origins.
5. **Multi-Tenant Data Isolation:** All prediction persistence and queries (`find`, `deleteOne`, `deleteMany`) filter strictly by `userId: req.user.id` derived from the verified JWT payload.

---

## 2. Scientific & Machine Learning Pipeline

1. **Target Scale & Concentration Conversion:**
   - The FNN predicts drug response on the negative base-10 log scale:
     $$y = -\log_{10}(\text{IC}_{50}\text{ in }\mu\text{M})$$
   - Higher $y$ indicates greater potency / lower required inhibitory concentration.
   - Inverse conversion: $\text{IC}_{50} = 10^{-y}\,\mu\text{M}$.
2. **Drug-Specific Sensitivity Classification:**
   - Computed from each drug's observed GDSC response distribution quartiles ($Q_{25}, Q_{75}$):
     - $\hat{y} \ge Q_{75} \implies$ **Sensitive**
     - $\hat{y} \le Q_{25} \implies$ **Resistant**
     - $Q_{25} < \hat{y} < Q_{75} \implies$ **Intermediate**
3. **Monte Carlo Dropout Uncertainty & Stability Tiers:**
   - 30 stochastic forward passes with active dropout ($p = 0.10$) and frozen model weights.
   - Empirical mean $\hat{\mu}$, sample standard deviation $\sigma$ ($N - 1$ degrees of freedom), and approximate 95% Gaussian spread interval $[\hat{\mu} - 1.96\sigma,\ \hat{\mu} + 1.96\sigma]$.
   - Stability thresholds (empirically calibrated on 500 diverse GDSC samples):
     - $\sigma < 0.1500 \implies$ **Stable**
     - $0.1500 \le \sigma < 0.2050 \implies$ **Moderately Stable**
     - $\sigma \ge 0.2050 \implies$ **Variable**
4. **SHAP Pathway Explainability:**
   - `shap.DeepExplainer` over a 200-sample background tensor (`model_service/shap_background.pt`, $E[f(x)] = -1.0232$) decomposing deterministic `model.eval()` inference across all 1,031 descriptors:
     $$E[f(x)] + \sum_{i=1}^{1031} \phi_i = f(x)$$
   - Positive attributions push predicted $-\log_{10}(\text{IC}_{50})$ toward sensitivity; negative attributions push toward resistance.
5. **Standardized Drug Ranking ($Z$-Score):**
   - For comparing different compounds against a target cell line:
     $$Z = \frac{\hat{y} - \mu_{\text{drug}}}{\sigma_{\text{drug}}}$$
6. **Model Evaluation Scope & Limitations:**
   - Published PathDSP 10-fold cross-validation metrics (Tang & Gottlieb, 2021: $\text{MAE}=0.24 \pm 0.02$, $\text{RMSE}=0.35 \pm 0.02$, $R^2=0.92$, $\text{PCC}=0.96$) and OncoPath reproduced model evaluation metrics ($\text{MSE}=0.1818$, $\text{RMSE}=0.4263$, $\text{MAE}=0.3156$, $R^2=0.8746$, $\text{PCC}=0.9353$) represent separate evaluation runs and do not establish a controlled performance improvement.
   - Raw per-fold CV logs and training optimization scripts are external to this inference bundle (`PathDSP_run.FNN.cv_10best_model.pt`).

---

## 3. MongoDB Collection Schemas

- **`users`**:
  - `_id`: `ObjectId`
  - `name`: `String`
  - `email`: `String` (unique lowercase index)
  - `passwordHash`: `String` (bcrypt hash)
  - `createdAt`, `lastLogin`: `Date`
- **`predictions`**:
  - `_id`: `ObjectId`
  - `userId`, `userEmail`, `userName`: `String` (`{ userId: 1, timestamp: -1 }` compound index)
  - `type`: `'single' | 'ranking'`
  - `drug`, `cell`: `String`
  - `mean`, `predicted_neg_log_ic50`, `estimated_ic50_um`, `actual_ic50`, `z_score`, `residual`: `Number | null`
  - `sensitivity_label`: `'Sensitive' | 'Intermediate' | 'Resistant'`
  - `uncertainty_level`: `'low' | 'moderate' | 'high'`
  - `uncertainty_label`: `'Stable' | 'Moderately Stable' | 'Variable'`
  - `std`, `lower_ci`, `upper_ci`: `Number`
  - `thresholds`: `{ q25: Number, q75: Number }`
  - `meta`: `{ tissue: String, cancer_type: String, model_name: String }`
  - `ranking_meta`: `Object` (present for ranking batch entries)
  - `clientRequestId`: `String | null` (idempotency / duplicate-save guard)
  - `timestamp`: `Date`

---

## 4. REST API Endpoints

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public (Rate-limited) | Register user, set cookie, return JWT |
| `POST` | `/api/auth/login` | Public (Rate-limited) | Authenticate credentials, set cookie, return JWT |
| `POST` | `/api/auth/logout` | Public | Clear session cookie |
| `GET` | `/api/auth/me` | Protected | Fetch authenticated user profile |
| `POST` | `/api/predict` | Protected | 30-pass MC Dropout prediction + auto-save to history |
| `POST` | `/api/explain` | Protected | Compute SHAP `DeepExplainer` pathway attributions |
| `GET` | `/api/rank/:cell` | Protected | Rank tested drugs for cell line by $Z$-score |
| `GET` | `/api/rank-cells/:drug` | Protected | Rank tested cell lines for compound |
| `POST` | `/api/compare` | Protected | Multi-drug comparison for a cell line |
| `POST` | `/api/compare-cells` | Protected | Multi-cell comparison for a drug |
| `GET` | `/api/cell-drugs/:cell` | Protected | List tested drugs for cell line |
| `GET` | `/api/drug-cells/:drug` | Protected | List tested cell lines for compound |
| `GET` | `/api/explorer` | Public / UI Catalog | Paginated searchable GDSC pair catalog |
| `GET` | `/api/history` | Protected | Fetch user's saved prediction history |
| `POST` | `/api/history` | Protected | Save single/ranking prediction record |
| `DELETE` | `/api/history/:id` | Protected | Delete single owned prediction record |
| `DELETE` | `/api/history` | Protected | Clear all prediction records owned by user |
| `GET` | `/api/stats`, `/api/drugs`, `/api/cells` | Public | Telemetry counts, 144 compounds, 319 cell lines |

---

## 5. Dataset Loader (`DATA_PATH` / `DATA_URL`) & Environment Templates

- **`server/index.js` Startup Dataset Resolution:**
  1. Checks `DATA_PATH` (default `../input.txt`). If present, loads immediately.
  2. If `input.txt` is absent and a matching `input.zip` exists in the same directory, extracts `input.txt` automatically.
  3. Otherwise, if `DATA_URL` is configured (for example a Zenodo `input.zip` download link `https://zenodo.org/records/7532963/files/input.zip?download=1` or a GitHub Release `.txt.gz` asset), downloads and extracts `.zip` or `.gz` automatically to `DATA_PATH` before accepting API traffic.
- See [server/.env.example](../server/.env.example) and [client/.env.example](../client/.env.example) for all frontend and backend variables, plus [Dockerfile](../Dockerfile) for combined Node + FastAPI container execution.

---

## 6. Automated Test Suite Commands

Run from the project root (`PathDSP_Project`):

```powershell
# Backend scientific calculations & ranking direction
node --test tests/test_scientific_backend.js

# MongoDB CRUD & offline fallback resilience
node --test tests/test_mongodb_integration.js

# Authentication, bcrypt hashing, deduplication & cross-user isolation
node --test tests/test_auth_and_history.js

# Full backend workflow & React updater integrity
node --test tests/test_e2e_prediction_workflow.js

# PyTorch FNN model, 30-pass MC Dropout & SHAP additivity verification
python tests/test_scientific_model.py

# React UI & utility Jest suite
cd client
$env:CI='true'; npm test -- --watchAll=false
```
