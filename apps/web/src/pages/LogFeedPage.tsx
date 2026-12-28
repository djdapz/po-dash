import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCycleDate,
  computeHourlyIntakeProfile,
  getLocalTimeParts,
  hourToSlotIndex,
  type ComputedFeed,
  type LeftoverAction,
  type StickyLeftoverAction,
} from '@po/shared';
import { computeCarryOverExpiry } from '../lib/dashboardMath';
import {
  formatClockTime,
  formatDurationMs,
  formatVol,
  formatVolUnitLabel,
  logOzToMl,
  mlToLogOz,
  roundClean,
  safeLocalStorageGet,
  safeLocalStorageSet,
  toLocalDateInputValue,
  toLocalTimeInputValue,
  type VolUnit,
} from '../lib/format';
import {
  useBootstrap,
  useCreateFeed,
  useDeleteFeed,
  useFeeds,
  useReplaceBottleTares,
  useRestoreFeed,
} from '../lib/queries';
import { EditFeedModal } from '../components/EditFeedModal';
import { Topbar } from '../components/Topbar';
import { UndoToast } from '../components/UndoToast';

interface LogFeedPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog') => void;
  onReportIssue: () => void;
  initialBottleMl?: number | null;
  onClearInitialBottle?: () => void;
}

const LOG_VOL_UNIT_KEY = 'po-log-vol-unit';
const LOG_BOTTLE_MATERIAL_KEY = 'po-log-bottle-material';
const TIMER_KEY = 'po-active-feed-start';
const SCALE_EMPTY_TOLERANCE_G = 1;
const ADDITION_OPTIONS = ['Reflux Meds', 'Veg Oil', 'Multivitamin'];

const BOTTLE_PRESETS: Record<VolUnit, number[]> = {
  ml: [85, 90, 95, 100, 105, 110],
  oz: [2.5, 3, 3.5, 4, 4.5, 5],
};
const TOPUP_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 20, 30, 40, 50, 60],
  oz: [0, 0.5, 1, 1.5, 2, 2.5],
};
const NF_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 5, 10, 15, 20, 30, 40],
  oz: [0, 0.25, 0.5, 0.75, 1, 1.5, 2],
};
const EMESIS_PRESETS: Record<VolUnit, number[]> = {
  ml: [2, 5, 10, 15, 25],
  oz: [0.1, 0.25, 0.5, 0.75, 1],
};

