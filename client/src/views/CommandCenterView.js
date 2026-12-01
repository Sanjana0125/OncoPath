import React from 'react';
import { getUncertaintyInfo } from '../utils/api';

export default function CommandCenterView({ history, stats, onNavigate, onClearHistory, onSelectPrediction, user }) {
  const userRuns = (history || []).filter(r => !r.demo);
  const singleRuns = userRuns.filter(r => r.type !== 'ranking' && r.mean != null);

  const lastIC50 = singleRuns[0]?.mean != null ? singleRuns[0].mean.toFixed(3) : '—';

  const pyOnline = Boolean(stats?.python_online);

  const mongoOnline = Boolean(stats?.mongodb_connected);

  const pipelines = [
    { color: 'var(--cyan)',   label: 'Input dataset (input.txt)',                    status: stats ? 'ok' : 'loading', statusLabel: stats ? `${stats.pairs?.toLocaleString()} pairs` : '…' },
    { color: '#ad77ff',       label: 'Pathway & Multi-Omic Features (CHEM/EXP/TARGET/MUT/CNV)', status: 'ok', statusLabel: 'Loaded (1,031 features)' },
    { color: '#ef79dc',       label: 'OncoPath Deep FNN Model (PathDSP Architecture)', status: pyOnline ? 'ok' : 'demo', statusLabel: pyOnline ? 'Prediction Engine Online (Port 8000)' : 'Prediction Engine Offline (Port 8000)' },
    { color: '#f3c55b',       label: 'SHAP DeepExplainer (200-sample background)',   status: pyOnline ? 'ok' : 'demo', statusLabel: pyOnline ? 'Prediction Engine Online' : 'Prediction Engine Offline' },
    { color: '#00ed64',       label: 'MongoDB Database (History & User Accounts)',   status: mongoOnline ? 'ok' : 'demo', statusLabel: mongoOnline ? `Connected (${stats?.mongodb_database || 'oncopath'})` : 'Offline (Local Fallback)' },
    { color: 'var(--green)',  label: 'React interface',                              status: 'ok', statusLabel: 'Online (Port 3000)' },
  ];

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>OncoPath Command Center</h2>
          <p>Real-time telemetry and mission control{user?.name ? ` for ${user.name}` : ''}.</p>
        </div>
        <span className="pill">{pyOnline ? 'Prediction Engine Online' : stats ? 'Prediction Engine Offline' : 'Connecting…'}</span>
      </div>

      <div className="stack">
        {/* metrics */}
        <div className="metrics">
          <div className="metric"><small>Your predictions</small><strong>{userRuns.length}</strong></div>
          <div className="metric"><small>Drugs in dataset</small><strong>{stats ? stats.drugs?.toLocaleString() : '…'}</strong></div>
          <div className="metric"><small>Cell lines</small><strong>{stats ? stats.cells?.toLocaleString() : '…'}</strong></div>
          <div className="metric"><small>Last −log₁₀(IC₅₀)</small><strong>{lastIC50}</strong></div>
        </div>

        {/* quick actions */}
        <div className="panel">
          <h3>Quick actions</h3>
          <div className="qa">
            <button className="btn"      onClick={() => onNavigate('prediction')}>New prediction</button>
            <button className="btn alt"  onClick={() => onNavigate('ranking')}>Rank drugs</button>
            <button className="btn alt"  onClick={() => onNavigate('compare')}>Compare drugs</button>
            <button className="btn alt"  onClick={() => onNavigate('explorer')}>Explorer</button>
          </div>
        </div>

        {/* pipeline status */}
        <div className="panel">
          <h3>Pipeline status</h3>
          <div className="ccgrid">
            {pipelines.map((p, i) => (
              <div className="pipe" key={i}>
                <i className="dot" style={{ background: p.color }} />
                {p.label}
                <span className={`st ${p.status === 'ok' ? 'ok' : 'demo'}`}>{p.statusLabel}</span>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 12 }}>
            Start the Python service with <code>uvicorn main:app --port 8000</code> and the Node
            server with <code>node index.js</code> before running predictions.
          </p>
        </div>

        {/* recent predictions */}
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Recent predictions</h3>
            <button
              className="btn alt small"
              disabled={userRuns.length === 0}
              onClick={() => {
                if (window.confirm('Clear your prediction history? This action cannot be undone.')) {
                  onClearHistory();
                }
              }}
            >
              Clear
            </button>
          </div>
          {userRuns.length === 0 ? (
            <p className="hint">No predictions yet. Run an analysis to see it here.</p>
          ) : (
            userRuns.slice(0, 8).map((r, i) => {
              const z = r.sensitivity_label;
              const unc = r.type !== 'ranking' ? getUncertaintyInfo(r) : null;
              return (
                <div
                  className="rrow"
                  key={r._id || i}
                  onClick={() => r.drug && r.cell && onSelectPrediction && onSelectPrediction(r.drug, r.cell)}
                  style={{ cursor: r.drug && r.cell && onSelectPrediction ? 'pointer' : 'default' }}
                  title={r.drug && r.cell ? 'Click to view this prediction' : ''}
                >
                  <div>
                    <b>{r.drug || r.ranking_meta?.target || '—'}</b>
                    <small>{r.cell || 'Ranking batch'} {r.meta?.tissue ? `· ${r.meta.tissue}` : ''}</small>
                  </div>
                  <div className="c2">
                    {new Date(r.timestamp).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    <small>{unc && unc.level !== 'unknown' ? `MC Stability: ${unc.label}` : '−log₁₀(IC₅₀)'}</small>
                  </div>
                  <div className="ic c3">{r.mean?.toFixed(3) ?? '—'}</div>
                  <div className={`badge c4 ${z === 'Sensitive' ? 'b-green' : z === 'Resistant' ? 'b-red' : 'b-yellow'}`}>
                    {z || '—'}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

