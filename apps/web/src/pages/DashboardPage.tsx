import { useMemo, useState } from 'react';
import { computeCycleDate, computeIntakeGuideline, type ComputedFeed } from '@po/shared';
import { getExportCsvUrl } from '../lib/api';
import { computeQuietWarnings, computeRollingStats } from '../lib/dashboardMath';
import { formatVol, formatVolRange, type VolUnit } from '../lib/format';
import {
  useBootstrap,
  useClearDismissedWarnings,
  useDeleteFeed,
  useFeeds,
  useRestoreFeed,
} from '../lib/queries';
import { ArchivalDrawer } from '../components/ArchivalDrawer';
import { CarryOverBanner } from '../components/CarryOverBanner';
import { DailyCharts } from '../components/DailyCharts';
import { DailySummaryTable } from '../components/DailySummaryTable';
import { EditFeedModal } from '../components/EditFeedModal';
import { GrowthChartCard } from '../components/GrowthChartCard';
import { HeroIntakeCard } from '../components/HeroIntakeCard';
import { LogCheckWarnings } from '../components/LogCheckWarnings';
import { NextFeedCard } from '../components/NextFeedCard';
import { TodayFeedsCard } from '../components/TodayFeedsCard';
import { Topbar } from '../components/Topbar';
import { UndoToast } from '../components/UndoToast';
import { UsualIntakeByHourCard } from '../components/UsualIntakeByHourCard';

interface DashboardPageProps {
  volUnit: VolUnit;
  onChangeVolUnit: (u: VolUnit) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog') => void;
  onReportIssue: () => void;
  onStartNextFeed: (bottleMl: number) => void;
}

