/**
 * client/src/utils/api.js
 * OncoPath precision oncology client API & data utilities
 */

const BASE = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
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