function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function LogFeedPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
  initialBottleMl = null,
  onClearInitialBottle,
}: LogFeedPageProps) {
  const [volUnit, setVolUnit] = useState<VolUnit>(() =>
    safeLocalStorageGet(LOG_VOL_UNIT_KEY) === 'oz' ? 'oz' : 'ml'
  );

  const bootQuery = useBootstrap();
  const feedsQuery = useFeeds('all');
  const createFeedMut = useCreateFeed();
  const deleteFeedMut = useDeleteFeed();
  const restoreFeedMut = useRestoreFeed();
  const replaceTaresMut = useReplaceBottleTares();

  const child = bootQuery.data?.child;
  const bottleTares = bootQuery.data?.bottleTares ?? [];
  const allFeeds = feedsQuery.data?.feeds ?? [];

  // Canonical mL backing state
  const [bottleMl, setBottleMl] = useState<number>(100);
  const [addedFreshMl, setAddedFreshMl] = useState<number>(0);
  const [notFinishedMl, setNotFinishedMl] = useState<number>(0);
  const [emesisMl, setEmesisMl] = useState<number>(0);
  const [initializedDefaults, setInitializedDefaults] = useState(false);

  // Carry-over opt-in state (never auto-attaches)
  const [usingCarryOver, setUsingCarryOver] = useState(false);
  const [expiredConfirmed, setExpiredConfirmed] = useState(false);

  // Leftover disposition & settings
  const [feedLeftoverAction, setFeedLeftoverAction] = useState<LeftoverAction>('discarded');
  const [defaultLeftoverAction, setDefaultLeftoverAction] = useState<StickyLeftoverAction>('discarded');
  const [fortKcal, setFortKcal] = useState<number | null>(null);
  const [bottleType, setBottleType] = useState<string | null>(null);
  const [nippleType, setNippleType] = useState<string | null>(null);

  // Additions & note
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [additions, setAdditions] = useState<string[]>([]);
  const [note, setNote] = useState('');

  // Time Started
  const [timeMode, setTimeMode] = useState<'auto45' | 'custom' | 'slider'>('auto45');
  const [minutesAgo, setMinutesAgo] = useState<number>(45);
  const [customTime, setCustomTime] = useState<string>(() => toLocalTimeInputValue(new Date()));
  const [customDate, setCustomDate] = useState<string>(() => toLocalDateInputValue(new Date()));

  // Optional 1-tap feed start timer
  const [timerStartMs, setTimerStartMs] = useState<number | null>(() => {
    const raw = Number(safeLocalStorageGet(TIMER_KEY));
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (Date.now() - raw > 6 * 60 * 60 * 1000) return null;
    return raw;
  });

  // First-class bottle material tare + optional 1-click bottle-weight inclusion on both fields
  const [bottleScaleMode, setBottleScaleMode] = useState(false);
  const [bottleScaleWeightG, setBottleScaleWeightG] = useState('');
  const lastBottleRawRef = useRef('');
  const bottleEditedWhileOffRef = useRef(false);

  const [scaleMode, setScaleMode] = useState(false);
  const [scaleWeightG, setScaleWeightG] = useState('');
  const [selectedTareLabel, setSelectedTareLabel] = useState<string | null>(() =>
    safeLocalStorageGet(LOG_BOTTLE_MATERIAL_KEY) || null
  );
  const [editingTares, setEditingTares] = useState(false);
  const [draftGlassG, setDraftGlassG] = useState('160');
  const [draftPlasticG, setDraftPlasticG] = useState('54.54');
  const lastNfRawRef = useRef('');
  const nfEditedWhileOffRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Banners, modal & Undo toast
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{ feedId: string; summary: string } | null>(null);
  const [editingFeed, setEditingFeed] = useState<ComputedFeed | null>(null);
  const [undoFeed, setUndoFeed] = useState<ComputedFeed | null>(null);
  const submittingRef = useRef(false);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const clearSubmittedLock = () => {
    if (justSubmitted) setJustSubmitted(false);
  };

  useEffect(() => {
    if (!child || initializedDefaults) return;
    if (!bottleEditedWhileOffRef.current && !bottleScaleMode) {
      setBottleMl(initialBottleMl && initialBottleMl > 0 ? initialBottleMl : child.defaultBottleMl);
    }
    setDefaultLeftoverAction(child.defaultLeftoverAction);
    setFeedLeftoverAction(child.defaultLeftoverAction);
    setFortKcal(child.defaultFortificationKcal);
    setBottleType(child.defaultBottleType);
    setNippleType(child.defaultNippleType);
    setInitializedDefaults(true);
  }, [child, initializedDefaults, initialBottleMl, bottleScaleMode]);

  useEffect(() => {
    if (initializedDefaults && initialBottleMl && initialBottleMl > 0) {
      setBottleMl(initialBottleMl);
    }
  }, [initializedDefaults, initialBottleMl]);

  useEffect(() => {
    const glass = bottleTares.find((t) => t.label.toLowerCase() === 'glass');
    const plastic = bottleTares.find((t) => t.label.toLowerCase() === 'plastic');
    if (glass) setDraftGlassG(String(glass.tareGrams));
    if (plastic) setDraftPlasticG(String(plastic.tareGrams));
    if (
      bottleTares.length > 0 &&
      (!selectedTareLabel || !bottleTares.some((t) => t.label === selectedTareLabel))
    ) {
      setSelectedTareLabel(bottleTares[0].label);
    }
  }, [bottleTares, selectedTareLabel]);

  const handleSelectTare = (label: string) => {
    setSelectedTareLabel(label);
    safeLocalStorageSet(LOG_BOTTLE_MATERIAL_KEY, label);
  };

  const handleChangeVolUnit = (next: VolUnit) => {
    setVolUnit(next);
    safeLocalStorageSet(LOG_VOL_UNIT_KEY, next);
  };

  const pendingCarryOver = useMemo(() => computeCarryOverExpiry(allFeeds, new Date()), [allFeeds]);
  const hasOfferableCarryOver = Boolean(pendingCarryOver && !pendingCarryOver.isStale);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Resolve exact startedAt timestamp based on timer / preset / slider / custom inputs
  const resolvedStart = useMemo(() => {
    if (timeMode === 'custom') {
      const dt = new Date(`${customDate}T${customTime || '12:00'}:00`);
      return {
        date: Number.isNaN(dt.getTime()) ? new Date(nowMs) : dt,
        inferred: false,
      };
    }
    if (timeMode === 'auto45') {
      return {
        date: new Date(nowMs - 45 * 60 * 1000),
        inferred: true,
      };
    }
    return {
      date: new Date(nowMs - minutesAgo * 60 * 1000),
      inferred: false,
    };
  }, [timeMode, customDate, customTime, minutesAgo, nowMs]);

  const timePreviewLabel = useMemo(() => {
    const clockStr = formatClockTime(resolvedStart.date, child?.timezone);
    const crossedDay = toLocalDateInputValue(resolvedStart.date) !== toLocalDateInputValue(new Date(nowMs));
    const dateStr = resolvedStart.date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
    if (timeMode === 'auto45') {
      return crossedDay
        ? `~45m ago (auto · ${clockStr} · ${dateStr})`
        : `~45m ago (auto · ${clockStr})`;
    }
    if (timeMode === 'custom') {
      return crossedDay ? `${clockStr} · ${dateStr}` : clockStr;
    }
    const relStr = `${formatDurationMs(minutesAgo * 60_000)} ago`;
    return crossedDay ? `${clockStr} (${relStr} · ${dateStr})` : `${clockStr} (${relStr})`;
  }, [resolvedStart.date, child?.timezone, nowMs, timeMode, minutesAgo]);

  const carryOverExpiredForStart = useMemo(() => {
    if (!pendingCarryOver) return false;
    return resolvedStart.date.getTime() > pendingCarryOver.expiresAt.getTime();
  }, [pendingCarryOver, resolvedStart]);

  // First-class bottle tare calculation for both Amount in Bottle and Amount Not Finished
  const selectedTare = bottleTares.find((t) => t.label === selectedTareLabel) ?? bottleTares[0] ?? null;

  const computeTareDiff = (enabled: boolean, rawWeight: string) => {
    if (!enabled) return null;
    if (!rawWeight.trim() || !selectedTare) return { status: 'incomplete' as const };
    const gross = Number(rawWeight);
    if (!Number.isFinite(gross)) return { status: 'invalid' as const };
    const diff = gross - selectedTare.tareGrams;
    if (diff < -SCALE_EMPTY_TOLERANCE_G) {
      return { status: 'below_tare' as const, diff };
    }
    const clampedMl = diff <= 0 ? 0 : roundClean(diff, 1);
    return { status: 'ok' as const, ml: clampedMl };
  };

  const bottleScaleResult = useMemo(
    () => computeTareDiff(bottleScaleMode && !usingCarryOver, bottleScaleWeightG),
    [bottleScaleMode, usingCarryOver, bottleScaleWeightG, selectedTare]
  );

  const scaleResult = useMemo(
    () => computeTareDiff(scaleMode, scaleWeightG),
    [scaleMode, scaleWeightG, selectedTare]
  );

  const effectiveBottleMl =
    bottleScaleMode && !usingCarryOver
      ? bottleScaleResult?.status === 'ok'
        ? bottleScaleResult.ml
        : 0
      : bottleMl;

  const activeTotalBottleMl =
    usingCarryOver && pendingCarryOver
      ? roundClean(pendingCarryOver.amountMl + addedFreshMl, 1)
      : effectiveBottleMl;

  const effectiveLeftoverMl = scaleMode
    ? scaleResult?.status === 'ok'
      ? scaleResult.ml
      : 0
    : notFinishedMl;

  const previewPO = Math.max(0, activeTotalBottleMl - effectiveLeftoverMl);
  const previewDigested = Math.max(
    0,
    activeTotalBottleMl - (feedLeftoverAction === 'discarded' || feedLeftoverAction === 'carry_over' ? effectiveLeftoverMl : 0) - emesisMl
  );

  const displayBottleVal = (ml: number) =>
    volUnit === 'oz' ? String(mlToLogOz(ml)) : String(roundClean(ml, 1));

  const handleToggleBottleScaleMode = () => {
    if (!bottleScaleMode) {
      const raw = lastBottleRawRef.current.trim();
      const parsed = Number(raw);
      if (
        bottleEditedWhileOffRef.current &&
        raw &&
        Number.isFinite(parsed) &&
        parsed > (selectedTare?.tareGrams ?? 0)
      ) {
        setBottleScaleWeightG(raw);
      }
      setBottleScaleMode(true);
      return;
    }
    bottleEditedWhileOffRef.current = false;
    if (bottleScaleResult?.status === 'ok') {
      setBottleMl(bottleScaleResult.ml);
      lastBottleRawRef.current = String(bottleScaleResult.ml);
    }
    setBottleScaleMode(false);
  };

  const handleToggleScaleMode = () => {
    if (!scaleMode) {
      // Adopt a freshly typed positive value (e.g. 178) into scale weight without clearing
      const raw = lastNfRawRef.current.trim();
      const parsed = Number(raw);
      if (nfEditedWhileOffRef.current && raw && Number.isFinite(parsed) && parsed > 0) {
        setScaleWeightG(raw);
      }
      setScaleMode(true);
      return;
    }

    // Exiting scale mode: carry valid leftover into normal input, and keep scaleWeightG & tare intact
    nfEditedWhileOffRef.current = false;
    if (scaleResult?.status === 'ok') {
      setNotFinishedMl(scaleResult.ml);
      lastNfRawRef.current = String(scaleResult.ml);
    }
    setScaleMode(false);
  };

  const handleToggleTimer = () => {
    if (timerStartMs) {
      const elapsedMin = Math.max(5, Math.min(120, Math.round((Date.now() - timerStartMs) / 60_000)));
      setMinutesAgo(elapsedMin);
      setTimeMode('slider');
      setTimerStartMs(null);
      safeLocalStorageSet(TIMER_KEY, '');
    } else {
      const now = Date.now();
      setTimerStartMs(now);
      safeLocalStorageSet(TIMER_KEY, String(now));
    }
  };

  const handleSaveTares = async () => {
    const g = Number(draftGlassG);
    const p = Number(draftPlasticG);
    if (!Number.isFinite(g) || g <= 0 || !Number.isFinite(p) || p <= 0) {
      setErrorBanner('Enter positive tare weights (g) for Glass and Plastic.');
      return;
    }
    await replaceTaresMut.mutateAsync([
      { label: 'Glass', tareGrams: g, sortOrder: 1 },
      { label: 'Plastic', tareGrams: p, sortOrder: 2 },
    ]);
    setEditingTares(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || createFeedMut.isPending || justSubmitted) return;
    setErrorBanner(null);
    setSuccessInfo(null);

    if (bottleScaleMode && !usingCarryOver && (!selectedTare || bottleScaleResult?.status !== 'ok' || bottleScaleResult.ml <= 0)) {
      setErrorBanner('Enter a valid starting bottle scale weight greater than the empty bottle tare.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (scaleMode && (!selectedTare || scaleResult?.status !== 'ok')) {
      setErrorBanner('Enter a valid leftover scale weight ≥ empty bottle tare.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (activeTotalBottleMl <= 0) {
      setErrorBanner('Bottle volume must be greater than 0.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (usingCarryOver && pendingCarryOver && carryOverExpiredForStart && !expiredConfirmed) {
      setErrorBanner('This carry-over bottle is past the 2-hour window. Switch to a fresh bottle or tap "Yes, I used it".');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const cycleDate = child
      ? computeCycleDate(resolvedStart.date, child.timezone, child.dayStartHour)
      : undefined;

    const leftoverActionToSubmit: LeftoverAction =
      effectiveLeftoverMl > 0 ? feedLeftoverAction : defaultLeftoverAction;

    const usedCarry = Boolean(usingCarryOver && pendingCarryOver);
    const payload = {
      id: generateClientUuid(),
      startedAt: resolvedStart.date.toISOString(),
      startedAtInferred: resolvedStart.inferred,
      cycleDate,
      bottleMl: activeTotalBottleMl,
      notFinishedMl: effectiveLeftoverMl,
      leftoverAction: leftoverActionToSubmit,
      emesisMl,
      parentFeedId: usedCarry ? pendingCarryOver!.latestFeed.id : null,
      usedCarryover: hasOfferableCarryOver ? usedCarry : null,
      carryoverUsedMl: usedCarry ? Math.min(activeTotalBottleMl, pendingCarryOver!.amountMl) : 0,
      carryoverExpiredOverride: usedCarry && carryOverExpiredForStart && expiredConfirmed,
      fortificationKcal: fortKcal,
      bottleType,
      nippleType,
      additions,
      note: note.trim() || null,
      updateDefaults: true,
    };

    submittingRef.current = true;
    try {
      const res = await createFeedMut.mutateAsync(payload);
      setSuccessInfo({
        feedId: res.feed.id,
        summary: `${formatVol(activeTotalBottleMl, volUnit)} bottle · ${formatVol(previewDigested, volUnit)} digested`,
      });
      // Reset per-feed inputs & panels back to defaults (scale mode always resets off!)
      const now = new Date();
      setUsingCarryOver(false);
      setExpiredConfirmed(false);
      setAddedFreshMl(0);
      setNotFinishedMl(0);
      setEmesisMl(0);
      setAdditions([]);
      setNote('');
      setExtrasOpen(false);
      setSettingsOpen(false);
      setEditingTares(false);
      setBottleScaleMode(false);
      setBottleScaleWeightG('');
      lastBottleRawRef.current = '';
      bottleEditedWhileOffRef.current = false;
      setScaleMode(false);
      setScaleWeightG('');
      lastNfRawRef.current = '';
      nfEditedWhileOffRef.current = false;
      setTimeMode('auto45');
      setMinutesAgo(45);
      setCustomTime(toLocalTimeInputValue(now));
      setCustomDate(toLocalDateInputValue(now));
      setNowMs(now.getTime());
      setTimerStartMs(null);
      safeLocalStorageSet(TIMER_KEY, '');
      if (leftoverActionToSubmit === 'tubed' || leftoverActionToSubmit === 'discarded') {
        setDefaultLeftoverAction(leftoverActionToSubmit);
        setFeedLeftoverAction(leftoverActionToSubmit);
      } else {
        setFeedLeftoverAction(defaultLeftoverAction);
      }
      setBottleMl(usedCarry ? (child?.defaultBottleMl ?? 100) : activeTotalBottleMl);
      onClearInitialBottle?.();
      setJustSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to log feed.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      submittingRef.current = false;
    }
  };

  const recentFeeds = useMemo(() => [...allFeeds].reverse().slice(0, 8), [allFeeds]);
  const usualNowHint = useMemo(() => {
    if (!child || !allFeeds.length) return null;
    const daily = feedsQuery.data?.daily ?? [];
    const profile = computeHourlyIntakeProfile(allFeeds, daily, child.timezone, {
      days: 7,
      dayStartHour: child.dayStartHour,
    });
    if (!profile.buckets.length) return null;
    const curHour = getLocalTimeParts(new Date(nowMs), child.timezone).hour;
    const bucket = profile.buckets[hourToSlotIndex(curHour, child.dayStartHour)];
    return bucket ?? null;
  }, [child, allFeeds, feedsQuery.data?.daily, nowMs]);
  const todayCycleDate = child ? computeCycleDate(new Date(), child.timezone, child.dayStartHour) : '';
  const todayDigestedMl = useMemo(
    () =>
      allFeeds
        .filter((f) => f.cycleDate === todayCycleDate)
        .reduce((s, f) => s + f.amountDigested, 0),
    [allFeeds, todayCycleDate]
  );

  const toggleAddition = (tag: string) => {
    setAdditions((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const bottleStepMl = volUnit === 'oz' ? logOzToMl(0.5) : 5;
  const nfStepMl = volUnit === 'oz' ? logOzToMl(0.25) : 5;
  const syncStatus =
    bootQuery.error || feedsQuery.error
      ? 'error'
      : bootQuery.isFetching || feedsQuery.isFetching
        ? 'syncing'
        : 'live';

  return (
    <div className="app-shell log-shell">
      <Topbar
        mode="log"
        title="Log Feed"
        subtitle={`Today: ${formatVol(todayDigestedMl, volUnit)} digested`}
        syncStatus={syncStatus}
        isRefreshing={!bootQuery.isPending && (bootQuery.isFetching || feedsQuery.isFetching)}
        volUnit={volUnit}
        onChangeVolUnit={handleChangeVolUnit}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onNavigate={onNavigate}
      />

      {successInfo && (
        <section className="log-banner log-banner-success" role="status" aria-live="polite">
          <div className="log-banner-main">
            <strong>Feed logged!</strong>
            <span>{successInfo.summary} — saved to PostgreSQL.</span>
          </div>
          <div className="log-banner-actions">
            <button
              type="button"
              className="feed-action-btn"
              onClick={() => {
                const match = allFeeds.find((f) => f.id === successInfo.feedId);
                if (match) setEditingFeed(match);
              }}
            >
              Edit Entry
            </button>
            <button
              type="button"
              className="feed-action-btn"
              onClick={() => {
                setJustSubmitted(false);
                setSuccessInfo(null);
              }}
            >
              Log Another
            </button>
            <a
              className="log-banner-link"
              href="#/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('dashboard');
              }}
            >
              View Dashboard →
            </a>
            <button type="button" className="log-banner-dismiss" aria-label="Dismiss" onClick={() => setSuccessInfo(null)}>
              ×
            </button>
          </div>
        </section>
      )}

      {errorBanner && (
        <section className="log-banner log-banner-error" role="alert">
          <div className="log-banner-main">
            <strong>Check entry</strong>
            <span>{errorBanner}</span>
          </div>
          <button type="button" className="log-banner-dismiss" aria-label="Dismiss" onClick={() => setErrorBanner(null)}>
            ×
          </button>
        </section>
      )}

      <section
        className="log-timer-bar"
        aria-label="Feed start timer"
        onChange={clearSubmittedLock}
        onClick={clearSubmittedLock}
      >
        <div className="log-timer-info">
          <span className={timerStartMs ? 'log-timer-dot is-running' : 'log-timer-dot'} aria-hidden="true" />
          <div className="log-timer-copy">
            <span className="log-timer-title">{timerStartMs ? 'Feed timer running' : 'Starting a feed?'}</span>
            <span className="log-timer-sub">
              {timerStartMs
                ? `Started ${formatClockTime(new Date(timerStartMs), child?.timezone)} (${formatDurationMs(Date.now() - timerStartMs)} ago)`
                : 'Optional — tap when you pick up the bottle'}
            </span>
          </div>
        </div>
        <div className="log-timer-actions">
          <button type="button" className="log-timer-btn" onClick={handleToggleTimer}>
            {timerStartMs ? 'Use start time' : 'Start timer'}
          </button>
          {timerStartMs && (
            <button
              type="button"
              className="log-timer-clear"
              onClick={() => {
                setTimerStartMs(null);
                safeLocalStorageSet(TIMER_KEY, '');
              }}
            >
              Clear
            </button>
          )}
        </div>
      </section>

      <form className="log-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <section
          className="card log-card"
          onChange={clearSubmittedLock}
          onClick={clearSubmittedLock}
        >
          {/* First-class Bottle Material (shared tare weight for both fields) */}
          {bottleTares.length > 0 && (
            <>
              <div className="log-field log-bottle-material-bar">
                <div className="log-field-head">
                  <span className="log-label">Bottle</span>
                  <button
                    type="button"
                    className="log-scale-edit-btn"
                    onClick={() => setEditingTares((v) => !v)}
                  >
                    {editingTares ? 'Done' : 'Edit tares'}
                  </button>
                </div>
                <div className="log-seg-group" role="group" aria-label="Bottle material">
                  {bottleTares.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={selectedTare?.label === t.label ? 'log-seg-btn active' : 'log-seg-btn'}
                      aria-pressed={selectedTare?.label === t.label}
                      onClick={() => handleSelectTare(t.label)}
                    >
                      {t.label} · {t.tareGrams}g
                    </button>
                  ))}
                </div>
                {editingTares && (
                  <div className="log-scale-editor">
                    <div className="log-scale-editor-row">
                      <label className="log-scale-editor-field">
                        <span>Glass (g)</span>
                        <input
                          type="number"
                          className="log-text-input log-scale-num"
                          step="any"
                          value={draftGlassG}
                          onChange={(e) => setDraftGlassG(e.target.value)}
                        />
                      </label>
                      <label className="log-scale-editor-field">
                        <span>Plastic (g)</span>
                        <input
                          type="number"
                          className="log-text-input log-scale-num"
                          step="any"
                          value={draftPlasticG}
                          onChange={(e) => setDraftPlasticG(e.target.value)}
                        />
                      </label>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={replaceTaresMut.isPending}
                        onClick={() => void handleSaveTares()}
                      >
                        Save tares
                      </button>
                      <button
                        type="button"
                        className="log-scale-reset-btn"
                        disabled={replaceTaresMut.isPending}
                        onClick={() => {
                          setDraftGlassG('160');
                          setDraftPlasticG('54.54');
                          void replaceTaresMut.mutateAsync([
                            { label: 'Glass', tareGrams: 160, sortOrder: 1 },
                            { label: 'Plastic', tareGrams: 54.54, sortOrder: 2 },
                          ]);
                        }}
                      >
                        Reset defaults
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <hr className="log-divider" />
            </>
          )}

          {/* Bottle / Fresh Milk Added */}
          <div className="log-field">
            <div className="log-field-head">
              <label className="log-label" htmlFor="input-bottle-ml">
                <span>
                  {usingCarryOver
                    ? 'Fresh Milk Added'
                    : bottleScaleMode
                      ? `Amount in Bottle + ${selectedTare?.label ?? 'Bottle'}`
                      : 'Amount in Bottle'}
                </span>{' '}
                <span className="log-unit">
                  ({bottleScaleMode && !usingCarryOver ? 'g' : formatVolUnitLabel(volUnit)})
                </span>
              </label>
              <div className="log-nf-head-right">
                <span className="log-sticky-badge">
                  {usingCarryOver
                    ? 'Top-up'
                    : initialBottleMl && initialBottleMl > 0
                      ? `Suggested ${displayBottleVal(initialBottleMl)} ${formatVolUnitLabel(volUnit)}`
                      : `Default ${displayBottleVal(child?.defaultBottleMl ?? 100)} ${formatVolUnitLabel(volUnit)}`}
                </span>
                {!usingCarryOver && selectedTare && (
                  <button
                    type="button"
                    className={bottleScaleMode ? 'log-scale-toggle active' : 'log-scale-toggle'}
                    aria-pressed={bottleScaleMode}
                    aria-label="Include bottle weight in Amount in Bottle"
                    onClick={handleToggleBottleScaleMode}
                  >
                    {bottleScaleMode ? `Incl. ${selectedTare.label} (g)` : '+ Bottle (g)'}
                  </button>
                )}
              </div>
            </div>

            {hasOfferableCarryOver && pendingCarryOver && !usingCarryOver && (
              <div className="log-carryover-restore">
                <span>
                  {formatVol(pendingCarryOver.amountMl, volUnit)} leftover available
                  {pendingCarryOver.isExpired ? ' (expired past 2h)' : ` (${formatDurationMs(pendingCarryOver.remainingMs)} left)`}
                </span>
                <button
                  type="button"
                  className="log-carryover-reset"
                  onClick={() => {
                    setBottleScaleMode(false);
                    setUsingCarryOver(true);
                    setAddedFreshMl(0);
                    setExpiredConfirmed(false);
                  }}
                >
                  + Use {Math.round(pendingCarryOver.amountMl)} mL carryover
                </button>
              </div>
            )}

            {usingCarryOver && pendingCarryOver && (
              <div className="log-carryover-bar">
                <span className="log-carryover-chip">
                  <span>↳ {formatVol(pendingCarryOver.amountMl, volUnit)} carried over</span>
                  <button
                    type="button"
                    className="log-carryover-dismiss"
                    aria-label="Remove carried-over milk and use a fresh bottle"
                    onClick={() => {
                      setUsingCarryOver(false);
                      setExpiredConfirmed(false);
                    }}
                  >
                    ×
                  </button>
                </span>
                <span className="log-carryover-total">Total: {formatVol(activeTotalBottleMl, volUnit)}</span>
              </div>
            )}

            {usingCarryOver && pendingCarryOver && carryOverExpiredForStart && !expiredConfirmed && (
              <div className="log-carryover-warn" role="alert">
                <span>Carry-over is past the 2-hour window for this start time.</span>
                <div className="log-carryover-warn-actions">
                  <button
                    type="button"
                    className="log-carryover-warn-btn"
                    onClick={() => setUsingCarryOver(false)}
                  >
                    Use fresh bottle
                  </button>
                  <button
                    type="button"
                    className="log-carryover-warn-btn is-confirm"
                    onClick={() => setExpiredConfirmed(true)}
                  >
                    Yes, I used it
                  </button>
                </div>
              </div>
            )}

            <div className="log-num-row">
              <button
                type="button"
                className="log-step-btn"
                onClick={() => {
                  if (bottleScaleMode && !usingCarryOver) {
                    setBottleScaleWeightG((v) => String(Math.max(0, (Number(v) || 0) - 1)));
                  } else if (usingCarryOver) {
                    setAddedFreshMl((v) => Math.max(0, roundClean(v - bottleStepMl, 1)));
                  } else {
                    setBottleMl((v) => {
                      const next = Math.max(0, roundClean(v - bottleStepMl, 1));
                      lastBottleRawRef.current = displayBottleVal(next);
                      bottleEditedWhileOffRef.current = true;
                      return next;
                    });
                  }
                }}
              >
                {bottleScaleMode && !usingCarryOver ? '−1' : volUnit === 'oz' ? '−0.5' : '−5'}
              </button>
              <input
                id="input-bottle-ml"
                type="number"
                className="log-num-input"
                inputMode="decimal"
                min={usingCarryOver ? 0 : 1}
                step="any"
                placeholder={
                  bottleScaleMode && !usingCarryOver
                    ? String(Math.round((selectedTare?.tareGrams ?? 160) + bottleMl))
                    : undefined
                }
                value={
                  usingCarryOver
                    ? displayBottleVal(addedFreshMl)
                    : bottleScaleMode
                      ? bottleScaleWeightG
                      : displayBottleVal(bottleMl)
                }
                onChange={(e) => {
                  if (bottleScaleMode && !usingCarryOver) {
                    setBottleScaleWeightG(e.target.value);
                    return;
                  }
                  const num = Number(e.target.value);
                  if (!Number.isFinite(num)) return;
                  const ml = volUnit === 'oz' ? logOzToMl(num) : num;
                  if (usingCarryOver) {
                    setAddedFreshMl(Math.max(0, ml));
                  } else {
                    lastBottleRawRef.current = e.target.value;
                    bottleEditedWhileOffRef.current = true;
                    setBottleMl(Math.max(0, ml));
                  }
                }}
              />
              <button
                type="button"
                className="log-step-btn"
                onClick={() => {
                  if (bottleScaleMode && !usingCarryOver) {
                    setBottleScaleWeightG((v) => String((Number(v) || 0) + 1));
                  } else if (usingCarryOver) {
                    setAddedFreshMl((v) => roundClean(v + bottleStepMl, 1));
                  } else {
                    setBottleMl((v) => {
                      const next = roundClean(v + bottleStepMl, 1);
                      lastBottleRawRef.current = displayBottleVal(next);
                      bottleEditedWhileOffRef.current = true;
                      return next;
                    });
                  }
                }}
              >
                {bottleScaleMode && !usingCarryOver ? '+1' : volUnit === 'oz' ? '+0.5' : '+5'}
              </button>
            </div>

            {bottleScaleMode && !usingCarryOver ? (
              <div className="log-scale-bar">
                <div className="log-scale-meta">
                  <span className="log-scale-readout">
                    {bottleScaleResult?.status === 'ok'
                      ? `${bottleScaleWeightG}g − ${selectedTare?.tareGrams}g = ${bottleScaleResult.ml} mL milk`
                      : bottleScaleResult?.status === 'below_tare'
                        ? `Weight is below empty ${selectedTare?.label ?? 'bottle'} tare (${selectedTare?.tareGrams}g)`
                        : `Enter gross scale weight (g) incl. ${selectedTare?.label ?? 'bottle'}`}
                  </span>
                </div>
              </div>
            ) : (
              <div className="log-chips log-chips-tight">
                {(usingCarryOver ? TOPUP_PRESETS[volUnit] : BOTTLE_PRESETS[volUnit]).map((preset) => {
                  const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
                  const active = usingCarryOver
                    ? Math.abs(addedFreshMl - ml) < 0.2
                    : Math.abs(bottleMl - ml) < 0.2;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={active ? 'log-chip active' : 'log-chip'}
                      onClick={() => {
                        if (usingCarryOver) {
                          setAddedFreshMl(ml);
                        } else {
                          lastBottleRawRef.current = String(preset);
                          bottleEditedWhileOffRef.current = true;
                          setBottleMl(ml);
                        }
                      }}
                    >
                      {usingCarryOver && preset === 0 ? '0 · Leftover only' : usingCarryOver ? `+${preset}` : preset}
                    </button>
                  );
                })}
                {usingCarryOver &&
                  pendingCarryOver &&
                  (child?.defaultBottleMl ?? 100) > pendingCarryOver.amountMl + 0.5 && (
                    <button
                      type="button"
                      className="log-chip log-chip-accent"
                      onClick={() =>
                        setAddedFreshMl(
                          roundClean((child?.defaultBottleMl ?? 100) - pendingCarryOver.amountMl, 1)
                        )
                      }
                    >
                      Top to {displayBottleVal(child?.defaultBottleMl ?? 100)}
                    </button>
                  )}
              </div>
            )}
            {!usingCarryOver && usualNowHint && (
              <p className="log-usual-hint">
                Around {usualNowHint.label} (7d): usually drinks{' '}
                <strong>~{formatVol(usualNowHint.smoothMl, volUnit)}</strong> (suggested{' '}
                {formatVol(usualNowHint.suggestedPourMl, volUnit)})
              </p>
            )}
          </div>

          <hr className="log-divider" />

          {/* Amount Not Finished + 1-click bottle weight */}
          <div className="log-field">
            <div className="log-field-head">
              <label className="log-label" htmlFor="input-not-finished">
                <span>
                  {scaleMode
                    ? `Amount Not Finished + ${selectedTare?.label ?? 'Bottle'}`
                    : 'Amount Not Finished'}
                </span>{' '}
                <span className="log-unit">({scaleMode ? 'g' : volUnit})</span>
              </label>
              <div className="log-nf-head-right">
                <span className="log-field-badge">of {formatVol(activeTotalBottleMl, volUnit)}</span>
                {selectedTare && (
                  <button
                    type="button"
                    className={scaleMode ? 'log-scale-toggle active' : 'log-scale-toggle'}
                    aria-pressed={scaleMode}
                    aria-label="Include bottle weight in Amount Not Finished"
                    onClick={handleToggleScaleMode}
                  >
                    {scaleMode ? `Incl. ${selectedTare.label} (g)` : '+ Bottle (g)'}
                  </button>
                )}
              </div>
            </div>

            <div className="log-num-row">
              <button
                type="button"
                className="log-step-btn"
                onClick={() => {
                  if (scaleMode) {
                    setScaleWeightG((v) => String(Math.max(0, (Number(v) || 0) - 1)));
                  } else {
                    setNotFinishedMl((v) => {
                      const next = Math.max(0, roundClean(v - nfStepMl, 1));
                      lastNfRawRef.current = displayBottleVal(next);
                      nfEditedWhileOffRef.current = true;
                      return next;
                    });
                  }
                }}
              >
                {scaleMode ? '−1' : volUnit === 'oz' ? '−0.25' : '−5'}
              </button>
              <input
                id="input-not-finished"
                type="number"
                className="log-num-input"
                inputMode="decimal"
                min={0}
                step="any"
                placeholder="0"
                value={scaleMode ? scaleWeightG : displayBottleVal(notFinishedMl)}
                onChange={(e) => {
                  if (scaleMode) {
                    setScaleWeightG(e.target.value);
                  } else {
                    lastNfRawRef.current = e.target.value;
                    nfEditedWhileOffRef.current = true;
                    const num = Number(e.target.value);
                    setNotFinishedMl(Number.isFinite(num) ? Math.max(0, volUnit === 'oz' ? logOzToMl(num) : num) : 0);
                  }
                }}
              />
              <button
                type="button"
                className="log-step-btn"
                onClick={() => {
                  if (scaleMode) {
                    setScaleWeightG((v) => String((Number(v) || 0) + 1));
                  } else {
                    setNotFinishedMl((v) => {
                      const next = roundClean(v + nfStepMl, 1);
                      lastNfRawRef.current = displayBottleVal(next);
                      nfEditedWhileOffRef.current = true;
                      return next;
                    });
                  }
                }}
              >
                {scaleMode ? '+1' : volUnit === 'oz' ? '+0.25' : '+5'}
              </button>
            </div>

            {!scaleMode ? (
              <div className="log-chips">
                {NF_PRESETS[volUnit].map((preset) => {
                  const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
                  const active = Math.abs(notFinishedMl - ml) < 0.2;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={[
                        'log-chip',
                        preset === 0 ? 'log-chip-good' : '',
                        active ? 'active' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => {
                        lastNfRawRef.current = String(preset);
                        nfEditedWhileOffRef.current = true;
                        setNotFinishedMl(ml);
                      }}
                    >
                      {preset === 0 ? '0 · All Finished' : preset}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="log-scale-bar">
                <div className="log-scale-meta">
                  <span className="log-scale-readout">
                    {scaleResult?.status === 'ok'
                      ? `${scaleWeightG}g − ${selectedTare?.tareGrams}g = ${scaleResult.ml} mL left`
                      : scaleResult?.status === 'below_tare'
                        ? `Weight is below empty ${selectedTare?.label ?? 'bottle'} tare (${selectedTare?.tareGrams}g)`
                        : `Enter gross scale weight (g) incl. ${selectedTare?.label ?? 'bottle'}`}
                  </span>
                </div>
              </div>
            )}

            {effectiveLeftoverMl > 0 && (
              <div className="log-leftover-inline">
                <div className="log-field-head">
                  <span className="log-leftover-label">Leftover milk</span>
                  <span className="log-field-hint">Choose disposition for this feed</span>
                </div>
                <div className="log-seg-group" role="group" aria-label="Leftover disposition">
                  {([
                    { value: 'discarded' as const, label: 'Discarded' },
                    { value: 'carry_over' as const, label: 'Carry Over' },
                    { value: 'tubed' as const, label: 'Tubed' },
                  ]).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={feedLeftoverAction === opt.value ? 'log-seg-btn active' : 'log-seg-btn'}
                      aria-pressed={feedLeftoverAction === opt.value}
                      onClick={() => setFeedLeftoverAction(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="log-preview" aria-live="polite">
              PO: <strong>{formatVol(previewPO, volUnit)}</strong> • Digested:{' '}
              <strong>{formatVol(previewDigested, volUnit)}</strong>
            </div>
          </div>

          <hr className="log-divider" />

          {/* Emesis */}
          <div className="log-field">
            <div className="log-field-head">
              <label className="log-label" htmlFor="input-emesis">
                Emesis / Spit-up <span className="log-unit">({formatVolUnitLabel(volUnit)})</span>
              </label>
              <span className="log-field-hint">Leave 0 if none</span>
            </div>
            <div className="log-inline-num">
              <div className="log-chips log-chips-tight">
                <button
                  type="button"
                  className={emesisMl === 0 ? 'log-chip active' : 'log-chip'}
                  onClick={() => setEmesisMl(0)}
                >
                  None
                </button>
                {EMESIS_PRESETS[volUnit].map((preset) => {
                  const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
                  const active = Math.abs(emesisMl - ml) < 0.2;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={active ? 'log-chip active' : 'log-chip'}
                      onClick={() => setEmesisMl(ml)}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <input
                id="input-emesis"
                type="number"
                className="log-num-input log-num-compact"
                inputMode="decimal"
                min={0}
                step="any"
                value={emesisMl === 0 ? '' : displayBottleVal(emesisMl)}
                placeholder="0"
                onChange={(e) => {
                  const num = Number(e.target.value);
                  setEmesisMl(Number.isFinite(num) ? Math.max(0, volUnit === 'oz' ? logOzToMl(num) : num) : 0);
                }}
              />
            </div>
          </div>

          <hr className="log-divider" />

          {/* Time Started */}
          <div className="log-field">
            <div className="log-field-head">
              <span className="log-label">Time Started</span>
              <span className="log-time-preview">{timePreviewLabel}</span>
            </div>

            <div className="log-chips log-chips-tight">
              {([
                { label: '15m', min: 15 },
                { label: '20m', min: 20 },
                { label: '30m', min: 30 },
                { label: '40m', min: 40 },
                { label: '~45m', min: 45, auto: true },
                { label: '1h', min: 60 },
              ]).map((p) => {
                const active = p.auto ? timeMode === 'auto45' : timeMode === 'slider' && minutesAgo === p.min;
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={active ? 'log-chip active' : 'log-chip'}
                    onClick={() => {
                      setMinutesAgo(p.min);
                      setTimeMode(p.auto ? 'auto45' : 'slider');
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                className={timeMode === 'custom' ? 'log-chip active' : 'log-chip'}
                onClick={() => setTimeMode('custom')}
              >
                Custom
              </button>
            </div>

            {timeMode !== 'custom' ? (
              <div className="log-time-slider-wrap">
                <input
                  type="range"
                  className="log-time-slider"
                  min={5}
                  max={120}
                  step={5}
                  value={minutesAgo}
                  aria-label="Minutes since feed started"
                  onChange={(e) => {
                    setMinutesAgo(Number(e.target.value));
                    setTimeMode('slider');
                  }}
                />
                <div className="log-time-slider-ticks" aria-hidden="true">
                  <span>5m</span>
                  <span>30m</span>
                  <span>1h</span>
                  <span>1h 30m</span>
                  <span>2h</span>
                </div>
              </div>
            ) : (
              <div className="log-custom-time">
                <div className="log-custom-field">
                  <label htmlFor="input-custom-time">Start time</label>
                  <input
                    id="input-custom-time"
                    type="time"
                    className="log-text-input"
                    value={customTime}
                    onChange={(e) => setCustomTime(e.target.value)}
                  />
                </div>
                <div className="log-custom-field">
                  <label htmlFor="input-custom-date">Feed date</label>
                  <input
                    id="input-custom-date"
                    type="date"
                    className="log-text-input"
                    value={customDate}
                    onChange={(e) => setCustomDate(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <hr className="log-divider" />

          {/* Additions & Note */}
          <div className="log-extras">
            <button
              type="button"
              className="log-extras-toggle"
              aria-expanded={extrasOpen}
              onClick={() => setExtrasOpen((v) => !v)}
            >
              <span className="log-extras-label">Additions &amp; note</span>
              <span className="log-extras-right">
                <span className="log-extras-summary">
                  {additions.length || note.trim() ? `${additions.length} tag${additions.length === 1 ? '' : 's'}${note.trim() ? ' + note' : ''}` : 'Optional'}
                </span>
                <span className="log-settings-chevron" aria-hidden="true">{extrasOpen ? '▴' : '▾'}</span>
              </span>
            </button>

            {extrasOpen && (
              <div className="log-extras-body">
                <div className="log-field">
                  <span className="log-label">Additions</span>
                  <div className="log-chips">
                    {ADDITION_OPTIONS.map((tag) => {
                      const active = additions.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={active ? 'log-chip log-chip-check active' : 'log-chip log-chip-check'}
                          aria-pressed={active}
                          onClick={() => toggleAddition(tag)}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="log-field log-field-note">
                  <label className="log-label" htmlFor="input-note">Note</label>
                  <textarea
                    id="input-note"
                    className="log-textarea"
                    rows={2}
                    placeholder="Sleepy, paced well, extra burps…"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Current Settings */}
        <section
          className="card log-settings-card"
          onChange={clearSubmittedLock}
          onClick={clearSubmittedLock}
        >
          <button
            type="button"
            className="log-settings-toggle"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <div className="log-settings-summary-wrap">
              <div className="log-settings-heading-row">
                <span className="log-settings-heading">Current Settings</span>
              </div>
              <span className="log-settings-summary">
                {defaultLeftoverAction} • {fortKcal ? `${fortKcal} kcal` : 'Unrecorded'} • {bottleType ?? '—'} • Nipple {nippleType ?? '—'}
              </span>
            </div>
            <span className="log-settings-chevron" aria-hidden="true">{settingsOpen ? '▴' : '▾'}</span>
          </button>

          {settingsOpen && (
            <div className="log-settings-body">
              <p className="log-settings-note">Synced across devices. Changes carry forward automatically.</p>

              <div className="log-setting-row">
                <span className="log-label">Default leftover action</span>
                <div className="log-seg-group">
                  {(['discarded', 'tubed'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      className={defaultLeftoverAction === opt ? 'log-seg-btn active' : 'log-seg-btn'}
                      onClick={() => {
                        setDefaultLeftoverAction(opt);
                        if (effectiveLeftoverMl === 0) setFeedLeftoverAction(opt);
                      }}
                    >
                      {opt === 'discarded' ? 'Discarded' : 'Tubed'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="log-setting-row">
                <span className="log-label">Milk Fortification</span>
                <div className="log-seg-group">
                  {([
                    { value: 20, label: 'None (20 cal)' },
                    { value: 22, label: '22 cal' },
                    { value: 24, label: '24 cal' },
                  ]).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={fortKcal === opt.value ? 'log-seg-btn active' : 'log-seg-btn'}
                      onClick={() => setFortKcal(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="log-setting-grid">
                <div className="log-setting-row">
                  <span className="log-label">Bottle</span>
                  <div className="log-seg-group">
                    {['Narrow', 'Wide'].map((bt) => (
                      <button
                        key={bt}
                        type="button"
                        className={bottleType === bt ? 'log-seg-btn active' : 'log-seg-btn'}
                        onClick={() => setBottleType(bt)}
                      >
                        {bt}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="log-setting-row">
                  <span className="log-label">Nipple</span>
                  <div className="log-seg-group">
                    {['P', 'T', '1'].map((nt) => (
                      <button
                        key={nt}
                        type="button"
                        className={nippleType === nt ? 'log-seg-btn active' : 'log-seg-btn'}
                        onClick={() => setNippleType(nt)}
                      >
                        {nt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {child &&
                (defaultLeftoverAction !== child.defaultLeftoverAction ||
                  fortKcal !== child.defaultFortificationKcal ||
                  bottleType !== child.defaultBottleType ||
                  nippleType !== child.defaultNippleType) && (
                  <button
                    type="button"
                    className="log-reset-settings-btn"
                    onClick={() => {
                      setDefaultLeftoverAction(child.defaultLeftoverAction);
                      if (effectiveLeftoverMl === 0) setFeedLeftoverAction(child.defaultLeftoverAction);
                      setFortKcal(child.defaultFortificationKcal);
                      setBottleType(child.defaultBottleType);
                      setNippleType(child.defaultNippleType);
                    }}
                  >
                    Reset to saved defaults
                  </button>
                )}
            </div>
          )}
        </section>

        <div className="log-submit-wrap">
          <button
            type="submit"
            className="log-submit-btn"
            disabled={createFeedMut.isPending || justSubmitted}
          >
            <span>
              {createFeedMut.isPending
                ? 'Saving…'
                : justSubmitted
                  ? 'Feed Logged ✓'
                  : 'Log Feed'}
            </span>
          </button>
          {justSubmitted && (
            <p className="log-submit-hint">
              Form cleared to defaults. Change any field or tap <strong>Log Another</strong> above to log another feed.
            </p>
          )}
        </div>
      </form>

      {recentFeeds.length > 0 && (
        <section className="card log-recent-card" aria-label="Recent feeds">
          <div className="log-recent-head">
            <span className="log-settings-heading">Recent Feeds</span>
            <span className="log-field-hint">Tap Edit or Delete anytime</span>
          </div>
          <div className="expanded-day-list">
            {recentFeeds.map((f) => {
              const t = `${f.startedAtInferred ? '~' : ''}${formatClockTime(f.startedAt, child?.timezone)}`;
              return (
                <div key={f.id} className="web-feed-item">
                  <div className="web-feed-top">
                    <div className="web-feed-main">
                      <span className="web-feed-time">{t}</span>
                      <span className="web-feed-vol">{formatVol(f.amountDigested, volUnit)} digested</span>
                      <span className="web-feed-sub">of {formatVol(f.bottleMl, volUnit)}</span>
                    </div>
                    <div className="feed-row-actions">
                      <button type="button" className="feed-action-btn" onClick={() => setEditingFeed(f)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="feed-action-btn feed-action-danger"
                        onClick={() => deleteFeedMut.mutate(f.id, { onSuccess: () => setUndoFeed(f) })}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  {f.note && <div className="web-feed-note">{f.note}</div>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <footer className="footer">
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
      </footer>

      <EditFeedModal
        feed={editingFeed}
        onClose={() => setEditingFeed(null)}
        onDeleted={(f) => setUndoFeed(f)}
      />

      <UndoToast
        message={undoFeed ? `Deleted ${formatVol(undoFeed.bottleMl, volUnit)} feed` : null}
        onUndo={() => {
          if (!undoFeed) return;
          restoreFeedMut.mutate(undoFeed.id, { onSuccess: () => setUndoFeed(null) });
        }}
        onDismiss={() => setUndoFeed(null)}
      />
    </div>
  );
}
