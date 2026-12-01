import React, { useState, useEffect, useRef } from 'react';
import './App.css';

import AuthView           from './views/AuthView';
import HomeView           from './views/HomeView';
import CommandCenterView  from './views/CommandCenterView';
import PredictionView     from './views/PredictionView';
import RankingView        from './views/RankingView';
import CompareView        from './views/CompareView';
import ExplorerView       from './views/ExplorerView';
import ResultsView        from './views/ResultsView';
import GlossaryView       from './views/GlossaryView';
import {
  api,
  getAnalysisType,
  getStoredUser,
  setStoredAuth,
  clearStoredAuth,
  loadHistory,
  saveHistory,
  clearHistory,
} from './utils/api';

const NAV_ITEMS = [
  { icon: '⌂',   label: 'Home',                     page: 'home'         },
  { icon: '◎',   label: 'Command Center',            page: 'command'      },
  { icon: '💊',  label: 'Drug Sensitivity',          page: 'prediction'   },
  { icon: '🏆',  label: 'Drug & Cell Ranking',       page: 'ranking'      },
  { icon: '⚖️',  label: 'Drug and Cell Comparison',  page: 'compare'      },
  { icon: '🔭',  label: 'Prediction Explorer',       page: 'explorer'     },
  { icon: '▥',   label: 'Results & History',         page: 'results'      },
  { icon: '📖',  label: 'Model & Glossary',          page: 'glossary'     },
];

