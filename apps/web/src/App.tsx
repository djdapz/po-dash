import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReportIssueModal } from './components/ReportIssueModal';
import { UndoToast } from './components/UndoToast';
import { isDevOrLocalhost } from './lib/clock';
import { safeLocalStorageGet, safeLocalStorageSet, type VolUnit } from './lib/format';
import { BacklogPage } from './pages/BacklogPage';
import { DashboardPage } from './pages/DashboardPage';
import { ScheduleSettingsPage } from './pages/ScheduleSettingsPage';
import { LogFeedPage } from './features/log/LogFeedPage';

type AppRoute = 'dashboard' | 'log' | 'backlog' | 'settings';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

function getInitialTheme(): 'light' | 'dark' {
  if (isDevOrLocalhost() && typeof window !== 'undefined') {
    const queryTheme = new URLSearchParams(window.location.search).get('theme');
    if (queryTheme === 'dark' || queryTheme === 'light') return queryTheme;
  }
  const saved = safeLocalStorageGet('po-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function parseRoute(): AppRoute {
  if (window.location.hash.startsWith('#/settings') || /\/settings\/?$/.test(window.location.pathname)) {
    return 'settings';
  }
  if (window.location.hash.startsWith('#/backlog') || /\/backlog\/?$/.test(window.location.pathname)) {
    return 'backlog';
  }
  if (window.location.hash.startsWith('#/log') || /\/log(\.html)?\/?$/.test(window.location.pathname)) {
    return 'log';
  }
  return 'dashboard';
}

interface LogPrefill {
  bottleMl?: number | null;
  attachCarryOver?: boolean;
  addedFreshMl?: number | null;
}

function AppContent() {
  const [route, setRoute] = useState<AppRoute>(parseRoute);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [volUnit, setVolUnit] = useState<VolUnit>(() =>
    safeLocalStorageGet('po-vol-unit') === 'oz' ? 'oz' : 'ml'
  );
  const [reportIssueOpen, setReportIssueOpen] = useState(false);
  const [backlogToastText, setBacklogToastText] = useState<string | null>(null);
  const [noticeToastText, setNoticeToastText] = useState<string | null>(null);
  const [logPrefill, setLogPrefill] = useState<LogPrefill | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    safeLocalStorageSet('po-theme', theme);
  }, [theme]);

  const handleChangeVolUnit = (u: VolUnit) => {
    setVolUnit(u);
    safeLocalStorageSet('po-vol-unit', u);
  };

  const handleNavigate = (next: AppRoute) => {
    setLogPrefill(null);
    window.location.hash =
      next === 'log'
        ? '#/log'
        : next === 'backlog'
          ? '#/backlog'
          : next === 'settings'
            ? '#/settings'
            : '#/';
    setRoute(next);
    window.scrollTo({ top: 0 });
  };

  const handleStartNextFeed = (prefill: LogPrefill) => {
    setLogPrefill(prefill);
    window.location.hash = '#/log';
    setRoute('log');
    window.scrollTo({ top: 0 });
  };

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  return (
    <>
      {route === 'log' ? (
        <LogFeedPage
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={handleNavigate}
          onReportIssue={() => setReportIssueOpen(true)}
          initialBottleMl={logPrefill?.bottleMl ?? null}
          initialAttachCarryOver={Boolean(logPrefill?.attachCarryOver)}
          initialAddedFreshMl={logPrefill?.addedFreshMl ?? null}
          onClearInitialPrefill={() => setLogPrefill(null)}
        />
      ) : route === 'backlog' ? (
        <BacklogPage
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={handleNavigate}
          onReportIssue={() => setReportIssueOpen(true)}
        />
      ) : route === 'settings' ? (
        <ScheduleSettingsPage
          volUnit={volUnit}
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={handleNavigate}
          onSaved={(msg) => setNoticeToastText(msg)}
        />
      ) : (
        <DashboardPage
          volUnit={volUnit}
          onChangeVolUnit={handleChangeVolUnit}
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={handleNavigate}
          onReportIssue={() => setReportIssueOpen(true)}
          onStartNextFeed={handleStartNextFeed}
        />
      )}

      <ReportIssueModal
        open={reportIssueOpen}
        onClose={() => setReportIssueOpen(false)}
        onCreated={() => setBacklogToastText('Saved to backlog')}
        onOpenBacklog={() => handleNavigate('backlog')}
        hideViewBacklog={route === 'backlog'}
      />

      <UndoToast
        message={backlogToastText}
        actionLabel="View Backlog"
        durationMs={3500}
        onUndo={() => {
          setBacklogToastText(null);
          handleNavigate('backlog');
        }}
        onDismiss={() => setBacklogToastText(null)}
      />

      <UndoToast
        message={noticeToastText}
        actionLabel={null}
        durationMs={3500}
        onUndo={() => setNoticeToastText(null)}
        onDismiss={() => setNoticeToastText(null)}
      />
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppContent />
    </QueryClientProvider>
  );
}
