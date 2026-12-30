import '../styles/modals-toast.css';
import { getExportCsvUrl } from '../features/feeds/api';
import type { VolUnit } from '../lib/format';

interface TopbarProps {
  mode: 'dashboard' | 'log' | 'backlog' | 'settings';
  title: string;
  subtitle: string;
  syncStatus: 'live' | 'syncing' | 'error';
  isRefreshing?: boolean;
  volUnit?: VolUnit;
  onChangeVolUnit?: (unit: VolUnit) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onRefresh?: () => void;
  onReportIssue?: () => void;
}

export function Topbar({
  mode,
  title,
  subtitle,
  syncStatus,
  isRefreshing = false,
  volUnit = 'ml',
  onChangeVolUnit,
  theme,
  onToggleTheme,
  onNavigate,
  onRefresh,
  onReportIssue,
}: TopbarProps) {
  const statusText = syncStatus === 'live' ? 'Live' : syncStatus === 'error' ? 'Offline' : 'Refreshing…';
  const dotClass =
    syncStatus === 'live'
      ? 'live-dot is-live'
      : syncStatus === 'error'
        ? 'live-dot is-error'
        : 'live-dot is-syncing';

  return (
    <>
    <header className={mode === 'log' ? 'topbar log-topbar' : 'topbar'}>
      <div className="topbar-title">
        <div className="title-row">
          <h1>{title}</h1>
          <span className="live-pill" title="Connected to PostgreSQL API">
            <span className={dotClass} aria-hidden="true" />
            <span>{statusText}</span>
          </span>
        </div>
        <p className="subtitle">{subtitle}</p>
      </div>

      <div className="topbar-controls">
        {mode === 'dashboard' ? (
          <a
            className="nav-pill-btn nav-pill-primary"
            href="#/log"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('log');
            }}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Log Feed</span>
          </a>
        ) : (
          <a
            className="nav-pill-btn"
            href="#/"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('dashboard');
            }}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3v18h18" />
              <path d="M7 14l4-4 4 3 5-6" />
            </svg>
            <span>Dashboard</span>
          </a>
        )}

        {mode === 'backlog' && onReportIssue && (
          <button type="button" className="nav-pill-btn nav-pill-primary" onClick={onReportIssue}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Report Issue</span>
          </button>
        )}

        {mode !== 'backlog' && mode !== 'settings' && onChangeVolUnit && (
          <div className="segmented" role="group" aria-label={mode === 'log' ? 'Input volume unit' : 'Volume display unit'}>
            <button
              type="button"
              className={volUnit === 'ml' ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={volUnit === 'ml'}
              onClick={() => onChangeVolUnit('ml')}
            >
              mL
            </button>
            <button
              type="button"
              className={volUnit === 'oz' ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={volUnit === 'oz'}
              onClick={() => onChangeVolUnit('oz')}
            >
              oz
            </button>
          </div>
        )}

        {mode === 'dashboard' && (
          <a
            className="icon-btn"
            href="#/settings"
            aria-label="Schedule settings"
            title="Schedule settings"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('settings');
            }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </a>
        )}

        {mode === 'dashboard' && (
          <a
            className="icon-btn hide-on-mobile"
            href={getExportCsvUrl()}
            download="siena-feeds.csv"
            aria-label="Export CSV"
            title="Download feeds as CSV"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </a>
        )}

        {mode !== 'log' && onRefresh && (
          <button
            type="button"
            className={syncStatus === 'syncing' ? 'icon-btn is-spinning' : 'icon-btn'}
            aria-label="Refresh data"
            title="Refresh live data"
            onClick={onRefresh}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          aria-label="Toggle color theme"
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" />
            </svg>
          )}
        </button>
      </div>
    </header>
    {isRefreshing && (
      <div className="refresh-strip" role="status" aria-live="polite">
        <span className="refresh-strip-bar" aria-hidden="true" />
        <span className="refresh-strip-label">Refreshing latest data…</span>
      </div>
    )}
    </>
  );
}