export default function App() {
  const [user, setUser] = useState(() => getStoredUser());
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [page, setPage] = useState('home');
  const [theme, setTheme] = useState('dark');
  const [drugs, setDrugs] = useState([]);
  const [cells, setCells] = useState([]);
  const [stats, setStats] = useState(null);
  const [history, setHistory] = useState([]);
  const [activeSelection, setActiveSelection] = useState(null);
  const [viewedRecord, setViewedRecord] = useState(null);
  const mainRef = useRef(null);
  const historyLoadedUserRef = useRef(null);

  // Apply theme to body
  useEffect(() => {
    document.body.classList.toggle('light', theme === 'light');
  }, [theme]);

  // Session verification on mount
  useEffect(() => {
    api.getMe()
      .then(res => {
        if (res && res.user) {
          setUser(res.user);
          setStoredAuth(undefined, res.user);
        } else {
          setUser(null);
          clearStoredAuth();
        }
      })
      .catch(() => {
        // If unauthorized or expired token, reset user
        setUser(null);
        clearStoredAuth();
      })
      .finally(() => {
        setCheckingAuth(false);
      });

    const unauthorizedHandler = () => {
      historyLoadedUserRef.current = null;
      setUser(null);
      clearStoredAuth();
      setHistory([]);
    };
    window.addEventListener('oncopath:unauthorized', unauthorizedHandler);
    return () => window.removeEventListener('oncopath:unauthorized', unauthorizedHandler);
  }, []);

  // When user is authenticated, load datasets, history, and telemetry
  useEffect(() => {
    if (!user) return;
    historyLoadedUserRef.current = null;

    api.getDrugs().then(setDrugs).catch(() => {});
    api.getCells().then(setCells).catch(() => {});
    api.getStats().then(setStats).catch(() => {});

    // Sync personalized predictions for this authenticated user
    api.getHistory().then(res => {
      if (res && res.connected && Array.isArray(res.history)) {
        setHistory(res.history);
      } else {
        setHistory(loadHistory(user.id));
      }
      historyLoadedUserRef.current = user.id;
    }).catch(() => {
      setHistory(loadHistory(user.id));
      historyLoadedUserRef.current = user.id;
    });

    const timer = setInterval(() => {
      api.getStats().then(setStats).catch(() => {});
    }, 30000);
    return () => clearInterval(timer);
  }, [user]);

  // Persist user-scoped local cache purely in an effect after initial load
  useEffect(() => {
    if (user?.id && historyLoadedUserRef.current === user.id) {
      saveHistory(history, user.id);
    }
  }, [history, user]);

  const navigate = (p) => {
    setPage(p);
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectPrediction = (drug, cell) => {
    setViewedRecord(null);
    setActiveSelection({ drug, cell, _ts: Date.now() });
    setPage('prediction');
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleViewSavedResult = (record) => {
    if (!record) return;
    const aType = getAnalysisType(record);
    setViewedRecord({ record, _ts: Date.now() });
    if (aType === 'drug_ranking' || aType === 'cell_ranking') {
      setPage('ranking');
    } else if (aType === 'drug_comparison' || aType === 'cell_comparison') {
      setPage('compare');
    } else {
      setPage('prediction');
    }
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleClearHistory = () => {
    setHistory(clearHistory(user?.id));
  };

  const handleLoginSuccess = (userData) => {
    setUser(userData);
    setPage('home');
  };

  const handleLogout = async () => {
    historyLoadedUserRef.current = null;
    try {
      await api.logout();
    } catch {}
    clearStoredAuth();
    setUser(null);
    setHistory([]);
    setActiveSelection(null);
    setViewedRecord(null);
    setPage('home');
  };

  // Cursor glow in light mode
  useEffect(() => {
    const handler = (e) => {
      if (theme !== 'light') return;
      const el = e.target.closest?.('.card,.panel,.metric,.rank,.node,.rrow');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
      el.style.setProperty('--h', `${Math.round(e.clientX / window.innerWidth * 200 + 270) % 360}`);
    };
    document.addEventListener('mousemove', handler);
    return () => document.removeEventListener('mousemove', handler);
  }, [theme]);

  // Loading splash while checking session
  if (checkingAuth) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg)',
        color: 'var(--text)',
      }}>
        <div style={{ fontSize: '42px', marginBottom: '14px', animation: 'pulse 1.5s infinite' }}>🧬</div>
        <div style={{ fontSize: '18px', fontWeight: 700, letterSpacing: '-0.3px', marginBottom: '6px' }}>OncoPath</div>
        <div style={{ fontSize: '12px', color: 'var(--muted)' }}>Initializing precision oncology session…</div>
      </div>
    );
  }

  // Mandatory Authentication: Display AuthView when user is not logged in (no guest access)
  if (!user) {
    return <AuthView onLoginSuccess={handleLoginSuccess} />;
  }

  const renderPage = () => {
    switch (page) {
      case 'home':          return <HomeView onNavigate={navigate} user={user} />;
      case 'command':       return <CommandCenterView history={history} stats={stats} user={user} onNavigate={navigate} onClearHistory={handleClearHistory} onSelectPrediction={handleSelectPrediction} onViewSavedResult={handleViewSavedResult} />;
      case 'prediction':    return <PredictionView drugs={drugs} cells={cells} history={history} setHistory={setHistory} initialSelection={activeSelection} viewedRecord={viewedRecord} user={user} />;
      case 'ranking':       return <RankingView drugs={drugs} cells={cells} onSelectPrediction={handleSelectPrediction} viewedRecord={viewedRecord} user={user} setHistory={setHistory} />;
      case 'compare':
      case 'compare-cells': return <CompareView drugs={drugs} cells={cells} initialMode={page === 'compare-cells' ? 'cells' : 'drugs'} setHistory={setHistory} viewedRecord={viewedRecord} />;
      case 'explorer':      return <ExplorerView drugs={drugs} cells={cells} stats={stats} onSelectPrediction={handleSelectPrediction} />;
      case 'results':       return <ResultsView history={history} setHistory={setHistory} user={user} onNavigate={navigate} onSelectPrediction={handleSelectPrediction} onViewSavedResult={handleViewSavedResult} />;
      case 'glossary':      return <GlossaryView />;
      default:              return <HomeView onNavigate={navigate} user={user} />;
    }
  };

  const userInitial = user?.name ? user.name.trim().charAt(0).toUpperCase() : 'U';

  return (
    <div className="layout">
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="brand">
          <div className="logo">🧬</div>
          <div>
            <b>OncoPath</b>
            <small>Pathways. Predictions. Better Therapies.</small>
          </div>
        </div>

        {/* User Profile Card */}
        <div style={{
          padding: '12px 14px',
          margin: '0 0 16px 0',
          borderRadius: '16px',
          background: 'var(--panel2)',
          border: '1px solid var(--line)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              background: 'linear-gradient(140deg, #9a56ff, #ff7ac8)',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 700,
              fontSize: '13px',
              color: '#ffffff',
              flexShrink: 0,
            }}>
              {userInitial}
            </div>
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <div style={{ fontSize: '13px', fontWeight: 700, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                {user.name}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--muted)', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                {user.email}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--line)' }}>
            <span style={{ fontSize: '10px', color: 'var(--green)', fontWeight: 600 }}>● Active Session</span>
          </div>
        </div>

        <div className="nav-label">RESEARCH WORKSPACES</div>
        <nav className="nav">
          {NAV_ITEMS.map(item => (
            <button
              key={item.page}
              className={page === item.page ? 'active' : ''}
              onClick={() => navigate(item.page)}
              data-page={item.page}
              style={{ display: 'flex', alignItems: 'center' }}
            >
              <span>{item.icon}</span>
              <span style={{ flex: 1 }}>{item.label}</span>
              {item.page === 'results' && history.length > 0 && (
                <span className="pill" style={{ fontSize: '9px', padding: '1px 6px', borderColor: 'var(--cyan)', color: 'var(--cyan)' }}>
                  {history.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          ✦ <b>Precision Oncology Engine</b><br />
          Trained on GDSC multi-omic pathway profiles (Tang & Gottlieb 2021).
          {stats && (
            <div style={{ marginTop: 10, fontSize: 10, opacity: 0.75 }}>
              {stats.drugs} drugs · {stats.cells} cell lines<br />
              {stats.pairs?.toLocaleString()} benchmark pairs
            </div>
          )}
        </div>
      </aside>

      {/* ── Main content ── */}
      <main ref={mainRef}>
        {/* Topbar */}
        <div className="topbar">
          <div className="eyebrow">ONCOPATH • PRECISION ONCOLOGY PLATFORM</div>
          <div className="actions">
            <span
              className="status"
              style={{
                color: stats?.python_online ? 'var(--green)' : stats ? 'var(--yellow)' : 'var(--red)',
                borderColor: stats?.python_online ? '#3ddc9777' : stats ? '#f5c84b77' : '#ff5d7377',
              }}
            >
              {stats?.python_online
                ? '● Prediction Engine Online'
                : stats
                ? '● Prediction Engine Offline'
                : '● Offline'}
            </span>

            {stats?.mongodb_connected && (
              <span className="status" style={{ color: 'var(--green)', borderColor: '#3ddc9777' }}>
                ● MongoDB Connected
              </span>
            )}

            <button
              className="theme"
              onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? '☀ Light mode' : '🌙 Dark mode'}
            </button>

            {/* User Profile Pill & Logout */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 10px 4px 6px',
              borderRadius: '24px',
              background: 'var(--panel)',
              border: '1px solid var(--line)',
            }}>
              <div style={{
                width: '26px',
                height: '26px',
                borderRadius: '50%',
                background: 'linear-gradient(140deg, #9a56ff, #ff7ac8)',
                display: 'grid',
                placeItems: 'center',
                fontSize: '11px',
                fontWeight: 700,
                color: '#fff',
              }}>
                {userInitial}
              </div>
              <span style={{ fontSize: '12px', fontWeight: 650, color: 'var(--text)' }}>
                {user.name}
              </span>
            </div>

            <button
              className="btn alt small"
              onClick={handleLogout}
              style={{ borderRadius: '20px', padding: '7px 12px', fontSize: '11px' }}
              title="Sign out of OncoPath"
            >
              ⎋ Logout
            </button>
          </div>
        </div>

        {renderPage()}
      </main>
    </div>
  );
}
