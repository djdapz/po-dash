import { useMemo, useState } from 'react';
import '../styles/backlog.css';
import {
  computeCycleDate,
  computeDailySchedule,
  computeIntakeGuideline,
  type ComputedFeed,
  type EarlyWakePlan,
  type EveningPlanChoice,
  type FeedRecord,
  type SleepLog,
} from '@po/shared';
import { getExportCsvUrl } from '../features/feeds/api';
import { useDeleteFeed, useFeeds, useRestoreFeed } from '../features/feeds/queries';
import { useBootstrap, useClearDismissedWarnings } from '../features/profile/queries';
import {
  useCreateSleep,
  useDeleteSleep,
  useRestoreSleep,
  useSleepLogs,
  useUpdateSleep,
} from '../features/schedule/queries';
import { RightNowCard } from '../features/schedule/RightNowCard';
import { TodayScheduleCard } from '../features/schedule/TodayScheduleCard';
import { getNow, getNowMs } from '../lib/clock';
import { computeCarryOverExpiry, computeQuietWarnings, computeRollingStats } from '../lib/dashboardMath';
import { formatVol, formatVolRange, type VolUnit } from '../lib/format';
import { ArchivalDrawer } from '../components/ArchivalDrawer';
import { AssumptionsCard } from '../components/AssumptionsCard';
import { CarryOverBanner } from '../components/CarryOverBanner';
import { DailyCharts } from '../components/DailyCharts';
import { DailySummaryTable } from '../components/DailySummaryTable';
import { EditFeedModal } from '../components/EditFeedModal';
import { GrowthChartCard } from '../components/GrowthChartCard';
import { HeroIntakeCard } from '../components/HeroIntakeCard';
import { LogCheckWarnings } from '../components/LogCheckWarnings';
import { NextFeedCard } from '../components/NextFeedCard';
import { Topbar } from '../components/Topbar';
import { UndoToast } from '../components/UndoToast';
import { UsualIntakeByHourCard } from '../components/UsualIntakeByHourCard';

interface LogPrefill {
  bottleMl?: number | null;
  attachCarryOver?: boolean;
  addedFreshMl?: number | null;
}

type ToastState =
  | { kind: 'deleted'; feed: ComputedFeed }
  | { kind: 'deleted_sleep'; sleep: SleepLog }
  | { kind: 'created_sleep'; sleep: SleepLog; message: string }
  | { kind: 'ended_sleep'; sleepId: string; prevEndedAt: string | null; message: string }
  | { kind: 'logged'; feed: FeedRecord }
  | { kind: 'dumped'; amountMl: number }
  | { kind: 'dismissed_assumed'; iso: string; message: string }
  | { kind: 'notice'; message: string }
  | null;

const DISMISSED_ASSUMED_KEY = 'po-dismissed-assumed-iso';

function readDismissedAssumed(): string[] {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_ASSUMED_KEY);
    if (!raw) return [];
    if (raw.startsWith('[')) {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    }
    return [raw];
  } catch {
    return [];
  }
}

function writeDismissedAssumed(isos: string[]): void {
  try {
    if (isos.length > 0) window.sessionStorage.setItem(DISMISSED_ASSUMED_KEY, JSON.stringify(isos));
    else window.sessionStorage.removeItem(DISMISSED_ASSUMED_KEY);
  } catch {
    // ignore storage errors
  }
}

interface DashboardPageProps {
  volUnit: VolUnit;
  onChangeVolUnit: (u: VolUnit) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onReportIssue: () => void;
  onStartNextFeed: (prefill: LogPrefill) => void;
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
  const [toast, setToast] = useState<ToastState>(null);
  const [earlyWakeOpen, setEarlyWakeOpen] = useState(false);
  const [previewEarlyPlan, setPreviewEarlyPlan] = useState<EarlyWakePlan>('A');
  const [eveningPlan, setEveningPlan] = useState<EveningPlanChoice | null>(null);
  const [catchUpOpen, setCatchUpOpen] = useState(false);
  const [dismissedAssumedIsos, setDismissedAssumedIsos] = useState<string[]>(() =>
    readDismissedAssumed()
  );

