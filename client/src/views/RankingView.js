import React, { useState, useMemo } from 'react';
import Select from '../components/OptimizedSelect';
import { api, appendHistory, downloadCSV, responseToIC50 } from '../utils/api';

export default function RankingView({ drugs, cells, onSelectPrediction, user, setHistory }) {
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
      if (direction === 'sensitive') {
        list.sort((a, b) => (b.z_score ?? 0) - (a.z_score ?? 0));
      } else {
        list.sort((a, b) => (a.z_score ?? 0) - (b.z_score ?? 0));
      }
    } else {
      if (direction === 'sensitive') {
        list.sort((a, b) => (b.ic50 ?? b.mean ?? 0) - (a.ic50 ?? a.mean ?? 0));
      } else {
        list.sort((a, b) => (a.ic50 ?? a.mean ?? 0) - (b.ic50 ?? b.mean ?? 0));
      }
    }
    return list;
  }, [results, direction, mode]);

  // Compute min and max values of the ranking metric across the returned batch for proportional progress bar rendering
  const { minVal, maxVal } = useMemo(() => {
    if (!sortedResults.length) return { minVal: 0, maxVal: 1 };
    if (mode === 'drugs') {
      const zScores = sortedResults.map(r => r.z_score ?? 0);
      return { minVal: Math.min(...zScores), maxVal: Math.max(...zScores) };
    } else {
      const responses = sortedResults.map(r => r.ic50 ?? r.mean ?? 0);
      return { minVal: Math.min(...responses), maxVal: Math.max(...responses) };
    }
  }, [sortedResults, mode]);

  // Harmonized sensitivity badge assignment:
  // Prioritizes backend calibrated sensitivity_label from GDSC reference Q25/Q75 thresholds.
  const getBadgeInfo = (r) => {
    const label = r.sensitivity_label || (
      (r.thresholds && r.ic50 != null)
        ? (r.ic50 >= r.thresholds.q75 ? 'Sensitive' : r.ic50 <= r.thresholds.q25 ? 'Resistant' : 'Intermediate')
        : (r.z_score != null ? (r.z_score >= 1 ? 'Sensitive' : r.z_score <= -1 ? 'Resistant' : 'Intermediate') : 'Intermediate')
    );
    const badgeClass = label === 'Sensitive' ? 'b-green' : label === 'Resistant' ? 'b-red' : 'b-yellow';
    return { label, badgeClass };
  };

  const handleRank = async () => {
    if (loading) return;
    if (mode === 'drugs'  && !selCell) return;
    if (mode === 'cells'  && !selDrug) return;
    setLoading(true); setError(''); setResults(null); setSaved(false);
    try {
      const data = mode === 'drugs'
        ? await api.rankDrugs(selCell.value, limit, direction)
        : await api.rankCells(selDrug.value, limit, direction);
      setResults(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleCSV = () => {
    if (!sortedResults.length) return;
    if (mode === 'drugs') {
      downloadCSV(
        `OncoPath_Top${limit}_Drugs_${selCell?.value}_${direction}.csv`,
        ['Rank', 'Drug', 'Z-score (vs Drug Baseline)', 'Predicted -log10(IC50)', 'Est. IC50', 'Drug Mean', 'Drug Std', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification (Q25/Q75)'],
        sortedResults.map((r, i) => [
          i + 1,
          r.drug,
          r.z_score != null ? r.z_score.toFixed(2) : 'N/A',
          r.ic50?.toFixed(4),
          responseToIC50(r.ic50),
          r.drug_mean?.toFixed(4) ?? 'N/A',
          r.drug_std?.toFixed(4) ?? 'N/A',
          r.actual_ic50?.toFixed(4) ?? 'N/A',
          getBadgeInfo(r).label,
        ]),
      );
    } else {
      downloadCSV(
        `OncoPath_Top${limit}_Cells_${selDrug?.value}_${direction}.csv`,
        ['Rank', 'Cell Line', 'Tissue', 'Predicted -log10(IC50)', 'Est. IC50', 'Actual GDSC -log10(IC50)', 'Sensitivity Classification (Q25/Q75)', 'Q25 Threshold', 'Q75 Threshold'],
        sortedResults.map((r, i) => [
          i + 1,
          r.cell,
          r.tissue,
          r.ic50?.toFixed(4),
          responseToIC50(r.ic50),
          r.actual_ic50?.toFixed(4) ?? 'N/A',
          getBadgeInfo(r).label,
          r.thresholds?.q25?.toFixed(4) ?? 'N/A',
          r.thresholds?.q75?.toFixed(4) ?? 'N/A',
        ]),
      );
    }
  };

  const handleSaveRanking = async () => {
    if (!sortedResults.length || saving || saved) return;
    setSaving(true);
    try {
      const entry = {
        type: 'ranking',
        ranking_meta: {
          mode,
          target: mode === 'drugs' ? selCell?.value : selDrug?.value,
          direction,
          limit,
          items: sortedResults.slice(0, 10).map(r => ({
            name: mode === 'drugs' ? r.drug : r.cell,
            score: mode === 'drugs' ? r.z_score : r.ic50,
            label: getBadgeInfo(r).label,
            actual: r.actual_ic50,
          })),
        },
        drug: mode === 'cells' ? selDrug?.value : sortedResults[0]?.drug,
        cell: mode === 'drugs' ? selCell?.value : sortedResults[0]?.cell,
        sensitivity_label: getBadgeInfo(sortedResults[0]).label,
        mean: sortedResults[0]?.ic50 ?? sortedResults[0]?.z_score,
        timestamp: Date.now(),
      };
      const res = await api.saveHistoryToDb(entry);
      if (setHistory) {
        setHistory(prev => appendHistory(prev, { ...entry, _id: res?.id }));
      }
      setSaved(true);
    } catch (err) {
      setError(`Could not save ranking: ${err.message}`);
    } finally {
      setSaving(false);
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
            <button className={`btn ${mode === 'drugs' ? '' : 'alt'}`} onClick={() => { setMode('drugs'); setResults(null); setSaved(false); }}>
              💊 Top-Ranked Drugs for Cell Line
            </button>
            <button className={`btn ${mode === 'cells' ? '' : 'alt'}`} onClick={() => { setMode('cells'); setResults(null); setSaved(false); }}>
              🧬 Top-Ranked Cell Lines for Drug
            </button>
          </div>

          <div className="fields">
            {mode === 'drugs'
              ? <div className="field">
                  <label>Cancer cell line</label>
                  <Select options={cellOptions} value={selCell} onChange={c => { setSelCell(c); setResults(null); setSaved(false); }}
                    placeholder="Search cell line…" isClearable styles={selectStyles} />
                </div>
              : <div className="field">
                  <label>Drug / compound</label>
                  <Select options={drugOptions} value={selDrug} onChange={d => { setSelDrug(d); setResults(null); setSaved(false); }}
                    placeholder="Search drug…" isClearable styles={selectStyles} />
                </div>
            }

            <div className="field">
              <label>Show top</label>
              <select className="ctrl-select" value={limit} onChange={e => { setLimit(Number(e.target.value)); setResults(null); setSaved(false); }}>
                {[5, 10, 20, 50].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>

            <div className="field">
              <label>Ranking Direction</label>
              <select className="ctrl-select" value={direction} onChange={e => { setDirection(e.target.value); setResults(null); setSaved(false); }}>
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

              let pct = 50;
              let barTooltip = '';

              if (mode === 'drugs') {
                const z = r.z_score ?? 0;
                pct = direction === 'sensitive'
                  ? Math.round(15 + 85 * Math.max(0, Math.min(1, (z - minVal) / span)))
                  : Math.round(15 + 85 * Math.max(0, Math.min(1, (maxVal - z) / span)));
                barTooltip = `Relative Sensitivity: Z-score ${z >= 0 ? '+' : ''}${z.toFixed(2)} (${Math.abs(z).toFixed(2)} SD ${z >= 0 ? 'above' : 'below'} drug mean across GDSC)`;
              } else {
                const val = r.ic50 ?? 0;
                pct = direction === 'sensitive'
                  ? Math.round(15 + 85 * Math.max(0, Math.min(1, (val - minVal) / span)))
                  : Math.round(15 + 85 * Math.max(0, Math.min(1, (maxVal - val) / span)));
                barTooltip = `Predicted Response: ${val.toFixed(3)} −log₁₀(IC₅₀) · Est. IC₅₀: ${responseToIC50(val)}`;
              }

              return (
                <div
                  className="rank"
                  key={i}
                  onClick={() => {
                    if (onSelectPrediction) {
                      if (mode === 'drugs' && selCell) onSelectPrediction(r.drug, selCell.value);
                      else if (mode === 'cells' && selDrug) onSelectPrediction(selDrug.value, r.cell);
                    }
                  }}
                  title="Click to analyze this prediction in Drug Sensitivity view"
                >
                  <div className="rk">{i + 1}</div>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <b>{mode === 'drugs' ? r.drug : r.cell}</b>
                    {mode === 'cells' && r.tissue && (
                      <small style={{ display: 'block', color: 'var(--muted)', fontSize: 11 }}>
                        {r.model_name && r.model_name !== r.cell ? `${r.model_name} · ` : ''}{r.tissue}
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
                        <div style={{ fontWeight: 600, fontSize: 13, color: r.z_score >= 1 ? 'var(--green)' : r.z_score <= -1 ? 'var(--red)' : 'var(--text)' }}>
                          Z-score: {r.z_score != null ? (r.z_score > 0 ? `+${r.z_score.toFixed(2)}` : r.z_score.toFixed(2)) : '—'}
                        </div>
                        <small style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                          {r.ic50 != null ? `${r.ic50.toFixed(3)} −log₁₀(IC₅₀)` : ''}
                          {r.ic50 != null ? ` · ~${responseToIC50(r.ic50)}` : ''}
                        </small>
                        {r.drug_mean != null && (
                          <small style={{ display: 'block', fontSize: 10.5, color: 'var(--muted)', marginTop: 1 }}>
                            Baseline: μ={r.drug_mean.toFixed(2)}, σ={r.drug_std?.toFixed(2)}
                          </small>
                        )}
                      </>
                    ) : (
                      <>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>
                          {r.ic50 != null ? r.ic50.toFixed(3) : '—'}{' '}
                          <small style={{ fontSize: 10.5, color: 'var(--muted)', fontWeight: 400 }}>−log₁₀(IC₅₀)</small>
                        </div>
                        <small style={{ display: 'block', fontSize: 11, color: 'var(--cyan)', marginTop: 2 }}>
                          Est. IC₅₀: {responseToIC50(r.ic50)}
                        </small>
                        {r.actual_ic50 != null && (
                          <small style={{ display: 'block', fontSize: 10.5, color: 'var(--muted)', marginTop: 1 }}>
                            Actual: {r.actual_ic50.toFixed(3)} · {responseToIC50(r.actual_ic50)}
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
