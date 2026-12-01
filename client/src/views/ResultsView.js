import React, { useState } from 'react';
import { zoneOf, downloadCSV, clearHistory, getUncertaintyInfo, formatMicroMolar, api } from '../utils/api';

export default function ResultsView({ history, setHistory, user, onNavigate, onSelectPrediction }) {
  const [filterType, setFilterType] = useState('all'); // 'all' | 'single' | 'ranking'
  const [deletingId, setDeletingId] = useState(null);

  const userRuns = (history || []).filter(r => !r.demo);
  const filteredRuns = userRuns.filter(r => {
    if (filterType === 'all') return true;
    if (filterType === 'ranking') return r.type === 'ranking';
    return r.type !== 'ranking';
  });

  const lastRun = userRuns[0];
  const singleRuns = userRuns.filter(r => r.type !== 'ranking' && r.drug && r.mean != null);

  // Compare different drugs scientifically using drug-specific Z-score (or threshold margin if Z-score unavailable)
  const getNormalizedSensitivityScore = (r) => {
    if (r.z_score != null && !isNaN(r.z_score)) return r.z_score;
    if (r.thresholds?.q75 != null && r.mean != null) return r.mean - r.thresholds.q75;
    return r.mean ?? -99;
  };
  const getNormalizedResistanceScore = (r) => {
    if (r.z_score != null && !isNaN(r.z_score)) return r.z_score;
    if (r.thresholds?.q25 != null && r.mean != null) return r.mean - r.thresholds.q25;
    return r.mean ?? 99;
  };

  // Display Sensitive / Resistant findings ONLY when appropriately classified records exist.
  // Never display Intermediate predictions as Sensitive or Resistant findings.
  const sensitiveRuns = singleRuns
    .filter(r => r.sensitivity_label === 'Sensitive')
    .sort((a, b) => getNormalizedSensitivityScore(b) - getNormalizedSensitivityScore(a));
  const resistantRuns = singleRuns
    .filter(r => r.sensitivity_label === 'Resistant')
    .sort((a, b) => getNormalizedResistanceScore(a) - getNormalizedResistanceScore(b));

  const topSens = sensitiveRuns[0] || null;
  const topRes = resistantRuns[0] || null;

  const avgIC50 = singleRuns.length
    ? (singleRuns.reduce((s, r) => s + (r.mean ?? 0), 0) / singleRuns.length).toFixed(3)
    : '—';

  const handleCSV = () => {
    if (!filteredRuns.length) return;
    downloadCSV(
      `OncoPath_History_${user?.name ? user.name.replace(/\s+/g, '_') : 'User'}.csv`,
      ['Timestamp', 'Type', 'Drug / Target', 'Cell / Model', 'Tissue', 'Predicted -log10(IC50)', 'Est. IC50 (uM)', 'Approx. 95% Uncertainty Interval', 'Sensitivity Classification', 'MC Prediction Stability'],
      filteredRuns.map(r => [
        new Date(r.timestamp).toISOString(),
        r.type === 'ranking' ? 'Ranking Batch' : 'Single Prediction',
        r.drug || r.ranking_meta?.target || '',
        r.cell || (r.ranking_meta?.mode === 'drugs' ? r.ranking_meta.target : ''),
        r.meta?.tissue ?? '',
        r.mean != null ? r.mean.toFixed(4) : '',
        r.mean != null ? formatMicroMolar(r.mean) : (r.estimated_ic50_um != null ? r.estimated_ic50_um.toFixed(4) : ''),
        r.lower_ci != null ? `[${r.lower_ci.toFixed(2)},${r.upper_ci?.toFixed(2)}]` : 'N/A',
        r.sensitivity_label || '',
        r.type === 'ranking' ? 'N/A' : getUncertaintyInfo(r).label,
      ]),
    );
  };

  const handleDeleteItem = async (e, id) => {
    e.stopPropagation();
    if (!id) return;
    setDeletingId(id);
    try {
      await api.deleteHistoryItem(id);
      setHistory(prev => prev.filter(r => r._id !== id));
    } catch (err) {
      console.warn('Failed to delete history item:', err.message);
    } finally {
      setDeletingId(null);
    }
  };

  const handleClearAll = () => {
    if (!window.confirm('Are you sure you want to clear your prediction history? This action cannot be undone.')) return;
    clearHistory(user?.id);
    setHistory([]);
  };

  const latestUnc = lastRun && lastRun.type !== 'ranking' ? getUncertaintyInfo(lastRun) : null;

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Personalized Prediction History</h2>
          <p>
            {user?.name ? `Research logs and drug sensitivity prediction records for ${user.name}` : 'Summary of your OncoPath prediction history and drug sensitivity prediction analytics.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn" onClick={() => onNavigate('prediction')}>+ New Analysis</button>
        </div>
      </div>

      <div className="stack">
        {/* Summary Metrics */}
        <div className="metrics">
          <div className="metric">
            <small>Total Saved Records</small>
            <strong>{userRuns.length}</strong>
          </div>
          <div className="metric">
            <small>Unique Drugs Tested</small>
            <strong>{new Set(userRuns.filter(r => r.drug).map(r => r.drug)).size}</strong>
          </div>
          <div className="metric">
            <small>Unique Cell Lines</small>
            <strong>{new Set(userRuns.filter(r => r.cell).map(r => r.cell)).size}</strong>
          </div>
          <div className="metric">
            <small>Mean −log₁₀(IC₅₀)</small>
            <strong>{avgIC50}</strong>
          </div>
        </div>

        {/* Highlights */}
        {userRuns.length > 0 && (
          <div className="metrics">
            <div className="metric">
              <small>Most Sensitive Finding</small>
              {topSens ? (
                <>
                  <strong style={{ fontSize: 14, color: 'var(--green)' }}>{topSens.drug}</strong>
                  <small style={{ color: 'var(--muted)' }}>
                    {topSens.cell} · {topSens.mean?.toFixed(3)} −log₁₀(IC₅₀)
                    {topSens.z_score != null ? ` (Z = ${topSens.z_score >= 0 ? '+' : ''}${topSens.z_score.toFixed(2)})` : ''}
                  </small>
                </>
              ) : (
                <>
                  <strong style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>
                    No sensitive predictions yet
                  </strong>
                  <small style={{ color: 'var(--muted)', fontSize: 11 }}>
                    Requires at least 1 Sensitive (≥ Q75) prediction
                  </small>
                </>
              )}
            </div>
            <div className="metric">
              <small>Most Resistant Finding</small>
              {topRes ? (
                <>
                  <strong style={{ fontSize: 14, color: 'var(--red)' }}>{topRes.drug}</strong>
                  <small style={{ color: 'var(--muted)' }}>
                    {topRes.cell} · {topRes.mean?.toFixed(3)} −log₁₀(IC₅₀)
                    {topRes.z_score != null ? ` (Z = ${topRes.z_score >= 0 ? '+' : ''}${topRes.z_score.toFixed(2)})` : ''}
                  </small>
                </>
              ) : (
                <>
                  <strong style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>
                    No resistant predictions yet
                  </strong>
                  <small style={{ color: 'var(--muted)', fontSize: 11 }}>
                    Requires at least 1 Resistant (≤ Q25) prediction
                  </small>
                </>
              )}
            </div>
            <div className="metric">
              <small>Latest Prediction</small>
              <strong style={{ color: 'var(--cyan)' }}>{lastRun ? (lastRun.mean != null ? lastRun.mean.toFixed(3) : lastRun.drug) : '—'}</strong>
              <small style={{ color: 'var(--muted)' }}>{lastRun?.cell || 'Ranking result'}</small>
            </div>
            <div className="metric">
              <small>Latest Classification</small>
              <strong style={{ color: zoneOf(lastRun?.sensitivity_label) }}>
                {lastRun?.sensitivity_label ?? '—'}
              </strong>
              <small style={{ color: 'var(--muted)' }}>
                {latestUnc && latestUnc.level !== 'unknown' ? latestUnc.label : ''}
              </small>
            </div>
          </div>
        )}

        {/* History Table Panel */}
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>Prediction Records</h3>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  className={`pill ${filterType === 'all' ? 'active' : ''}`}
                  onClick={() => setFilterType('all')}
                >
                  All ({userRuns.length})
                </button>
                <button
                  className={`pill ${filterType === 'single' ? 'active' : ''}`}
                  onClick={() => setFilterType('single')}
                >
                  Single ({singleRuns.length})
                </button>
                <button
                  className={`pill ${filterType === 'ranking' ? 'active' : ''}`}
                  onClick={() => setFilterType('ranking')}
                >
                  Rankings ({userRuns.length - singleRuns.length})
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn alt small" onClick={handleCSV} disabled={!filteredRuns.length}>
                ⬇ Export CSV
              </button>
              <button className="btn alt small" onClick={handleClearAll} disabled={!userRuns.length}>
                Clear History
              </button>
            </div>
          </div>

          {filteredRuns.length === 0 ? (
            <p className="hint">
              No prediction records match this filter.{' '}
              <span style={{ color: 'var(--cyan)', cursor: 'pointer' }} onClick={() => onNavigate('prediction')}>
                Run a new sensitivity analysis →
              </span>
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11 }}>
                    {['Timestamp', 'Type', 'Drug / Target', 'Cell Line / Model', 'Tissue', 'Predicted −log₁₀(IC₅₀)', 'Approx. 95% Uncertainty', 'Sensitivity', 'MC Prediction Stability', 'Actions'].map(h => (
                      <th
                        key={h}
                        title={h === 'MC Prediction Stability' ? 'Consistency of repeated 30-pass Monte Carlo Dropout stochastic predictions (Stable: σ < 0.150, Moderately Stable: 0.150–0.205, Variable: σ ≥ 0.205).' : undefined}
                        style={{ textAlign: 'left', padding: '8px 8px', whiteSpace: 'nowrap' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredRuns.map((r, i) => {
                    const z = r.sensitivity_label;
                    const isRanking = r.type === 'ranking';
                    const unc = !isRanking ? getUncertaintyInfo(r) : null;
                    return (
                      <tr
                        key={r._id || i}
                        style={{ borderBottom: '1px solid var(--line)', cursor: onSelectPrediction && r.drug && r.cell ? 'pointer' : 'default' }}
                        onClick={() => {
                          if (r.drug && r.cell && onSelectPrediction) {
                            onSelectPrediction(r.drug, r.cell);
                          }
                        }}
                        title={r.drug && r.cell ? 'Click to inspect / revisit in Prediction view' : ''}
                      >
                        <td style={{ padding: '8px 8px', color: 'var(--muted)', fontSize: 11, whiteSpace: 'nowrap' }}>
                          {new Date(r.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td style={{ padding: '8px 8px' }}>
                          <span className="pill" style={{ fontSize: 10, padding: '3px 8px', cursor: 'default' }}>
                            {isRanking ? '🏆 Ranking' : '💊 Single'}
                          </span>
                        </td>
                        <td style={{ padding: '8px 8px', fontWeight: 700 }}>
                          {r.drug || r.ranking_meta?.target || '—'}
                        </td>
                        <td style={{ padding: '8px 8px', color: 'var(--muted)' }}>
                          {r.cell || (r.ranking_meta?.mode === 'drugs' ? r.ranking_meta.target : '—')}
                        </td>
                        <td style={{ padding: '8px 8px', fontSize: 11 }}>
                          {r.meta?.tissue || (isRanking ? `${r.ranking_meta?.limit || 10} candidates` : '—')}
                        </td>
                        <td style={{ padding: '8px 8px', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {r.mean != null ? r.mean.toFixed(3) : '—'}
                        </td>
                        <td style={{ padding: '8px 8px', color: 'var(--muted)', fontSize: 11 }}>
                          {r.lower_ci != null && r.upper_ci != null ? `[${r.lower_ci.toFixed(2)}, ${r.upper_ci.toFixed(2)}]` : '—'}
                        </td>
                        <td style={{ padding: '8px 8px' }}>
                          {z ? (
                            <span className={`badge ${z === 'Sensitive' ? 'b-green' : z === 'Resistant' ? 'b-red' : 'b-yellow'}`}>{z}</span>
                          ) : '—'}
                        </td>
                        <td style={{ padding: '8px 8px' }}>
                          {unc && unc.level !== 'unknown' ? (
                            <span className={`badge ${unc.badgeClass}`}>{unc.label}</span>
                          ) : '—'}
                        </td>
                        <td style={{ padding: '8px 8px', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {r.drug && r.cell && (
                              <button
                                className="btn alt small"
                                style={{ padding: '3px 8px', fontSize: 10 }}
                                onClick={() => onSelectPrediction(r.drug, r.cell)}
                                title="Revisit prediction analysis"
                              >
                                Revisit ↗
                              </button>
                            )}
                            {r._id && (
                              <button
                                className="btn alt small"
                                style={{ padding: '3px 6px', fontSize: 10, color: 'var(--red)', borderColor: 'rgba(255, 93, 115, 0.3)' }}
                                onClick={(e) => handleDeleteItem(e, r._id)}
                                disabled={deletingId === r._id}
                                title="Delete this record"
                              >
                                {deletingId === r._id ? '…' : '🗑'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
