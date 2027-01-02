import { useEffect, useMemo, useRef, useState } from 'react';
import '../../styles/feeds.css';
import '../../styles/backlog.css';
import {
  computeCycleDate,
  computeHourlyIntakeProfile,
  getLocalTimeParts,
  hourToSlotIndex,
  type ComputedFeed,
  type LeftoverAction,
  type StickyLeftoverAction,
} from '@po/shared';
import { EditFeedModal } from '../../components/EditFeedModal';
import { Topbar } from '../../components/Topbar';
import { UndoToast } from '../../components/UndoToast';
import { getNow, getNowMs } from '../../lib/clock';
import { computeCarryOverExpiry } from '../../lib/dashboardMath';
import {
  formatLogVol,
  formatTareWeight,
  formatVol,
  gramsToWeightOz,
  logOzToMl,
  roundClean,
  safeLocalStorageGet,
  safeLocalStorageSet,
  toLocalDateInputValue,
  toLocalTimeInputValue,
  weightOzToGrams,
  type VolUnit,
} from '../../lib/format';
import {
  useCreateFeed,
  useDeleteFeed,
  useFeeds,
  useRestoreFeed,
} from '../feeds/queries';
import { useBootstrap, useReplaceBottleTares } from '../profile/queries';
import { AdditionsNoteField } from './AdditionsNoteField';
import { BottleAmountField } from './BottleAmountField';
import { CurrentSettingsCard } from './CurrentSettingsCard';
import { EmesisField } from './EmesisField';
import { LeftoverField } from './LeftoverField';
import {
  computeTareDiff,
  formatLogInputVal,
  formatTimePreviewLabel,
  generateClientUuid,
  LOG_BOTTLE_MATERIAL_KEY,
  LOG_VOL_UNIT_KEY,
  resolveFeedStart,
  type TimeMode,
} from './logMath';
import { RecentFeedsCard } from './RecentFeedsCard';
import { TimeStartedField } from './TimeStartedField';

interface LogFeedPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onReportIssue: () => void;
  initialBottleMl?: number | null;
  initialAttachCarryOver?: boolean;
  initialAddedFreshMl?: number | null;
  onClearInitialPrefill?: () => void;
}

