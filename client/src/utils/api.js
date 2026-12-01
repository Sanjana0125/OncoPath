/**
 * client/src/utils/api.js
 * OncoPath precision oncology client API & data utilities
 */

const BASE = (process.env.REACT_APP_API_URL || '/api').replace(/\/+$/, '');
const AUTH_TOKEN_KEY = 'oncopath_auth_token';
const AUTH_USER_KEY = 'oncopath_auth_user';

export function getStoredToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuth(token, user) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else if (token === '') localStorage.removeItem(AUTH_TOKEN_KEY);
    if (user) localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    else if (user === null) localStorage.removeItem(AUTH_USER_KEY);
  } catch { }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearStoredAuth() {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  } catch { }
}

/** Shared fetch wrapper – surfaces backend error messages cleanly with dual cookie/token auth */
export async function apiFetch(url, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  let res;
  try {
    res = await fetch(url, {
      credentials: 'include',
      ...options,
      headers,
    });
  } catch {
    throw new Error('Unable to reach the OncoPath backend server. Please verify the API service is running.');
  }

  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) {
    if (res.status === 401 && !url.includes('/auth/login') && !url.includes('/auth/register')) {
      // Session expired or unauthorized
      window.dispatchEvent(new CustomEvent('oncopath:unauthorized'));
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  // Authentication
  register: (name, email, password) =>
    apiFetch(`${BASE}/auth/register`, { method: 'POST', body: JSON.stringify({ name, email, password }) }),

  login: (email, password) =>
    apiFetch(`${BASE}/auth/login`, { method: 'POST', body: JSON.stringify({ email, password }) }),

  logout: () =>
    apiFetch(`${BASE}/auth/logout`, { method: 'POST' }),

  getMe: () =>
    apiFetch(`${BASE}/auth/me`),

  // Metadata
  getCells: () => apiFetch(`${BASE}/cells`),
  getDrugs: () => apiFetch(`${BASE}/drugs`),
  getDrugsForCell: (cell) => apiFetch(`${BASE}/drugs-for-cell/${encodeURIComponent(cell)}`),
  getCellsForDrug: (drug) => apiFetch(`${BASE}/cells-for-drug/${encodeURIComponent(drug)}`),
  getStats: () => apiFetch(`${BASE}/stats`),
  getTissues: () => apiFetch(`${BASE}/tissues`),

  // Prediction & Explainability
  predict: (drug, cell, requestId = null) =>
    apiFetch(`${BASE}/predict`, { method: 'POST', body: JSON.stringify({ drug, cell, ...(requestId ? { requestId } : {}) }) }),

  explain: (drug, cell, limit = 100) =>
    apiFetch(`${BASE}/explain`, { method: 'POST', body: JSON.stringify({ drug, cell, limit }) }),

  // Ranking & Comparison
  rankDrugs: (cell, limit = 10, direction = 'sensitive') =>
    apiFetch(`${BASE}/rank/${encodeURIComponent(cell)}?limit=${limit}&direction=${direction}`),

  rankCells: (drug, limit = 10, direction = 'sensitive') =>
    apiFetch(`${BASE}/rank-cells/${encodeURIComponent(drug)}?limit=${limit}&direction=${direction}`),

  compareDrugs: (cell, drugs) =>
    apiFetch(`${BASE}/compare`, { method: 'POST', body: JSON.stringify({ cell, drugs }) }),

  compareCells: (drug, cells) =>
    apiFetch(`${BASE}/compare-cells`, { method: 'POST', body: JSON.stringify({ drug, cells }) }),

  explorer: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return apiFetch(`${BASE}/explorer?${q}`);
  },

  // Personalized Prediction History
  getHistory: () => apiFetch(`${BASE}/history`),
  saveHistoryToDb: (entry) => apiFetch(`${BASE}/history`, { method: 'POST', body: JSON.stringify(entry) }),
  savePredictionShap: (id, shap) =>
    apiFetch(`${BASE}/history/${encodeURIComponent(id)}/shap`, { method: 'PATCH', body: JSON.stringify({ shap }) }),
  clearHistoryDb: () => apiFetch(`${BASE}/history`, { method: 'DELETE' }),
  deleteHistoryItem: (id) => apiFetch(`${BASE}/history/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** Download a CSV string as a file */
export function downloadCSV(filename, headers, rows) {
  const csv = [headers, ...rows].map(r => r.map(val => `"${String(val ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/** User-isolated local history helpers with MongoDB synchronization */
function getHistKey(userId) {
  const resolvedId = userId || getStoredUser()?.id;
  return resolvedId ? `oncopath_history_${resolvedId}` : 'oncopath_history_guest';
}

export function loadHistory(userId) {
  try {
    const key = getHistKey(userId);
    const stored = localStorage.getItem(key);
    if (stored) return JSON.parse(stored);
    return [];
  } catch {
    return [];
  }
}

export function saveHistory(arr, userId) {
  try {
    const key = getHistKey(userId);
    localStorage.setItem(key, JSON.stringify(arr.slice(0, 150)));
  } catch { }
}

export function appendHistory(arr, entry) {
  // Strictly pure array reducer: performs NO storage or network side effects so functional
  // React state updaters remain 100% pure under StrictMode.
  return [
    { ...entry, timestamp: entry.timestamp || Date.now() },
    ...arr.filter(r => (entry._id && r._id ? r._id !== entry._id : true)),
  ].slice(0, 150);
}

export function clearLocalHistory(userId) {
  try {
    const key = getHistKey(userId);
    localStorage.removeItem(key);
  } catch { }
}

export function clearHistory(userId) {
  clearLocalHistory(userId);
  api.clearHistoryDb().catch(() => { });
  return [];
}

/**
 * Utility: convert predicted -log10(IC50 in µM) to estimated IC50 (µM) string.
 * Model target y = -log10(IC50), hence IC50 = 10^(-y) µM.
 */
export function logToMicro(logVal, dp = 3) {
  if (logVal == null || isNaN(logVal)) return 'N/A';
  const v = Math.pow(10, -logVal);
  return v < 10 ? v.toFixed(dp) : v.toFixed(1);
}

/**
 * Format -log10(IC50) in micromolar (µM) with adaptive precision so nanomolar drugs never truncate to 0.00 µM.
 */
export function formatMicroMolar(negLogIC50) {
  if (negLogIC50 == null || isNaN(negLogIC50)) return 'N/A';
  const uM = Math.pow(10, -negLogIC50);
  if (uM < 0.0001) return uM.toExponential(2);
  if (uM < 0.01) return uM.toFixed(4);
  if (uM < 10) return uM.toFixed(3);
  return uM.toFixed(2);
}

/**
 * Format predicted response -log10(IC50) as an estimated IC50 concentration string with explicit units.
 * GDSC IC50 concentrations are in micromolar (µM).
 */
export function responseToIC50(negLogIC50) {
  if (negLogIC50 == null || isNaN(negLogIC50)) return 'N/A';
  const uM = Math.pow(10, -negLogIC50);
  if (uM < 0.001) return `${(uM * 1e6).toFixed(1)} pM`;
  if (uM < 1.0) return `${(uM * 1000).toFixed(1)} nM`;
  if (uM < 1000) return `${uM.toFixed(2)} µM`;
  return `${(uM / 1000).toFixed(2)} mM`;
}

/**
 * Normalize MC Dropout prediction stability across 30 stochastic passes.
 * Preserved standard deviation thresholds:
 *   std < 0.150            -> Stable (b-green)
 *   0.150 <= std < 0.205   -> Moderately Stable (b-yellow)
 *   std >= 0.205           -> Variable (b-orange)
 */
export function getUncertaintyInfo(item) {
  if (!item) return { level: 'unknown', label: 'Unknown', badgeClass: 'b-yellow' };

  if (item.std != null && !isNaN(item.std)) {
    if (item.std < 0.15) return { level: 'low', label: 'Stable', badgeClass: 'b-green' };
    if (item.std < 0.205) return { level: 'moderate', label: 'Moderately Stable', badgeClass: 'b-yellow' };
    return { level: 'high', label: 'Variable', badgeClass: 'b-orange' };
  }

  const lvl = String(item.uncertainty_level || '').toLowerCase();
  if (lvl === 'low') return { level: 'low', label: 'Stable', badgeClass: 'b-green' };
  if (lvl === 'moderate') return { level: 'moderate', label: 'Moderately Stable', badgeClass: 'b-yellow' };
  if (lvl === 'high') return { level: 'high', label: 'Variable', badgeClass: 'b-orange' };

  const uncLabel = String(item.uncertainty_label || '').toLowerCase();
  if (uncLabel === 'stable' || uncLabel === 'low uncertainty') return { level: 'low', label: 'Stable', badgeClass: 'b-green' };
  if (uncLabel === 'moderately stable' || uncLabel === 'moderate uncertainty') return { level: 'moderate', label: 'Moderately Stable', badgeClass: 'b-yellow' };
  if (uncLabel === 'variable' || uncLabel === 'high uncertainty') return { level: 'high', label: 'Variable', badgeClass: 'b-orange' };

  const legacy = String(item.confidence_label || '').toLowerCase();
  if (legacy.includes('high')) return { level: 'low', label: 'Stable', badgeClass: 'b-green' };
  if (legacy.includes('moderate')) return { level: 'moderate', label: 'Moderately Stable', badgeClass: 'b-yellow' };
  if (legacy.includes('low')) return { level: 'high', label: 'Variable', badgeClass: 'b-orange' };
  return { level: 'unknown', label: 'Unknown', badgeClass: 'b-yellow' };
}

/**
 * Determine whether the approximate 95% uncertainty interval [lower_ci, upper_ci]
 * crosses a drug-specific Q25 or Q75 classification threshold.
 */
export function checkThresholdOverlap(lowerCi, upperCi, thresholds) {
  if (lowerCi == null || upperCi == null || !thresholds) {
    return { overlaps: false, crossedCutoffs: [], message: null };
  }
  const crossedCutoffs = [];
  if (thresholds.q25 != null && lowerCi <= thresholds.q25 && upperCi >= thresholds.q25) {
    crossedCutoffs.push(`Q25 (${thresholds.q25.toFixed(3)})`);
  }
  if (thresholds.q75 != null && lowerCi <= thresholds.q75 && upperCi >= thresholds.q75) {
    crossedCutoffs.push(`Q75 (${thresholds.q75.toFixed(3)})`);
  }
  if (crossedCutoffs.length === 0) {
    return { overlaps: false, crossedCutoffs: [], message: null };
  }
  return {
    overlaps: true,
    crossedCutoffs,
    message: `The approximate 95% uncertainty interval [${lowerCi.toFixed(3)}, ${upperCi.toFixed(3)}] crosses the drug-specific ${crossedCutoffs.join(' and ')} threshold, so the sensitivity classification may be uncertain.`,
  };
}

/** Zone colour classes */
export function zoneOf(label) {
  if (!label) return 'var(--muted)';
  if (label === 'Sensitive') return 'var(--green)';
  if (label === 'Resistant') return 'var(--red)';
  return 'var(--yellow)';
}

/**
 * Normalize history record into one of the five canonical analysis types:
 * 'prediction' | 'drug_ranking' | 'cell_ranking' | 'drug_comparison' | 'cell_comparison'
 */
export function getAnalysisType(record) {
  if (!record) return 'prediction';
  const explicit = record.analysisType;
  if (
    explicit === 'prediction' ||
    explicit === 'drug_ranking' ||
    explicit === 'cell_ranking' ||
    explicit === 'drug_comparison' ||
    explicit === 'cell_comparison'
  ) {
    return explicit;
  }
  if (record.type === 'comparison' || record.comparison_meta) {
    return record.comparison_meta?.mode === 'cells' ? 'cell_comparison' : 'drug_comparison';
  }
  if (record.type === 'ranking' || record.ranking_meta) {
    return record.ranking_meta?.mode === 'cells' ? 'cell_ranking' : 'drug_ranking';
  }
  return 'prediction';
}

export function getAnalysisTypeLabel(analysisType) {
  switch (analysisType) {
    case 'drug_ranking':    return 'Drug Ranking';
    case 'cell_ranking':    return 'Cell Line Ranking';
    case 'drug_comparison': return 'Compare Drugs';
    case 'cell_comparison': return 'Compare Cell Lines';
    default:                return 'Prediction';
  }
}

export function createClientRequestId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Shared CSV export for Single Prediction results (used by PredictionView & ResultsView) */
export function exportPredictionCSV(drugName, cellId, result, shapData = null, timestamp = Date.now()) {
  if (!result) return;
  const q25 = result.thresholds?.q25 ?? null;
  const q75 = result.thresholds?.q75 ?? null;
  const residual = result.residual ?? (result.actual_ic50 != null && result.mean != null ? Math.abs(result.mean - result.actual_ic50) : null);
  const uncInfo = getUncertaintyInfo(result);
  const boundaryOverlap = checkThresholdOverlap(result.lower_ci, result.upper_ci, result.thresholds);

  const rows = [
    ['Report Title', 'OncoPath Drug Sensitivity & Mechanism Report'],
    ['Platform', 'OncoPath (Tang & Gottlieb 2021 PathDSP Framework)'],
    ['Timestamp', new Date(timestamp).toISOString()],
    [''],
    ['--- SPECIMEN & COMPOUND PROFILE ---'],
    ['Drug Tested', drugName],
    ['Cancer Cell Line', cellId],
    ['Primary Tissue', result.meta?.tissue || 'Cancer'],
    ['Cancer Type / Subtype', result.meta?.cancer_type || 'N/A'],
    [''],
    ['--- PREDICTED RESPONSE & PHARMACOKINETICS ---'],
    ['Predicted -log10(IC50) Response (MC Dropout Mean)', result.mean?.toFixed(4)],
    ['Estimated IC50', responseToIC50(result.mean)],
    ['IC50 Physiological Definition', 'Concentration required for 50% cellular growth inhibition under standard 72h assay conditions'],
    ['Actual GDSC -log10(IC50)', result.actual_ic50 != null ? result.actual_ic50.toFixed(4) : 'N/A'],
    ['Actual Estimated IC50', result.actual_ic50 != null ? responseToIC50(result.actual_ic50) : 'N/A'],
    ['Absolute Prediction Error (|Actual - Predicted|)', residual != null ? residual.toFixed(4) : 'N/A'],
    [''],
    ['--- DRUG-SPECIFIC THRESHOLDS & PHENOTYPE RANGES ---'],
    ['Threshold Calibration', `Empirically calibrated from all GDSC cell lines tested with ${drugName}`],
    ['Drug Q25 Cutoff (-log10 IC50)', q25 != null ? q25.toFixed(4) : 'N/A'],
    ['Drug Q75 Cutoff (-log10 IC50)', q75 != null ? q75.toFixed(4) : 'N/A'],
    ['Resistant Range', q25 != null ? `Response <= ${q25.toFixed(4)} (IC50 >= ${responseToIC50(q25)})` : 'N/A'],
    ['Intermediate Range', (q25 != null && q75 != null) ? `${q25.toFixed(4)} < Response < ${q75.toFixed(4)}` : 'N/A'],
    ['Sensitive Range', q75 != null ? `Response >= ${q75.toFixed(4)} (IC50 <= ${responseToIC50(q75)})` : 'N/A'],
    ['Sensitivity Classification', result.sensitivity_label],
    ['Threshold Boundary Note', boundaryOverlap.overlaps ? boundaryOverlap.message : 'Approximate uncertainty interval does not cross Q25 or Q75 cutoff'],
    [''],
    ['--- MC PREDICTION STABILITY & UNCERTAINTY (MC DROPOUT) ---'],
    ['MC Stochastic Passes', '30 stochastic forward passes with active dropout (p = 0.10)'],
    ['MC Standard Deviation (sigma)', result.std?.toFixed(4) ?? 'N/A'],
    ['Approx 95% Uncertainty Lower', result.lower_ci?.toFixed(4) ?? 'N/A'],
    ['Approx 95% Uncertainty Upper', result.upper_ci?.toFixed(4) ?? 'N/A'],
    ['MC Prediction Stability', `${uncInfo.label} (Stable: sigma < 0.150, Moderately Stable: 0.150 <= sigma < 0.205, Variable: sigma >= 0.205)`],
    ['Stability Interpretation Note', 'Labels describe consistency across 30 MC Dropout passes and do not represent guaranteed prediction accuracy or clinically validated reliability.'],
  ];

  if (shapData && Array.isArray(shapData.features)) {
    rows.push(['']);
    rows.push(['--- MECHANISTIC SHAP EXPLAINABILITY (DETERMINISTIC INFERENCE) ---']);
    rows.push(['Explained Deterministic Output f(x)', shapData.predicted_value?.toFixed(4)]);
    rows.push(['Baseline Expected Value E[f(x)]', shapData.base_value?.toFixed(4)]);
    rows.push(['Scale Difference Note', 'Primary prediction uses 30-pass MC Dropout mean; SHAP decomposes deterministic eval() inference f(x).']);
    rows.push(['Feature / Pathway', 'Category', 'SHAP Attribution', 'Impact Direction']);
    shapData.features.slice(0, 25).forEach(f => {
      rows.push([
        f.name,
        f.type,
        f.value.toFixed(5),
        f.value > 0 ? 'Positive SHAP (Higher predicted -log10(IC50) / Sensitivity)' : 'Negative SHAP (Lower predicted -log10(IC50) / Resistance)',
      ]);
    });
  }

  rows.push(['']);
  rows.push(['Academic Research Disclaimer', 'Computational research output based on GDSC in-vitro cell-line data. Not for clinical diagnosis or patient treatment decisions.']);

  const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `OncoPath_${drugName}_${cellId}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Shared CSV export for Ranking analyses (used by RankingView & ResultsView) */
export function exportRankingCSV(mode, target, direction, limit, rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  const resolveLabel = (r) => r.sensitivity_label || r.label || (
    (r.thresholds && (r.ic50 ?? r.mean) != null)
      ? ((r.ic50 ?? r.mean) >= r.thresholds.q75 ? 'Sensitive' : (r.ic50 ?? r.mean) <= r.thresholds.q25 ? 'Resistant' : 'Intermediate')
      : (r.z_score != null ? (r.z_score >= 1 ? 'Sensitive' : r.z_score <= -1 ? 'Resistant' : 'Intermediate') : 'Intermediate')
  );
  if (mode === 'drugs') {
    downloadCSV(
      `OncoPath_Top${limit || rows.length}_Drugs_${target}_${direction || 'sensitive'}.csv`,
      ['Rank', 'Drug', 'Z-score (vs Drug Baseline)', 'Predicted -log10(IC50)', 'Est. IC50', 'Drug Mean', 'Drug Std', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification (Q25/Q75)'],
      rows.map((r, i) => {
        const resp = r.ic50 ?? r.mean ?? null;
        const z = r.z_score ?? (r.drug == null ? r.score : null);
        return [
          i + 1,
          r.drug || r.name,
          z != null ? Number(z).toFixed(2) : 'N/A',
          resp != null ? Number(resp).toFixed(4) : 'N/A',
          resp != null ? responseToIC50(resp) : 'N/A',
          r.drug_mean != null ? Number(r.drug_mean).toFixed(4) : 'N/A',
          r.drug_std != null ? Number(r.drug_std).toFixed(4) : 'N/A',
          (r.actual_ic50 ?? r.actual) != null ? Number(r.actual_ic50 ?? r.actual).toFixed(4) : 'N/A',
          resolveLabel(r),
        ];
      }),
    );
  } else {
    downloadCSV(
      `OncoPath_Top${limit || rows.length}_Cells_${target}_${direction || 'sensitive'}.csv`,
      ['Rank', 'Cell Line', 'Tissue', 'Predicted -log10(IC50)', 'Est. IC50', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification (Q25/Q75)', 'Q25 Threshold', 'Q75 Threshold'],
      rows.map((r, i) => {
        const resp = r.ic50 ?? r.mean ?? r.score ?? null;
        return [
          i + 1,
          r.cell || r.name,
          r.tissue || 'N/A',
          resp != null ? Number(resp).toFixed(4) : 'N/A',
          resp != null ? responseToIC50(resp) : 'N/A',
          (r.actual_ic50 ?? r.actual) != null ? Number(r.actual_ic50 ?? r.actual).toFixed(4) : 'N/A',
          resolveLabel(r),
          r.thresholds?.q25 != null ? Number(r.thresholds.q25).toFixed(4) : 'N/A',
          r.thresholds?.q75 != null ? Number(r.thresholds.q75).toFixed(4) : 'N/A',
        ];
      }),
    );
  }
}

/** Shared CSV export for Comparison analyses (used by CompareView & ResultsView) */
export function exportComparisonCSV(mode, target, rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  if (mode === 'drugs') {
    downloadCSV(
      `OncoPath_Compare_Drugs_${target}.csv`,
      ['Drug', 'Predicted -log10(IC50) (MC Mean)', 'Est. IC50', 'MC Std Dev', 'Approx. 95% Uncertainty Interval', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification', 'MC Prediction Stability', 'Threshold Boundary Note'],
      rows.map(r => {
        const unc = getUncertaintyInfo(r);
        const overlap = checkThresholdOverlap(r.lower_ci, r.upper_ci, r.thresholds);
        return [
          r.drug,
          r.mean?.toFixed(4),
          responseToIC50(r.mean),
          r.std?.toFixed(4) ?? 'N/A',
          r.lower_ci != null ? `[${r.lower_ci.toFixed(3)}, ${r.upper_ci?.toFixed(3)}]` : 'N/A',
          r.actual_ic50?.toFixed(4) ?? 'N/A',
          r.sensitivity_label,
          unc.label,
          overlap.overlaps ? overlap.crossedCutoffs.join(', ') : 'Clear margin',
        ];
      }),
    );
  } else {
    downloadCSV(
      `OncoPath_Compare_Cells_${target}.csv`,
      ['Cell Line', 'Tissue', 'Predicted -log10(IC50) (MC Mean)', 'Est. IC50', 'MC Std Dev', 'Approx. 95% Uncertainty Interval', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification', 'MC Prediction Stability', 'Threshold Boundary Note'],
      rows.map(r => {
        const unc = getUncertaintyInfo(r);
        const overlap = checkThresholdOverlap(r.lower_ci, r.upper_ci, r.thresholds);
        return [
          r.cell,
          r.tissue,
          r.mean?.toFixed(4),
          responseToIC50(r.mean),
          r.std?.toFixed(4) ?? 'N/A',
          r.lower_ci != null ? `[${r.lower_ci.toFixed(3)}, ${r.upper_ci?.toFixed(3)}]` : 'N/A',
          r.actual_ic50?.toFixed(4) ?? 'N/A',
          r.sensitivity_label,
          unc.label,
          overlap.overlaps ? overlap.crossedCutoffs.join(', ') : 'Clear margin',
        ];
      }),
    );
  }
}

/** Export any saved history record via its native report format */
export function exportHistoryRecordCSV(record) {
  if (!record) return;
  const aType = getAnalysisType(record);
  if (aType === 'drug_ranking' || aType === 'cell_ranking') {
    const meta = record.ranking_meta || {};
    exportRankingCSV(meta.mode || (aType === 'cell_ranking' ? 'cells' : 'drugs'), meta.target || record.cell || record.drug, meta.direction || 'sensitive', meta.limit || meta.items?.length, meta.items || []);
  } else if (aType === 'drug_comparison' || aType === 'cell_comparison') {
    const meta = record.comparison_meta || {};
    exportComparisonCSV(meta.mode || (aType === 'cell_comparison' ? 'cells' : 'drugs'), meta.target || record.cell || record.drug, meta.items || []);
  } else {
    exportPredictionCSV(record.drug, record.cell, record, record.shap || null, record.timestamp);
  }
}