export function DashboardPage({
  volUnit,
  onChangeVolUnit,
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
  onStartNextFeed,
}: DashboardPageProps) {
  const [range, setRange] = useState<'7' | '14' | 'all'>('7');
  const [editingFeed, setEditingFeed] = useState<ComputedFeed | null>(null);
  const [undoFeed, setUndoFeed] = useState<ComputedFeed | null>(null);

  const bootQuery = useBootstrap();
  const feedsQuery = useFeeds('all');
  const deleteMut = useDeleteFeed();
  const restoreMut = useRestoreFeed();
  const clearWarningsMut = useClearDismissedWarnings();

  const isLoading = bootQuery.isPending || feedsQuery.isPending;
  const error = bootQuery.error || feedsQuery.error;
  const syncStatus = error ? 'error' : bootQuery.isFetching || feedsQuery.isFetching ? 'syncing' : 'live';

  const child = bootQuery.data?.child;
  const weights = bootQuery.data?.weights ?? [];
  const dismissedWarnings = bootQuery.data?.dismissedWarnings ?? [];
  const allFeeds = feedsQuery.data?.feeds ?? [];
  const daily = feedsQuery.data?.daily ?? [];

  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const currentCycleDate = child ? computeCycleDate(new Date(), child.timezone, child.dayStartHour) : '';
  const todayFeeds = useMemo(
    () => allFeeds.filter((f) => f.cycleDate === currentCycleDate),
    [allFeeds, currentCycleDate]
  );

  const guideline = useMemo(
    () => (child ? computeIntakeGuideline(latestWeightGrams, child.dob, currentCycleDate) : null),
    [child, latestWeightGrams, currentCycleDate]
  );

  const rolling3 = useMemo(() => computeRollingStats(daily, 3), [daily]);
  const rolling7 = useMemo(() => computeRollingStats(daily, 7), [daily]);
  const rolling3InGoal = Boolean(
    rolling3 &&
      guideline &&
      (rolling3.avgDigestedKcal !== null
        ? rolling3.avgDigestedKcal >= guideline.kcalMin
        : rolling3.avgDigestedMl >= guideline.mlMin)
  );
  const latestDay = daily[daily.length - 1] ?? null;
  const hiddenWarningCount = useMemo(() => {
    const dismissedSet = new Set(dismissedWarnings);
    return computeQuietWarnings(allFeeds, daily).filter((w) => dismissedSet.has(w.key)).length;
  }, [allFeeds, daily, dismissedWarnings]);

  const handleRefresh = () => {
    void bootQuery.refetch();
    void feedsQuery.refetch();
  };

  const handleDelete = (feed: ComputedFeed) => {
    deleteMut.mutate(feed.id, {
      onSuccess: () => setUndoFeed(feed),
    });
  };

  const handleUndo = () => {
    if (!undoFeed) return;
    restoreMut.mutate(undoFeed.id, {
      onSuccess: () => setUndoFeed(null),
    });
  };

  const subtitle = isLoading
    ? 'Syncing live feeding log…'
    : `${allFeeds.length} feed${allFeeds.length === 1 ? '' : 's'} across ${daily.length} day${daily.length === 1 ? '' : 's'} • PostgreSQL`;

  return (
    <div className="app-shell">
      <Topbar
        mode="dashboard"
        title="Siena Feeding Overview"
        subtitle={subtitle}
        syncStatus={syncStatus}
        volUnit={volUnit}
        onChangeVolUnit={onChangeVolUnit}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onNavigate={onNavigate}
        onRefresh={handleRefresh}
      />

      {error && (
        <div className="error-banner" role="alert">
          <div className="error-content">
            <strong>Couldn&apos;t load feeding data</strong>
            <span>{error instanceof Error ? error.message : 'Check API connection and try again.'}</span>
          </div>
          <button type="button" className="retry-btn" onClick={handleRefresh}>
            Retry
          </button>
        </div>
      )}

      {isLoading || !child || !guideline ? (
        <div className="card web-loading-card">Loading Siena&apos;s feeding dashboard…</div>
      ) : (
        <main id="dashboard" className="dashboard">
          <CarryOverBanner feeds={allFeeds} volUnit={volUnit} timeZone={child.timezone} />

          <section className="kpi-grid" aria-label="Key metrics">
            <HeroIntakeCard child={child} weights={weights} daily={daily} volUnit={volUnit} />

            <article className="kpi-card">
              <div className="kpi-header">
                <span className="kpi-label">3-Day Avg Intake</span>
                <span className={`kpi-badge ${rolling3InGoal ? 'good' : 'warn'}`}>
                  {rolling3InGoal ? 'In Goal' : 'Below Min'}
                </span>
              </div>
              <div className="kpi-value">
                {rolling3 ? `${formatVol(rolling3.avgDigestedMl, volUnit)}/d` : '—'}
              </div>
              <div className="kpi-meta">
                {rolling3
                  ? `${rolling3.avgDigestedKcal !== null ? `~${Math.round(rolling3.avgDigestedKcal)} kcal/day • ` : ''}${rolling3.avgFeedsPerDay.toFixed(1)} feeds/day`
                  : 'No completed days yet'}
              </div>
              <div className="kpi-submeta">
                Goal: {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)} ({guideline.kcalMin}–{guideline.kcalMax} kcal)
                {rolling7 ? ` • 7d avg: ${formatVol(rolling7.avgDigestedMl, volUnit)}` : ''}
              </div>
            </article>

            <article className="kpi-card">
              <div className="kpi-header">
                <span className="kpi-label">Latest Day % Held Down</span>
                <span className="kpi-badge">{latestDay ? latestDay.cycleDate : '—'}</span>
              </div>
              <div className="kpi-value">
                {latestDay && latestDay.pctHeldDown !== null
                  ? `${(latestDay.pctHeldDown * 100).toFixed(1)}%`
                  : '—'}
              </div>
              <div className="kpi-meta">
                {latestDay
                  ? `${formatVol(latestDay.emesis, volUnit)} emesis logged`
                  : 'No feeds logged yet'}
              </div>
              <div className="kpi-submeta">
                {rolling3 && rolling3.pctHeldDown !== null
                  ? `3d avg: ${(rolling3.pctHeldDown * 100).toFixed(1)}% (${formatVol(rolling3.avgEmesisMl, volUnit)}/d)`
                  : 'Waiting for more days'}
              </div>
            </article>
          </section>

          <NextFeedCard
            child={child}
            feeds={allFeeds}
            daily={daily}
            guideline={guideline}
            volUnit={volUnit}
            onStartFeed={onStartNextFeed}
          />

          <TodayFeedsCard
            feeds={todayFeeds}
            allFeeds={allFeeds}
            cycleDate={currentCycleDate}
            volUnit={volUnit}
            timeZone={child.timezone}
            onLogNew={() => onNavigate('log')}
            onEdit={setEditingFeed}
            onDelete={handleDelete}
          />

          <UsualIntakeByHourCard
            child={child}
            feeds={allFeeds}
            daily={daily}
            volUnit={volUnit}
            isDark={theme === 'dark'}
          />

          <DailyCharts
            daily={daily}
            range={range}
            onChangeRange={setRange}
            volUnit={volUnit}
            isDark={theme === 'dark'}
            guideline={guideline}
            betweenCharts={
              <GrowthChartCard
                child={child}
                weights={weights}
                volUnit={volUnit}
                isDark={theme === 'dark'}
                guideline={guideline}
              />
            }
          />

          <DailySummaryTable
            daily={daily}
            allFeeds={allFeeds}
            volUnit={volUnit}
            timeZone={child.timezone}
            onEdit={setEditingFeed}
            onDelete={handleDelete}
          />

          <LogCheckWarnings feeds={allFeeds} daily={daily} dismissedKeys={dismissedWarnings} />

          <ArchivalDrawer
            allFeeds={allFeeds}
            daily={daily}
            range={range}
            volUnit={volUnit}
            isDark={theme === 'dark'}
            guideline={guideline}
            dob={child.dob}
            timeZone={child.timezone}
          />
        </main>
      )}

      <footer className="footer">
        <span>Live data from PostgreSQL</span>
        <span className="sep">•</span>
        <a href={getExportCsvUrl()} download="siena-feeds.csv">
          Export CSV
        </a>
        <span className="sep">•</span>
        <button type="button" className="footer-issue-btn" onClick={onReportIssue}>
          Report an issue
        </button>
        <span className="sep">•</span>
        <a
          href="#/backlog"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('backlog');
          }}
        >
          Backlog
        </a>
        {hiddenWarningCount > 0 && (
          <>
            <span className="sep">•</span>
            <button
              type="button"
              className="footer-restore-btn"
              onClick={() => clearWarningsMut.mutate()}
            >
              Restore {hiddenWarningCount} dismissed alert{hiddenWarningCount === 1 ? '' : 's'}
            </button>
          </>
        )}
      </footer>

      <EditFeedModal
        feed={editingFeed}
        onClose={() => setEditingFeed(null)}
        onDeleted={(f) => setUndoFeed(f)}
      />

      <UndoToast
        message={undoFeed ? `Deleted ${formatVol(undoFeed.bottleMl, volUnit)} feed` : null}
        onUndo={handleUndo}
        onDismiss={() => setUndoFeed(null)}
      />
    </div>
  );
}