  const bootQuery = useBootstrap();
  const feedsQuery = useFeeds('all');
  const sleepQuery = useSleepLogs(14);
  const deleteMut = useDeleteFeed();
  const restoreMut = useRestoreFeed();
  const createSleepMut = useCreateSleep();
  const updateSleepMut = useUpdateSleep();
  const deleteSleepMut = useDeleteSleep();
  const restoreSleepMut = useRestoreSleep();
  const clearWarningsMut = useClearDismissedWarnings();

  const isLoading = bootQuery.isPending || feedsQuery.isPending;
  const error = bootQuery.error || feedsQuery.error;
  const syncStatus = error ? 'error' : bootQuery.isFetching || feedsQuery.isFetching ? 'syncing' : 'live';

  const child = bootQuery.data?.child;
  const weights = bootQuery.data?.weights ?? [];
  const dismissedWarnings = bootQuery.data?.dismissedWarnings ?? [];
  const allFeeds = feedsQuery.data?.feeds ?? [];
  const daily = feedsQuery.data?.daily ?? [];
  const sleepLogs = sleepQuery.data?.sleepLogs ?? [];

  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const currentCycleDate = child ? computeCycleDate(getNow(), child.timezone, child.dayStartHour) : '';
  const todayFeeds = useMemo(
    () => allFeeds.filter((f) => f.cycleDate === currentCycleDate),
    [allFeeds, currentCycleDate]
  );

  const guideline = useMemo(
    () => (child ? computeIntakeGuideline(latestWeightGrams, child.dob, currentCycleDate) : null),
    [child, latestWeightGrams, currentCycleDate]
  );

  const schedule = useMemo(
    () =>
      child
        ? computeDailySchedule({
            child,
            feeds: allFeeds,
            sleepLogs,
            daily,
            guideline,
            now: getNow(),
            previewEarlyPlan,
            eveningPlan,
            dismissedAssumedStartIsos: dismissedAssumedIsos,
          })
        : null,
    [child, allFeeds, sleepLogs, daily, guideline, previewEarlyPlan, eveningPlan, dismissedAssumedIsos]
  );

  const carryOverExpiry = useMemo(
    () => computeCarryOverExpiry(allFeeds, getNow()),
    [allFeeds]
  );

  const planComparison = useMemo(() => {
    if (!child || !schedule || !earlyWakeOpen || schedule.earlyWake?.tier !== 'borderline') {
      return null;
    }
    const schedA =
      previewEarlyPlan === 'A'
        ? schedule
        : computeDailySchedule({
            child,
            feeds: allFeeds,
            sleepLogs,
            daily,
            guideline,
            now: getNow(),
            previewEarlyPlan: 'A',
            dismissedAssumedStartIsos: dismissedAssumedIsos,
          });
    const schedB =
      previewEarlyPlan === 'B'
        ? schedule
        : computeDailySchedule({
            child,
            feeds: allFeeds,
            sleepLogs,
            daily,
            guideline,
            now: getNow(),
            previewEarlyPlan: 'B',
            dismissedAssumedStartIsos: dismissedAssumedIsos,
          });
    const nextNapA = schedA.timeline.find((r) => r.status === 'proj' && r.kind === 'sleep' && !r.isBedtime);
    const nextNapB = schedB.timeline.find((r) => r.status === 'proj' && r.kind === 'sleep' && !r.isBedtime);
    return {
      planA: {
        nextFeedIso: schedA.nextFeedTargetIso,
        nextFeedMl: schedA.nextFeedTargetMl,
        nextNapIso: nextNapA?.startIso ?? null,
        asleepIso: schedA.projectedAsleepIso,
      },
      planB: {
        nextFeedIso: schedB.nextFeedTargetIso,
        nextFeedMl: schedB.nextFeedTargetMl,
        nextNapIso: nextNapB?.startIso ?? null,
        asleepIso: schedB.projectedAsleepIso,
      },
    };
  }, [child, schedule, earlyWakeOpen, previewEarlyPlan, allFeeds, sleepLogs, daily, guideline, dismissedAssumedIsos]);

