import React, { useState } from 'react';
import { GLOSSARY_TERMS } from '../utils/pathwayDictionary';

export default function GlossaryView() {
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('All');

  const categories = ['All', ...new Set(GLOSSARY_TERMS.map(t => t.category))];
  const filtered = GLOSSARY_TERMS.filter(t =>
    (cat === 'All' || t.category === cat) &&
    (!search || t.term.toLowerCase().includes(search.toLowerCase()) || t.definition.toLowerCase().includes(search.toLowerCase()))
  );

  const featureTaxonomy = [
    { label: 'Chemical Fingerprints (CHEM)', count: 256, color: '#ff5d73', desc: "Morgan circular fingerprint bits encoding each drug's 2D molecular structure." },
    { label: 'Gene Expression (EXP)',        count: 187, color: '#7745db', desc: 'Single-sample GSEA (ssGSEA) pathway enrichment scores computed from cell-line RNA-seq expression.' },
    { label: 'Drug Target Network (TARGET)', count: 196, color: '#ff8ad8', desc: 'Protein–protein interaction (PPI) network proximity scores from known drug targets.' },
    { label: 'Somatic Mutations (MUT)',      count: 196, color: '#f5c84b', desc: 'Binary pathway-level somatic mutation indicators derived from GDSC / COSMIC sequencing.' },
    { label: 'Copy Number Variation (CNV)',  count: 196, color: '#3ddc97', desc: 'Gene copy-number alteration indicators capturing pathway amplifications and deletions.' },
  ];

  return (
    <section className="section active">
      <div className="head">
        <div>
          <h2>Model Info & Glossary</h2>
          <p>Verified OncoPath architecture, 1,031-feature taxonomy, separated validation metrics, and scientific glossary.</p>
        </div>
        <span className="pill">Model Documentation</span>
      </div>

      <div className="stack">
        {/* Architecture & Inference */}
        <div className="panel">
          <h3>🔬 Deployed Model Architecture & Inference Configuration</h3>
          <div className="metrics">
            {[
              ['Neural Network',     '4 Hidden Layers: 1000 → 800 → 500 → 100 → 1 output'],
              ['Activation & Dropout','ELU hidden activations; Dropout probability p = 0.10'],
              ['Target Transformation','y = −log₁₀(IC₅₀ in µM); IC₅₀ = 10^(−y) µM (higher y = more sensitive)'],
              ['MC Dropout Passes',  '30 stochastic forward passes (frozen weights; Stable: σ < 0.150, Moderately Stable: 0.150–0.205, Variable: σ ≥ 0.205)'],
              ['SHAP Explainability','shap.DeepExplainer (deterministic eval) · 200-sample background (E[f(x)] = −1.0232)'],
              ['Training Checkpoint','Deployed best 10-fold CV state_dict (PathDSP_run.FNN.cv_10best_model.pt; training loop/optimizer external)'],
            ].map(([k, v]) => (
              <div className="metric" key={k}>
                <small>{k}</small>
                <strong style={{ fontSize: 12, lineHeight: 1.45 }}>{v}</strong>
              </div>
            ))}
          </div>
        </div>

        {/* 1,031 Input Feature Taxonomy (moved from removed Pathway Enrichment page) */}
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0 }}>🧬 Input Feature Taxonomy (1,031 Multi-Omic & Chemical Descriptors)</h3>
            <span className="pill active" style={{ cursor: 'default' }}>Total Verified: 1,031 Features</span>
          </div>
          <p className="hint" style={{ marginBottom: 12 }}>
            Every drug–cell line prediction in OncoPath concatenates 1,031 verified input features from <code>input.txt</code> (256 + 187 + 196 + 196 + 196 = 1,031).
          </p>
          <div className="metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))' }}>
            {featureTaxonomy.map((c) => (
              <div className="metric" key={c.label} style={{ borderTop: `3px solid ${c.color}` }}>
                <small>{c.label}</small>
                <strong>{c.count}</strong>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>{c.desc}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Dataset & Sensitivity Classification Rules */}
        <div className="panel">
          <h3>🧫 Benchmark Dataset & Sensitivity Classification</h3>
          <div className="metrics">
            {[
              ['Benchmark Dataset',  'GDSC (Genomics of Drug Sensitivity in Cancer)'],
              ['Dataset Coverage',   '37,732 drug–cell pairs · 144 drugs · 319 cell lines'],
              ['Observed Response',  '−log₁₀(IC₅₀): min = −4.0736, max = +3.7387, mean = −1.0622'],
              ['Q25 / Q75 Rules',    'Sensitive ≥ Q₇₅ · Intermediate (Q₂₅–Q₇₅) · Resistant ≤ Q₂₅ (per-drug quartiles)'],
            ].map(([k, v]) => (
              <div className="metric" key={k}>
                <small>{k}</small>
                <strong style={{ fontSize: 12, lineHeight: 1.45 }}>{v}</strong>
              </div>
            ))}
          </div>
        </div>

        {/* Model Performance Evaluation */}
        <div className="panel">
          <h3>📊 Model Performance Evaluation</h3>
          <div className="metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            <div className="metric">
              <small>Published PathDSP — 10-Fold Cross-Validation (Tang &amp; Gottlieb, 2021)</small>
              <strong style={{ fontSize: 13, lineHeight: 1.65 }}>
                MAE: 0.24 ± 0.02<br />
                RMSE: 0.35 ± 0.02<br />
                R²: 0.92<br />
                PCC: 0.96
              </strong>
              <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                Benchmark metrics reported in the original <i>Scientific Reports</i> publication.
              </span>
            </div>

            <div className="metric">
              <small>OncoPath — Reproduced Model Evaluation</small>
              <strong style={{ fontSize: 13, lineHeight: 1.65 }}>
                MSE: 0.1818<br />
                RMSE: 0.4263<br />
                MAE: 0.3156<br />
                R²: 0.8746<br />
                PCC: 0.9353
              </strong>
              <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 }}>
                Evaluation metrics reported in the OncoPath research study.
              </span>
            </div>
          </div>

          <div className="notice" style={{ marginTop: 12 }}>
            <b>Evaluation Note:</b> OncoPath extends the PathDSP framework with drug-specific sensitivity classification, Monte Carlo Dropout uncertainty estimation and an interactive research platform. The reported metrics represent separate model evaluations.
          </div>
        </div>

        <div className="panel">
          <h3>📄 References</h3>
          <div className="node" style={{ marginBottom: 8 }}>
            <i className="dot" />
            <div>
              <b>Tang, Y. C., & Gottlieb, A. (2021).</b> Explainable drug sensitivity prediction through
              cancer pathway enrichment. <i>Scientific Reports, 11</i>, 3128.
              <a href="https://doi.org/10.1038/s41598-021-82612-7" target="_blank" rel="noreferrer"
                style={{ color: 'var(--cyan)', marginLeft: 6 }}>DOI ↗</a>
            </div>
          </div>
          <div className="node">
            <i className="dot" style={{ background: '#ad77ff' }} />
            <div>
              <b>Lundberg, S. M., & Lee, S. I. (2017).</b> A unified approach to interpreting model predictions.
              <i> NeurIPS, 30</i>. — Foundation for the SHAP DeepExplainer attribution framework used here.
            </div>
          </div>
        </div>

        {/* glossary */}
        <div className="panel">
          <h3>📖 Interactive Glossary</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="ctrl-input"
              placeholder="Search terms…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            {categories.map(c => (
              <button key={c} className={`pill ${cat === c ? 'active' : ''}`} onClick={() => setCat(c)}>{c}</button>
            ))}
          </div>

          {filtered.length === 0
            ? <p className="hint">No terms match your search.</p>
            : filtered.map((t, i) => (
              <details key={i} className="node" style={{ display: 'block', marginBottom: 8, cursor: 'pointer' }}>
                <summary style={{ display: 'flex', alignItems: 'center', gap: 10, listStyle: 'none' }}>
                  <i className="dot" style={{ flex: 'none' }} />
                  <b style={{ flex: 1 }}>{t.term}</b>
                  <span className="pill" style={{ background: 'var(--panel)', fontSize: 10, cursor: 'default' }}>{t.category}</span>
                </summary>
                <p style={{ margin: '10px 0 0 19px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.7 }}>
                  {t.definition}
                </p>
              </details>
            ))
          }
        </div>

        <div className="notice">
          <b>Disclaimer:</b> OncoPath predictions are computational, based on GDSC cell-line in-vitro experimental data.
          They are for research and educational use only and do not constitute clinical diagnosis, prognosis,
          or treatment recommendations for individual patients.
        </div>
      </div>
    </section>
  );
}

