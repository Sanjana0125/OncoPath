import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Select from '../components/OptimizedSelect';
import {
  api,
  appendHistory,
  checkThresholdOverlap,
  createClientRequestId,
  exportComparisonCSV,
  getAnalysisType,
  getUncertaintyInfo,
  responseToIC50,
} from '../utils/api';

const BATCH_SIZE = 25;
const PAGE_SIZE = 20;

export default function CompareView({ drugs: initialDrugs, cells: initialCells, initialMode = 'drugs', setHistory, viewedRecord }) {
  const [mode,              setMode]              = useState(initialMode);  // 'drugs' | 'cells'
  const [drugList,          setDrugList]          = useState(initialDrugs || []);
  const [cellList,          setCellList]          = useState(initialCells || []);
  const [selCell,           setSelCell]           = useState(null);
  const [selDrug,           setSelDrug]           = useState(null);
  const [selDrugs,          setSelDrugs]          = useState([]);
  const [selCells,          setSelCells]          = useState([]);
  const [validDrugs,        setValidDrugs]        = useState([]);
  const [validCells,        setValidCells]        = useState([]);
  const [loadingValidDrugs, setLoadingValidDrugs] = useState(false);
  const [loadingValidCells, setLoadingValidCells] = useState(false);
  const [loading,           setLoading]           = useState(false);
  const [progress,          setProgress]          = useState(null);
  const [partialWarning,    setPartialWarning]    = useState('');
  const [error,             setError]             = useState('');
  const [results,           setResults]           = useState(null);
  const [page,              setPage]              = useState(1);
  const [viewingSavedAt,    setViewingSavedAt]    = useState(null);
  const submittingRef = useRef(false);

  // Sync mode if initialMode prop updates (only when not opening a saved record)
  useEffect(() => {
    if (initialMode && !viewedRecord?.record) setMode(initialMode);
  }, [initialMode, viewedRecord]);

  // Restore saved drug_comparison or cell_comparison record without recalculating
  useEffect(() => {
    const rec = viewedRecord?.record;
    const aType = getAnalysisType(rec);
    if (!rec || (aType !== 'drug_comparison' && aType !== 'cell_comparison')) return;
    const meta = rec.comparison_meta || {};
    const restoredMode = meta.mode || (aType === 'cell_comparison' ? 'cells' : 'drugs');
    const savedRows = Array.isArray(meta.items) ? meta.items : [];
    setMode(restoredMode);
    if (restoredMode === 'drugs') {
      const targetId = meta.target || rec.cell;
      const cellObj = (cellList || []).find(c => c.id === targetId);
      setSelCell(targetId ? {
        value: targetId,
        label: meta.targetLabel || (cellObj
          ? `${cellObj.id} — ${cellObj.model_name && cellObj.model_name !== cellObj.id ? cellObj.model_name + ' · ' : ''}${cellObj.tissue || 'Cancer'}`
          : targetId),
      } : null);
      const drugNames = Array.isArray(meta.selectedItems) && meta.selectedItems.length
        ? meta.selectedItems
        : savedRows.map(r => r.drug).filter(Boolean);
      setSelDrugs(drugNames.map(d => ({ value: d, label: d })));
      setValidDrugs(drugNames);
      setSelDrug(null);
      setSelCells([]);
    } else {
      const targetDrug = meta.target || rec.drug;
      setSelDrug(targetDrug ? { value: targetDrug, label: targetDrug } : null);
      const cellIds = Array.isArray(meta.selectedItems) && meta.selectedItems.length
        ? meta.selectedItems
        : savedRows.map(r => r.cell).filter(Boolean);
      setSelCells(cellIds.map(id => {
        const cObj = (cellList || []).find(c => c.id === id);
        return {
          value: id,
          label: cObj
            ? `${cObj.id} — ${cObj.model_name && cObj.model_name !== cObj.id ? cObj.model_name + ' · ' : ''}${cObj.tissue || 'Cancer'}`
            : id,
        };
      }));
      setValidCells(cellIds);
      setSelCell(null);
      setSelDrugs([]);
    }
    setResults(savedRows);
    setPartialWarning(meta.partialWarning || '');
    setPage(1);
    setViewingSavedAt(rec.timestamp || Date.now());
    setError('');
  }, [viewedRecord, cellList]);

  // Load drugs & cells if not provided via props
  useEffect(() => {
    if (initialDrugs && initialDrugs.length > 0) {
      setDrugList(initialDrugs);
    } else {
      api.getDrugs().then(setDrugList).catch(() => {});
    }
  }, [initialDrugs]);

  useEffect(() => {
    if (initialCells && initialCells.length > 0) {
      setCellList(initialCells);
    } else {
      api.getCells().then(setCellList).catch(() => {});
    }
  }, [initialCells]);

  // Full lists for the single selectors
  const allDrugOpts = useMemo(() => {
    return (drugList || []).map(d => ({ value: d, label: d }));
  }, [drugList]);

  const allCellOpts = useMemo(() => {
    return (cellList || []).map(c => ({
      value: c.id,
      label: `${c.id} — ${c.model_name && c.model_name !== c.id ? c.model_name + ' · ' : ''}${c.tissue || 'Cancer'}`,
    }));
  }, [cellList]);

  // Dynamically filtered options for multi-select (ONLY items with data in GDSC benchmark)
  const testedDrugOpts = useMemo(() => {
    if (!selCell) return [];
    return validDrugs.map(d => ({ value: d, label: d }));
  }, [selCell, validDrugs]);

  const testedCellOpts = useMemo(() => {
    if (!selDrug) return [];
    const validSet = new Set(validCells);
    return (cellList || [])
      .filter(c => validSet.has(c.id))
      .map(c => ({
        value: c.id,
        label: `${c.id} — ${c.model_name && c.model_name !== c.id ? c.model_name + ' · ' : ''}${c.tissue || 'Cancer'}`,
      }));
  }, [selDrug, validCells, cellList]);

  // When a user selects or changes a Cancer Cell Line:
  // Fetch valid drugs tested on that cell line, and CLEAR currently selected drugs.
  const handleCellSelect = useCallback((selected) => {
    setSelCell(selected);
    setSelDrugs([]);      // Clear selected drugs as requested
    setResults(null);
    setError('');
    setPartialWarning('');
    setPage(1);

    if (selected?.value) {
      setLoadingValidDrugs(true);
      api.getDrugsForCell(selected.value)
        .then(list => setValidDrugs(list || []))
        .catch(() => setValidDrugs([]))
        .finally(() => setLoadingValidDrugs(false));
    } else {
      setValidDrugs([]);
    }
  }, []);

  // When a user selects or changes a Drug:
  // Fetch valid cell lines tested with that drug, and CLEAR currently selected cell lines.
  const handleDrugSelect = useCallback((selected) => {
    setSelDrug(selected);
    setSelCells([]);      // Clear selected cell lines as requested
    setResults(null);
    setError('');
    setPartialWarning('');
    setPage(1);

    if (selected?.value) {
      setLoadingValidCells(true);
      api.getCellsForDrug(selected.value)
        .then(list => setValidCells(list || []))
        .catch(() => setValidCells([]))
        .finally(() => setLoadingValidCells(false));
    } else {
      setValidCells([]);
    }
  }, []);

  const ss = {
    control: (b, state) => ({
      ...b,
      background: 'var(--bg)',
      borderColor: 'var(--line)',
      color: 'var(--text)',
      minHeight: 42,
      borderRadius: 11,
      fontSize: 13,
      boxShadow: 'none',
      opacity: state.isDisabled ? 0.6 : 1,
      cursor: state.isDisabled ? 'not-allowed' : 'pointer',
      '&:hover': { borderColor: 'rgba(140,80,255,.5)' },
    }),
    menu: (b) => ({
      ...b,
      background: 'var(--panel2)',
      border: '1px solid var(--line)',
      borderRadius: 10,
      zIndex: 9999,
      boxShadow: '0 12px 32px rgba(0,0,0,.6)',
    }),
    option: (b, s) => ({
      ...b,
      background: s.isSelected ? 'rgba(140,80,255,.4)' : s.isFocused ? 'rgba(140,80,255,.2)' : 'transparent',
      color: 'var(--text)',
      fontSize: 13,
      cursor: 'pointer',
    }),
    multiValue: (b) => ({
      ...b,
      background: 'rgba(140,80,255,.3)',
      borderRadius: 6,
      margin: '3px 4px 3px 0',
      border: '1px solid rgba(140,80,255,.4)',
    }),
    multiValueLabel: (b) => ({
      ...b,
      color: 'var(--text)',
      fontWeight: 600,
      fontSize: 12,
      padding: '3px 6px',
    }),
    multiValueRemove: (b) => ({
      ...b,
      color: 'var(--text)',
      cursor: 'pointer',
      borderRadius: '0 5px 5px 0',
      ':hover': { background: 'rgba(255,93,115,.5)', color: '#fff' },
    }),
    singleValue: (b) => ({ ...b, color: 'var(--text)', fontSize: 13 }),
    input: (b) => ({ ...b, color: 'var(--text)', fontSize: 13 }),
    placeholder: (b) => ({ ...b, color: 'var(--muted)', fontSize: 13 }),
  };

  const handleDrugsChange = (selected) => {
    const list = Array.isArray(selected) ? selected : selected ? [selected] : [];
    setSelDrugs(list);
  };

  const handleCellsChange = (selected) => {
    const list = Array.isArray(selected) ? selected : selected ? [selected] : [];
    setSelCells(list);
  };

  const handleCompare = async () => {
    if (submittingRef.current || loading) return;

    if (mode === 'drugs') {
      if (!selCell) {
        setError('Please select a cancer cell line first.');
        return;
      }
      if (selDrugs.length < 2) {
        setError('Please select at least 2 drugs to compare.');
        return;
      }
    } else {
      if (!selDrug) {
        setError('Please select a drug / compound first.');
        return;
      }
      if (selCells.length < 2) {
        setError('Please select at least 2 cancer cell lines to compare.');
        return;
      }
    }

    submittingRef.current = true;
    const requestId = createClientRequestId();
    setLoading(true);
    setError('');
    setPartialWarning('');
    setResults(null);
    setViewingSavedAt(null);
    setPage(1);

    const items = mode === 'drugs' ? selDrugs.map(d => d.value) : selCells.map(c => c.value);
    const totalBatches = Math.ceil(items.length / BATCH_SIZE);
    const allRows = [];
    const failedItems = [];
    let lastErrMsg = '';

    try {
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        const batchIdx = Math.floor(i / BATCH_SIZE) + 1;
        setProgress({
          batch: batchIdx,
          totalBatches,
          completed: i,
          total: items.length,
        });

        try {
          const data = mode === 'drugs'
            ? await api.compareDrugs(selCell.value, chunk)
            : await api.compareCells(selDrug.value, chunk);
          const rows = Array.isArray(data) ? data : [];
          rows.forEach((r) => {
            if (r?.error || r?.mean == null) {
              failedItems.push(r?.drug || r?.cell || 'unknown');
              if (r?.error) lastErrMsg = r.error;
            } else {
              allRows.push(r);
            }
          });
        } catch (batchErr) {
          lastErrMsg = batchErr?.message || 'Request failed or timed out';
          chunk.forEach((item) => failedItems.push(item));
        }
      }

      if (allRows.length === 0) {
        setError(lastErrMsg || 'All comparison requests failed. Please ensure the server and prediction engine are running.');
        setResults(null);
      } else {
        allRows.sort((a, b) => (b.mean ?? -99) - (a.mean ?? -99));
        setResults(allRows);
        let warningMsg = '';
        if (failedItems.length > 0) {
          warningMsg = `${failedItems.length} of ${items.length} comparison items failed or timed out (${lastErrMsg || 'request error'}); displaying ${allRows.length} completed results.`;
          setPartialWarning(warningMsg);
        }

        // Automatically persist completed comparison in MongoDB & local history state
        const topRow = allRows[0];
        const compEntry = {
          type: 'comparison',
          analysisType: mode === 'drugs' ? 'drug_comparison' : 'cell_comparison',
          clientRequestId: requestId,
          drug: mode === 'cells' ? selDrug.value : (topRow?.drug || null),
          cell: mode === 'drugs' ? selCell.value : (topRow?.cell || null),
          selectedDrugs: mode === 'drugs' ? items : [selDrug.value],
          selectedCells: mode === 'cells' ? items : [selCell.value],
          mean: topRow?.mean ?? null,
          std: topRow?.std ?? null,
          lower_ci: topRow?.lower_ci ?? null,
          upper_ci: topRow?.upper_ci ?? null,
          sensitivity_label: topRow?.sensitivity_label ?? null,
          uncertainty_level: topRow?.uncertainty_level ?? null,
          uncertainty_label: topRow?.uncertainty_label ?? null,
          comparison_meta: {
            mode,
            target: mode === 'drugs' ? selCell.value : selDrug.value,
            targetLabel: mode === 'drugs' ? (selCell?.label || selCell?.value) : selDrug?.value,
            selectedItems: items,
            totalCount: allRows.length,
            partialWarning: warningMsg,
            items: allRows,
          },
          timestamp: Date.now(),
        };
        try {
          const savedRes = await api.saveHistoryToDb(compEntry);
          if (setHistory) {
            setHistory(prev => appendHistory(prev, { ...compEntry, _id: savedRes?.id }));
          }
        } catch (saveErr) {
          console.warn('Could not persist comparison to MongoDB:', saveErr?.message);
        }
      }
    } catch (e) {
      setError(e.message || 'Comparison failed.');
    } finally {
      setProgress(null);
      setLoading(false);
      submittingRef.current = false;
    }
  };

  const handleCSV = () => {
    if (!results) return;
    exportComparisonCSV(mode, mode === 'drugs' ? selCell?.value : selDrug?.value, results);
  };

  const validMeans = results ? results.filter(r => r.mean != null).map(r => r.mean) : [];
  const minIC50 = validMeans.length ? Math.min(...validMeans) : -2;
  const maxIC50 = validMeans.length ? Math.max(...validMeans) : 1;
  const totalResults = results ? results.length : 0;
  const totalPages = Math.max(1, Math.ceil(totalResults / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedResults = results
    ? results.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
    : [];

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Drug & Cell Line Multi-Comparison</h2>
          <p>Side-by-side neural network predictions, MC Dropout uncertainty intervals, and GDSC reference comparisons.</p>
        </div>
        <span className="pill">Same Model &amp; Scale</span>
      </div>

      <div className="stack">
        <div className="panel">
          <div className="btn-group" style={{ marginBottom: 16 }}>
            <button
              className={`btn ${mode === 'drugs' ? '' : 'alt'}`}
              disabled={loading}
              onClick={() => { setMode('drugs'); setResults(null); setError(''); setPartialWarning(''); setViewingSavedAt(null); setPage(1); }}
            >
              ⚖️ Compare Drugs
            </button>
            <button
              className={`btn ${mode === 'cells' ? '' : 'alt'}`}
              disabled={loading}
              onClick={() => { setMode('cells'); setResults(null); setError(''); setPartialWarning(''); setViewingSavedAt(null); setPage(1); }}
            >
              🧬 Compare Cell Lines
            </button>
          </div>

          {mode === 'drugs' ? (
            <>
              <div className="field" style={{ marginBottom: 14 }}>
                <label>Cancer cell line</label>
                <Select
                  options={allCellOpts}
                  value={selCell}
                  onChange={handleCellSelect}
                  placeholder="Select a cell line (319 available)…"
                  isClearable
                  isSearchable={true}
                  styles={ss}
                />
              </div>

              <div className="field" style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <label style={{ margin: 0 }}>
                    Drugs to compare ({selDrugs.length} selected
                    {selCell ? ` — ${testedDrugOpts.length} tested drugs available for this cell line` : ' — select a cell line first'}
                    )
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn alt small"
                      disabled={loading || !selCell || loadingValidDrugs || testedDrugOpts.length === 0 || selDrugs.length === testedDrugOpts.length}
                      onClick={() => setSelDrugs(testedDrugOpts)}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn alt small"
                      disabled={loading || selDrugs.length === 0}
                      onClick={() => setSelDrugs([])}
                    >
                      Clear All
                    </button>
                  </div>
                </div>
                <Select
                  isMulti={true}
                  isSearchable={true}
                  closeMenuOnSelect={false}
                  hideSelectedOptions={false}
                  isDisabled={!selCell || loadingValidDrugs}
                  options={testedDrugOpts}
                  value={selDrugs}
                  onChange={handleDrugsChange}
                  placeholder={
                    !selCell
                      ? "Select a cancer cell line above first…"
                      : loadingValidDrugs
                      ? "Loading tested drugs…"
                      : testedDrugOpts.length > 0
                      ? `Type to search & select from ${testedDrugOpts.length} tested drugs (minimum 2)…`
                      : "No tested drugs found for this cell line in the dataset."
                  }
                  styles={ss}
                />
              </div>
            </>
          ) : (
            <>
              <div className="field" style={{ marginBottom: 14 }}>
                <label>Drug / compound</label>
                <Select
                  options={allDrugOpts}
                  value={selDrug}
                  onChange={handleDrugSelect}
                  placeholder="Select a drug / compound (144 available)…"
                  isClearable
                  isSearchable={true}
                  styles={ss}
                />
              </div>

              <div className="field" style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <label style={{ margin: 0 }}>
                    Cell lines to compare ({selCells.length} selected
                    {selDrug ? ` — ${testedCellOpts.length} tested cell lines available for this drug` : ' — select a drug first'}
                    )
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn alt small"
                      disabled={loading || !selDrug || loadingValidCells || testedCellOpts.length === 0 || selCells.length === testedCellOpts.length}
                      onClick={() => setSelCells(testedCellOpts)}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn alt small"
                      disabled={loading || selCells.length === 0}
                      onClick={() => setSelCells([])}
                    >
                      Clear All
                    </button>
                  </div>
                </div>
                <Select
                  isMulti={true}
                  isSearchable={true}
                  closeMenuOnSelect={false}
                  hideSelectedOptions={false}
                  isDisabled={!selDrug || loadingValidCells}
                  options={testedCellOpts}
                  value={selCells}
                  onChange={handleCellsChange}
                  placeholder={
                    !selDrug
                      ? "Select a drug / compound above first…"
                      : loadingValidCells
                      ? "Loading tested cell lines…"
                      : testedCellOpts.length > 0
                      ? `Type to search & select from ${testedCellOpts.length} tested cell lines (minimum 2)…`
                      : "No tested cell lines found for this drug in the dataset."
                  }
                  styles={ss}
                />
              </div>
            </>
          )}

          {error && (
            <div className="notice" style={{ borderColor: 'var(--red)', background: 'rgba(255,93,115,0.12)', margin: '10px 0' }}>
              <b style={{ color: 'var(--red)' }}>⚠ Comparison Error:</b> {error}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button className="btn" onClick={handleCompare} disabled={loading || (mode === 'drugs' ? selDrugs.length < 2 : selCells.length < 2)}>
              {loading
                ? progress
                  ? `⏳ Processing batch ${progress.batch} of ${progress.totalBatches} (${progress.completed}/${progress.total})…`
                  : '⏳ Computing Side-by-Side Predictions…'
                : 'Compare →'}
            </button>
            {loading && progress && progress.totalBatches > 1 && (
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                Completed {progress.completed} of {progress.total} items across {progress.totalBatches} batches
              </span>
            )}
          </div>
          {viewingSavedAt && (
            <div className="notice" style={{ marginTop: 10, fontSize: 12 }}>
              Viewing saved comparison from {new Date(viewingSavedAt).toLocaleString()}. Displayed without recalculating.
            </div>
          )}
        </div>

        {results && (
          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
              <h3 style={{ margin: 0 }}>
                {mode === 'drugs'
                  ? `Drug comparison for ${selCell?.label || selCell?.value}`
                  : `Cell line comparison for ${selDrug?.value}`}{' '}
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>({totalResults} items)</span>
              </h3>
              <button className="btn alt small" onClick={handleCSV}>⬇ Export All ({totalResults}) CSV</button>
            </div>

            {partialWarning && (
              <div className="notice" style={{ borderColor: 'var(--yellow)', background: 'rgba(255,204,102,0.1)', marginBottom: 12 }}>
                <b style={{ color: 'var(--yellow)' }}>Partial Result Warning:</b> {partialWarning}
              </div>
            )}

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11 }}>
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>{mode === 'drugs' ? 'Drug' : 'Cell Line'}</th>
                    {mode === 'cells' && <th style={{ textAlign: 'left', padding: '8px 6px' }}>Tissue</th>}
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>Predicted −log₁₀(IC₅₀)</th>
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>Approx. 95% Uncertainty</th>
                    <th
                      style={{ textAlign: 'left', padding: '8px 6px' }}
                      title="Consistency across 30 Monte Carlo Dropout forward passes (Stable: σ < 0.150, Moderately Stable: 0.150–0.205, Variable: σ ≥ 0.205)."
                    >
                      MC Prediction Stability
                    </th>
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>Actual GDSC</th>
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>Sensitivity</th>
                    <th style={{ textAlign: 'left', padding: '8px 6px' }}>Response bar</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedResults.map((r, i) => {
                    const z = r.sensitivity_label;
                    const unc = getUncertaintyInfo(r);
                    const overlap = checkThresholdOverlap(r.lower_ci, r.upper_ci, r.thresholds);
                    const span = Math.max(0.1, maxIC50 - minIC50);
                    const pct = r.mean != null
                      ? (validMeans.length > 1 ? Math.round(15 + 85 * ((r.mean - minIC50) / span)) : 65)
                      : 0;
                    return (
                      <tr key={i} style={{ borderBottom: '1px solid var(--line)' }}>
                        <td style={{ padding: '10px 6px', fontWeight: 700 }}>{mode === 'drugs' ? r.drug : r.cell}</td>
                        {mode === 'cells' && <td style={{ padding: '10px 6px', color: 'var(--muted)', fontSize: 11 }}>{r.tissue}</td>}
                        <td style={{ padding: '10px 6px' }}>
                          <div>
                            <b>{r.mean != null ? r.mean.toFixed(3) : 'N/A'}</b>{' '}
                            <span style={{ color: 'var(--muted)', fontSize: 10 }}>−log₁₀(IC₅₀)</span>
                          </div>
                          {r.mean != null && (
                            <small style={{ color: 'var(--muted)', fontSize: 11 }}>~{responseToIC50(r.mean)}</small>
                          )}
                        </td>
                        <td style={{ padding: '10px 6px', color: 'var(--muted)', fontSize: 11 }}>
                          {r.lower_ci != null ? `[${r.lower_ci.toFixed(2)}, ${r.upper_ci?.toFixed(2)}]` : 'N/A'}
                          {r.std != null && (
                            <div style={{ fontSize: 10 }}>σ = {r.std.toFixed(3)}</div>
                          )}
                        </td>
                        <td style={{ padding: '10px 6px' }}>
                          <span className={`badge ${unc.badgeClass}`}>{unc.label}</span>
                          {overlap.overlaps && (
                            <div style={{ fontSize: 10, color: 'var(--yellow)', marginTop: 4 }} title={overlap.message}>
                              ⚠ Crosses {overlap.crossedCutoffs.join('/')}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '10px 6px', color: 'var(--cyan)', fontSize: 11 }}>
                          {r.actual_ic50 != null ? `${r.actual_ic50.toFixed(3)} (${responseToIC50(r.actual_ic50)})` : 'N/A'}
                        </td>
                        <td style={{ padding: '10px 6px' }}>
                          <span className={`badge ${z === 'Sensitive' ? 'b-green' : z === 'Resistant' ? 'b-red' : 'b-yellow'}`}>{z}</span>
                        </td>
                        <td style={{ padding: '10px 6px', minWidth: 120 }}>
                          <div className="track">
                            <div className="fill" style={{ width: `${pct}%`, background: z === 'Sensitive' ? 'var(--green)' : z === 'Resistant' ? 'var(--red)' : 'var(--yellow)' }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalResults > PAGE_SIZE && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, flexWrap: 'wrap', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, totalResults)} of {totalResults} results
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button type="button" className="btn alt small" disabled={safePage <= 1} onClick={() => setPage(1)}>First</button>
                  <button type="button" className="btn alt small" disabled={safePage <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>← Prev</button>
                  <span style={{ fontSize: 12, fontWeight: 600, padding: '0 6px' }}>Page {safePage} of {totalPages}</span>
                  <button type="button" className="btn alt small" disabled={safePage >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Next →</button>
                  <button type="button" className="btn alt small" disabled={safePage >= totalPages} onClick={() => setPage(totalPages)}>Last</button>
                </div>
              </div>
            )}

            <div className="notice" style={{ marginTop: 14, fontSize: 11, lineHeight: 1.6 }}>
              <b>Methodological &amp; Stochastic Inference Note:</b> Multi-comparison executes the exact same PathDSP FNN model, 30-pass Monte Carlo Dropout (p = 0.10),
              and drug-specific GDSC Q25/Q75 classification thresholds as the single-drug module. <b>MC Prediction Stability</b> (Stable: σ &lt; 0.150, Moderately Stable: 0.150–0.205, Variable: σ ≥ 0.205) reflects consistency across repeated stochastic forward passes. Because MC Dropout samples stochastic sub-networks at inference time,
              repeated runs may produce slightly different mean predictions. Approximate 95% uncertainty intervals are Gaussian spread estimates (not clinically validated confidence intervals).
              <br />
              <b>Academic Disclaimer:</b> These comparative outputs reflect computational GDSC cell-line modeling for research evaluation only and do not constitute clinical treatment recommendations.
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