export function LogFeedPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
  initialBottleMl = null,
  initialAttachCarryOver = false,
  initialAddedFreshMl = null,
  onClearInitialPrefill,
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
  const childTimeZone = child?.timezone ?? 'America/Chicago';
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
  const [feedLeftoverAction, setFeedLeftoverAction] = useState<LeftoverAction>('carry_over');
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
  const [timeMode, setTimeMode] = useState<TimeMode>('slider');
  const [minutesAgo, setMinutesAgo] = useState<number>(15);
  const [customTime, setCustomTime] = useState<string>(() =>
    toLocalTimeInputValue(getNow(), 'America/Chicago')
  );
  const [customDate, setCustomDate] = useState<string>(() =>
    toLocalDateInputValue(getNow(), 'America/Chicago')
  );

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
  const [editingTaresField, setEditingTaresField] = useState<'bottle' | 'leftover' | null>(null);
  const [draftGlassG, setDraftGlassG] = useState('160');
  const [draftPlasticG, setDraftPlasticG] = useState('54.54');
  const lastNfRawRef = useRef('');
  const nfEditedWhileOffRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => getNowMs());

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
    setFeedLeftoverAction(child.defaultLeftoverAction === 'tubed' ? 'tubed' : 'carry_over');
    setFortKcal(child.defaultFortificationKcal);
    setBottleType(child.defaultBottleType);
    setNippleType(child.defaultNippleType);
    if (timeMode !== 'custom') {
      const now = getNow();
      setCustomTime(toLocalTimeInputValue(now, child.timezone));
      setCustomDate(toLocalDateInputValue(now, child.timezone));
    }
    setInitializedDefaults(true);
  }, [child, initializedDefaults, initialBottleMl, bottleScaleMode, timeMode]);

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

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(getNowMs()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const handleSelectTare = (label: string) => {
    setSelectedTareLabel(label);
    safeLocalStorageSet(LOG_BOTTLE_MATERIAL_KEY, label);
  };

  const handleChangeVolUnit = (next: VolUnit) => {
    if (next === volUnit) return;
    if (bottleScaleMode && bottleScaleWeightG.trim() !== '') {
      const n = Number(bottleScaleWeightG);
      if (Number.isFinite(n)) {
        setBottleScaleWeightG(String(next === 'oz' ? gramsToWeightOz(n) : weightOzToGrams(n)));
      }
    }
    if (scaleMode && scaleWeightG.trim() !== '') {
      const n = Number(scaleWeightG);
      if (Number.isFinite(n)) {
        setScaleWeightG(String(next === 'oz' ? gramsToWeightOz(n) : weightOzToGrams(n)));
      }
    }
    setVolUnit(next);
    safeLocalStorageSet(LOG_VOL_UNIT_KEY, next);
  };

  const pendingCarryOver = useMemo(() => computeCarryOverExpiry(allFeeds, new Date(nowMs)), [allFeeds, nowMs]);
  const hasOfferableCarryOver = Boolean(pendingCarryOver && !pendingCarryOver.isStale);

  useEffect(() => {
    if (!initialAttachCarryOver || !hasOfferableCarryOver || !pendingCarryOver) return;
    setBottleScaleMode(false);
    setUsingCarryOver(true);
    setAddedFreshMl(initialAddedFreshMl && initialAddedFreshMl > 0 ? initialAddedFreshMl : 0);
    setExpiredConfirmed(false);
    onClearInitialPrefill?.();
  }, [initialAttachCarryOver, initialAddedFreshMl, hasOfferableCarryOver, pendingCarryOver, onClearInitialPrefill]);

  const resolvedStart = useMemo(
    () => resolveFeedStart(timeMode, customDate, customTime, minutesAgo, nowMs, childTimeZone),
    [timeMode, customDate, customTime, minutesAgo, nowMs, childTimeZone]
  );

  const timePreviewLabel = useMemo(
    () => formatTimePreviewLabel(resolvedStart.date, child?.timezone, nowMs, timeMode, minutesAgo),
    [resolvedStart.date, child?.timezone, nowMs, timeMode, minutesAgo]
  );

  const carryOverExpiredForStart = useMemo(() => {
    if (!pendingCarryOver) return false;
    return resolvedStart.date.getTime() > pendingCarryOver.expiresAt.getTime();
  }, [pendingCarryOver, resolvedStart]);

  const selectedTare = bottleTares.find((t) => t.label === selectedTareLabel) ?? bottleTares[0] ?? null;

  const bottleScaleResult = useMemo(
    () => computeTareDiff(bottleScaleMode && !usingCarryOver, bottleScaleWeightG, selectedTare, volUnit),
    [bottleScaleMode, usingCarryOver, bottleScaleWeightG, selectedTare, volUnit]
  );

  const scaleResult = useMemo(
    () => computeTareDiff(scaleMode, scaleWeightG, selectedTare, volUnit),
    [scaleMode, scaleWeightG, selectedTare, volUnit]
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
    activeTotalBottleMl -
      (feedLeftoverAction === 'discarded' || feedLeftoverAction === 'carry_over' ? effectiveLeftoverMl : 0) -
      emesisMl
  );

  const handleSetBottleScaleMode = (next: boolean) => {
    if (next === bottleScaleMode) return;
    if (next) {
      const raw = lastBottleRawRef.current.trim();
      const parsed = Number(raw);
      const tareInUnit = selectedTare
        ? volUnit === 'oz'
          ? gramsToWeightOz(selectedTare.tareGrams)
          : selectedTare.tareGrams
        : 0;
      if (
        bottleEditedWhileOffRef.current &&
        raw &&
        Number.isFinite(parsed) &&
        parsed > tareInUnit
      ) {
        setBottleScaleWeightG(raw);
      } else if (selectedTare && bottleMl > 0) {
        const grossG = bottleMl + selectedTare.tareGrams;
        setBottleScaleWeightG(
          String(volUnit === 'oz' ? gramsToWeightOz(grossG) : roundClean(grossG, 1))
        );
      }
      setBottleScaleMode(true);
      return;
    }
    bottleEditedWhileOffRef.current = false;
    if (bottleScaleResult?.status === 'ok') {
      setBottleMl(bottleScaleResult.ml);
      lastBottleRawRef.current = formatLogInputVal(bottleScaleResult.ml, volUnit);
    }
    setEditingTaresField((cur) => (cur === 'bottle' ? null : cur));
    setBottleScaleMode(false);
  };

  const handleSetScaleMode = (next: boolean) => {
    if (next === scaleMode) return;
    if (next) {
      const raw = lastNfRawRef.current.trim();
      const parsed = Number(raw);
      if (nfEditedWhileOffRef.current && raw && Number.isFinite(parsed) && parsed > 0) {
        setScaleWeightG(raw);
      }
      setScaleMode(true);
      return;
    }
    nfEditedWhileOffRef.current = false;
    if (scaleResult?.status === 'ok') {
      setNotFinishedMl(scaleResult.ml);
      lastNfRawRef.current = formatLogInputVal(scaleResult.ml, volUnit);
    }
    setEditingTaresField((cur) => (cur === 'leftover' ? null : cur));
    setScaleMode(false);
  };

  const handleApplyBottleScaleSuggestion = (tareLabel: string, grossWeightG: string) => {
    handleSelectTare(tareLabel);
    setBottleScaleWeightG(grossWeightG);
    setBottleScaleMode(true);
    clearSubmittedLock();
  };

  const handleUseBottleRawAsVolume = (raw: string) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      const ml = volUnit === 'oz' ? logOzToMl(parsed) : parsed;
      setBottleMl(Math.max(1, ml));
      lastBottleRawRef.current = raw;
    }
    bottleEditedWhileOffRef.current = false;
    setEditingTaresField((cur) => (cur === 'bottle' ? null : cur));
    setBottleScaleMode(false);
    clearSubmittedLock();
  };

  const handleApplyLeftoverScaleSuggestion = (tareLabel: string, grossWeightG: string) => {
    handleSelectTare(tareLabel);
    setScaleWeightG(grossWeightG);
    setScaleMode(true);
    clearSubmittedLock();
  };

  const handleUseLeftoverRawAsVolume = (raw: string) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const ml = volUnit === 'oz' ? logOzToMl(parsed) : parsed;
      setNotFinishedMl(Math.max(0, ml));
      lastNfRawRef.current = raw;
    }
    nfEditedWhileOffRef.current = false;
    setEditingTaresField((cur) => (cur === 'leftover' ? null : cur));
    setScaleMode(false);
    clearSubmittedLock();
  };

  const handleResetDefaultTares = () => {
    setDraftGlassG('160');
    setDraftPlasticG('54.54');
    void replaceTaresMut.mutateAsync([
      { label: 'Glass', tareGrams: 160, sortOrder: 1 },
      { label: 'Plastic', tareGrams: 54.54, sortOrder: 2 },
    ]);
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
    setEditingTaresField(null);
  };

  const handleQuickFinishCarryOver = async (offsetMin: number) => {
    if (submittingRef.current || createFeedMut.isPending || !pendingCarryOver || !child) return;
    setErrorBanner(null);
    setSuccessInfo(null);
    const now = getNowMs();
    const latestStartMs = Date.parse(pendingCarryOver.latestFeed.startedAt);
    const clampedStartMs = Math.min(now, Math.max(latestStartMs + 60_000, now - offsetMin * 60_000));
    const startDate = new Date(clampedStartMs);
    submittingRef.current = true;
    try {
      const res = await createFeedMut.mutateAsync({
        id: generateClientUuid(),
        startedAt: startDate.toISOString(),
        startedAtInferred: false,
        cycleDate: computeCycleDate(startDate, child.timezone, child.dayStartHour),
        bottleMl: pendingCarryOver.amountMl,
        notFinishedMl: 0,
        leftoverAction: 'discarded',
        emesisMl: 0,
        parentFeedId: pendingCarryOver.latestFeed.id,
        usedCarryover: true,
        carryoverUsedMl: pendingCarryOver.amountMl,
        carryoverExpiredOverride: carryOverExpiredForStart,
        fortificationKcal: pendingCarryOver.latestFeed.fortificationKcal ?? child.defaultFortificationKcal,
        bottleType: pendingCarryOver.latestFeed.bottleType ?? child.defaultBottleType,
        nippleType: pendingCarryOver.latestFeed.nippleType ?? child.defaultNippleType,
        additions: [],
        note: null,
        updateDefaults: false,
      });
      setSuccessInfo({
        feedId: res.feed.id,
        summary: `${formatLogVol(pendingCarryOver.amountMl, volUnit)} carryover finished`,
      });
      setUsingCarryOver(false);
      setExpiredConfirmed(false);
      setAddedFreshMl(0);
      setNowMs(getNowMs());
      onClearInitialPrefill?.();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to log finished carryover.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      submittingRef.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || createFeedMut.isPending || justSubmitted) return;
    setErrorBanner(null);
    setSuccessInfo(null);

    if (
      bottleScaleMode &&
      !usingCarryOver &&
      (!selectedTare || bottleScaleResult?.status !== 'ok' || bottleScaleResult.ml <= 0)
    ) {
      setErrorBanner(
        selectedTare
          ? `Enter a starting bottle weight greater than ${formatTareWeight(selectedTare.tareGrams, volUnit)}.`
          : 'Enter a valid starting bottle weight greater than the empty bottle tare.'
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (scaleMode && (!selectedTare || scaleResult?.status !== 'ok')) {
      setErrorBanner(
        selectedTare
          ? `Enter a leftover bottle weight ≥ ${formatTareWeight(selectedTare.tareGrams, volUnit)}.`
          : 'Enter a valid leftover weight ≥ empty bottle tare.'
      );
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
        summary: `${formatLogVol(activeTotalBottleMl, volUnit)} bottle · ${formatLogVol(previewDigested, volUnit)} digested`,
      });
      const now = getNow();
      setUsingCarryOver(false);
      setExpiredConfirmed(false);
      setAddedFreshMl(0);
      setNotFinishedMl(0);
      setEmesisMl(0);
      setAdditions([]);
      setNote('');
      setExtrasOpen(false);
      setSettingsOpen(false);
      setEditingTaresField(null);
      setBottleScaleMode(false);
      setBottleScaleWeightG('');
      lastBottleRawRef.current = '';
      bottleEditedWhileOffRef.current = false;
      setScaleMode(false);
      setScaleWeightG('');
      lastNfRawRef.current = '';
      nfEditedWhileOffRef.current = false;
      setTimeMode('slider');
      setMinutesAgo(15);
      setCustomTime(toLocalTimeInputValue(now, childTimeZone));
      setCustomDate(toLocalDateInputValue(now, childTimeZone));
      setNowMs(now.getTime());
      if (leftoverActionToSubmit === 'tubed') {
        setDefaultLeftoverAction('tubed');
        setFeedLeftoverAction('tubed');
      } else if (leftoverActionToSubmit === 'discarded') {
        setDefaultLeftoverAction('discarded');
        setFeedLeftoverAction('carry_over');
      } else {
        setFeedLeftoverAction(defaultLeftoverAction === 'tubed' ? 'tubed' : 'carry_over');
      }
      setBottleMl(usedCarry ? (child?.defaultBottleMl ?? 100) : activeTotalBottleMl);
      onClearInitialPrefill?.();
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

  const todayCycleDate = child ? computeCycleDate(getNow(), child.timezone, child.dayStartHour) : '';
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
          <div className="log-banner-head">
            <div className="log-banner-main">
              <strong>Feed logged!</strong>
              <span>{successInfo.summary} — saved.</span>
            </div>
            <button type="button" className="log-banner-dismiss" aria-label="Dismiss" onClick={() => setSuccessInfo(null)}>
              ×
            </button>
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
              className="feed-action-btn log-banner-link"
              href="#/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('dashboard');
              }}
            >
              View Dashboard →
            </a>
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

      <form className="log-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <section
          className="card log-card"
          onChange={clearSubmittedLock}
          onClick={clearSubmittedLock}
        >
          <BottleAmountField
            volUnit={volUnit}
            bottleMl={bottleMl}
            addedFreshMl={addedFreshMl}
            activeTotalBottleMl={activeTotalBottleMl}
            defaultBottleMl={child?.defaultBottleMl ?? 100}
            initialBottleMl={initialBottleMl}
            bottleStepMl={bottleStepMl}
            usingCarryOver={usingCarryOver}
            hasOfferableCarryOver={hasOfferableCarryOver}
            pendingCarryOver={pendingCarryOver}
            carryOverExpiredForStart={carryOverExpiredForStart}
            expiredConfirmed={expiredConfirmed}
            quickFinishPending={createFeedMut.isPending}
            bottleTares={bottleTares}
            selectedTare={selectedTare}
            editingTares={editingTaresField === 'bottle'}
            draftGlassG={draftGlassG}
            draftPlasticG={draftPlasticG}
            savingTares={replaceTaresMut.isPending}
            onToggleEditingTares={() =>
              setEditingTaresField((cur) => (cur === 'bottle' ? null : 'bottle'))
            }
            onSelectTare={handleSelectTare}
            onChangeDraftGlassG={setDraftGlassG}
            onChangeDraftPlasticG={setDraftPlasticG}
            onSaveTares={() => void handleSaveTares()}
            onResetDefaultTares={handleResetDefaultTares}
            bottleScaleMode={bottleScaleMode}
            bottleScaleWeightG={bottleScaleWeightG}
            bottleScaleResult={bottleScaleResult}
            usualNowHint={usualNowHint}
            onSetBottleScaleMode={handleSetBottleScaleMode}
            onApplyScaleSuggestion={handleApplyBottleScaleSuggestion}
            onUseRawAsVolume={handleUseBottleRawAsVolume}
            onOptInCarryOver={() => {
              setBottleScaleMode(false);
              setEditingTaresField((cur) => (cur === 'bottle' ? null : cur));
              setUsingCarryOver(true);
              setAddedFreshMl(0);
              setExpiredConfirmed(false);
            }}
            onQuickFinishCarryOver={(offsetMin) => void handleQuickFinishCarryOver(offsetMin)}
            onDismissCarryOver={() => {
              setUsingCarryOver(false);
              setExpiredConfirmed(false);
            }}
            onConfirmExpiredCarryOver={() => setExpiredConfirmed(true)}
            onStepBottleScaleG={(delta) =>
              setBottleScaleWeightG((v) => {
                if (!v.trim()) {
                  const base =
                    volUnit === 'oz'
                      ? gramsToWeightOz(selectedTare?.tareGrams ?? 160)
                      : Math.ceil(selectedTare?.tareGrams ?? 160);
                  return String(roundClean(base + Math.max(0, delta), volUnit === 'oz' ? 2 : 1));
                }
                return String(roundClean(Math.max(0, (Number(v) || 0) + delta), volUnit === 'oz' ? 2 : 1));
              })
            }
            onChangeBottleScaleWeightG={setBottleScaleWeightG}
            onStepAddedFreshMl={(deltaMl) =>
              setAddedFreshMl((v) => Math.max(0, roundClean(v + deltaMl, 1)))
            }
            onChangeAddedFreshMl={setAddedFreshMl}
            onStepBottleMl={(deltaMl) =>
              setBottleMl((v) => {
                const next = Math.max(0, roundClean(v + deltaMl, 1));
                lastBottleRawRef.current = formatLogInputVal(next, volUnit);
                bottleEditedWhileOffRef.current = true;
                return next;
              })
            }
            onChangeBottleMlFromInput={(ml, raw) => {
              lastBottleRawRef.current = raw;
              bottleEditedWhileOffRef.current = true;
              setBottleMl(ml);
            }}
            onSelectBottlePreset={(ml, preset) => {
              lastBottleRawRef.current = String(preset);
              bottleEditedWhileOffRef.current = true;
              setBottleMl(ml);
            }}
          />

          <hr className="log-divider" />

          <LeftoverField
            volUnit={volUnit}
            activeTotalBottleMl={activeTotalBottleMl}
            notFinishedMl={notFinishedMl}
            effectiveLeftoverMl={effectiveLeftoverMl}
            nfStepMl={nfStepMl}
            feedLeftoverAction={feedLeftoverAction}
            defaultLeftoverAction={defaultLeftoverAction}
            resolvedStartDate={resolvedStart.date}
            timeZone={child?.timezone}
            previewPO={previewPO}
            previewDigested={previewDigested}
            bottleTares={bottleTares}
            selectedTare={selectedTare}
            editingTares={editingTaresField === 'leftover'}
            draftGlassG={draftGlassG}
            draftPlasticG={draftPlasticG}
            savingTares={replaceTaresMut.isPending}
            onToggleEditingTares={() =>
              setEditingTaresField((cur) => (cur === 'leftover' ? null : 'leftover'))
            }
            onSelectTare={handleSelectTare}
            onChangeDraftGlassG={setDraftGlassG}
            onChangeDraftPlasticG={setDraftPlasticG}
            onSaveTares={() => void handleSaveTares()}
            onResetDefaultTares={handleResetDefaultTares}
            bottleScalePending={Boolean(bottleScaleMode && !usingCarryOver && bottleScaleResult?.status !== 'ok')}
            bottleTareGrams={selectedTare?.tareGrams ?? null}
            scaleMode={scaleMode}
            scaleWeightG={scaleWeightG}
            scaleResult={scaleResult}
            onSetScaleMode={handleSetScaleMode}
            onApplyScaleSuggestion={handleApplyLeftoverScaleSuggestion}
            onUseRawAsVolume={handleUseLeftoverRawAsVolume}
            onStepScaleG={(delta) =>
              setScaleWeightG((v) => {
                if (!v.trim()) {
                  const base =
                    volUnit === 'oz'
                      ? gramsToWeightOz(selectedTare?.tareGrams ?? 160)
                      : Math.ceil(selectedTare?.tareGrams ?? 160);
                  return String(roundClean(base + Math.max(0, delta), volUnit === 'oz' ? 2 : 1));
                }
                return String(roundClean(Math.max(0, (Number(v) || 0) + delta), volUnit === 'oz' ? 2 : 1));
              })
            }
            onChangeScaleWeightG={setScaleWeightG}
            onStepNotFinishedMl={(deltaMl) =>
              setNotFinishedMl((v) => {
                const next = Math.max(0, roundClean(v + deltaMl, 1));
                lastNfRawRef.current = formatLogInputVal(next, volUnit);
                nfEditedWhileOffRef.current = true;
                return next;
              })
            }
            onChangeNotFinishedFromInput={(ml, raw) => {
              lastNfRawRef.current = raw;
              nfEditedWhileOffRef.current = true;
              setNotFinishedMl(ml);
            }}
            onSelectNotFinishedPreset={(ml, preset) => {
              lastNfRawRef.current = String(preset);
              nfEditedWhileOffRef.current = true;
              setNotFinishedMl(ml);
            }}
            onChangeFeedLeftoverAction={setFeedLeftoverAction}
          />

          <hr className="log-divider" />

          <EmesisField volUnit={volUnit} emesisMl={emesisMl} onChangeEmesisMl={setEmesisMl} />

          <hr className="log-divider" />

          <TimeStartedField
            timeMode={timeMode}
            minutesAgo={minutesAgo}
            customTime={customTime}
            customDate={customDate}
            resolvedDate={resolvedStart.date}
            timeZone={child?.timezone}
            dayStartHour={child?.dayStartHour}
            timePreviewLabel={timePreviewLabel}
            onChangeTimeMode={setTimeMode}
            onChangeMinutesAgo={setMinutesAgo}
            onChangeCustomTime={setCustomTime}
            onChangeCustomDate={setCustomDate}
          />

          <hr className="log-divider" />

          <AdditionsNoteField
            extrasOpen={extrasOpen}
            additions={additions}
            note={note}
            onToggleOpen={() => setExtrasOpen((v) => !v)}
            onToggleAddition={toggleAddition}
            onChangeNote={setNote}
          />
        </section>

        <CurrentSettingsCard
          child={child}
          settingsOpen={settingsOpen}
          defaultLeftoverAction={defaultLeftoverAction}
          fortKcal={fortKcal}
          bottleType={bottleType}
          nippleType={nippleType}
          effectiveLeftoverMl={effectiveLeftoverMl}
          onToggleOpen={() => setSettingsOpen((v) => !v)}
          onInteract={clearSubmittedLock}
          onChangeDefaultLeftoverAction={setDefaultLeftoverAction}
          onSyncFeedLeftoverAction={(opt) =>
            setFeedLeftoverAction(opt === 'tubed' ? 'tubed' : 'carry_over')
          }
          onChangeFortKcal={setFortKcal}
          onChangeBottleType={setBottleType}
          onChangeNippleType={setNippleType}
        />

        <div className="log-submit-wrap">
          {justSubmitted ? (
            <div className="log-submit-row">
              <button
                type="submit"
                className="log-submit-btn log-submit-btn-compact"
                disabled
              >
                <span>Feed Logged ✓</span>
              </button>
              <button
                type="button"
                className="log-submit-btn log-submit-btn-fill"
                onClick={() => onNavigate('dashboard')}
              >
                <span>Back to Dashboard →</span>
              </button>
            </div>
          ) : (
            <button
              type="submit"
              className="log-submit-btn"
              disabled={createFeedMut.isPending}
            >
              <span>
                {createFeedMut.isPending ? 'Saving…' : 'Log Feed'}
              </span>
            </button>
          )}
          {justSubmitted && (
            <p className="log-submit-hint">
              Form cleared to defaults. Change any field or tap <strong>Log Another</strong> above to log another feed.
            </p>
          )}
        </div>
      </form>

      <RecentFeedsCard
        recentFeeds={recentFeeds}
        timezone={child?.timezone}
        volUnit={volUnit}
        onEditFeed={setEditingFeed}
        onDeleteFeed={(f) => deleteFeedMut.mutate(f.id, { onSuccess: () => setUndoFeed(f) })}
      />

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
        message={undoFeed ? `Deleted ${formatLogVol(undoFeed.bottleMl, volUnit)} feed` : null}
        onUndo={() => {
          if (!undoFeed) return;
          restoreFeedMut.mutate(undoFeed.id, { onSuccess: () => setUndoFeed(null) });
        }}
        onDismiss={() => setUndoFeed(null)}
      />
    </div>
  );
}
