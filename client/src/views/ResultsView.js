import React, { useState, useMemo } from 'react';
import {
  zoneOf,
  downloadCSV,
  clearHistory,
  getUncertaintyInfo,
  formatMicroMolar,
  getAnalysisType,
  getAnalysisTypeLabel,
  exportHistoryRecordCSV,
  api,
} from '../utils/api';

export default function ResultsView({ history, setHistory, user, onNavigate, onSelectPrediction, onViewSavedResult }) {
  const [mainFilter, setMainFilter] = useState('all'); // 'all' | 'predictions' | 'rankings' | 'comparisons'
  const [rankingSubFilter, setRankingSubFilter] = useState('all'); // 'all' | 'drug_ranking' | 'cell_ranking'
  const [comparisonSubFilter, setComparisonSubFilter] = useState('all'); // 'all' | 'drug_comparison' | 'cell_comparison'
  const [deletingId, setDeletingId] = useState(null);

  const userRuns = useMemo(() => {
    return (history || [])
      .filter(r => !r.demo)
      .slice()
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }, [history]);

  const predictionRuns = useMemo(
    () => userRuns.filter(r => getAnalysisType(r) === 'prediction'),
    [userRuns]
  );
  const rankingRuns = useMemo(
    () => userRuns.filter(r => {
      const t = getAnalysisType(r);
      return t === 'drug_ranking' || t === 'cell_ranking';
    }),
    [userRuns]
  );
  const comparisonRuns = useMemo(
    () => userRuns.filter(r => {
      const t = getAnalysisType(r);
      return t === 'drug_comparison' || t === 'cell_comparison';
    }),
    [userRuns]
  );

  const filteredRuns = useMemo(() => {
    if (mainFilter === 'predictions') return predictionRuns;
    if (mainFilter === 'rankings') {
      return rankingSubFilter === 'all'
        ? rankingRuns
        : rankingRuns.filter(r => getAnalysisType(r) === rankingSubFilter);
    }
    if (mainFilter === 'comparisons') {
      return comparisonSubFilter === 'all'
        ? comparisonRuns
        : comparisonRuns.filter(r => getAnalysisType(r) === comparisonSubFilter);
    }
    return userRuns;
  }, [mainFilter, rankingSubFilter, comparisonSubFilter, userRuns, predictionRuns, rankingRuns, comparisonRuns]);

  const lastRun = userRuns[0];
  const singleRuns = useMemo(
    () => predictionRuns.filter(r => r.drug && r.mean != null),
    [predictionRuns]
  );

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

  const getRecordSummary = (r) => {
    const aType = getAnalysisType(r);
    if (aType === 'drug_ranking') {
      const target = r.ranking_meta?.target || r.cell || '—';
      const count = r.ranking_meta?.items?.length || r.ranking_meta?.limit || 0;
      const top = r.ranking_meta?.items?.[0];
      const topName = top?.drug || top?.name || r.drug || '—';
      const dir = r.ranking_meta?.direction === 'resistant' ? 'Resistant' : 'Sensitive';
      return {
        primary: target,
        secondary: `Top ${count} drugs (${dir}) · #1: ${topName}`,
        scoreLabel: top?.z_score != null ? `Z = ${top.z_score >= 0 ? '+' : ''}${Number(top.z_score).toFixed(2)}` : (r.mean != null ? r.mean.toFixed(3) : '—'),
      };
    }
    if (aType === 'cell_ranking') {
      const target = r.ranking_meta?.target || r.drug || '—';
      const count = r.ranking_meta?.items?.length || r.ranking_meta?.limit || 0;
      const top = r.ranking_meta?.items?.[0];
      const topName = top?.cell || top?.name || r.cell || '—';
      const dir = r.ranking_meta?.direction === 'resistant' ? 'Resistant' : 'Sensitive';
      return {
        primary: target,
        secondary: `Top ${count} cell lines (${dir}) · #1: ${topName}`,
        scoreLabel: r.mean != null ? `${r.mean.toFixed(3)} −log₁₀(IC₅₀)` : '—',
      };
    }
    if (aType === 'drug_comparison') {
      const target = r.comparison_meta?.target || r.cell || '—';
      const count = r.comparison_meta?.items?.length || r.comparison_meta?.totalCount || r.selectedDrugs?.length || 0;
      const names = (r.comparison_meta?.selectedItems || r.selectedDrugs || []).slice(0, 3).join(', ');
      return {
        primary: target,
        secondary: `${count} drugs compared${names ? ` (${names}${count > 3 ? ', …' : ''})` : ''}`,
        scoreLabel: r.mean != null ? `Top: ${r.mean.toFixed(3)}` : `${count} items`,
      };
    }
    if (aType === 'cell_comparison') {
      const target = r.comparison_meta?.target || r.drug || '—';
      const count = r.comparison_meta?.items?.length || r.comparison_meta?.totalCount || r.selectedCells?.length || 0;
      const names = (r.comparison_meta?.selectedItems || r.selectedCells || []).slice(0, 3).join(', ');
      return {
        primary: target,
        secondary: `${count} cell lines compared${names ? ` (${names}${count > 3 ? ', …' : ''})` : ''}`,
        scoreLabel: r.mean != null ? `Top: ${r.mean.toFixed(3)}` : `${count} items`,
      };
    }
    return {
      primary: r.drug || '—',
      secondary: `${r.cell || '—'}${r.meta?.tissue ? ` · ${r.meta.tissue}` : ''}`,
      scoreLabel: r.mean != null ? r.mean.toFixed(3) : '—',
    };
  };

  const handleCSV = () => {
    if (!filteredRuns.length) return;
    downloadCSV(
      `OncoPath_History_${user?.name ? user.name.replace(/\s+/g, '_') : 'User'}.csv`,
      ['Timestamp', 'Analysis Type', 'Target / Drug', 'Selection / Cell Line', 'Details', 'Primary Score / -log10(IC50)', 'Est. IC50 (uM)', 'Approx. 95% Uncertainty Interval', 'Sensitivity Classification', 'MC Prediction Stability'],
      filteredRuns.map(r => {
        const aType = getAnalysisType(r);
        const summary = getRecordSummary(r);
        const isPred = aType === 'prediction';
        return [
          new Date(r.timestamp).toISOString(),
          getAnalysisTypeLabel(aType),
          summary.primary,
          isPred ? (r.cell || '') : (r.selectedDrugs?.join('; ') || r.selectedCells?.join('; ') || ''),
          summary.secondary,
          r.mean != null ? r.mean.toFixed(4) : summary.scoreLabel,
          isPred && r.mean != null ? formatMicroMolar(r.mean) : (r.estimated_ic50_um != null ? r.estimated_ic50_um.toFixed(4) : 'N/A'),
          r.lower_ci != null ? `[${r.lower_ci.toFixed(2)},${r.upper_ci?.toFixed(2)}]` : 'N/A',
          r.sensitivity_label || '',
          r.std != null || r.uncertainty_level ? getUncertaintyInfo(r).label : 'N/A',
        ];
      }),
    );
  };

  const handleViewRecord = (r) => {
    if (onViewSavedResult) {
      onViewSavedResult(r);
    } else if (r.drug && r.cell && onSelectPrediction) {
      onSelectPrediction(r.drug, r.cell);
    }
  };

  const handleDeleteItem = async (e, id) => {
    e.stopPropagation();
    if (!id) return;
    if (!window.confirm('Are you sure you want to delete this saved history record? This action cannot be undone.')) return;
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
    if (!window.confirm('Are you sure you want to clear your entire history? This action cannot be undone.')) return;
    clearHistory(user?.id);
    setHistory([]);
  };

  const latestUnc = lastRun && getAnalysisType(lastRun) === 'prediction' ? getUncertaintyInfo(lastRun) : null;
  const lastRunType = lastRun ? getAnalysisType(lastRun) : 'prediction';
  const lastRunSummary = lastRun ? getRecordSummary(lastRun) : null;

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Personalized Prediction History</h2>
          <p>
            {user?.name ? `Research logs and saved analyses for ${user.name}` : 'Summary of your OncoPath saved predictions, rankings, and comparisons.'}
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
            <small>Single Predictions</small>
            <strong>{predictionRuns.length}</strong>
          </div>
          <div className="metric">
            <small>Rankings &amp; Comparisons</small>
            <strong>{rankingRuns.length + comparisonRuns.length}</strong>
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
              <small>Latest Analysis</small>
              <strong style={{ color: 'var(--cyan)', fontSize: 15 }}>
                {lastRun ? getAnalysisTypeLabel(lastRunType) : '—'}
              </strong>
              <small style={{ color: 'var(--muted)' }}>
                {lastRunSummary ? `${lastRunSummary.primary} · ${lastRunSummary.scoreLabel}` : '—'}
              </small>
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
              <h3 style={{ margin: 0 }}>Saved Analyses</h3>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  className={`pill ${mainFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setMainFilter('all')}
                >
                  All Results ({userRuns.length})
                </button>
                <button
                  className={`pill ${mainFilter === 'predictions' ? 'active' : ''}`}
                  onClick={() => setMainFilter('predictions')}
                >
                  Predictions ({predictionRuns.length})
                </button>
                <button
                  className={`pill ${mainFilter === 'rankings' ? 'active' : ''}`}
                  onClick={() => setMainFilter('rankings')}
                >
                  Rankings ({rankingRuns.length})
                </button>
                {mainFilter === 'rankings' && (
                  <select
                    aria-label="Ranking subfilter"
                    className="ctrl-select"
                    value={rankingSubFilter}
                    onChange={(e) => setRankingSubFilter(e.target.value)}
                    style={{ width: 'auto', minWidth: 165, padding: '5px 10px', fontSize: 12 }}
                  >
                    <option value="all">All Rankings</option>
                    <option value="drug_ranking">Drug Ranking</option>
                    <option value="cell_ranking">Cell Line Ranking</option>
                  </select>
                )}
                <button
                  className={`pill ${mainFilter === 'comparisons' ? 'active' : ''}`}
                  onClick={() => setMainFilter('comparisons')}
                >
                  Comparisons ({comparisonRuns.length})
                </button>
                {mainFilter === 'comparisons' && (
                  <select
                    aria-label="Comparison subfilter"
                    className="ctrl-select"
                    value={comparisonSubFilter}
                    onChange={(e) => setComparisonSubFilter(e.target.value)}
                    style={{ width: 'auto', minWidth: 175, padding: '5px 10px', fontSize: 12 }}
                  >
                    <option value="all">All Comparisons</option>
                    <option value="drug_comparison">Compare Drugs</option>
                    <option value="cell_comparison">Compare Cell Lines</option>
                  </select>
                )}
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
              No saved analyses match this filter.{' '}
              <span style={{ color: 'var(--cyan)', cursor: 'pointer' }} onClick={() => onNavigate(mainFilter === 'rankings' ? 'ranking' : mainFilter === 'comparisons' ? 'compare' : 'prediction')}>
                Run a new analysis →
              </span>
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11 }}>
                    {['Timestamp', 'Type', 'Target / Compound', 'Details', 'Key Score', 'Approx. 95% Uncertainty', 'Sensitivity', 'MC Prediction Stability', 'Actions'].map(h => (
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
                    const aType = getAnalysisType(r);
                    const summary = getRecordSummary(r);
                    const z = r.sensitivity_label;
                    const unc = (r.std != null || r.uncertainty_level || r.uncertainty_label) ? getUncertaintyInfo(r) : null;
                    return (
                      <tr
                        key={r._id || i}
                        style={{ borderBottom: '1px solid var(--line)', cursor: 'pointer' }}
                        onClick={() => handleViewRecord(r)}
                        title="Click to view complete saved results"
                      >
                        <td style={{ padding: '8px 8px', color: 'var(--muted)', fontSize: 11, whiteSpace: 'nowrap' }}>
                          {new Date(r.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td style={{ padding: '8px 8px', whiteSpace: 'nowrap' }}>
                          <span className="pill" style={{ fontSize: 10, padding: '3px 8px', cursor: 'default' }}>
                            {getAnalysisTypeLabel(aType)}
                          </span>
                        </td>
                        <td style={{ padding: '8px 8px', fontWeight: 700 }}>
                          {summary.primary}
                        </td>
                        <td style={{ padding: '8px 8px', color: 'var(--muted)', fontSize: 11 }}>
                          {summary.secondary}
                        </td>
                        <td style={{ padding: '8px 8px', fontVariantNumeric: 'tabular-nums', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {summary.scoreLabel}
                        </td>
                        <td style={{ padding: '8px 8px', color: 'var(--muted)', fontSize: 11, whiteSpace: 'nowrap' }}>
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
                            <button
                              className="btn alt small"
                              style={{ padding: '3px 8px', fontSize: 10 }}
                              onClick={() => handleViewRecord(r)}
                              title="View saved results without recalculating"
                            >
                              View Results
                            </button>
                            <button
                              className="btn alt small"
                              style={{ padding: '3px 8px', fontSize: 10 }}
                              onClick={() => exportHistoryRecordCSV(r)}
                              title="Download saved report (CSV)"
                            >
                              Download
                            </button>
                            {r._id && (
                              <button
                                className="btn alt small"
                                style={{ padding: '3px 8px', fontSize: 10, color: 'var(--red)', borderColor: 'rgba(255, 93, 115, 0.3)' }}
                                onClick={(e) => handleDeleteItem(e, r._id)}
                                disabled={deletingId === r._id}
                                title="Delete this saved record"
                              >
                                {deletingId === r._id ? '…' : 'Delete'}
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
