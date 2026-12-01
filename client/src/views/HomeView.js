import React from 'react';

export default function HomeView({ onNavigate, user }) {
  const cards = [
    { icon: '◎', title: 'Command Center',           desc: 'System telemetry, quick actions, and your recent predictions.',                  page: 'command'    },
    { icon: '💊', title: 'Drug Sensitivity',         desc: 'Predict −log₁₀(IC₅₀), MC Dropout uncertainty, and SHAP attributions.',          page: 'prediction' },
    { icon: '🏆', title: 'Drug & Cell Ranking',      desc: 'Rank drugs by Z-score or cell lines by predicted response.',                     page: 'ranking'    },
    { icon: '⚖️', title: 'Drug & Cell Comparison',   desc: 'Compare multiple drugs on a cell line or cell lines for a drug.',                page: 'compare'    },
    { icon: '🔭', title: 'Prediction Explorer',      desc: 'Browse and filter the complete 37,732-pair GDSC benchmark dataset.',             page: 'explorer'   },
    { icon: '📊', title: 'Results & History',        desc: 'Personalized prediction records, metrics, and CSV/history management.',          page: 'results'    },
    { icon: '📖', title: 'Model Info & Glossary',    desc: 'FNN architecture, 1,031-feature taxonomy, validation metrics, and glossary.',    page: 'glossary'   },
  ];

  return (
    <section className="section active">
      <div className="stack">
        {/* hero */}
        <div className="hero">
          <div className="hero-content">
            <div className="eyebrow">WELCOME TO ONCOPATH{user?.name ? ` · ${user.name.toUpperCase()}` : ''}</div>
            <h1 className="gradient" style={{ marginBottom: 8 }}>OncoPath</h1>
            <h2 style={{ fontSize: 'clamp(19px, 2.2vw, 26px)', fontWeight: 700, margin: '0 0 14px', lineHeight: 1.3 }}>
              Explainable Drug Sensitivity Prediction for Precision Oncology
            </h2>
            <p>
              Explore cancer drug responses through pathway-based deep learning, Monte Carlo Dropout uncertainty estimation and SHAP explainability.
            </p>
            <div style={{ marginTop: 22 }}>
              <button className="btn" onClick={() => onNavigate('command')}>Open Command Center →</button>
            </div>
          </div>
        </div>

        {/* module cards */}
        <div className="head" style={{ marginBottom: 0 }}>
          <div>
            <h2>Explore OncoPath Workspaces</h2>
            <p>Select any module to open its interactive precision oncology workspace.</p>
          </div>
        </div>

        <div className="cards-grid">
          {cards.map(c => (
            <article className="card" key={c.page}>
              <div className="card-icon">{c.icon}</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h3>{c.title}</h3>
                <p>{c.desc}</p>
              </div>
              <button className="btn alt" onClick={() => onNavigate(c.page)}>Open →</button>
            </article>
          ))}
        </div>

        <footer>OncoPath — Pathways. Predictions. Better Therapies. • Academic Precision Oncology Platform</footer>
      </div>
    </section>
  );
}

