import {
  DAY_START_HOUR,
  computeCycleDate,
  getLocalTimeParts,
  localWallClockToUtcDate,
  type ComputedFeed,
  type DailySummary,
  type IntakeGuideline,
} from './clinical.js';
import {
  HOURLY_LOOKBACK_DAYS,
  computeHourlyIntakeProfile,
  hourToSlotIndex,
  isCarryOverContinuation,
} from './hourlyIntake.js';
import type { ChildProfile, ScheduleWakeCurve, SleepLog } from './schemas/index.js';

export interface ResolvedScheduleSettings {
  wakeMin: number;
  lastFeedMin: number;
  asleepMin: number;
  overnightCount: 0 | 1 | 2;
  nightFeed1Min: number;
  nightFeed2Min: number;
  baseWakeWindowMin: number;
  wakeCurve: ScheduleWakeCurve;
  maxNapMin: number;
  maxFeedGapMin: number;
  bedtimeFlexMin: number;
}

export const DEFAULT_SCHEDULE_SETTINGS: Omit<ResolvedScheduleSettings, 'overnightCount'> = {
  wakeMin: 8 * 60, // 8:00 AM
  lastFeedMin: 19 * 60 + 30, // 7:30 PM
  asleepMin: 20 * 60, // 8:00 PM
  nightFeed1Min: 0, // 12:00 AM
  nightFeed2Min: 4 * 60, // 4:00 AM
  baseWakeWindowMin: 90,
  wakeCurve: 'progressive',
  maxNapMin: 120,
  maxFeedGapMin: 180,
  bedtimeFlexMin: 30,
};

export function resolveScheduleSettings(child: Partial<ChildProfile>): ResolvedScheduleSettings {
  return {
    wakeMin: child.scheduleWakeMin ?? DEFAULT_SCHEDULE_SETTINGS.wakeMin,
    lastFeedMin: child.scheduleLastFeedMin ?? DEFAULT_SCHEDULE_SETTINGS.lastFeedMin,
    asleepMin: child.scheduleAsleepMin ?? DEFAULT_SCHEDULE_SETTINGS.asleepMin,
    overnightCount: child.overnightFeedsPlanned ?? 2,
    nightFeed1Min: child.scheduleNightFeed1Min ?? DEFAULT_SCHEDULE_SETTINGS.nightFeed1Min,
    nightFeed2Min: child.scheduleNightFeed2Min ?? DEFAULT_SCHEDULE_SETTINGS.nightFeed2Min,
    baseWakeWindowMin:
      child.scheduleBaseWakeWindowMin ?? DEFAULT_SCHEDULE_SETTINGS.baseWakeWindowMin,
    wakeCurve: child.scheduleWakeCurve ?? DEFAULT_SCHEDULE_SETTINGS.wakeCurve,
    maxNapMin: child.scheduleMaxNapMin ?? DEFAULT_SCHEDULE_SETTINGS.maxNapMin,
    maxFeedGapMin: child.scheduleMaxFeedGapMin ?? DEFAULT_SCHEDULE_SETTINGS.maxFeedGapMin,
    bedtimeFlexMin: child.scheduleBedtimeFlexMin ?? DEFAULT_SCHEDULE_SETTINGS.bedtimeFlexMin,
  };
}

export function computeWakeWindowMin(
  settings: ResolvedScheduleSettings,
  slotIndex: number,
  isFinalStretch = false
): number {
  const base = settings.baseWakeWindowMin;
  if (settings.wakeCurve === 'flat') return base;
  if (isFinalStretch) return Math.min(135, base + 15);
  if (slotIndex <= 0) return Math.max(60, base - 15);
  return base;
}

