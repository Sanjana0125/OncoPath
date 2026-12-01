import React, { useState, useMemo, useEffect, useRef } from 'react';
import Select from '../components/OptimizedSelect';
import {
  api,
  appendHistory,
  createClientRequestId,
  exportRankingCSV,
  getAnalysisType,
  responseToIC50,
} from '../utils/api';

export default function RankingView({ drugs, cells, onSelectPrediction, viewedRecord, user, setHistory }) {
  const [selCell,    setSelCell]    = useState(null);
  const [selDrug,    setSelDrug]    = useState(null);
  const [limit,      setLimit]      = useState(10);
  const [mode,       setMode]       = useState('drugs');      // 'drugs' | 'cells'
  const [direction,  setDirection]  = useState('sensitive');  // 'sensitive' | 'resistant'
  const [loading,    setLoading]    = useState(false);
  const [error,      setError]      = useState('');
  const [results,    setResults]    = useState(null);
  const [saved,      setSaved]      = useState(false);
  const [saving,     setSaving]     = useState(false);
  const [viewingSavedAt, setViewingSavedAt] = useState(null);
  const submittingRef = useRef(false);

  // Restore saved drug_ranking or cell_ranking record without recalculating
  useEffect(() => {
    const rec = viewedRecord?.record;
    const aType = getAnalysisType(rec);
    if (!rec || (aType !== 'drug_ranking' && aType !== 'cell_ranking')) return;
    const meta = rec.ranking_meta || {};
    const restoredMode = meta.mode || (aType === 'cell_ranking' ? 'cells' : 'drugs');
    setMode(restoredMode);
    if (restoredMode === 'drugs') {
      const targetId = meta.target || rec.cell;
      const cellObj = cells.find(c => c.id === targetId);
      setSelCell(targetId ? { value: targetId, label: cellObj ? `${cellObj.id} · ${cellObj.tissue}` : targetId } : null);
      setSelDrug(null);
    } else {
      const targetDrug = meta.target || rec.drug;
      setSelDrug(targetDrug ? { value: targetDrug, label: targetDrug } : null);
      setSelCell(null);
    }
    setLimit(meta.limit || meta.items?.length || 10);
    setDirection(meta.direction || 'sensitive');
    setResults(Array.isArray(meta.items) ? meta.items : []);
    setSaved(true);
    setViewingSavedAt(rec.timestamp || Date.now());
    setError('');
  }, [viewedRecord, cells]);

  const selectStyles = {
    control:    b => ({ ...b, background: 'var(--bg)', borderColor: 'var(--line)' }),
    menu:       b => ({ ...b, background: 'var(--panel2)' }),
    option:     (b, s) => ({ ...b, background: s.isFocused ? 'rgba(140,80,255,.2)' : 'transparent', color: 'var(--text)' }),
    singleValue:b => ({ ...b, color: 'var(--text)' }),
    input:      b => ({ ...b, color: 'var(--text)' }),
  };

  const cellOptions = cells.map(c => ({ value: c.id, label: `${c.id} · ${c.tissue}` }));
  const drugOptions = drugs.map(d => ({ value: d, label: d }));

  // Scientifically validated sorting logic:
  // In PathDSP, target response is -log10(IC50).
  // - Drug Ranking (mode === 'drugs'): Sort by standardized Z-score.
  //   Highest positive Z-score = Most Sensitive (relative to drug baseline across GDSC cell lines).
  //   Lowest negative Z-score = Most Resistant.
  // - Cell Line Ranking (mode === 'cells'): Sort by predicted -log10(IC50) response (drug is constant).
  //   Highest response (>= Q75) = Most Sensitive (lowest IC50 concentration).
  //   Lowest response (<= Q25) = Most Resistant (highest IC50 concentration).
  const sortedResults = useMemo(() => {
    if (!results || !Array.isArray(results) || results.length === 0) return [];
    const list = [...results];
    if (mode === 'drugs') {
      const getZ = (r) => r.z_score ?? (r.drug == null ? r.score : null) ?? 0;
      if (direction === 'sensitive') {
        list.sort((a, b) => getZ(b) - getZ(a));
      } else {
        list.sort((a, b) => getZ(a) - getZ(b));
      }
    } else {
      const getResp = (r) => r.ic50 ?? r.mean ?? (r.cell == null ? r.score : null) ?? 0;
      if (direction === 'sensitive') {
        list.sort((a, b) => getResp(b) - getResp(a));
      } else {
        list.sort((a, b) => getResp(a) - getResp(b));
      }
    }
    return list;
  }, [results, direction, mode]);

  // Compute min and max values of the ranking metric across the returned batch for proportional progress bar rendering
  const { minVal, maxVal } = useMemo(() => {
    if (!sortedResults.length) return { minVal: 0, maxVal: 1 };
    if (mode === 'drugs') {
      const zScores = sortedResults.map(r => r.z_score ?? (r.drug == null ? r.score : null) ?? 0);
      return { minVal: Math.min(...zScores), maxVal: Math.max(...zScores) };
    } else {
      const responses = sortedResults.map(r => r.ic50 ?? r.mean ?? (r.cell == null ? r.score : null) ?? 0);
      return { minVal: Math.min(...responses), maxVal: Math.max(...responses) };
    }
  }, [sortedResults, mode]);

  // Harmonized sensitivity badge assignment:
  // Prioritizes backend calibrated sensitivity_label from GDSC reference Q25/Q75 thresholds.
  const getBadgeInfo = (r) => {
    const resp = r.ic50 ?? r.mean ?? (mode === 'cells' ? r.score : null);
    const zVal = r.z_score ?? (mode === 'drugs' ? r.score : null);
    const label = r.sensitivity_label || r.label || (
      (r.thresholds && resp != null)
        ? (resp >= r.thresholds.q75 ? 'Sensitive' : resp <= r.thresholds.q25 ? 'Resistant' : 'Intermediate')
        : (zVal != null ? (zVal >= 1 ? 'Sensitive' : zVal <= -1 ? 'Resistant' : 'Intermediate') : 'Intermediate')
    );
    const badgeClass = label === 'Sensitive' ? 'b-green' : label === 'Resistant' ? 'b-red' : 'b-yellow';
    return { label, badgeClass };
  };

  const buildRankingEntry = (rows, requestId) => {
    const isDrugs = mode === 'drugs';
    const target = isDrugs ? selCell?.value : selDrug?.value;
    const cellInfo = isDrugs ? cells.find(c => c.id === target) : null;
    const first = rows[0] || {};
    const firstResp = first.ic50 ?? first.mean ?? (!isDrugs ? first.score : null) ?? null;
    const firstZ = first.z_score ?? (isDrugs ? first.score : null) ?? null;
    const selectedDrugs = isDrugs ? rows.map(r => r.drug || r.name).filter(Boolean) : (target ? [target] : []);
    const selectedCells = isDrugs ? (target ? [target] : []) : rows.map(r => r.cell || r.name).filter(Boolean);

    return {
      type: 'ranking',
      analysisType: isDrugs ? 'drug_ranking' : 'cell_ranking',
      clientRequestId: requestId || createClientRequestId(),
      drug: !isDrugs ? target : (first.drug || first.name || null),
      cell: isDrugs ? target : (first.cell || first.name || null),
      selectedDrugs,
      selectedCells,
      meta: cellInfo ? { tissue: cellInfo.tissue, model_name: cellInfo.model_name } : null,
      ranking_meta: {
        mode,
        target,
        direction,
        limit,
        items: rows,
      },
      sensitivity_label: getBadgeInfo(first).label,
      mean: firstResp,
      z_score: firstZ,
      timestamp: Date.now(),
    };
  };

  const persistRanking = async (rows, requestId) => {
    if (!rows?.length) return false;
    setSaving(true);
    try {
      const entry = buildRankingEntry(rows, requestId);
      const res = await api.saveHistoryToDb(entry);
      if (setHistory) {
        setHistory(prev => appendHistory(prev, { ...entry, _id: res?.id }));
      }
      setSaved(true);
      return true;
    } catch (err) {
      console.warn('Could not save ranking:', err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleRank = async () => {
    if (loading || submittingRef.current) return;
    if (mode === 'drugs'  && !selCell) return;
    if (mode === 'cells'  && !selDrug) return;
    submittingRef.current = true;
    const requestId = createClientRequestId();
    setLoading(true); setError(''); setResults(null); setSaved(false); setViewingSavedAt(null);
    try {
      const data = mode === 'drugs'
        ? await api.rankDrugs(selCell.value, limit, direction)
        : await api.rankCells(selDrug.value, limit, direction);
      setResults(data);
      if (Array.isArray(data) && data.length > 0) {
        await persistRanking(data, requestId);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleCSV = () => {
    if (!sortedResults.length) return;
    exportRankingCSV(
      mode,
      mode === 'drugs' ? selCell?.value : selDrug?.value,
      direction,
      limit,
      sortedResults,
    );
  };

  const handleSaveRanking = async () => {
    if (!sortedResults.length || saving || saved) return;
    const ok = await persistRanking(sortedResults, createClientRequestId());
    if (!ok) {
      setError('Could not save ranking to MongoDB.');
    }
  };

  const resultsTitle = mode === 'drugs'
    ? (direction === 'sensitive'
        ? `Top-Ranked Drugs by Relative Sensitivity for ${selCell?.value}`
        : `Top-Ranked Drugs by Relative Resistance for ${selCell?.value}`)
    : (direction === 'sensitive'
        ? `Top-Ranked Cell Lines by Predicted Sensitivity for ${selDrug?.value}`
        : `Top-Ranked Cell Lines by Predicted Resistance for ${selDrug?.value}`);

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Drug & Cell Ranking</h2>
          <p>
            {mode === 'drugs'
              ? 'Rank drugs by standardized Z-score relative to each drug\'s GDSC reference baseline. Higher positive Z-scores denote greater relative sensitivity.'
              : 'Rank cancer cell lines by predicted −log₁₀(IC₅₀) response. Higher values denote lower IC₅₀ concentration and greater predicted sensitivity.'}
          </p>
        </div>
        <span className="pill">Click a row to analyze</span>
      </div>

      <div className="stack">
        <div className="panel">
          {/* mode toggle */}
          <div className="btn-group" style={{ marginBottom: 16 }}>
            <button className={`btn ${mode === 'drugs' ? '' : 'alt'}`} onClick={() => { setMode('drugs'); setResults(null); setSaved(false); setViewingSavedAt(null); }}>
              💊 Top-Ranked Drugs for Cell Line
            </button>
            <button className={`btn ${mode === 'cells' ? '' : 'alt'}`} onClick={() => { setMode('cells'); setResults(null); setSaved(false); setViewingSavedAt(null); }}>
              🧬 Top-Ranked Cell Lines for Drug
            </button>
          </div>

          <div className="fields">
            {mode === 'drugs'
              ? <div className="field">
                  <label>Cancer cell line</label>
                  <Select options={cellOptions} value={selCell} onChange={c => { setSelCell(c); setResults(null); setSaved(false); setViewingSavedAt(null); }}
                    placeholder="Search cell line…" isClearable styles={selectStyles} />
                </div>
              : <div className="field">
                  <label>Drug / compound</label>
                  <Select options={drugOptions} value={selDrug} onChange={d => { setSelDrug(d); setResults(null); setSaved(false); setViewingSavedAt(null); }}
                    placeholder="Search drug…" isClearable styles={selectStyles} />
                </div>
            }

            <div className="field">
              <label>Show top</label>
              <select className="ctrl-select" value={limit} onChange={e => { setLimit(Number(e.target.value)); setResults(null); setSaved(false); setViewingSavedAt(null); }}>
                {[5, 10, 20, 50].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>

            <div className="field">
              <label>Ranking Direction</label>
              <select className="ctrl-select" value={direction} onChange={e => { setDirection(e.target.value); setResults(null); setSaved(false); setViewingSavedAt(null); }}>
                <option value="sensitive">
                  {mode === 'drugs'
                    ? 'Relative Sensitivity (Highest Z-Score vs. Drug Baseline)'
                    : 'Predicted Sensitivity (Highest −log₁₀(IC₅₀) / Lowest IC₅₀)'}
                </option>
                <option value="resistant">
                  {mode === 'drugs'
                    ? 'Relative Resistance (Lowest Z-Score vs. Drug Baseline)'
                    : 'Predicted Resistance (Lowest −log₁₀(IC₅₀) / Highest IC₅₀)'}
                </option>
              </select>
            </div>
          </div>

          {error && <p style={{ color: 'var(--red)', margin: '8px 0' }}>⚠ {error}</p>}

          <button className="btn" onClick={handleRank}
            disabled={loading || (mode === 'drugs' ? !selCell : !selDrug)}>
            {loading
              ? '⏳ Computing Rankings…'
              : mode === 'drugs'
                ? `Rank Drugs by Relative ${direction === 'sensitive' ? 'Sensitivity' : 'Resistance'}`
                : `Rank Cell Lines by Predicted ${direction === 'sensitive' ? 'Sensitivity' : 'Resistance'}`}
          </button>
          {viewingSavedAt && (
            <div className="notice" style={{ marginTop: 10, fontSize: 12 }}>
              Viewing saved ranking from {new Date(viewingSavedAt).toLocaleString()}. Displayed without recalculating.
            </div>
          )}
        </div>

        {sortedResults.length > 0 && (
          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
              <h3 style={{ margin: 0 }}>{resultsTitle}</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn alt small" onClick={handleSaveRanking} disabled={saved || saving}>
                  {saving ? '⏳ Saving…' : saved ? '✓ Saved to History' : '💾 Save Ranking'}
                </button>
                <button className="btn alt small" onClick={handleCSV}>⬇ CSV</button>
              </div>
            </div>

            {/* Scientific Explanation Info Box */}
            <div className="notice" style={{ marginBottom: 14, fontSize: 12, lineHeight: 1.55, background: 'rgba(140,80,255,0.08)', borderColor: 'rgba(140,80,255,0.25)' }}>
              {mode === 'drugs' ? (
                <>
                  <b>ℹ Drug Z-Score Standardization vs. Threshold Classification:</b> Standardizes this cell line&apos;s predicted response against each drug&apos;s mean and standard deviation across all GDSC cell lines: <code>Z = (Predicted − μ) / σ</code>.
                  <br />
                  <b>Important Distinction:</b> Rank position (<code>#1, #2, …</code>) indicates <i>relative</i> ordering by Z-score, whereas the badge (<b>Sensitive</b> / <b>Intermediate</b> / <b>Resistant</b>) reflects that drug&apos;s empirical GDSC Q25/Q75 cutoffs. A #1-ranked drug does not automatically fall into the Sensitive category if its response remains between Q25 and Q75.
                </>
              ) : (
                <>
                  <b>ℹ Predicted −log₁₀(IC₅₀) Response vs. Threshold Classification:</b> Higher numerical values indicate lower IC₅₀ concentrations (greater sensitivity). Rank position orders cell lines by predicted response, while badges follow the drug&apos;s empirical GDSC cutoffs: <b>Sensitive</b> (≥ Q75), <b>Intermediate</b> (Q25–Q75), <b>Resistant</b> (≤ Q25).
                </>
              )}
            </div>

            {sortedResults.map((r, i) => {
              const { label, badgeClass } = getBadgeInfo(r);
              const span = Math.max(0.01, maxVal - minVal);
              const itemName = mode === 'drugs' ? (r.drug || r.name) : (r.cell || r.name);
              const zVal = r.z_score ?? (mode === 'drugs' ? r.score : null);
              const respVal = r.ic50 ?? r.mean ?? (mode === 'cells' ? r.score : null);
              const actualVal = r.actual_ic50 ?? r.actual;

              let pct = 50;
              let barTooltip = '';

              if (mode === 'drugs') {
                const z = zVal ?? 0;
                pct = direction === 'sensitive'
                  ? Math.round(15 + 85 * Math.max(0, Math.min(1, (z - minVal) / span)))
                  : Math.round(15 + 85 * Math.max(0, Math.min(1, (maxVal - z) / span)));
                barTooltip = `Relative Sensitivity: Z-score ${z >= 0 ? '+' : ''}${Number(z).toFixed(2)} (${Math.abs(Number(z)).toFixed(2)} SD ${z >= 0 ? 'above' : 'below'} drug mean across GDSC)`;
              } else {
                const val = respVal ?? 0;
                pct = direction === 'sensitive'
                  ? Math.round(15 + 85 * Math.max(0, Math.min(1, (val - minVal) / span)))
                  : Math.round(15 + 85 * Math.max(0, Math.min(1, (maxVal - val) / span)));
                barTooltip = `Predicted Response: ${Number(val).toFixed(3)} −log₁₀(IC₅₀) · Est. IC₅₀: ${responseToIC50(val)}`;
              }

              return (
                <div
                  className="rank"
                  key={i}
                  onClick={() => {
                    if (onSelectPrediction) {
                      if (mode === 'drugs' && selCell) onSelectPrediction(itemName, selCell.value);
                      else if (mode === 'cells' && selDrug) onSelectPrediction(selDrug.value, itemName);
                    }
                  }}
                  title="Click to analyze this prediction in Drug Sensitivity view"
                >
                  <div className="rk">{i + 1}</div>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <b>{itemName}</b>
                    {mode === 'cells' && r.tissue && (
                      <small style={{ display: 'block', color: 'var(--muted)', fontSize: 11 }}>
                        {r.model_name && r.model_name !== itemName ? `${r.model_name} · ` : ''}{r.tissue}
                      </small>
                    )}
                    <div className="track" style={{ marginTop: 6 }} title={barTooltip}>
                      <div
                        className="fill"
                        style={{
                          width: `${pct}%`,
                          background: label === 'Sensitive' ? 'var(--green)' : label === 'Resistant' ? 'var(--red)' : 'var(--yellow)',
                        }}
                      />
                    </div>
                  </div>
                  <div className="ic" style={{ textAlign: 'right', minWidth: 165 }}>
                    {mode === 'drugs' ? (
                      <>
                        <div style={{ fontWeight: 600, fontSize: 13, color: zVal >= 1 ? 'var(--green)' : zVal <= -1 ? 'var(--red)' : 'var(--text)' }}>
                          Z-score: {zVal != null ? (zVal > 0 ? `+${Number(zVal).toFixed(2)}` : Number(zVal).toFixed(2)) : '—'}
                        </div>
                        <small style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                          {respVal != null ? `${Number(respVal).toFixed(3)} −log₁₀(IC₅₀)` : ''}
                          {respVal != null ? ` · ~${responseToIC50(respVal)}` : ''}
                        </small>
                        {r.drug_mean != null && (
                          <small style={{ display: 'block', fontSize: 10.5, color: 'var(--muted)', marginTop: 1 }}>
                            Baseline: μ={Number(r.drug_mean).toFixed(2)}, σ={Number(r.drug_std).toFixed(2)}
                          </small>
                        )}
                      </>
                    ) : (
                      <>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>
                          {respVal != null ? Number(respVal).toFixed(3) : '—'}{' '}
                          <small style={{ fontSize: 10.5, color: 'var(--muted)', fontWeight: 400 }}>−log₁₀(IC₅₀)</small>
                        </div>
                        <small style={{ display: 'block', fontSize: 11, color: 'var(--cyan)', marginTop: 2 }}>
                          Est. IC₅₀: {responseToIC50(respVal)}
                        </small>
                        {actualVal != null && (
                          <small style={{ display: 'block', fontSize: 10.5, color: 'var(--muted)', marginTop: 1 }}>
                            Actual: {Number(actualVal).toFixed(3)} · {responseToIC50(actualVal)}
                          </small>
                        )}
                      </>
                    )}
                  </div>
                  <div className={`badge ${badgeClass}`}>{label}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
