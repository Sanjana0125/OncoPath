import React, { useState, useEffect, useRef } from 'react';
import Select from '../components/OptimizedSelect';
import {
  api,
  appendHistory,
  checkThresholdOverlap,
  getUncertaintyInfo,
  responseToIC50,
} from '../utils/api';
import SemiCircularGauge from '../components/SemiCircularGauge';
import ShapChart from '../components/ShapChart';
import html2pdf from 'html2pdf.js';

export default function PredictionView({ drugs, cells, history, setHistory, initialSelection, user }) {
  const [selDrug, setSelDrug] = useState(null);
  const [selCell, setSelCell] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [shap, setShap] = useState(null);
  const [validDrugs, setValidDrugs] = useState(null);
  const [validCells, setValidCells] = useState(null);
  const submittingRef = useRef(false);

  // Auto-select initial pair if passed from other views (without auto-running prediction)
  useEffect(() => {
    if (initialSelection?.drug && initialSelection?.cell) {
      setSelDrug({ value: initialSelection.drug, label: initialSelection.drug });
      const cellObj = cells.find(c => c.id === initialSelection.cell);
      setSelCell(cellObj
        ? { value: cellObj.id, label: `${cellObj.id} — ${cellObj.model_name !== cellObj.id ? cellObj.model_name + ' · ' : ''}${cellObj.tissue}` }
        : { value: initialSelection.cell, label: initialSelection.cell });
      setResult(null);
      setShap(null);
      setError('');
    }
  }, [initialSelection, cells]);

  // Context-aware cascading dropdown filters
  useEffect(() => {
    if (selCell && !selDrug) {
      api.getDrugsForCell(selCell.value)
        .then(list => setValidDrugs(list))
        .catch(() => setValidDrugs(null));
    } else if (!selCell) {
      setValidDrugs(null);
    }
  }, [selCell, selDrug]);

  useEffect(() => {
    if (selDrug && !selCell) {
      api.getCellsForDrug(selDrug.value)
        .then(list => setValidCells(list))
        .catch(() => setValidCells(null));
    } else if (!selDrug) {
      setValidCells(null);
    }
  }, [selDrug, selCell]);

  const activeDrugs = validDrugs && validDrugs.length > 0 ? validDrugs : drugs;
  const drugOptions = activeDrugs.map(d => ({ value: d, label: d }));

  const activeCells = validCells && validCells.length > 0
    ? cells.filter(c => validCells.includes(c.id))
    : cells;
  const cellOptions = activeCells.map(c => ({
    value: c.id,
    label: `${c.id} — ${c.model_name !== c.id ? c.model_name + ' · ' : ''}${c.tissue}`,
  }));

  const selectStyles = {
    control: (b) => ({ ...b, background: 'var(--bg)', borderColor: 'var(--line)', color: 'var(--text)' }),
    menu: (b) => ({ ...b, background: 'var(--panel2)' }),
    option: (b, s) => ({ ...b, background: s.isFocused ? 'rgba(140,80,255,.2)' : 'transparent', color: 'var(--text)' }),
    singleValue: (b) => ({ ...b, color: 'var(--text)' }),
    input: (b) => ({ ...b, color: 'var(--text)' }),
  };

  const handlePredict = async () => {
    if (!selDrug || !selCell || submittingRef.current) return;
    submittingRef.current = true;
    const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    setLoading(true); setError(''); setResult(null); setShap(null);
    try {
      const pred = await api.predict(selDrug.value, selCell.value, requestId);
      setResult(pred);
      const entry = {
        _id: pred._id,
        drug: selDrug.value,
        cell: selCell.value,
        timestamp: Date.now(),
        type: 'single',
        ...pred,
      };
      setHistory(prev => appendHistory(prev, entry));

      try {
        const shapData = await api.explain(selDrug.value, selCell.value, 100);
        setShap(shapData);
      } catch (shapErr) {
        console.warn('SHAP explanation error:', shapErr);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const q25 = result?.thresholds?.q25 ?? null;
  const q75 = result?.thresholds?.q75 ?? null;
  const residual = (result && result.actual_ic50 != null) ? Math.abs(result.mean - result.actual_ic50) : null;
  const uncInfo = getUncertaintyInfo(result);
  const boundaryOverlap = result ? checkThresholdOverlap(result.lower_ci, result.upper_ci, result.thresholds) : { overlaps: false, message: null };

  const downloadPDF = () => {
    const el = document.getElementById('pdf-report');
    if (!el) return;
    el.style.display = 'block';
    html2pdf().set({
      margin: 0.4,
      filename: `OncoPath_${selDrug?.value}_${selCell?.value}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2 },
      jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' },
    }).from(el).save().then(() => { el.style.display = 'none'; });
  };

  const downloadCSVReport = () => {
    if (!result) return;
    const rows = [
      ['Report Title', 'OncoPath Drug Sensitivity & Mechanism Report'],
      ['Platform', 'OncoPath (Tang & Gottlieb 2021 PathDSP Framework)'],
      ['Timestamp', new Date().toISOString()],
      [''],
      ['--- SPECIMEN & COMPOUND PROFILE ---'],
      ['Drug Tested', selDrug?.value],
      ['Cancer Cell Line', selCell?.value],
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
      ['Threshold Calibration', `Empirically calibrated from all GDSC cell lines tested with ${selDrug?.value}`],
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
      ['MC Standard Deviation (sigma)', result.std?.toFixed(4)],
      ['Approx 95% Uncertainty Lower', result.lower_ci?.toFixed(4)],
      ['Approx 95% Uncertainty Upper', result.upper_ci?.toFixed(4)],
      ['MC Prediction Stability', `${uncInfo.label} (Stable: sigma < 0.150, Moderately Stable: 0.150 <= sigma < 0.205, Variable: sigma >= 0.205)`],
      ['Stability Interpretation Note', 'Labels describe consistency across 30 MC Dropout passes and do not represent guaranteed prediction accuracy or clinically validated reliability.'],
    ];

    if (shap && Array.isArray(shap.features)) {
      rows.push(['']);
      rows.push(['--- MECHANISTIC SHAP EXPLAINABILITY (DETERMINISTIC INFERENCE) ---']);
      rows.push(['Explained Deterministic Output f(x)', shap.predicted_value?.toFixed(4)]);
      rows.push(['Baseline Expected Value E[f(x)]', shap.base_value?.toFixed(4)]);
      rows.push(['Scale Difference Note', 'Primary prediction uses 30-pass MC Dropout mean; SHAP decomposes deterministic eval() inference f(x).']);
      rows.push(['Feature / Pathway', 'Category', 'SHAP Attribution', 'Impact Direction']);
      shap.features.slice(0, 25).forEach(f => {
        rows.push([
          f.name,
          f.type,
          f.value.toFixed(5),
          f.value > 0 ? 'Positive SHAP (Higher predicted -log10(IC50) / Sensitivity)' : 'Negative SHAP (Lower predicted -log10(IC50) / Resistance)'
        ]);
      });
    }

    rows.push(['']);
    rows.push(['Academic Research Disclaimer', 'Computational research output based on GDSC in-vitro cell-line data. Not for clinical diagnosis or patient treatment decisions.']);

    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = `OncoPath_${selDrug?.value}_${selCell?.value}.csv`;
    a.click();
  };

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Drug Sensitivity Prediction</h2>
          <p>Predict quantitative cancer cell line sensitivity, estimate MC Dropout stability, and inspect SHAP attributions.</p>
        </div>
        <span className="pill">Prediction Engine</span>
      </div>

      <div className="stack">
        {/* inputs */}
        <div className="panel">
          <h3>Analysis Inputs</h3>
          <div className="fields">
            <div className="field">
              <label>Drug / Compound</label>
              <Select options={drugOptions} value={selDrug} onChange={setSelDrug}
                placeholder="Search drug / compound…" isClearable styles={selectStyles} />
            </div>
            <div className="field">
              <label>Cancer Cell Line</label>
              <Select options={cellOptions} value={selCell} onChange={setSelCell}
                placeholder="Search cell line…" isClearable styles={selectStyles} />
            </div>
          </div>
          {error && (
            <div className="notice" style={{ borderColor: 'var(--red)', background: 'rgba(255,93,115,0.12)', color: 'var(--text)', margin: '10px 0' }}>
              <b style={{ color: 'var(--red)' }}>⚠ Inference Error:</b> {error}
              <div style={{ marginTop: 6, fontSize: 11, color: 'var(--muted)' }}>
                Please check that both the Python model service (port 8000) and Node API (port 5000) are running.
              </div>
            </div>
          )}
          <button className="btn" onClick={handlePredict}
            disabled={!selDrug || !selCell || loading}>
            {loading ? '⏳ Computing OncoPath Inference…' : 'Analyze Drug Response →'}
          </button>
        </div>

        {/* gauge */}
        <div className="panel">
          <SemiCircularGauge
            value={result?.mean ?? null}
            thresholds={result?.thresholds ?? null}
            label={result?.sensitivity_label ?? null}
            loading={loading}
          />
        </div>

        {/* numeric results */}
        {result && (
          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>Prediction Results & Quantile Calibration</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn alt small" onClick={downloadCSVReport}>⬇ CSV Report</button>
                <button className="btn alt small" onClick={downloadPDF}>📄 PDF Report</button>
              </div>
            </div>

            {/* Row 1: Core Metrics */}
            <div className="metrics">
              <div className="metric">
                <small>Predicted −log₁₀(IC₅₀) (MC Mean)</small>
                <strong>{result.mean.toFixed(3)}</strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>
                  Est. IC₅₀: <b>{responseToIC50(result.mean)}</b>
                </small>
              </div>
              <div className="metric">
                <small>Actual GDSC Lab Response</small>
                <strong style={{ color: 'var(--cyan)' }}>
                  {result.actual_ic50 != null ? result.actual_ic50.toFixed(3) : 'N/A'}
                </strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>
                  {result.actual_ic50 != null ? `Measured IC₅₀: ${responseToIC50(result.actual_ic50)}` : 'No lab measurement'}
                </small>
              </div>
              <div className="metric">
                <small>MC Prediction Stability</small>
                <strong>
                  <span
                    className={`badge ${uncInfo.badgeClass}`}
                    title="Describes consistency across 30 Monte Carlo Dropout passes; does not guarantee prediction accuracy or clinical reliability."
                  >
                    {uncInfo.label}
                  </span>
                </strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>
                  σ = {result.std?.toFixed(3)} · 30 passes
                </small>
              </div>
              <div className="metric">
                <small>Sensitivity Classification</small>
                <strong style={{ color: result.sensitivity_label === 'Sensitive' ? 'var(--green)' : result.sensitivity_label === 'Resistant' ? 'var(--red)' : 'var(--yellow)' }}>
                  {result.sensitivity_label}
                </strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>
                  {q75 != null && result.mean >= q75 ? '≥ Drug Q75 Cutoff' : q25 != null && result.mean <= q25 ? '≤ Drug Q25 Cutoff' : 'Intermediate Zone'}
                </small>
              </div>
            </div>

            {/* Row 2: Uncertainty and Error Metrics */}
            <div className="metrics" style={{ marginTop: 10 }}>
              <div className="metric">
                <small>Approx. 95% Uncertainty Lower</small>
                <strong>{result.lower_ci?.toFixed(3)}</strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>Lower response bound</small>
              </div>
              <div className="metric">
                <small>Approx. 95% Uncertainty Upper</small>
                <strong>{result.upper_ci?.toFixed(3)}</strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>Upper response bound</small>
              </div>
              <div className="metric">
                <small>MC Standard Deviation</small>
                <strong>{result.std?.toFixed(3)}</strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>30 stochastic passes</small>
              </div>
              <div className="metric">
                <small>Absolute Prediction Error</small>
                <strong>
                  {residual != null ? `${residual.toFixed(3)} log` : 'N/A'}
                </strong>
                <small style={{ color: 'var(--muted)', fontSize: 11, display: 'block', marginTop: 3 }}>
                  {residual != null ? '|Actual − Predicted|' : 'Lab data unavailable'}
                </small>
              </div>
            </div>

            {/* Neutral Scientific Interpretation Note */}
            <p className="hint" style={{ marginTop: 12, fontSize: 11.5, lineHeight: 1.55 }}>
              <b>MC Stability Note:</b> Stability labels (<b>Stable</b>: σ &lt; 0.150, <b>Moderately Stable</b>: 0.150 ≤ σ &lt; 0.205, <b>Variable</b>: σ ≥ 0.205) describe consistency across 30 Monte Carlo Dropout forward passes and do not represent guaranteed prediction accuracy or clinically validated reliability.
              {boundaryOverlap.overlaps && (
                <>
                  {' '}<b>Threshold Overlap:</b> {boundaryOverlap.message}
                </>
              )}
            </p>

            {/* Drug-Specific Thresholds Banner */}
            <div className="notice" style={{ marginTop: 10, background: 'rgba(140,80,255,0.06)', borderColor: 'rgba(140,80,255,0.22)', fontSize: 12, lineHeight: 1.6 }}>
              <b>Drug-Specific Cutoffs for {selDrug?.value}:</b>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 8 }}>
                <div style={{ padding: '6px 10px', background: 'var(--panel)', borderRadius: 8, border: '1px solid var(--line)' }}>
                  <span style={{ color: 'var(--red)', fontWeight: 700 }}>● Resistant: </span>
                  Response ≤ <b>{q25 != null ? q25.toFixed(3) : 'Q25'}</b>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    IC₅₀ ≥ {q25 != null ? responseToIC50(q25) : 'N/A'}
                  </div>
                </div>
                <div style={{ padding: '6px 10px', background: 'var(--panel)', borderRadius: 8, border: '1px solid var(--line)' }}>
                  <span style={{ color: 'var(--yellow)', fontWeight: 700 }}>● Intermediate: </span>
                  <b>{q25 != null ? q25.toFixed(3) : 'Q25'}</b> &lt; Resp &lt; <b>{q75 != null ? q75.toFixed(3) : 'Q75'}</b>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    Between Q25 and Q75 quartiles
                  </div>
                </div>
                <div style={{ padding: '6px 10px', background: 'var(--panel)', borderRadius: 8, border: '1px solid var(--line)' }}>
                  <span style={{ color: 'var(--green)', fontWeight: 700 }}>● Sensitive: </span>
                  Response ≥ <b>{q75 != null ? q75.toFixed(3) : 'Q75'}</b>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    IC₅₀ ≤ {q75 != null ? responseToIC50(q75) : 'N/A'}
                  </div>
                </div>
              </div>
              <small style={{ display: 'block', color: 'var(--muted)', marginTop: 8, fontSize: 11 }}>
                * Thresholds are drug-specific: empirical 25th (Q25) and 75th (Q75) percentiles calculated from all GDSC cell lines tested with {selDrug?.value}.
              </small>
            </div>

            {result.meta && (
              <div className="notice" style={{ marginTop: 10, fontSize: 12 }}>
                <b>Cell line:</b> {selCell?.value} &nbsp;·&nbsp;
                <b>Tissue:</b> {result.meta.tissue || 'Cancer'} &nbsp;·&nbsp;
                <b>Cancer type:</b> {result.meta.cancer_type || result.meta.tissue}
                {result.meta.model_name && result.meta.model_name !== selCell?.value && (
                  <span> &nbsp;·&nbsp; <b>Model name:</b> {result.meta.model_name}</span>
                )}
              </div>
            )}
          </div>
        )}

        {/* SHAP */}
        {shap && (
          <div className="panel">
            <h3>SHAP Explainability — Mechanistic Pathway Attributions</h3>
            <p className="hint">
              <span style={{ color: 'var(--green)' }}>● Positive SHAP (Green)</span> pushes predicted −log₁₀(IC₅₀) higher toward <b>sensitivity</b> (lower IC₅₀).&nbsp;
              <span style={{ color: 'var(--red)' }}>● Negative SHAP (Red)</span> pushes predicted −log₁₀(IC₅₀) lower toward <b>resistance</b> (higher IC₅₀).
              Click a feature row for biological context.
            </p>
            {result && (
              <div className="notice" style={{ margin: '8px 0 12px', borderColor: 'var(--line)', background: 'var(--panel2)', fontSize: 11 }}>
                <b>Why MC Mean ({result.mean.toFixed(3)}) Differs Slightly from SHAP f(x) ({shap.predicted_value.toFixed(3)}):</b>{' '}
                The main sensitivity readout reports the <b>30-pass Monte Carlo Dropout mean</b> (with stochastic dropout active to estimate uncertainty),
                whereas <code>shap.DeepExplainer</code> decomposes the model&apos;s <b>deterministic inference output</b> (<code>eval()</code> mode with dropout disabled) across all 1,031 input features.
              </div>
            )}
            <ShapChart
              features={shap.features}
              baseValue={shap.base_value}
              predictedValue={shap.predicted_value}
              totalFeatures={shap.total_features || 1031}
            />
          </div>
        )}

        {/* IC50 scientific interpretation notice */}
        <div className="notice" style={{ lineHeight: 1.6 }}>
          <b>Pharmacological Reference:</b> OncoPath predicts normalized drug response as −log₁₀(IC₅₀ in µM).
          Because of the negative logarithm, higher predicted response values indicate greater drug sensitivity (a lower concentration is needed to achieve 50% cellular growth inhibition under standard assay conditions).
          The converted IC₅₀ concentration is calculated as <code>IC₅₀ = 10^(−response) µM</code>.
          Sensitivity zones are drug-specific and calibrated empirically from all tested cell lines in the GDSC benchmark.
          Results are intended for academic research and educational evaluation only.
        </div>
      </div>

      {/* ── High-Fidelity PDF Research Report ── */}
      {result && (
        <div id="pdf-report" style={{ display: 'none', padding: 28, fontFamily: 'Helvetica, Arial, sans-serif', color: '#1a1a1a', background: '#ffffff', maxWidth: 800, margin: '0 auto' }}>
          {/* Header */}
          <div style={{ borderBottom: '3px solid #6b21a8', paddingBottom: 14, marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h1 style={{ margin: '0 0 4px', fontSize: 22, color: '#4c1d95', fontWeight: 800, letterSpacing: -0.5 }}>
                  🧬 OncoPath — Precision Oncology Prediction Report
                </h1>
                <div style={{ fontSize: 11, color: '#555' }}>
                  Explainable Drug Sensitivity Prediction &amp; Multi-Omic Feature Attribution
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 10, color: '#666' }}>
                <b>Date:</b> {new Date().toLocaleString()}<br />
                <b>Engine:</b> OncoPath FNN (GDSC Benchmark)
              </div>
            </div>
          </div>

          {/* Section 1: Specimen & Compound Profile */}
          <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5, color: '#4c1d95', borderBottom: '1px solid #e5e7eb', paddingBottom: 4, margin: '14px 0 8px' }}>
            1. Specimen &amp; Compound Profile
          </h3>
          <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse', marginBottom: 16 }}>
            <tbody>
              <tr>
                <td style={{ padding: '5px 8px', width: '22%', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Drug / Compound:</td>
                <td style={{ padding: '5px 8px', width: '28%', border: '1px solid #e5e7eb' }}><b>{selDrug?.value}</b></td>
                <td style={{ padding: '5px 8px', width: '22%', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Cell Line ID:</td>
                <td style={{ padding: '5px 8px', width: '28%', border: '1px solid #e5e7eb' }}><b>{selCell?.value}</b></td>
              </tr>
              <tr>
                <td style={{ padding: '5px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Primary Tissue:</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}>{result.meta?.tissue || 'Cancer'}</td>
                <td style={{ padding: '5px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Cancer Type / Subtype:</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}>{result.meta?.cancer_type || 'N/A'}</td>
              </tr>
            </tbody>
          </table>

          {/* Section 2: Quantitative Sensitivity Evaluation & Drug-Specific Cutoffs */}
          <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5, color: '#4c1d95', borderBottom: '1px solid #e5e7eb', paddingBottom: 4, margin: '14px 0 8px' }}>
            2. Quantitative Sensitivity Evaluation &amp; Drug-Specific Cutoffs
          </h3>
          <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse', marginBottom: 16 }}>
            <tbody>
              <tr>
                <td style={{ padding: '6px 8px', width: '40%', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Predicted −log₁₀(IC₅₀) Response (MC Mean):</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  <b>{result.mean.toFixed(4)}</b>
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Estimated IC₅₀ Concentration:</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  <b>{responseToIC50(result.mean)}</b>
                  <div style={{ fontSize: 9.5, color: '#666', marginTop: 2 }}>
                    * Concentration required for 50% cellular growth inhibition under standard assay conditions (IC₅₀ = 10^(−response) µM)
                  </div>
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Drug-Specific Q25 Cutoff (Resistant Threshold):</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  <b>{q25 != null ? q25.toFixed(4) : 'N/A'}</b> {q25 != null && `(IC₅₀ ≥ ${responseToIC50(q25)})`}
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Drug-Specific Q75 Cutoff (Sensitive Threshold):</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  <b>{q75 != null ? q75.toFixed(4) : 'N/A'}</b> {q75 != null && `(IC₅₀ ≤ ${responseToIC50(q75)})`}
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Drug Phenotype Ranges:</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  <span style={{ color: '#b91c1c', fontWeight: 600 }}>Resistant:</span> Response ≤ {q25 != null ? q25.toFixed(3) : 'Q25'} &nbsp;|&nbsp;
                  <span style={{ color: '#b45309', fontWeight: 600 }}>Intermediate:</span> {q25 != null ? q25.toFixed(3) : 'Q25'} to {q75 != null ? q75.toFixed(3) : 'Q75'} &nbsp;|&nbsp;
                  <span style={{ color: '#15803d', fontWeight: 600 }}>Sensitive:</span> Response ≥ {q75 != null ? q75.toFixed(3) : 'Q75'}
                </td>
              </tr>
              <tr style={{ background: '#f3e8ff' }}>
                <td style={{ padding: '6px 8px', fontWeight: 800, border: '1px solid #d8b4fe', color: '#581c87' }}>Sensitivity Classification:</td>
                <td style={{ padding: '6px 8px', fontWeight: 800, border: '1px solid #d8b4fe', color: result.sensitivity_label === 'Sensitive' ? '#15803d' : result.sensitivity_label === 'Resistant' ? '#b91c1c' : '#b45309' }}>
                  {result.sensitivity_label.toUpperCase()}
                  <span style={{ fontSize: 10, fontWeight: 400, color: '#555', marginLeft: 8 }}>
                    ({q75 != null && result.mean >= q75 ? 'Response meets or exceeds drug Q75 threshold' : q25 != null && result.mean <= q25 ? 'Response is at or below drug Q25 threshold' : 'Between drug Q25 and Q75 quartiles'})
                  </span>
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Actual GDSC Laboratory Measurement:</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  {result.actual_ic50 != null ? `${result.actual_ic50.toFixed(4)} [−log₁₀(IC₅₀)] · ${responseToIC50(result.actual_ic50)}` : 'Not tested in reference laboratory screening'}
                </td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Absolute Prediction Error (|Actual − Predicted|):</td>
                <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb' }}>
                  {residual != null ? `${residual.toFixed(4)} log-units` : 'N/A'}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Section 3: MC Prediction Stability & Uncertainty */}
          <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5, color: '#4c1d95', borderBottom: '1px solid #e5e7eb', paddingBottom: 4, margin: '14px 0 8px' }}>
            3. MC Prediction Stability &amp; Uncertainty (Monte Carlo Dropout)
          </h3>
          <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse', marginBottom: 16 }}>
            <tbody>
              <tr>
                <td style={{ padding: '5px 8px', width: '40%', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>MC Stochastic Passes:</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}>30 stochastic forward passes with active dropout (p = 0.10)</td>
              </tr>
              <tr>
                <td style={{ padding: '5px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>MC Standard Deviation (σ):</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}><b>{result.std?.toFixed(4)}</b></td>
              </tr>
              <tr>
                <td style={{ padding: '5px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>Approximate 95% Uncertainty Interval:</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}>
                  <b>[{result.lower_ci?.toFixed(4)}, {result.upper_ci?.toFixed(4)}]</b>
                  <div style={{ fontSize: 9.5, color: '#666', marginTop: 2 }}>
                    * Gaussian spread (μ ± 1.96σ); not a clinically validated confidence interval
                  </div>
                </td>
              </tr>
              <tr>
                <td style={{ padding: '5px 8px', background: '#f9fafb', fontWeight: 700, border: '1px solid #e5e7eb' }}>MC Prediction Stability:</td>
                <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb' }}>
                  <b>{uncInfo.label}</b> (Stable: σ &lt; 0.150, Moderately Stable: 0.150 ≤ σ &lt; 0.205, Variable: σ ≥ 0.205). Describes consistency across 30 MC Dropout passes; does not guarantee prediction accuracy or clinical reliability.
                </td>
              </tr>
              {boundaryOverlap.overlaps && (
                <tr style={{ background: '#f9fafb' }}>
                  <td style={{ padding: '5px 8px', fontWeight: 700, border: '1px solid #e5e7eb', color: '#374151' }}>Threshold Overlap Note:</td>
                  <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb', color: '#374151' }}>{boundaryOverlap.message}</td>
                </tr>
              )}
            </tbody>
          </table>

          {/* Section 4: Mechanistic Explainability (Top SHAP Features) */}
          {shap && Array.isArray(shap.features) && (
            <>
              <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5, color: '#4c1d95', borderBottom: '1px solid #e5e7eb', paddingBottom: 4, margin: '14px 0 8px' }}>
                4. Mechanistic Explainability (Deterministic SHAP Attributions)
              </h3>
              <p style={{ fontSize: 10, color: '#555', margin: '0 0 6px' }}>
                SHAP DeepExplainer decomposes deterministic model output f(x) = <b>{shap.predicted_value.toFixed(4)}</b> from baseline E[f(x)] = <b>{shap.base_value.toFixed(4)}</b> across all 1,031 features (slightly different from 30-pass MC mean {result.mean.toFixed(4)} due to dropout averaging).
                Positive SHAP (Green) pushes response toward <b>Sensitivity</b>; Negative SHAP (Red) pushes response toward <b>Resistance</b>.
              </p>
              <table style={{ width: '100%', fontSize: 10.5, borderCollapse: 'collapse', marginBottom: 16 }}>
                <thead>
                  <tr style={{ background: '#4c1d95', color: '#ffffff' }}>
                    <th style={{ padding: '6px 8px', textAlign: 'left', border: '1px solid #4c1d95' }}>Feature / Pathway</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', border: '1px solid #4c1d95' }}>Category</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right', border: '1px solid #4c1d95' }}>SHAP Attribution</th>
                    <th style={{ padding: '6px 8px', textAlign: 'left', border: '1px solid #4c1d95' }}>Directional Impact</th>
                  </tr>
                </thead>
                <tbody>
                  {shap.features.slice(0, 10).map((f, i) => (
                    <tr key={i} style={{ background: i % 2 === 0 ? '#ffffff' : '#f9fafb' }}>
                      <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb', fontWeight: 600 }}>{f.name}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb', color: '#555' }}>{f.type}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb', textAlign: 'right', fontWeight: 700, color: f.value > 0 ? '#15803d' : '#b91c1c' }}>
                        {f.value > 0 ? '+' : ''}{f.value.toFixed(4)}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e5e7eb', fontSize: 10, color: f.value > 0 ? '#15803d' : '#b91c1c' }}>
                        {f.value > 0 ? 'Positive (+ Response / Sensitivity)' : 'Negative (− Response / Resistance)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {/* Footer & Literature Reference */}
          <div style={{ marginTop: 24, borderTop: '1px solid #d1d5db', paddingTop: 10, fontSize: 9.5, color: '#6b7280', lineHeight: 1.5 }}>
            <b>Methodology Reference:</b> OncoPath utilizes the pathway-enriched deep learning framework established by Tang, Y. C., &amp; Gottlieb, A. (2021). <i>Explainable drug sensitivity prediction through cancer pathway enrichment</i>. Scientific Reports, 11, 3128.<br />
            <b>Academic Research Disclaimer:</b> This report was generated computationally from GDSC cancer cell-line data for academic research and educational evaluation only. It is not clinically validated and does not constitute medical diagnosis or treatment advice.
          </div>
        </div>
      )}
    </section>
  );
}
