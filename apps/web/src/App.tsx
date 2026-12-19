import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { safeLocalStorageGet, safeLocalStorageSet, type VolUnit } from './lib/format';
import { DashboardPage } from './pages/DashboardPage';
import { LogFeedPage } from './pages/LogFeedPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

function getInitialTheme(): 'light' | 'dark' {
  const saved = safeLocalStorageGet('po-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function parseRoute(): 'dashboard' | 'log' {
  return window.location.hash.startsWith('#/log') ? 'log' : 'dashboard';
}

export function App() {
  const [route, setRoute] = useState<'dashboard' | 'log'>(parseRoute);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [volUnit, setVolUnit] = useState<VolUnit>(() =>
    safeLocalStorageGet('po-vol-unit') === 'oz' ? 'oz' : 'ml'
  );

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

  const handleNavigate = (next: 'dashboard' | 'log') => {
    window.location.hash = next === 'log' ? '#/log' : '#/';
    setRoute(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <QueryClientProvider client={queryClient}>
      {route === 'log' ? (
        <LogFeedPage
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onNavigate={handleNavigate}
        />
      ) : (
        <DashboardPage
          volUnit={volUnit}
          onChangeVolUnit={handleChangeVolUnit}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onNavigate={handleNavigate}
        />
      )}
    </QueryClientProvider>
  );
}