export function formatMinutesClock(totalMin: number): string {
  const wrapped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatMinutesShort(totalMin: number): string {
  return formatMinutesClock(totalMin).replace(':00 ', ' ');
}

export function formatScheduleDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function formatWakeCurveSummary(settings: ResolvedScheduleSettings): string {
  if (settings.wakeCurve === 'flat') return `${settings.baseWakeWindowMin}m flat`;
  const am = computeWakeWindowMin(settings, 0, false);
  const mid = computeWakeWindowMin(settings, 1, false);
  const pm = computeWakeWindowMin(settings, 3, true);
  return `${am}/${mid}/${pm}m`;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function dateKeyParts(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split('-').map(Number);
  return { year, month, day };
}

function roundTo5Min(ms: number): number {
  const step = 5 * 60_000;
  return Math.round(ms / step) * step;
}

function roundTo5Ml(ml: number): number {
  return Math.max(30, Math.round(ml / 5) * 5);
}

function localMinOfDay(ms: number, tz: string): number {
  const p = getLocalTimeParts(new Date(ms), tz);
  return p.hour * 60 + p.minute;
}

function wallClockMs(dateKey: string, minuteOfDay: number, tz: string): number {
  const dayOffset = Math.floor(minuteOfDay / 1440);
  const wrapped = ((minuteOfDay % 1440) + 1440) % 1440;
  const key = dayOffset === 0 ? dateKey : addDaysToDateKey(dateKey, dayOffset);
  const parts = dateKeyParts(key);
  return localWallClockToUtcDate(
    { ...parts, hour: Math.floor(wrapped / 60), minute: wrapped % 60 },
    tz
  ).getTime();
}

export type SchedulePhase = 'awake' | 'napping' | 'night_sleep';
export type WakeCapReason = 'feed_cap' | 'max_nap' | 'bedtime_buffer';
export type EarlyWakeTier = 'too_soon' | 'borderline' | 'safe';
export type EarlyWakePlan = 'A' | 'B';
export type EveningPlanChoice = 'early_bed' | 'catnap';
export type EveningBridgePriority = 'sleep' | 'volume';

export interface EveningBridgeOption {
  selected: EveningPlanChoice;
  recommended: EveningPlanChoice;
  priority: EveningBridgePriority;
  volumeDeltaMl: number;
  catnapDurationMin: number;
  earlyBed: {
    bedFeedIso: string;
    bedFeedMl: number;
    isTopOff: boolean;
    asleepIso: string;
    projectedTotalMl: number;
  };
  catnap: {
    napDownIso: string;
    napWakeIso: string;
    bedFeedIso: string;
    bedFeedMl: number;
    asleepIso: string;
    projectedTotalMl: number;
  };
}

export interface EarlyWakeGuidance {
  tier: EarlyWakeTier;
  minutesSinceLastFeed: number;
  lastFeedDigestedMl: number;
  usualBottleMl: number;
  isLastFeedSmall: boolean;
  headline: string;
  explanation: string;
  holdUntilIso: string;
  holdMinutes: number;
  fullBottleMl: number;
  bridgeBottleMl: number;
  planASummary: string;
  planBSummary: string;
}

export interface ComputeEarlyWakeParams {
  lastFeedStartMs: number | null;
  lastFeedDigestedMl: number;
  usualBottleMl: number;
  nowMs: number;
  asleepTargetClock: string;
}

export function computeEarlyWakeGuidance({
  lastFeedStartMs,
  lastFeedDigestedMl,
  usualBottleMl,
  nowMs,
  asleepTargetClock,
}: ComputeEarlyWakeParams): EarlyWakeGuidance {
  const safeUsual = Math.max(60, roundTo5Ml(usualBottleMl || 120));
  const fullBottleMl = safeUsual;
  const minutesSinceLastFeed =
    lastFeedStartMs !== null && Number.isFinite(lastFeedStartMs)
      ? Math.max(0, Math.round((nowMs - lastFeedStartMs) / 60_000))
      : 180;
  const isLastFeedSmall = lastFeedDigestedMl > 0 && lastFeedDigestedMl < safeUsual * 0.75;

  if (minutesSinceLastFeed >= 135 || isLastFeedSmall) {
    return {
      tier: 'safe',
      minutesSinceLastFeed,
      lastFeedDigestedMl,
      usualBottleMl: safeUsual,
      isLastFeedSmall,
      headline: 'Safe to feed now',
      explanation: isLastFeedSmall
        ? `Small last bottle (${Math.round(lastFeedDigestedMl)} mL) · ${formatScheduleDuration(minutesSinceLastFeed)} ago.`
        : `${formatScheduleDuration(minutesSinceLastFeed)} since last bottle (${Math.round(lastFeedDigestedMl)} mL).`,
      holdUntilIso: new Date(nowMs).toISOString(),
      holdMinutes: 0,
      fullBottleMl,
      bridgeBottleMl: fullBottleMl,
      planASummary: `Full bottle · bed ~${asleepTargetClock}`,
      planBSummary: `Resets Eat–Play–Sleep`,
    };
  }

  if (minutesSinceLastFeed >= 105) {
    const holdTargetMs = roundTo5Min((lastFeedStartMs ?? nowMs) + 135 * 60_000);
    const holdMinutes = Math.max(5, Math.round((holdTargetMs - nowMs) / 60_000));
    const bridgeBottleMl = roundTo5Ml(safeUsual * 0.7);
    return {
      tier: 'borderline',
      minutesSinceLastFeed,
      lastFeedDigestedMl,
      usualBottleMl: safeUsual,
      isLastFeedSmall,
      headline: `Wait ${holdMinutes}m for full ${fullBottleMl} mL`,
      explanation: `${Math.round(lastFeedDigestedMl)} mL was ${formatScheduleDuration(minutesSinceLastFeed)} ago.`,
      holdUntilIso: new Date(holdTargetMs).toISOString(),
      holdMinutes,
      fullBottleMl,
      bridgeBottleMl,
      planASummary: `Protects full bottle`,
      planBSummary: `Earlier nap · bed ~${asleepTargetClock}`,
    };
  }

  const holdTargetMs = roundTo5Min((lastFeedStartMs ?? nowMs) + 120 * 60_000);
  const holdMinutes = Math.max(10, Math.round((holdTargetMs - nowMs) / 60_000));
  const bridgeBottleMl = roundTo5Ml(safeUsual * 0.55);
  return {
    tier: 'too_soon',
    minutesSinceLastFeed,
    lastFeedDigestedMl,
    usualBottleMl: safeUsual,
    isLastFeedSmall,
    headline: 'Too soon — likely still tired',
    explanation: `${Math.round(lastFeedDigestedMl)} mL was ${formatScheduleDuration(minutesSinceLastFeed)} ago.`,
    holdUntilIso: new Date(holdTargetMs).toISOString(),
    holdMinutes,
    fullBottleMl,
    bridgeBottleMl,
    planASummary: `Resettle or play ${holdMinutes}m`,
    planBSummary: `Only if clearly hungry`,
  };
}

export type ScheduleRowKind = 'eat' | 'play' | 'sleep';
export type ScheduleRowStatus = 'past' | 'assumed' | 'now' | 'proj';

export interface ScheduleTimelineRow {
  id: string;
  kind: ScheduleRowKind;
  status: ScheduleRowStatus;
  startIso: string;
  endIso: string;
  title: string;
  detail: string;
  durationMin: number;
  projectedMl?: number;
  wakeByIso?: string;
  wakeCapReason?: WakeCapReason;
  isNightFeed?: boolean;
  isBedtime?: boolean;
  isShortNap?: boolean;
  feed?: ComputedFeed;
  sleepLog?: SleepLog;
}

export interface ScheduleRightNow {
  phase: SchedulePhase;
  phaseLabel: string;
  headline: string;
  subText: string;
  progressPct: number;
  leftLabel: string;
  rightLabel: string;
  windDown: boolean;
  nextNapNumber: number;
  isFinalStretch: boolean;
  putDownIso: string | null;
  wakeByIso: string | null;
  wakeCapReason: WakeCapReason | null;
  awakeMinutes: number;
  targetWakeWindowMin: number;
  asleepMinutes: number;
  isAssumed: boolean;
  assumedSleepStartIso: string | null;
}

export interface IdealDayPreviewRow {
  id: string;
  kind: ScheduleRowKind;
  label: string;
  startMin: number;
  endMin: number | null;
  volumeMl: number | null;
  note: string;
}

export interface ComputedDailySchedule {
  settings: ResolvedScheduleSettings;
  cycleDate: string;
  phase: SchedulePhase;
  activeSleepLog: SleepLog | null;
  dayStartIso: string;
  dayEndIso: string;
  nowIso: string;
  rightNow: ScheduleRightNow;
  earlyWake: EarlyWakeGuidance | null;
  eveningBridge: EveningBridgeOption | null;
  timeline: ScheduleTimelineRow[];
  projectedTotalMl: number;
  projectedDaytimeMl: number;
  projectedOvernightMl: number;
  projectedOvernightRemainingMl: number;
  remainingPlannedOvernightCount: number;
  projectedLastFeedIso: string;
  projectedAsleepIso: string;
  nextFeedTargetIso: string;
  nextFeedTargetMl: number;
  nextFeedNote: string;
  lastFeedSummary: string | null;
  idealDayPreview: IdealDayPreviewRow[];
}

export function buildIdealDayPreview(
  child: Partial<ChildProfile>,
  usualBottleMl?: number
): IdealDayPreviewRow[] {
  const settings = resolveScheduleSettings(child);
  const bottleMl = roundTo5Ml(usualBottleMl ?? child.defaultBottleMl ?? 120);
  const rows: IdealDayPreviewRow[] = [];

  if (settings.overnightCount >= 1) {
    rows.push({
      id: 'ideal-on-1',
      kind: 'eat',
      label: 'Overnight feed',
      startMin: settings.nightFeed1Min,
      endMin: null,
      volumeMl: Math.max(60, roundTo5Ml(bottleMl * 0.85)),
      note: 'Back to sleep',
    });
  }
  if (settings.overnightCount >= 2) {
    rows.push({
      id: 'ideal-on-2',
      kind: 'eat',
      label: 'Overnight feed',
      startMin: settings.nightFeed2Min,
      endMin: null,
      volumeMl: Math.max(60, roundTo5Ml(bottleMl * 0.85)),
      note: 'Back to sleep',
    });
  }

  rows.push({
    id: 'ideal-wake',
    kind: 'play',
    label: 'Wake for day',
    startMin: settings.wakeMin,
    endMin: null,
    volumeMl: null,
    note: `WW ${computeWakeWindowMin(settings, 0, false)}m`,
  });

  const wwLast = computeWakeWindowMin(settings, 3, true);
  let cursor = settings.wakeMin;
  let feedStart = cursor;
  let feedNum = 1;
  let napNum = 1;

  rows.push({
    id: `ideal-f-${feedNum}`,
    kind: 'eat',
    label: 'Feed',
    startMin: cursor,
    endMin: null,
    volumeMl: bottleMl,
    note: 'Start of day',
  });
  feedNum++;

  let guard = 0;
  while (guard++ < 5) {
    const ww = computeWakeWindowMin(settings, napNum - 1, false);
    const remaining = settings.lastFeedMin - cursor;
    if (remaining <= wwLast + 25) {
      break;
    }
    const napDown = Math.round((cursor + ww) / 5) * 5;
    // If a feed is due before putting down (or right after waking), keep feedStart fresh
    if (napDown - feedStart >= settings.maxFeedGapMin) {
      const midFeed = Math.round((feedStart + settings.maxFeedGapMin - 15) / 5) * 5;
      if (midFeed < settings.lastFeedMin - 60 && midFeed > feedStart + 100) {
        rows.push({
          id: `ideal-f-${feedNum}`,
          kind: 'eat',
          label: 'Feed',
          startMin: midFeed,
          endMin: null,
          volumeMl: bottleMl,
          note: '',
        });
        feedNum++;
        feedStart = midFeed;
      }
    }
    const idealEnd = napDown + (remaining > 290 ? 75 : 40);
    const flexAsleep = settings.asleepMin + settings.bedtimeFlexMin;
    const baseCap = Math.min(
      feedStart + settings.maxFeedGapMin,
      napDown + settings.maxNapMin,
      settings.asleepMin - wwLast
    );
    const cap =
      baseCap - napDown < 20 && settings.asleepMin - cursor > wwLast + 45
        ? Math.min(feedStart + settings.maxFeedGapMin, napDown + settings.maxNapMin, flexAsleep - wwLast)
        : baseCap;
    if (cap - napDown < 20) break;
    const napWake = Math.round(Math.max(napDown + 25, Math.min(idealEnd, cap)) / 5) * 5;
    rows.push({
      id: `ideal-n-${napNum}`,
      kind: 'sleep',
      label: napWake - napDown <= 45 ? 'Catnap' : 'Nap',
      startMin: napDown,
      endMin: napWake,
      volumeMl: null,
      note: formatScheduleDuration(napWake - napDown),
    });
    napNum++;
    if (napWake - feedStart >= 120 && napWake < settings.lastFeedMin - 45) {
      rows.push({
        id: `ideal-f-${feedNum}`,
        kind: 'eat',
        label: 'Feed',
        startMin: napWake,
        endMin: null,
        volumeMl: bottleMl,
        note: '',
      });
      feedNum++;
      feedStart = napWake;
    }
    cursor = napWake;
  }

  // Keep ideal preview anchored to user's configured lastFeedMin & asleepMin
  rows.push({
    id: 'ideal-last-feed',
    kind: 'eat',
    label: 'Last feed',
    startMin: settings.lastFeedMin,
    endMin: null,
    volumeMl: Math.min(180, bottleMl + 10),
    note: 'Before bed',
  });
  rows.push({
    id: 'ideal-bedtime',
    kind: 'sleep',
    label: 'Asleep for the night',
    startMin: settings.asleepMin,
    endMin: null,
    volumeMl: null,
    note: `WW ${formatScheduleDuration(Math.max(30, settings.asleepMin - cursor))} final`,
  });

  return rows;
}

export interface ComputeDailyScheduleParams {
  child: ChildProfile;
  feeds: ComputedFeed[];
  sleepLogs: SleepLog[];
  daily: DailySummary[];
  guideline?: IntakeGuideline | null;
  now?: Date;
  previewEarlyPlan?: EarlyWakePlan;
  eveningPlan?: EveningPlanChoice | null;
  dismissedAssumedStartIso?: string | null;
  dismissedAssumedStartIsos?: string[];
}

export function computeDailySchedule({
  child,
  feeds,
  sleepLogs,
  daily,
  guideline = null,
  now = new Date(),
  previewEarlyPlan = 'A',
  eveningPlan = null,
  dismissedAssumedStartIso = null,
  dismissedAssumedStartIsos = [],
}: ComputeDailyScheduleParams): ComputedDailySchedule {
  const dismissedMsList = [
    ...(dismissedAssumedStartIso ? [Date.parse(dismissedAssumedStartIso)] : []),
    ...dismissedAssumedStartIsos.map((iso) => Date.parse(iso)),
  ].filter((ms) => Number.isFinite(ms));
  const isAssumedDismissed = (candidateMs: number): boolean =>
    dismissedMsList.some((d) => Math.abs(d - candidateMs) <= 45 * 60_000);
  const settings = resolveScheduleSettings(child);
  const tz = child.timezone;
  const dayStartHour = child.dayStartHour ?? DAY_START_HOUR;
  const nowMs = now.getTime();
  const cycleDate = computeCycleDate(now, tz, dayStartHour);
  const dayWakeTargetMs = wallClockMs(cycleDate, settings.wakeMin, tz);
  const lastFeedTargetMs = wallClockMs(cycleDate, settings.lastFeedMin, tz);
  const asleepOffsetMs = Math.max(15, settings.asleepMin - settings.lastFeedMin) * 60_000;
  const asleepTargetMs = lastFeedTargetMs + asleepOffsetMs;

  const hourlyProfile = computeHourlyIntakeProfile(feeds, daily, tz, {
    days: HOURLY_LOOKBACK_DAYS,
    dayStartHour,
  });

  const expectedBottleForMs = (ms: number): number => {
    const h = getLocalTimeParts(new Date(ms), tz).hour;
    const bucket = hourlyProfile.buckets.length
      ? hourlyProfile.buckets[hourToSlotIndex(h, dayStartHour)]
      : undefined;
    if (bucket && bucket.suggestedPourMl > 0) return roundTo5Ml(bucket.suggestedPourMl);
    return roundTo5Ml(child.defaultBottleMl || 120);
  };

  const defaultDayBottleMl = expectedBottleForMs(dayWakeTargetMs + 2 * 3600_000);
  const overnightBottleMl = Math.max(60, roundTo5Ml(defaultDayBottleMl * 0.85));

  // Active (non-deleted) sleep logs sorted ascending by startedAt
  const activeSleeps = sleepLogs
    .filter((s) => !s.deletedAt)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

  // Determine live phase from non-stale open sleep logs
  const MAX_OPEN_NIGHT_MS = 16 * 3600_000;
  const MAX_OPEN_NAP_MS = 5 * 3600_000;
  const openSleeps = activeSleeps.filter((s) => {
    if (s.endedAt !== null || s.kind === 'day_wake') return false;
    const ageMs = nowMs - Date.parse(s.startedAt);
    if (s.kind === 'night' && ageMs > MAX_OPEN_NIGHT_MS) return false;
    if (s.kind === 'nap' && ageMs > MAX_OPEN_NAP_MS) return false;
    return true;
  });
  const openNight = [...openSleeps].reverse().find((s) => s.kind === 'night') ?? null;
  const openNap = [...openSleeps].reverse().find((s) => s.kind === 'nap') ?? null;
  const activeSleepLog: SleepLog | null = openNight ?? openNap ?? null;

  // Today's cycle feeds sorted chronologically
  const allSortedFeeds = [...feeds].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const todayFeeds = allSortedFeeds.filter((f) => f.cycleDate === cycleDate);
  const lastPrimaryFeed =
    [...allSortedFeeds].reverse().find((f) => !isCarryOverContinuation(f)) ??
    allSortedFeeds[allSortedFeeds.length - 1] ??
    null;
  const lastFeedStartMs = lastPrimaryFeed ? Date.parse(lastPrimaryFeed.startedAt) : null;
  const lastFeedDigestedMl = lastPrimaryFeed ? lastPrimaryFeed.amountDigested : 0;
  const lastFeedSummary =
    lastPrimaryFeed && lastFeedStartMs !== null && nowMs - lastFeedStartMs >= 0 && nowMs - lastFeedStartMs <= 12 * 3600_000
      ? `Last fed ${formatMinutesClock(localMinOfDay(lastFeedStartMs, tz))} (${Math.round(lastPrimaryFeed.amountDigested)} mL · ${formatScheduleDuration((nowMs - lastFeedStartMs) / 60_000)} ago)`
      : null;

  // Today's completed/open naps & day_wake marker
  const todaySleepLogs = activeSleeps.filter((s) => s.cycleDate === cycleDate);
  const todayDayWake = [...todaySleepLogs].reverse().find((s) => s.kind === 'day_wake') ?? null;
  const todayNaps = todaySleepLogs.filter((s) => s.kind === 'nap');
  const todayNightStart = [...todaySleepLogs].reverse().find((s) => s.kind === 'night') ?? null;

  // Also check yesterday's night sleep that ended this morning (e.g. 6 AM snooze -> 9:30 AM wake!)
  const prevCycleDate = addDaysToDateKey(cycleDate, -1);
  const prevCycleNightEndedToday = activeSleeps
    .filter((s) => s.kind === 'night' && s.cycleDate === prevCycleDate && s.endedAt !== null)
    .sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))[0] ?? null;

  const actualMorningWakeMs = todayDayWake
    ? Date.parse(todayDayWake.startedAt)
    : prevCycleNightEndedToday?.endedAt
      ? Date.parse(prevCycleNightEndedToday.endedAt)
      : null;

  const isSnoozeOrNightFeed = (f: ComputedFeed): boolean => {
    const fMs = Date.parse(f.startedAt);
    if (actualMorningWakeMs !== null && fMs < actualMorningWakeMs - 5 * 60_000) return true;
    const minOfDay = localMinOfDay(fMs, tz);
    if (minOfDay < dayStartHour * 60) return true;
    if (todayNightStart && fMs >= Date.parse(todayNightStart.startedAt)) return true;
    return false;
  };

  // Determine anchor for morning start (never broken!)
  const firstDayFeed = todayFeeds.find((f) => !isSnoozeOrNightFeed(f)) ?? null;
  const effectiveDayStartMs =
    actualMorningWakeMs ??
    (firstDayFeed ? Math.min(dayWakeTargetMs, Date.parse(firstDayFeed.startedAt)) : dayWakeTargetMs);

  // Logged daytime rows (feeds + naps)
  const timeline: ScheduleTimelineRow[] = [];
  let daytimeFeedCounter = 0;
  let daytimeEatenMl = 0;
  let overnightEatenMl = 0;

  for (const f of todayFeeds) {
    const isNight = isSnoozeOrNightFeed(f);
    const fMs = Date.parse(f.startedAt);
    if (isNight) {
      overnightEatenMl += f.amountDigested;
    } else {
      daytimeEatenMl += f.amountDigested;
      if (!isCarryOverContinuation(f)) daytimeFeedCounter++;
    }
    const label = isCarryOverContinuation(f)
      ? 'Continuation'
      : isNight
        ? 'Night feed'
        : 'Feed';

    timeline.push({
      id: `feed-${f.id}`,
      kind: 'eat',
      status: 'past',
      startIso: f.startedAt,
      endIso: new Date(fMs + 25 * 60_000).toISOString(),
      title: label,
      detail: isNight
        ? 'Night sleep · back to sleep'
        : f.amountNotFinished > 0
          ? `${Math.round(f.amountNotFinished)} mL left`
          : 'Finished',
      durationMin: 25,
      isNightFeed: isNight,
      feed: f,
    });
  }

  // Morning sleep block when user woke late after a snooze feed
  if (actualMorningWakeMs !== null && todayFeeds.some((f) => isSnoozeOrNightFeed(f))) {
    const snoozeFeed = todayFeeds.filter((f) => isSnoozeOrNightFeed(f)).slice(-1)[0];
    if (snoozeFeed && actualMorningWakeMs > Date.parse(snoozeFeed.startedAt) + 25 * 60_000) {
      const mStart = Date.parse(snoozeFeed.startedAt) + 25 * 60_000;
      timeline.push({
        id: `morning-sleep-${todayDayWake?.id ?? 'night'}`,
        kind: 'sleep',
        status: 'past',
        startIso: new Date(mStart).toISOString(),
        endIso: new Date(actualMorningWakeMs).toISOString(),
        title: 'Morning sleep',
        detail: `Woke for the day at ${formatMinutesClock(localMinOfDay(actualMorningWakeMs, tz))}`,
        durationMin: Math.round((actualMorningWakeMs - mStart) / 60_000),
        sleepLog: todayDayWake ?? undefined,
      });
    }
  }

  // Logged naps for today
  todayNaps.forEach((nap) => {
    const sMs = Date.parse(nap.startedAt);
    const eMs = nap.endedAt ? Date.parse(nap.endedAt) : null;
    const isShort = eMs !== null && (eMs - sMs) / 60_000 < 45;
    if (eMs !== null) {
      timeline.push({
        id: `sleep-${nap.id}`,
        kind: 'sleep',
        status: 'past',
        startIso: nap.startedAt,
        endIso: nap.endedAt!,
        title: 'Nap',
        detail: `${formatMinutesShort(localMinOfDay(sMs, tz))}–${formatMinutesShort(localMinOfDay(eMs, tz))}`,
        durationMin: Math.max(1, Math.round((eMs - sMs) / 60_000)),
        isShortNap: isShort,
        sleepLog: nap,
      });
    }
  });

  // Sort logged rows chronologically
  timeline.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));

  const completedDaytimeNaps = todayNaps.filter((n) => n.endedAt !== null);
  const wwLast = computeWakeWindowMin(settings, 3, true);

  // Automatic night_sleep assumption when past bedtime (or early morning before wake target)
  let isAssumedNight = false;
  let assumedNightStartMs = asleepTargetMs;
  if (!openNight && !openNap) {
    const postBedtimeDayWake = todayDayWake && Date.parse(todayDayWake.startedAt) >= asleepTargetMs - 15 * 60_000;
    const postBedtimeNapEnd = completedDaytimeNaps.some(
      (n) => n.endedAt && Date.parse(n.endedAt) >= asleepTargetMs - 15 * 60_000 && nowMs - Date.parse(n.endedAt) < 90 * 60_000
    );
    const hasPostBedtimeWakeActivity = Boolean(postBedtimeDayWake || postBedtimeNapEnd);

    const bedtimeFeeds = todayFeeds.filter((f) => {
      const m = Date.parse(f.startedAt);
      return m >= lastFeedTargetMs - 60 * 60_000 && m <= asleepTargetMs + 60 * 60_000;
    });
    const hasBedtimeFeed = bedtimeFeeds.length > 0;
    const isPastBedtimeAuto =
      !hasPostBedtimeWakeActivity &&
      (nowMs >= asleepTargetMs + settings.bedtimeFlexMin * 60_000 ||
        (nowMs >= asleepTargetMs && hasBedtimeFeed));
    const isEarlyMorningPreWake =
      nowMs < dayWakeTargetMs &&
      !todayDayWake &&
      !todayFeeds.some((f) => Date.parse(f.startedAt) >= wallClockMs(cycleDate, dayStartHour * 60, tz));

    if (isPastBedtimeAuto || isEarlyMorningPreWake) {
      const candidateStartMs = isPastBedtimeAuto
        ? hasBedtimeFeed
          ? Date.parse(bedtimeFeeds[bedtimeFeeds.length - 1].startedAt) + asleepOffsetMs
          : asleepTargetMs
        : wallClockMs(prevCycleDate, settings.asleepMin, tz);
      if (!isAssumedDismissed(candidateStartMs)) {
        isAssumedNight = true;
        assumedNightStartMs = candidateStartMs;
      }
    }
  }

  // Compute binding wake-cap helper
  const computeWakeCap = (napStartMs: number, referenceFeedMs: number | null) => {
    const rawBedtimeCapMs = lastFeedTargetMs - wwLast * 60_000;
    const bedtimeCapMs =
      rawBedtimeCapMs < napStartMs + 20 * 60_000 ? napStartMs + 20 * 60_000 : rawBedtimeCapMs;
    const candidates: Array<{ ms: number; reason: WakeCapReason }> = [
      { ms: napStartMs + settings.maxNapMin * 60_000, reason: 'max_nap' },
      { ms: bedtimeCapMs, reason: 'bedtime_buffer' },
    ];
    if (referenceFeedMs !== null) {
      candidates.push({ ms: referenceFeedMs + settings.maxFeedGapMin * 60_000, reason: 'feed_cap' });
    }
    candidates.sort((a, b) => a.ms - b.ms);
    return candidates[0];
  };

  // Daytime feed-anchored + clock-advancing "on rails" nap assumption
  let assumedNapCount = 0;
  let assumedActiveNapStartMs: number | null = null;
  let assumedActiveNapNumber = 1;
  let railCursorMs = effectiveDayStartMs;
  const daytimePrimaryFeeds = todayFeeds.filter(
    (f) => !isSnoozeOrNightFeed(f) && !isCarryOverContinuation(f)
  );
  const hasOverlappingLoggedNap = (aMs: number, bMs: number) =>
    completedDaytimeNaps.some((n) => {
      const s = Date.parse(n.startedAt);
      const e = n.endedAt ? Date.parse(n.endedAt) : s;
      return e > aMs && s < bMs;
    });

  if (!openNight && !openNap && !isAssumedNight) {
    // Step A: fill unlogged gaps between morning start / logged daytime feeds
    let prevAnchorMs = effectiveDayStartMs;
    let lastKnownFeedMs: number | null = null;
    for (let fi = 0; fi < daytimePrimaryFeeds.length; fi++) {
      const f = daytimePrimaryFeeds[fi];
      const fMs = Date.parse(f.startedAt);
      const nextFeedMs =
        fi + 1 < daytimePrimaryFeeds.length
          ? Date.parse(daytimePrimaryFeeds[fi + 1].startedAt)
          : Infinity;
      const ww = computeWakeWindowMin(settings, completedDaytimeNaps.length + assumedNapCount, false);
      if (!hasOverlappingLoggedNap(prevAnchorMs, fMs) && fMs - prevAnchorMs >= (ww + 30) * 60_000) {
        const napStart = roundTo5Min(prevAnchorMs + ww * 60_000);
        const napEnd = roundTo5Min(Math.min(fMs, napStart + 90 * 60_000));
        if (napEnd - napStart >= 25 * 60_000 && napEnd <= nowMs && !isAssumedDismissed(napStart)) {
          assumedNapCount++;
          timeline.push({
            id: `assumed-nap-${assumedNapCount}`,
            kind: 'sleep',
            status: 'assumed',
            startIso: new Date(napStart).toISOString(),
            endIso: new Date(napEnd).toISOString(),
            title: 'Nap',
            detail: `${formatMinutesShort(localMinOfDay(napStart, tz))}–${formatMinutesShort(localMinOfDay(napEnd, tz))}`,
            durationMin: Math.round((napEnd - napStart) / 60_000),
          });
        }
      }
      prevAnchorMs = Math.max(prevAnchorMs, fMs);
      lastKnownFeedMs = fMs;
      // Only attach a logged nap that belongs to THIS feed->nextFeed interval (never skip earlier gaps!)
      const napAfterFeed = completedDaytimeNaps
        .filter((n) => {
          if (!n.endedAt) return false;
          const nStart = Date.parse(n.startedAt);
          const nEnd = Date.parse(n.endedAt);
          return nEnd > fMs && nStart >= fMs - 15 * 60_000 && nStart < nextFeedMs;
        })
        .sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!))[0];
      if (napAfterFeed?.endedAt && Date.parse(napAfterFeed.endedAt) > prevAnchorMs) {
        prevAnchorMs = Date.parse(napAfterFeed.endedAt);
      }
      // If a real completed nap ended <105m BEFORE this feed, the baby's wake anchor is the nap end (not this feed!)
      const recentLoggedNapBeforeFeed = completedDaytimeNaps
        .filter((n) => n.endedAt && Date.parse(n.endedAt) <= fMs && fMs - Date.parse(n.endedAt) <= 105 * 60_000)
        .sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))[0];
      if (recentLoggedNapBeforeFeed?.endedAt && !napAfterFeed) {
        prevAnchorMs = Date.parse(recentLoggedNapBeforeFeed.endedAt);
      }
    }

    // Ensure prevAnchorMs includes the latest completed logged nap
    for (const n of completedDaytimeNaps) {
      if (n.endedAt && Date.parse(n.endedAt) > prevAnchorMs) {
        prevAnchorMs = Date.parse(n.endedAt);
      }
    }

    // Step B: advance forward along ideal schedule up to nowMs if nothing newer was logged
    let guard = 0;
    let refFeedMs = lastKnownFeedMs ?? lastFeedStartMs;
    while (
      guard++ < 5 &&
      prevAnchorMs < nowMs &&
      (lastFeedTargetMs - prevAnchorMs) / 60_000 > wwLast + 25
    ) {
      const napIdx = completedDaytimeNaps.length + assumedNapCount;
      const ww = computeWakeWindowMin(settings, napIdx, false);
      const napDownMs = roundTo5Min(prevAnchorMs + ww * 60_000);
      const binding = computeWakeCap(napDownMs, refFeedMs);
      const plannedEndMs = roundTo5Min(
        Math.max(napDownMs + 30 * 60_000, Math.min(napDownMs + 75 * 60_000, binding.ms))
      );

      if (nowMs < napDownMs + 20 * 60_000) {
        break;
      }
      if (nowMs >= napDownMs + 20 * 60_000 && nowMs < plannedEndMs) {
        if (!isAssumedDismissed(napDownMs)) {
          assumedActiveNapStartMs = napDownMs;
          assumedActiveNapNumber = napIdx + 1;
        }
        break;
      }
      if (!isAssumedDismissed(napDownMs)) {
        assumedNapCount++;
        timeline.push({
          id: `assumed-nap-${assumedNapCount}`,
          kind: 'sleep',
          status: 'assumed',
          startIso: new Date(napDownMs).toISOString(),
          endIso: new Date(plannedEndMs).toISOString(),
          title: 'Nap',
          detail: `${formatMinutesShort(localMinOfDay(napDownMs, tz))}–${formatMinutesShort(localMinOfDay(plannedEndMs, tz))}`,
          durationMin: Math.round((plannedEndMs - napDownMs) / 60_000),
        });
      }
      prevAnchorMs = plannedEndMs;
      if (refFeedMs === null || plannedEndMs - refFeedMs >= 120 * 60_000) {
        refFeedMs = plannedEndMs;
      }
    }

    railCursorMs = prevAnchorMs;
    timeline.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
  }

  const phase: SchedulePhase =
    openNight || isAssumedNight
      ? 'night_sleep'
      : openNap || assumedActiveNapStartMs !== null
        ? 'napping'
        : 'awake';

  // Last wake timestamp: prefer real logged/assumed nap end over a mid-wake-window feed!
  const completedWakeCandidates: number[] = [railCursorMs];
  if (actualMorningWakeMs !== null) completedWakeCandidates.push(actualMorningWakeMs);
  let latestLoggedNapEndMs: number | null = null;
  for (const n of completedDaytimeNaps) {
    if (n.endedAt) {
      const endMs = Date.parse(n.endedAt);
      completedWakeCandidates.push(endMs);
      if (latestLoggedNapEndMs === null || endMs > latestLoggedNapEndMs) {
        latestLoggedNapEndMs = endMs;
      }
    }
  }
  for (const r of timeline) {
    if (r.status === 'assumed') completedWakeCandidates.push(Date.parse(r.endIso));
  }
  if (daytimePrimaryFeeds.length > 0) {
    const latestFeedMs = Date.parse(daytimePrimaryFeeds[daytimePrimaryFeeds.length - 1].startedAt);
    // Only use a daytime feed as a fallback wake anchor when it did NOT occur within 105m after a real logged nap!
    const feedFollowedRealNap =
      latestLoggedNapEndMs !== null &&
      latestFeedMs >= latestLoggedNapEndMs &&
      latestFeedMs - latestLoggedNapEndMs <= 105 * 60_000;
    if (!feedFollowedRealNap) {
      completedWakeCandidates.push(latestFeedMs);
    }
  }
  const lastWakeMs = completedWakeCandidates.length
    ? Math.max(...completedWakeCandidates)
    : effectiveDayStartMs;

  // Compute early-wake verdict based on latest feed and usual bottle
  const earlyWake = computeEarlyWakeGuidance({
    lastFeedStartMs,
    lastFeedDigestedMl,
    usualBottleMl: expectedBottleForMs(nowMs),
    nowMs,
    asleepTargetClock: formatMinutesShort(settings.asleepMin),
  });

  // Gentle intake-aware nudge for projected bottles (factors in feeds already logged today)
  const projectedBottleForMs = (ms: number, estRemainingFeeds: number): number => {
    const baseMl = expectedBottleForMs(ms);
    if (!guideline || estRemainingFeeds <= 0) return baseMl;
    const eatenTotalMl = daytimeEatenMl + overnightEatenMl;
    const remainingToMinMl = guideline.mlMin - eatenTotalMl;
    if (remainingToMinMl <= 0) return baseMl;
    const neededPerFeed = remainingToMinMl / estRemainingFeeds;
    if (neededPerFeed > baseMl + 5) {
      const nudge = Math.min(15, neededPerFeed - baseMl);
      return Math.min(180, roundTo5Ml(baseMl + nudge));
    }
    return baseMl;
  };

  // Build projected remainder of day from right now!
  let projectedMl = daytimeEatenMl;
  let projectedOvernightMl = overnightEatenMl;
  let projectedLastFeedMs = lastFeedTargetMs;
  let projectedAsleepMs = asleepTargetMs;
  let nextFeedTargetMs = nowMs;
  let nextFeedTargetMl = expectedBottleForMs(nowMs);
  let nextFeedNote = 'Synced to schedule';
  let eveningBridge: EveningBridgeOption | null = null;

  interface FinalBedtimePlan {
    bedFeedMs: number;
    asleepMs: number;
    bedMl: number;
    fullBedMl: number;
    isTopOff: boolean;
    alreadyHadBedFeed: boolean;
    finalSpanMin: number;
  }

  let capturedFinalPlan: FinalBedtimePlan | null = null;

  const isRecentCompletedShortCatnap = (wakeMs: number): boolean =>
    completedDaytimeNaps.some((n) => {
      if (!n.endedAt) return false;
      const nStart = Date.parse(n.startedAt);
      const nEnd = Date.parse(n.endedAt);
      const durMin = (nEnd - nStart) / 60_000;
      return (
        Math.abs(nEnd - wakeMs) <= 5 * 60_000 &&
        durMin <= 35 &&
        nStart >= lastFeedTargetMs - 120 * 60_000
      );
    });

  const computeFinalBedtimePlan = (
    cursorWakeMs: number,
    currentFeedMs: number | null,
    options?: { isAfterShortCatnap?: boolean }
  ): FinalBedtimePlan => {
    const maxAsleepByWwMs = cursorWakeMs + wwLast * 60_000;
    const maxBedFeedByWwMs = maxAsleepByWwMs - asleepOffsetMs;
    const isShortCatnap = options?.isAfterShortCatnap ?? isRecentCompletedShortCatnap(cursorWakeMs);
    const minFinalWwMin = isShortCatnap ? Math.min(wwLast, 75) : Math.min(wwLast, 75);
    const minBedFeedByWwMs = cursorWakeMs + minFinalWwMin * 60_000 - asleepOffsetMs;

    const feedSpacingPrefMs =
      currentFeedMs !== null ? currentFeedMs + 120 * 60_000 : lastFeedTargetMs;
    const preferredBedFeedMs = Math.max(
      lastFeedTargetMs,
      Math.min(feedSpacingPrefMs, lastFeedTargetMs + settings.bedtimeFlexMin * 60_000)
    );
    // Wake window always takes precedence over the 2-hour feed gap floor
    const bedFeedMs = roundTo5Min(
      Math.max(minBedFeedByWwMs, Math.min(preferredBedFeedMs, maxBedFeedByWwMs))
    );
    const rawAsleepMs = bedFeedMs + asleepOffsetMs;

    const alreadyHadBedFeed =
      currentFeedMs !== null &&
      currentFeedMs >= bedFeedMs - 25 * 60_000 &&
      rawAsleepMs - currentFeedMs <= 55 * 60_000;

    const asleepMs = alreadyHadBedFeed
      ? roundTo5Min(Math.min(maxAsleepByWwMs, currentFeedMs! + asleepOffsetMs))
      : rawAsleepMs;

    const fullBedMl = projectedBottleForMs(bedFeedMs, Math.max(1, settings.overnightCount + 1));
    const feedGapMin = currentFeedMs !== null ? (bedFeedMs - currentFeedMs) / 60_000 : 180;
    const lastFeedWasFull =
      lastFeedStartMs !== currentFeedMs || lastFeedDigestedMl >= fullBedMl * 0.7;
    const isTopOff = !alreadyHadBedFeed && currentFeedMs !== null && feedGapMin < 110 && lastFeedWasFull;
    const ratio = isTopOff ? Math.max(0.6, Math.min(0.85, 0.5 + (feedGapMin / 120) * 0.4)) : 1;
    const bedMl = isTopOff ? roundTo5Ml(fullBedMl * ratio) : fullBedMl;

    const rawFinalSpanMin = Math.round((asleepMs - cursorWakeMs) / 60_000);
    const finalSpanMin =
      Math.abs(rawFinalSpanMin - wwLast) <= 5 ? wwLast : Math.max(30, rawFinalSpanMin);

    return {
      bedFeedMs,
      asleepMs,
      bedMl,
      fullBedMl,
      isTopOff,
      alreadyHadBedFeed,
      finalSpanMin,
    };
  };

  const emitBedtimeSection = (
    cursorWakeMs: number,
    currentFeedMs: number | null,
    plan: FinalBedtimePlan,
    options: {
      shouldEmitPlay: boolean;
      skipCatnapTitle?: boolean;
      setFirstFeed: boolean;
    }
  ) => {
    const playStartMs = Math.max(cursorWakeMs, (currentFeedMs ?? cursorWakeMs) + 25 * 60_000);
    const playEndMs = plan.alreadyHadBedFeed ? plan.asleepMs : plan.bedFeedMs;
    if (options.shouldEmitPlay && playEndMs > playStartMs + 10 * 60_000) {
      const isActiveWindDown = playStartMs <= nowMs && nowMs < playEndMs;
      const awakeNowMin = Math.max(0, Math.round((nowMs - cursorWakeMs) / 60_000));
      timeline.push({
        id: isActiveWindDown ? 'now-play' : options.skipCatnapTitle ? 'proj-p-earlybed' : 'proj-p-bed',
        kind: 'play',
        status: isActiveWindDown ? 'now' : 'proj',
        startIso: new Date(playStartMs).toISOString(),
        endIso: new Date(playEndMs).toISOString(),
        title: options.skipCatnapTitle ? 'Wind-down · Earlier bedtime' : 'Wind-down',
        detail: isActiveWindDown
          ? options.skipCatnapTitle
            ? `Skip catnap · awake ${formatScheduleDuration(awakeNowMin)}`
            : `Awake ${formatScheduleDuration(awakeNowMin)} / ${formatScheduleDuration(plan.finalSpanMin)}`
          : options.skipCatnapTitle
            ? 'Skip catnap'
            : `${formatScheduleDuration(plan.finalSpanMin)} window`,
        durationMin: Math.max(1, Math.round((playEndMs - playStartMs) / 60_000)),
      });
    }

    if (plan.alreadyHadBedFeed) {
      projectedLastFeedMs = currentFeedMs!;
      projectedAsleepMs = plan.asleepMs;
      if (!options.setFirstFeed) {
        if (settings.overnightCount >= 1) {
          nextFeedTargetMs = wallClockMs(addDaysToDateKey(cycleDate, 1), settings.nightFeed1Min, tz);
          nextFeedTargetMl = overnightBottleMl;
          nextFeedNote = 'Quiet night feed · back to sleep';
        } else {
          nextFeedTargetMs = wallClockMs(addDaysToDateKey(cycleDate, 1), settings.wakeMin, tz);
          nextFeedTargetMl = defaultDayBottleMl;
          nextFeedNote = 'Morning feed · starts tomorrow’s schedule';
        }
      }
    } else {
      projectedMl += plan.bedMl;
      projectedLastFeedMs = plan.bedFeedMs;
      projectedAsleepMs = plan.asleepMs;
      if (!options.setFirstFeed) {
        nextFeedTargetMs = plan.bedFeedMs;
        nextFeedTargetMl = plan.bedMl;
        nextFeedNote = plan.isTopOff
          ? 'Bedtime top-off'
          : options.skipCatnapTitle
            ? 'Earlier bedtime (skip catnap)'
            : 'Last feed';
      }
      timeline.push({
        id: 'proj-f-bed',
        kind: 'eat',
        status: 'proj',
        startIso: new Date(plan.bedFeedMs).toISOString(),
        endIso: new Date(plan.asleepMs).toISOString(),
        title: 'Last feed',
        detail: plan.isTopOff ? 'Top-off before bed' : 'Before bed',
        durationMin: Math.round(asleepOffsetMs / 60_000),
        projectedMl: plan.bedMl,
      });
    }

    timeline.push({
      id: 'proj-bedtime',
      kind: 'sleep',
      status: 'proj',
      startIso: new Date(plan.asleepMs).toISOString(),
      endIso: new Date(plan.asleepMs + 60 * 60_000).toISOString(),
      title: 'Asleep for the night',
      detail:
        settings.overnightCount > 0
          ? settings.overnightCount === 2
            ? `Overnight feeds at ${formatMinutesShort(settings.nightFeed1Min)} & ${formatMinutesShort(settings.nightFeed2Min)}`
            : `Overnight feed at ${formatMinutesShort(settings.nightFeed1Min)}`
          : 'Quiet mode until morning',
      durationMin: 60,
      isBedtime: true,
    });
  };

  const appendRemainingProjections = (
    projStartWakeMs: number,
    refFeedMs: number | null,
    startNapNum: number,
    initialFeed?: { ms: number; ml: number; detail: string },
    skipFirstPlayRow = false,
    firstNapWwOffsetMin = 0
  ) => {
    let cursorWakeMs = projStartWakeMs;
    let currentFeedMs = refFeedMs;
    let fNum = daytimeFeedCounter + 1;
    let napNum = startNapNum;
    let setFirstFeed = false;

    if (initialFeed) {
      projectedMl += initialFeed.ml;
      timeline.push({
        id: `proj-f-init`,
        kind: 'eat',
        status: initialFeed.ms <= nowMs + 5 * 60_000 ? 'now' : 'proj',
        startIso: new Date(initialFeed.ms).toISOString(),
        endIso: new Date(initialFeed.ms + 25 * 60_000).toISOString(),
        title: 'Feed',
        detail: initialFeed.detail,
        durationMin: 25,
        projectedMl: initialFeed.ml,
      });
      nextFeedTargetMs = initialFeed.ms;
      nextFeedTargetMl = initialFeed.ml;
      nextFeedNote = initialFeed.detail;
      setFirstFeed = true;
      currentFeedMs = initialFeed.ms;
      fNum++;
    }

    let guard = 0;
    while (guard++ < 6) {
      // Always ensure Eat-Play-Sleep feed is scheduled if baby is due to eat before the next nap
      if (
        (currentFeedMs === null || cursorWakeMs - currentFeedMs >= 135 * 60_000) &&
        cursorWakeMs < lastFeedTargetMs - 45 * 60_000
      ) {
        const feedMs = roundTo5Min(Math.max(nowMs, cursorWakeMs));
        const nextMl = projectedBottleForMs(feedMs, Math.max(2, 5 - (fNum - 1) + settings.overnightCount));
        projectedMl += nextMl;
        timeline.push({
          id: `proj-f-due-${fNum}`,
          kind: 'eat',
          status: 'proj',
          startIso: new Date(feedMs).toISOString(),
          endIso: new Date(feedMs + 25 * 60_000).toISOString(),
          title: 'Feed',
          detail: 'Full feed',
          durationMin: 25,
          projectedMl: nextMl,
        });
        if (!setFirstFeed) {
          nextFeedTargetMs = feedMs;
          nextFeedTargetMl = nextMl;
          nextFeedNote = 'Full feed after nap';
          setFirstFeed = true;
        }
        currentFeedMs = feedMs;
        fNum++;
      }

      const remainingMin = (lastFeedTargetMs - cursorWakeMs) / 60_000;
      const isFinalStretch = remainingMin <= wwLast + 25;

      if (isFinalStretch) {
        const plan = computeFinalBedtimePlan(cursorWakeMs, currentFeedMs);
        capturedFinalPlan = plan;
        emitBedtimeSection(cursorWakeMs, currentFeedMs, plan, {
          shouldEmitPlay: !(skipFirstPlayRow && guard === 1),
          setFirstFeed,
        });
        return;
      }

      const baseWw = computeWakeWindowMin(settings, napNum - 1, false);
      const ww = guard === 1 && firstNapWwOffsetMin !== 0 ? Math.max(45, baseWw + firstNapWwOffsetMin) : baseWw;
      const napDownMs = roundTo5Min(Math.max(nowMs + 5 * 60_000, cursorWakeMs + ww * 60_000));

      // If a feed will become overdue BEFORE napDownMs + 25m, schedule that feed BEFORE the nap
      if (
        currentFeedMs !== null &&
        napDownMs + 25 * 60_000 > currentFeedMs + settings.maxFeedGapMin * 60_000 &&
        currentFeedMs + 135 * 60_000 < lastFeedTargetMs - 45 * 60_000
      ) {
        const preNapFeedMs = roundTo5Min(
          Math.max(nowMs, Math.min(napDownMs - 20 * 60_000, currentFeedMs + 150 * 60_000))
        );
        const preMl = projectedBottleForMs(preNapFeedMs, Math.max(2, 5 - (fNum - 1) + settings.overnightCount));
        projectedMl += preMl;
        timeline.push({
          id: `proj-f-pre-${fNum}`,
          kind: 'eat',
          status: 'proj',
          startIso: new Date(preNapFeedMs).toISOString(),
          endIso: new Date(preNapFeedMs + 25 * 60_000).toISOString(),
          title: 'Feed',
          detail: 'Before nap',
          durationMin: 25,
          projectedMl: preMl,
        });
        if (!setFirstFeed) {
          nextFeedTargetMs = preNapFeedMs;
          nextFeedTargetMl = preMl;
          nextFeedNote = 'Before nap';
          setFirstFeed = true;
        }
        currentFeedMs = preNapFeedMs;
        fNum++;
      }

      let binding = computeWakeCap(napDownMs, currentFeedMs);
      const idealEndMs = napDownMs + (remainingMin > 290 ? 75 : 40) * 60_000;

      // If bedtime buffer leaves <20m for a late catnap, first check if flexing bedtime (+bedtimeFlexMin) fits a 30m catnap
      if (binding.reason === 'bedtime_buffer' && (binding.ms - napDownMs) / 60_000 < 20) {
        const flexBedCapMs = (lastFeedTargetMs + settings.bedtimeFlexMin * 60_000) - wwLast * 60_000;
        const flexCandidates: Array<{ ms: number; reason: WakeCapReason }> = [
          { ms: napDownMs + settings.maxNapMin * 60_000, reason: 'max_nap' },
          { ms: flexBedCapMs, reason: 'bedtime_buffer' },
        ];
        if (currentFeedMs !== null) {
          flexCandidates.push({ ms: currentFeedMs + settings.maxFeedGapMin * 60_000, reason: 'feed_cap' });
        }
        flexCandidates.sort((a, b) => a.ms - b.ms);
        if ((flexCandidates[0].ms - napDownMs) / 60_000 >= 25) {
          binding = flexCandidates[0];
        }
      }

      // Avoid micro-nap (<20m) right before bedtime -> pull bedtime genuinely earlier (respecting wwLast!)
      if ((binding.ms - napDownMs) / 60_000 < 20) {
        const plan = computeFinalBedtimePlan(cursorWakeMs, currentFeedMs);
        capturedFinalPlan = plan;
        emitBedtimeSection(cursorWakeMs, currentFeedMs, plan, {
          shouldEmitPlay: !(skipFirstPlayRow && guard === 1),
          skipCatnapTitle: true,
          setFirstFeed,
        });
        return;
      }

      const napWakeMs = roundTo5Min(
        Math.max(napDownMs + 25 * 60_000, Math.min(idealEndMs, binding.ms))
      );
      const napLenMin = Math.round((napWakeMs - napDownMs) / 60_000);
      const isCatnap = napLenMin <= 45;
      const playStart = Math.max(cursorWakeMs, (currentFeedMs ?? cursorWakeMs) + 25 * 60_000);
      const shouldEmitPlay = !(skipFirstPlayRow && guard === 1);
      if (shouldEmitPlay && napDownMs > playStart + 10 * 60_000) {
        timeline.push({
          id: `proj-p-${napNum}`,
          kind: 'play',
          status: 'proj',
          startIso: new Date(playStart).toISOString(),
          endIso: new Date(napDownMs).toISOString(),
          title: 'Play',
          detail: `${formatScheduleDuration(ww)} window`,
          durationMin: Math.max(1, Math.round((napDownMs - playStart) / 60_000)),
        });
      }

      const reasonLabel =
        binding.reason === 'feed_cap'
          ? 'feed cap'
          : binding.reason === 'max_nap'
            ? 'max nap'
            : 'bedtime';

      timeline.push({
        id: `proj-n-${napNum}`,
        kind: 'sleep',
        status: 'proj',
        startIso: new Date(napDownMs).toISOString(),
        endIso: new Date(napWakeMs).toISOString(),
        title: isCatnap ? 'Catnap' : 'Nap',
        detail: `Wake by ${formatMinutesClock(localMinOfDay(binding.ms, tz))} · ${reasonLabel}`,
        durationMin: napLenMin,
        wakeByIso: new Date(binding.ms).toISOString(),
        wakeCapReason: binding.reason,
      });
      napNum++;

      if (
        (currentFeedMs === null || napWakeMs - currentFeedMs >= 120 * 60_000) &&
        napWakeMs < lastFeedTargetMs - 45 * 60_000
      ) {
        const nextMl = expectedBottleForMs(napWakeMs);
        projectedMl += nextMl;
        timeline.push({
          id: `proj-f-${fNum}`,
          kind: 'eat',
          status: 'proj',
          startIso: new Date(napWakeMs).toISOString(),
          endIso: new Date(napWakeMs + 25 * 60_000).toISOString(),
          title: 'Feed',
          detail: 'After nap',
          durationMin: 25,
          projectedMl: nextMl,
        });
        if (!setFirstFeed) {
          nextFeedTargetMs = napWakeMs;
          nextFeedTargetMl = nextMl;
          nextFeedNote = 'After nap';
          setFirstFeed = true;
        }
        currentFeedMs = napWakeMs;
        fNum++;
      }
      cursorWakeMs = napWakeMs;
    }
  };

  let rightNow: ScheduleRightNow;
  let remainingPlannedOvernightCount = 0;

  if (phase === 'night_sleep') {
    const startMs = openNight ? Date.parse(openNight.startedAt) : assumedNightStartMs;
    const asleepMinutes = Math.max(0, Math.round((nowMs - startMs) / 60_000));
    // Anchor wake target & overnight slots to THIS night sleep (never wrap an overdue 8 AM wake to tomorrow!)
    const isFromPriorNight = startMs < dayWakeTargetMs;
    const upcomingNightDateKey = isFromPriorNight ? cycleDate : addDaysToDateKey(cycleDate, 1);
    const wakeTargetForThisNightMs = isFromPriorNight
      ? dayWakeTargetMs
      : wallClockMs(addDaysToDateKey(cycleDate, 1), settings.wakeMin, tz);
    const nightProgressPct = Math.min(
      100,
      Math.max(0, ((nowMs - startMs) / Math.max(3600_000, wakeTargetForThisNightMs - startMs)) * 100)
    );
    timeline.push({
      id: openNight ? `now-night-${openNight.id}` : 'now-night-assumed',
      kind: 'sleep',
      status: openNight ? 'now' : 'assumed',
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(Math.max(nowMs + 30 * 60_000, wakeTargetForThisNightMs)).toISOString(),
      title: 'Night Sleep',
      detail: `Since ${openNight ? '' : '~'}${formatMinutesClock(localMinOfDay(startMs, tz))}`,
      durationMin: asleepMinutes,
      isBedtime: true,
      sleepLog: openNight ?? undefined,
    });

    // Count primary night feeds ALREADY logged during this night sleep (so early feeds clear remaining slots!)
    const loggedThisNight = allSortedFeeds.filter(
      (f) =>
        !isCarryOverContinuation(f) &&
        Date.parse(f.startedAt) >= startMs + 30 * 60_000 &&
        Date.parse(f.startedAt) <= nowMs + 5 * 60_000
    );
    const lastNightFeedMs =
      loggedThisNight.length > 0 ? Date.parse(loggedThisNight[loggedThisNight.length - 1].startedAt) : null;
    const plannedNightSlots: Array<{ id: string; title: string; ms: number }> = [];
    if (settings.overnightCount >= 1) {
      plannedNightSlots.push({
        id: 'proj-on-1',
        title: 'Overnight feed',
        ms: wallClockMs(upcomingNightDateKey, settings.nightFeed1Min, tz),
      });
    }
    if (settings.overnightCount >= 2) {
      plannedNightSlots.push({
        id: 'proj-on-2',
        title: 'Overnight feed',
        ms: wallClockMs(upcomingNightDateKey, settings.nightFeed2Min, tz),
      });
    }

    const neededNightSlots = Math.max(0, settings.overnightCount - loggedThisNight.length);
    const futureNightSlots =
      neededNightSlots > 0
        ? plannedNightSlots
            .filter(
              (slot) =>
                slot.ms > nowMs - 30 * 60_000 &&
                (lastNightFeedMs === null || slot.ms - lastNightFeedMs >= 90 * 60_000)
            )
            .slice(-neededNightSlots)
        : [];

    let nextNightFeedSet = false;
    for (const slot of futureNightSlots) {
      timeline.push({
        id: slot.id,
        kind: 'eat',
        status: 'proj',
        startIso: new Date(slot.ms).toISOString(),
        endIso: new Date(slot.ms + 25 * 60_000).toISOString(),
        title: slot.title,
        detail: 'Back to sleep',
        durationMin: 25,
        projectedMl: overnightBottleMl,
        isNightFeed: true,
      });
      remainingPlannedOvernightCount++;
      if (!nextNightFeedSet) {
        nextFeedTargetMs = slot.ms;
        nextFeedTargetMl = overnightBottleMl;
        nextFeedNote = 'Quiet night feed · back to sleep';
        nextNightFeedSet = true;
      }
    }

    if (!nextNightFeedSet) {
      const wakeTarget = wakeTargetForThisNightMs > nowMs ? wakeTargetForThisNightMs : nowMs;
      nextFeedTargetMs = wakeTarget;
      nextFeedTargetMl = defaultDayBottleMl;
      nextFeedNote =
        nowMs >= wakeTargetForThisNightMs
          ? 'Morning feed due on wake'
          : 'Morning feed · starts tomorrow’s schedule';
    }
    projectedLastFeedMs = startMs;
    projectedAsleepMs = startMs;
    const nightSubBase = `Since ${openNight ? '' : '~'}${formatMinutesClock(localMinOfDay(startMs, tz))}`;
    rightNow = {
      phase: 'night_sleep',
      phaseLabel: 'Night Sleep',
      headline: 'Asleep for the night',
      subText: lastFeedSummary ? `${nightSubBase} · ${lastFeedSummary}` : nightSubBase,
      progressPct: nightProgressPct,
      leftLabel: `Bed ${formatMinutesShort(localMinOfDay(startMs, tz))}`,
      rightLabel: `Wake ${formatMinutesShort(settings.wakeMin)}`,
      windDown: false,
      nextNapNumber: 1,
      isFinalStretch: false,
      putDownIso: null,
      wakeByIso: null,
      wakeCapReason: null,
      awakeMinutes: 0,
      targetWakeWindowMin: 0,
      asleepMinutes,
      isAssumed: isAssumedNight,
      assumedSleepStartIso: isAssumedNight ? new Date(startMs).toISOString() : null,
    };
  } else if (phase === 'napping' && (openNap || assumedActiveNapStartMs !== null)) {
    const startMs = openNap ? Date.parse(openNap.startedAt) : assumedActiveNapStartMs!;
    const isNapAssumed = !openNap && assumedActiveNapStartMs !== null;
    const asleepMinutes = Math.max(0, Math.round((nowMs - startMs) / 60_000));
    const binding = computeWakeCap(startMs, lastFeedStartMs);
    const wakeByMs = Math.max(nowMs, binding.ms);
    const minsLeft = Math.round((binding.ms - nowMs) / 60_000);
    const capSpanMin = Math.max(30, (binding.ms - startMs) / 60_000);
    const napNum = openNap ? completedDaytimeNaps.length + 1 : assumedActiveNapNumber;

    timeline.push({
      id: openNap ? `now-nap-${openNap.id}` : `assumed-active-nap-${napNum}`,
      kind: 'sleep',
      status: openNap ? 'now' : 'assumed',
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(wakeByMs).toISOString(),
      title: 'Nap',
      detail: `Wake by ${formatMinutesClock(localMinOfDay(binding.ms, tz))}`,
      durationMin: asleepMinutes,
      wakeByIso: new Date(binding.ms).toISOString(),
      wakeCapReason: binding.reason,
      sleepLog: openNap ?? undefined,
    });

    const postNapFeedDue =
      (lastFeedStartMs === null || binding.ms - lastFeedStartMs >= 120 * 60_000) &&
      binding.ms < lastFeedTargetMs - 45 * 60_000;
    const postNapFeed = postNapFeedDue
      ? {
          ms: binding.ms,
          ml: projectedBottleForMs(binding.ms, Math.max(2, 5 - daytimeFeedCounter + settings.overnightCount)),
          detail: 'After nap',
        }
      : undefined;

    appendRemainingProjections(binding.ms, lastFeedStartMs, napNum + 1, postNapFeed, false);

    rightNow = {
      phase: 'napping',
      phaseLabel: 'Napping',
      headline: `Wake by ${formatMinutesClock(localMinOfDay(binding.ms, tz))}`,
      subText: `${isNapAssumed ? '~' : ''}Asleep ${formatScheduleDuration(asleepMinutes)} · ${minsLeft > 0 ? `${formatScheduleDuration(minsLeft)} left` : 'Due now'}`,
      progressPct: Math.min(100, Math.max(0, (asleepMinutes / capSpanMin) * 100)),
      leftLabel: `Down ${formatMinutesShort(localMinOfDay(startMs, tz))}`,
      rightLabel: `Cap ${formatMinutesShort(localMinOfDay(binding.ms, tz))}`,
      windDown: minsLeft <= 20,
      nextNapNumber: napNum,
      isFinalStretch: false,
      putDownIso: null,
      wakeByIso: new Date(binding.ms).toISOString(),
      wakeCapReason: binding.reason,
      awakeMinutes: 0,
      targetWakeWindowMin: 0,
      asleepMinutes,
      isAssumed: isNapAssumed,
      assumedSleepStartIso: isNapAssumed ? new Date(startMs).toISOString() : null,
    };
  } else {
    // Awake state
    const completedNapsCount = completedDaytimeNaps.length + assumedNapCount;
    const nextNapNumber = completedNapsCount + 1;
    const isFinalStretch = (lastFeedTargetMs - Math.max(lastWakeMs, nowMs)) / 60_000 <= wwLast + 25;
    const targetWwMin = computeWakeWindowMin(settings, completedNapsCount, isFinalStretch);
    const awakeMinutes = Math.max(0, Math.round((nowMs - lastWakeMs) / 60_000));
    const putDownMs = isFinalStretch ? asleepTargetMs : lastWakeMs + targetWwMin * 60_000;
    const minsLeft = Math.round((putDownMs - nowMs) / 60_000);
    const windDown = minsLeft <= 20;

    // Optional early-wake Plan A / Plan B preview OR overdue daytime feed (e.g., 9:30 AM wake after 6 AM snooze)
    const latestCompletedNap = completedDaytimeNaps.length
      ? completedDaytimeNaps[completedDaytimeNaps.length - 1]
      : null;
    const isRecentShortNapWake = Boolean(
      latestCompletedNap?.endedAt &&
        (Date.parse(latestCompletedNap.endedAt) - Date.parse(latestCompletedNap.startedAt)) / 60_000 < 45 &&
        nowMs - Date.parse(latestCompletedNap.endedAt) <= 30 * 60_000
    );
    const isPreviewingPlanB =
      previewEarlyPlan === 'B' && earlyWake.tier === 'borderline' && completedDaytimeNaps.length > 0;
    const isPreviewingPlanA =
      previewEarlyPlan === 'A' && earlyWake.tier === 'borderline' && isRecentShortNapWake;
    const isFeedOverdueNow =
      !isFinalStretch &&
      (lastFeedStartMs === null || nowMs - lastFeedStartMs >= 135 * 60_000);
    const initFeed = isPreviewingPlanB
      ? { ms: nowMs, ml: earlyWake.bridgeBottleMl, detail: 'Plan B · Bridge bottle now' }
      : isPreviewingPlanA
        ? {
            ms: Date.parse(earlyWake.holdUntilIso),
            ml: earlyWake.fullBottleMl,
            detail: `Plan A · Hold ${earlyWake.holdMinutes}m for full bottle`,
          }
        : isFeedOverdueNow
          ? {
              ms: nowMs,
              ml: projectedBottleForMs(nowMs, Math.max(2, 5 - daytimeFeedCounter + settings.overnightCount)),
              detail:
                lastFeedStartMs === null
                  ? 'First feed'
                  : `Due now · ${formatScheduleDuration((nowMs - lastFeedStartMs) / 60_000)} gap`,
            }
          : undefined;

    const isFeedActiveNow = Boolean(initFeed && initFeed.ms <= nowMs + 5 * 60_000);
    const preProjLen = timeline.length;

    if (!isFinalStretch && !isFeedActiveNow) {
      const playStart = Math.max(lastWakeMs, lastFeedStartMs !== null ? lastFeedStartMs + 25 * 60_000 : lastWakeMs);
      timeline.push({
        id: 'now-play',
        kind: 'play',
        status: 'now',
        startIso: new Date(Math.min(playStart, nowMs)).toISOString(),
        endIso: new Date(Math.max(nowMs + 5 * 60_000, putDownMs)).toISOString(),
        title: 'Play',
        detail: `Awake ${formatScheduleDuration(awakeMinutes)} of ${formatScheduleDuration(targetWwMin)}`,
        durationMin: awakeMinutes,
      });
    }

    appendRemainingProjections(
      lastWakeMs,
      lastFeedStartMs,
      nextNapNumber,
      initFeed,
      !isFinalStretch && !isFeedActiveNow,
      isPreviewingPlanB ? -15 : 0
    );

    // Sync rightNow with actual projected next nap/bedtime from timeline — preserving true overdue putDownMs!
    const nextProjNap = timeline.find(
      (r) => r.status === 'proj' && r.kind === 'sleep' && !r.isBedtime
    );
    const effectiveFinalStretch = !nextProjNap;

    // Evaluate conditional Evening Bridge (`Early bed | 20m catnap`) only when awake in the evening tension zone
    const CATNAP_DURATION_MIN = 20;
    const MAX_CATNAP_ASLEEP_FLEX_MIN = Math.max(settings.bedtimeFlexMin + 15, 45);
    const loggedShortCatnapToday = completedDaytimeNaps.some((n) => {
      if (!n.endedAt) return false;
      const durMin = (Date.parse(n.endedAt) - Date.parse(n.startedAt)) / 60_000;
      return durMin <= 35 && Date.parse(n.endedAt) >= lastFeedTargetMs - 90 * 60_000;
    });

    const earlyPlan = capturedFinalPlan as FinalBedtimePlan | null;
    let eveningCatnapRightNow: ScheduleRightNow | null = null;
    if (
      effectiveFinalStretch &&
      !isFeedOverdueNow &&
      earlyPlan &&
      !earlyPlan.alreadyHadBedFeed &&
      !loggedShortCatnapToday
    ) {
      const hasEveningTension =
        earlyPlan.asleepMs <= asleepTargetMs - 15 * 60_000 || earlyPlan.isTopOff;
      if (hasEveningTension && nowMs < earlyPlan.asleepMs - 15 * 60_000) {
        const catnapDownMs = roundTo5Min(Math.max(nowMs, lastWakeMs + 60 * 60_000));
        const catnapWakeMs = catnapDownMs + CATNAP_DURATION_MIN * 60_000;
        const catnapPlan = computeFinalBedtimePlan(catnapWakeMs, lastFeedStartMs, {
          isAfterShortCatnap: true,
        });
        const withinAsleepCeiling =
          catnapPlan.asleepMs <= asleepTargetMs + MAX_CATNAP_ASLEEP_FLEX_MIN * 60_000;
        const meaningfullyLater = catnapPlan.asleepMs >= earlyPlan.asleepMs + 15 * 60_000;
        const safeFeedGap =
          lastFeedStartMs === null ||
          catnapPlan.bedFeedMs - lastFeedStartMs <= (settings.maxFeedGapMin + 15) * 60_000;

        if (withinAsleepCeiling && meaningfullyLater && safeFeedGap) {
          const loggedNightCount = todayFeeds.filter(
            (f) => isSnoozeOrNightFeed(f) && !isCarryOverContinuation(f)
          ).length;
          const expectedOvernightTotalMl =
            overnightEatenMl + Math.max(0, settings.overnightCount - loggedNightCount) * overnightBottleMl;
          const earlyProjectedTotalMl = Math.round(projectedMl + expectedOvernightTotalMl);
          const catnapProjectedDaytimeMl = daytimeEatenMl + catnapPlan.bedMl;
          const catnapProjectedTotalMl = Math.round(catnapProjectedDaytimeMl + expectedOvernightTotalMl);
          const volumeDeltaMl = Math.max(0, catnapPlan.bedMl - earlyPlan.bedMl);

          const todaySummary = daily.find((d) => d.cycleDate === cycleDate) ?? null;
          const todayEffectiveAlreadyMl = todaySummary
            ? todaySummary.totalDigested + todaySummary.totalFortBonusMl
            : daytimeEatenMl + overnightEatenMl;
          const nowLocalMin = localMinOfDay(nowMs, tz);
          const elapsedCycleMin = ((nowLocalMin - dayStartHour * 60) + 1440) % 1440;
          const daytimeShare = 1 - settings.overnightCount * 0.125;
          const weightedFraction = Math.min(1, elapsedCycleMin / (16 * 60)) * daytimeShare;
          const paceTargetEqMl = guideline ? guideline.mlMin * weightedFraction : 0;

          const earlyTightOrBelowMin =
            guideline !== null && earlyProjectedTotalMl < guideline.mlMin + 40;
          const behindDaytimePace =
            guideline !== null && todayEffectiveAlreadyMl < paceTargetEqMl - 20;
          const prioritizeVolume =
            guideline !== null &&
            volumeDeltaMl >= 10 &&
            (earlyTightOrBelowMin || behindDaytimePace);
          const priority: EveningBridgePriority = prioritizeVolume ? 'volume' : 'sleep';
          const recommended: EveningPlanChoice = prioritizeVolume ? 'catnap' : 'early_bed';
          const selected: EveningPlanChoice =
            eveningPlan === 'catnap' || eveningPlan === 'early_bed' ? eveningPlan : recommended;

          eveningBridge = {
            selected,
            recommended,
            priority,
            volumeDeltaMl,
            catnapDurationMin: CATNAP_DURATION_MIN,
            earlyBed: {
              bedFeedIso: new Date(earlyPlan.bedFeedMs).toISOString(),
              bedFeedMl: earlyPlan.bedMl,
              isTopOff: earlyPlan.isTopOff,
              asleepIso: new Date(earlyPlan.asleepMs).toISOString(),
              projectedTotalMl: earlyProjectedTotalMl,
            },
            catnap: {
              napDownIso: new Date(catnapDownMs).toISOString(),
              napWakeIso: new Date(catnapWakeMs).toISOString(),
              bedFeedIso: new Date(catnapPlan.bedFeedMs).toISOString(),
              bedFeedMl: catnapPlan.bedMl,
              asleepIso: new Date(catnapPlan.asleepMs).toISOString(),
              projectedTotalMl: catnapProjectedTotalMl,
            },
          };

          if (selected === 'catnap') {
            timeline.length = preProjLen;
            if (catnapDownMs > nowMs + 5 * 60_000) {
              const playStart = Math.max(
                lastWakeMs,
                lastFeedStartMs !== null ? lastFeedStartMs + 25 * 60_000 : lastWakeMs
              );
              timeline.push({
                id: 'now-play',
                kind: 'play',
                status: 'now',
                startIso: new Date(Math.min(playStart, nowMs)).toISOString(),
                endIso: new Date(catnapDownMs).toISOString(),
                title: 'Play',
                detail: `Awake ${formatScheduleDuration(awakeMinutes)} · catnap at ${formatMinutesShort(localMinOfDay(catnapDownMs, tz))}`,
                durationMin: Math.max(1, Math.round((catnapDownMs - playStart) / 60_000)),
              });
            }
            timeline.push({
              id: 'proj-n-catnap',
              kind: 'sleep',
              status: 'proj',
              startIso: new Date(catnapDownMs).toISOString(),
              endIso: new Date(catnapWakeMs).toISOString(),
              title: 'Catnap',
              detail: `Wake by ${formatMinutesClock(localMinOfDay(catnapWakeMs, tz))} for ~${formatMinutesShort(localMinOfDay(catnapPlan.asleepMs, tz))} bed`,
              durationMin: CATNAP_DURATION_MIN,
              wakeByIso: new Date(catnapWakeMs).toISOString(),
              wakeCapReason: 'bedtime_buffer',
            });
            projectedMl = daytimeEatenMl;
            emitBedtimeSection(catnapWakeMs, lastFeedStartMs, catnapPlan, {
              shouldEmitPlay: true,
              setFirstFeed: false,
            });
            const minsLeft = Math.round((catnapDownMs - nowMs) / 60_000);
            const preNapSpanMin = Math.max(1, (catnapDownMs - lastWakeMs) / 60_000);
            eveningCatnapRightNow = {
              phase: 'awake',
              phaseLabel: 'Evening catnap',
              headline:
                minsLeft > 0
                  ? `Catnap in ${formatScheduleDuration(minsLeft)}`
                  : 'Put down for catnap',
              subText: `Awake ${formatScheduleDuration(awakeMinutes)} · ${CATNAP_DURATION_MIN}m cap (wake by ${formatMinutesShort(localMinOfDay(catnapWakeMs, tz))})`,
              progressPct: Math.min(100, Math.max(0, (awakeMinutes / preNapSpanMin) * 100)),
              leftLabel: `Woke ${formatMinutesShort(localMinOfDay(lastWakeMs, tz))}`,
              rightLabel: `Down ${formatMinutesShort(localMinOfDay(catnapDownMs, tz))}`,
              windDown: minsLeft <= 20,
              nextNapNumber,
              isFinalStretch: false,
              putDownIso: new Date(catnapDownMs).toISOString(),
              wakeByIso: null,
              wakeCapReason: null,
              awakeMinutes,
              targetWakeWindowMin: Math.round(preNapSpanMin),
              asleepMinutes: 0,
              isAssumed: false,
              assumedSleepStartIso: null,
            };
          }
        }
      }
    }

    if (eveningCatnapRightNow) {
      rightNow = eveningCatnapRightNow;
    } else {
      const rawPutDownMs = lastWakeMs + targetWwMin * 60_000;
      const effectivePutDownMs = nextProjNap
        ? rawPutDownMs <= nowMs
          ? rawPutDownMs
          : Date.parse(nextProjNap.startIso)
        : projectedAsleepMs;
      const effectiveMinsLeft = Math.round((effectivePutDownMs - nowMs) / 60_000);
      const rawWwSpan = Math.max(30, Math.round((effectivePutDownMs - lastWakeMs) / 60_000));
      const effectiveWwMin = effectiveFinalStretch
        ? Math.abs(rawWwSpan - targetWwMin) <= 5
          ? targetWwMin
          : rawWwSpan
        : targetWwMin;

      rightNow = {
        phase: 'awake',
        phaseLabel: effectiveFinalStretch ? 'Bedtime stretch' : 'Awake',
        headline: effectiveFinalStretch
          ? effectiveMinsLeft > 0
            ? `Bedtime in ${formatScheduleDuration(effectiveMinsLeft)}`
            : 'Ready for bedtime'
          : effectiveMinsLeft > 0
            ? `Nap in ${formatScheduleDuration(effectiveMinsLeft)}`
            : 'Put down for nap',
        subText: `Awake ${formatScheduleDuration(awakeMinutes)} / ${formatScheduleDuration(effectiveWwMin)}`,
        progressPct: Math.min(100, Math.max(0, (awakeMinutes / Math.max(1, effectiveWwMin)) * 100)),
        leftLabel: `Woke ${formatMinutesShort(localMinOfDay(lastWakeMs, tz))}`,
        rightLabel: `${effectiveFinalStretch ? 'Bed' : 'Down'} ${formatMinutesShort(localMinOfDay(effectivePutDownMs, tz))}`,
        windDown: effectiveMinsLeft <= 20,
        nextNapNumber,
        isFinalStretch: effectiveFinalStretch,
        putDownIso: new Date(effectivePutDownMs).toISOString(),
        wakeByIso: null,
        wakeCapReason: null,
        awakeMinutes,
        targetWakeWindowMin: effectiveWwMin,
        asleepMinutes: 0,
        isAssumed: false,
        assumedSleepStartIso: null,
      };
    }
  }

  // Add projected remaining overnight feeds cleanly without double-counting already-logged night feeds
  let projectedOvernightRemainingMl = 0;
  if (phase !== 'night_sleep') {
    const loggedNightCount = todayFeeds.filter((f) => isSnoozeOrNightFeed(f) && !isCarryOverContinuation(f)).length;
    remainingPlannedOvernightCount = Math.max(0, settings.overnightCount - loggedNightCount);
    projectedOvernightRemainingMl = remainingPlannedOvernightCount * overnightBottleMl;
    projectedOvernightMl += projectedOvernightRemainingMl;
  } else {
    projectedOvernightRemainingMl = remainingPlannedOvernightCount * overnightBottleMl;
    projectedOvernightMl += projectedOvernightRemainingMl;
  }

  // Always keep timeline sorted before deriving default untracked daytime Play windows
  timeline.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));

  // Derive past daytime Play rows for untracked awake gaps between feeds & naps
  const nightRow = timeline.find(
    (r) => r.id.startsWith('now-night-') || r.id === 'now-night-assumed'
  );
  const nightBoundaryMs = nightRow ? Date.parse(nightRow.startIso) : Infinity;
  const daytimeCutMs = Math.min(nowMs, nightBoundaryMs);
  const daytimeAnchors = timeline.filter((r) => {
    if (r.status === 'proj' || r.isNightFeed || r.isBedtime) return false;
    if (r.id.startsWith('morning-sleep-')) return false;
    const sMs = Date.parse(r.startIso);
    return sMs < daytimeCutMs;
  });

  if (daytimeAnchors.length > 0) {
    const firstAnchorStartMs = Date.parse(daytimeAnchors[0].startIso);
    const startBaseMs =
      actualMorningWakeMs !== null
        ? Math.min(actualMorningWakeMs, firstAnchorStartMs)
        : firstAnchorStartMs;
    let cursorMs = startBaseMs;
    let wakeAnchorMs = startBaseMs;
    let prevKind: 'wake' | 'eat' | 'play' | 'sleep' = 'wake';
    let pastPlayIdx = 1;
    const pastPlayRows: ScheduleTimelineRow[] = [];

    for (const row of daytimeAnchors) {
      const rowStartMs = Date.parse(row.startIso);
      const rowEndMs = Date.parse(row.endIso);
      const gapStartMs = cursorMs;
      const gapEndMs = Math.min(rowStartMs, daytimeCutMs);
      const gapMin = Math.round((gapEndMs - gapStartMs) / 60_000);
      // Skip tiny diaper/bottle-prep transitions (<25m) right after waking for the day or from a nap before eating
      const minGap = (prevKind === 'sleep' || prevKind === 'wake') && row.kind === 'eat' ? 25 : 15;

      if (row.kind !== 'play' && gapMin >= minGap) {
        const totalWakeMin =
          row.kind === 'sleep'
            ? Math.round((gapEndMs - wakeAnchorMs) / 60_000)
            : gapMin;
        const detail =
          row.kind === 'sleep' && totalWakeMin > gapMin + 5
            ? `${formatScheduleDuration(totalWakeMin)} wake window`
            : `${formatMinutesShort(localMinOfDay(gapStartMs, tz))}–${formatMinutesShort(localMinOfDay(gapEndMs, tz))}`;
        pastPlayRows.push({
          id: `past-play-${pastPlayIdx++}`,
          kind: 'play',
          status: 'past',
          startIso: new Date(gapStartMs).toISOString(),
          endIso: new Date(gapEndMs).toISOString(),
          title: 'Play',
          detail,
          durationMin: gapMin,
        });
      }

      if (rowEndMs > cursorMs) {
        cursorMs = rowEndMs;
        prevKind = row.kind;
      }
      if (row.kind === 'sleep') {
        wakeAnchorMs = Math.max(wakeAnchorMs, rowEndMs);
      }
    }

    // If already in evening night_sleep, fill any final pre-bedtime play stretch before nightBoundaryMs
    if (nightBoundaryMs < Infinity && prevKind !== 'play') {
      const finalGapMin = Math.round((nightBoundaryMs - cursorMs) / 60_000);
      if (finalGapMin >= 15) {
        const totalWakeMin = Math.round((nightBoundaryMs - wakeAnchorMs) / 60_000);
        pastPlayRows.push({
          id: `past-play-${pastPlayIdx++}`,
          kind: 'play',
          status: 'past',
          startIso: new Date(cursorMs).toISOString(),
          endIso: new Date(nightBoundaryMs).toISOString(),
          title: 'Play',
          detail:
            totalWakeMin > finalGapMin + 5
              ? `${formatScheduleDuration(totalWakeMin)} wake window`
              : `${formatMinutesShort(localMinOfDay(cursorMs, tz))}–${formatMinutesShort(localMinOfDay(nightBoundaryMs, tz))}`,
          durationMin: finalGapMin,
        });
      }
    }

    timeline.push(...pastPlayRows);
    timeline.sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));
  }

  const dayStartIso = new Date(
    timeline.length
      ? actualMorningWakeMs !== null
        ? Math.min(actualMorningWakeMs, Date.parse(timeline[0].startIso))
        : Date.parse(timeline[0].startIso)
      : effectiveDayStartMs
  ).toISOString();
  const dayEndIso = new Date(
    timeline.length
      ? Math.max(projectedAsleepMs + 30 * 60_000, Date.parse(timeline[timeline.length - 1].endIso))
      : asleepTargetMs
  ).toISOString();

  return {
    settings,
    cycleDate,
    phase,
    activeSleepLog,
    dayStartIso,
    dayEndIso,
    nowIso: now.toISOString(),
    rightNow,
    earlyWake,
    eveningBridge,
    timeline,
    projectedTotalMl: Math.round(projectedMl + projectedOvernightMl),
    projectedDaytimeMl: Math.round(projectedMl),
    projectedOvernightMl: Math.round(projectedOvernightMl),
    projectedOvernightRemainingMl: Math.round(projectedOvernightRemainingMl),
    remainingPlannedOvernightCount,
    projectedLastFeedIso: new Date(projectedLastFeedMs).toISOString(),
    projectedAsleepIso: new Date(projectedAsleepMs).toISOString(),
    nextFeedTargetIso: new Date(nextFeedTargetMs).toISOString(),
    nextFeedTargetMl,
    nextFeedNote,
    lastFeedSummary,
    idealDayPreview: buildIdealDayPreview(child, defaultDayBottleMl),
  };
}