  const canReopenEarlyWake = useMemo(() => {
    if (!schedule || schedule.phase !== 'awake' || !schedule.earlyWake) return false;
    const nowMs = getNowMs();
    const recentShortNap = sleepLogs.some((s) => {
      if (s.deletedAt || s.kind !== 'nap' || !s.endedAt) return false;
      const durMin = (Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000;
      const agoMin = (nowMs - Date.parse(s.endedAt)) / 60_000;
      return durMin > 0 && durMin < 55 && agoMin >= 0 && agoMin <= 30;
    });
    return recentShortNap;
  }, [schedule, sleepLogs]);

  const rolling3 = useMemo(() => computeRollingStats(daily, 3), [daily]);
  const rolling7 = useMemo(() => computeRollingStats(daily, 7), [daily]);
  const rolling3InGoal = Boolean(
    rolling3 &&
      guideline &&
      (rolling3.avgDigestedKcal !== null
        ? rolling3.avgDigestedKcal >= guideline.kcalMin && rolling3.avgDigestedKcal <= guideline.kcalMax
        : rolling3.avgDigestedMl >= guideline.mlMin && rolling3.avgDigestedMl <= guideline.mlMax)
  );
  const rolling3AboveGoal = Boolean(
    rolling3 &&
      guideline &&
      (rolling3.avgDigestedKcal !== null
        ? rolling3.avgDigestedKcal > guideline.kcalMax
        : rolling3.avgDigestedMl > guideline.mlMax)
  );
  const hiddenWarningCount = useMemo(() => {
    const dismissedSet = new Set(dismissedWarnings);
    return computeQuietWarnings(allFeeds, daily).filter((w) => dismissedSet.has(w.key)).length;
  }, [allFeeds, daily, dismissedWarnings]);

  const handleRefresh = () => {
    void bootQuery.refetch();
    void feedsQuery.refetch();
    void sleepQuery.refetch();
  };

  const handleDelete = (feed: ComputedFeed) => {
    deleteMut.mutate(feed.id, {
      onSuccess: () => setToast({ kind: 'deleted', feed }),
    });
  };

  const handleDismissAssumed = (assumedStartIso: string, reason: 'awake' | 'removed' = 'awake') => {
    setDismissedAssumedIsos((prev) => {
      const next = prev.includes(assumedStartIso) ? prev : [...prev, assumedStartIso];
      writeDismissedAssumed(next);
      return next;
    });
    setToast({
      kind: 'dismissed_assumed',
      iso: assumedStartIso,
      message: reason === 'removed' ? 'Removed assumed nap' : 'Marked still awake — schedule updated',
    });
  };

  const handleCreateSleep = (
    kind: 'nap' | 'night' | 'day_wake',
    startedAt: string,
    endedAt?: string | null
  ) => {
    const createdMs = Date.parse(startedAt);
    setDismissedAssumedIsos((prev) => {
      const next = prev.filter((iso) => Math.abs(Date.parse(iso) - createdMs) > 45 * 60_000);
      writeDismissedAssumed(next);
      return next;
    });
    setEveningPlan(null);
    createSleepMut.mutate(
      { kind, startedAt, endedAt: endedAt ?? null },
      {
        onSuccess: (res) => {
          const message =
            kind === 'nap'
              ? endedAt
                ? 'Nap logged — schedule updated'
                : 'Nap started'
              : kind === 'night'
                ? 'Night sleep started'
                : 'Morning started — schedule rerouted';
          setToast({ kind: 'created_sleep', sleep: res.sleepLog, message });
        },
      }
    );
  };

  const handleEndSleep = (
    sleepId: string,
    endedAt: string,
    openEarlyIfShort: boolean,
    startedAt?: string
  ) => {
    setEveningPlan(null);
    const prevEndedAt = sleepLogs.find((s) => s.id === sleepId)?.endedAt ?? null;
    const patch: { startedAt?: string; endedAt: string } = { endedAt };
    if (startedAt) patch.startedAt = startedAt;
    updateSleepMut.mutate(
      { id: sleepId, patch },
      {
        onSuccess: () => {
          if (openEarlyIfShort) {
            setPreviewEarlyPlan('A');
            setEarlyWakeOpen(true);
          } else {
            setToast({
              kind: 'ended_sleep',
              sleepId,
              prevEndedAt,
              message: 'Wake logged',
            });
          }
        },
      }
    );
  };

  const handleCompleteAssumedNap = (
    startedAt: string,
    endedAt: string,
    openEarlyIfShort: boolean
  ) => {
    const createdMs = Date.parse(startedAt);
    setDismissedAssumedIsos((prev) => {
      const next = prev.filter((iso) => Math.abs(Date.parse(iso) - createdMs) > 45 * 60_000);
      writeDismissedAssumed(next);
      return next;
    });
    setEveningPlan(null);
    createSleepMut.mutate(
      { kind: 'nap', startedAt, endedAt },
      {
        onSuccess: (res) => {
          if (openEarlyIfShort) {
            setPreviewEarlyPlan('A');
            setEarlyWakeOpen(true);
          } else {
            setToast({
              kind: 'created_sleep',
              sleep: res.sleepLog,
              message: 'Nap logged — schedule updated',
            });
          }
        },
      }
    );
  };

  const handleUpdateSleep = (id: string, patch: { startedAt?: string; endedAt?: string | null }) => {
    updateSleepMut.mutate(
      { id, patch },
      {
        onSuccess: () => setToast({ kind: 'notice', message: 'Sleep updated — schedule rerouted' }),
      }
    );
  };

  const handleDeleteSleep = (sleep: SleepLog) => {
    deleteSleepMut.mutate(sleep.id, {
      onSuccess: () => setToast({ kind: 'deleted_sleep', sleep }),
    });
  };

  const handleToastAction = () => {
    if (!toast) return;
    if (toast.kind === 'deleted') {
      restoreMut.mutate(toast.feed.id, {
        onSuccess: () => setToast(null),
      });
    } else if (toast.kind === 'deleted_sleep') {
      restoreSleepMut.mutate(toast.sleep.id, {
        onSuccess: () => setToast(null),
      });
    } else if (toast.kind === 'created_sleep') {
      deleteSleepMut.mutate(toast.sleep.id, {
        onSuccess: () => setToast(null),
      });
    } else if (toast.kind === 'ended_sleep') {
      updateSleepMut.mutate(
        { id: toast.sleepId, patch: { endedAt: toast.prevEndedAt } },
        { onSuccess: () => setToast(null) }
      );
    } else if (toast.kind === 'logged') {
      deleteMut.mutate(toast.feed.id, {
        onSuccess: () => setToast(null),
      });
    } else if (toast.kind === 'dismissed_assumed') {
      const restoreIso = toast.iso;
      setDismissedAssumedIsos((prev) => {
        const next = prev.filter((v) => v !== restoreIso);
        writeDismissedAssumed(next);
        return next;
      });
      setToast(null);
    } else {
      setToast(null);
    }
  };

  const isSleepBusy =
    createSleepMut.isPending || updateSleepMut.isPending || deleteSleepMut.isPending;

  const subtitle = isLoading
    ? 'Syncing live feeding log…'
    : `${allFeeds.length} feed${allFeeds.length === 1 ? '' : 's'} across ${daily.length} day${daily.length === 1 ? '' : 's'}`;

  return (
    <div className="app-shell">
      <Topbar
        mode="dashboard"
        title="Siena Feeding Overview"
        subtitle={subtitle}
        syncStatus={syncStatus}
        isRefreshing={!isLoading && (bootQuery.isFetching || feedsQuery.isFetching)}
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

      {isLoading || !child || !guideline || !schedule ? (
        <div className="card web-loading-card">Loading Siena&apos;s feeding dashboard…</div>
      ) : (
        <main id="dashboard" className="dashboard">
          <CarryOverBanner
            child={child}
            feeds={allFeeds}
            volUnit={volUnit}
            onPartialCarryOver={() => onStartNextFeed({ attachCarryOver: true })}
            onQuickLogged={(feed) => setToast({ kind: 'logged', feed })}
            onMarkedDumped={(amountMl) => setToast({ kind: 'dumped', amountMl })}
          />

          <div className="cockpit-grid">
            <RightNowCard
              schedule={schedule}
              timeZone={child.timezone}
              volUnit={volUnit}
              carryOverExpiry={carryOverExpiry}
              planComparison={planComparison}
              canReopenEarlyWake={canReopenEarlyWake}
              earlyWakeOpen={earlyWakeOpen}
              previewEarlyPlan={previewEarlyPlan}
              isBusy={isSleepBusy}
              onChangeEarlyWakeOpen={setEarlyWakeOpen}
              onChangePreviewPlan={setPreviewEarlyPlan}
              onChangeEveningPlan={setEveningPlan}
              onCreateSleep={handleCreateSleep}
              onEndSleep={handleEndSleep}
              onCompleteAssumedNap={handleCompleteAssumedNap}
              onDismissAssumed={handleDismissAssumed}
              onStartFeed={(prefill) => onStartNextFeed(prefill)}
            />

            <section className="hero-section-wrap" aria-label="Today's intake">
              <HeroIntakeCard
                child={child}
                latestWeightGrams={latestWeightGrams}
                daily={daily}
                volUnit={volUnit}
              />
            </section>

            <NextFeedCard
              child={child}
              latestWeightGrams={latestWeightGrams}
              feeds={allFeeds}
              daily={daily}
              guideline={guideline}
              schedule={schedule}
              carryOverExpiry={carryOverExpiry}
              volUnit={volUnit}
              onStartFeed={onStartNextFeed}
            />
          </div>

          <TodayScheduleCard
            schedule={schedule}
            feeds={todayFeeds}
            allFeeds={allFeeds}
            cycleDate={currentCycleDate}
            volUnit={volUnit}
            timeZone={child.timezone}
            guidelineMinMl={guideline.mlMin}
            guidelineMaxMl={guideline.mlMax}
            catchUpOpen={catchUpOpen}
            isBusy={isSleepBusy}
            onToggleCatchUp={setCatchUpOpen}
            onOpenSettings={() => onNavigate('settings')}
            onEditFeed={setEditingFeed}
            onDeleteFeed={handleDelete}
            onStartFeed={onStartNextFeed}
            onCreateSleep={handleCreateSleep}
            onUpdateSleep={handleUpdateSleep}
            onDeleteSleep={handleDeleteSleep}
            onDismissAssumed={handleDismissAssumed}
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
            aboveCharts={
              <article className="kpi-card card-full rolling-avg-card">
                <div className="kpi-header">
                  <span className="kpi-label">3-Day Avg Intake</span>
                  <span className={`kpi-badge ${rolling3InGoal || rolling3AboveGoal ? 'good' : 'warn'}`}>
                    {rolling3AboveGoal ? 'Above Goal' : rolling3InGoal ? 'In Goal' : 'Below Min'}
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
            }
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

          <AssumptionsCard
            child={child}
            weights={weights}
            guideline={guideline}
            onOpenSettings={() => onNavigate('settings')}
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
        onDeleted={(f) => setToast({ kind: 'deleted', feed: f })}
      />

      <UndoToast
        message={
          !toast
            ? null
            : toast.kind === 'deleted'
              ? `Deleted ${formatVol(toast.feed.bottleMl, volUnit)} feed`
              : toast.kind === 'deleted_sleep'
                ? `Deleted ${toast.sleep.kind === 'nap' ? 'nap' : toast.sleep.kind === 'day_wake' ? 'morning wake' : 'sleep entry'}`
                : toast.kind === 'created_sleep' || toast.kind === 'ended_sleep'
                  ? toast.message
                  : toast.kind === 'logged'
                    ? `Logged ${formatVol(toast.feed.bottleMl, volUnit)} finished`
                    : toast.kind === 'dumped'
                      ? `Marked ${formatVol(toast.amountMl, volUnit)} carryover dumped`
                      : toast.message
        }
        actionLabel={toast?.kind === 'dumped' || toast?.kind === 'notice' ? null : 'Undo'}
        onUndo={handleToastAction}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
