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
      headline: 'Won’t hurt appetite — safe to feed now.',
      explanation: isLastFeedSmall
        ? `Her last bottle was smaller (${Math.round(lastFeedDigestedMl)} mL). Offering a real feed now resets Eat–Play–Sleep cleanly.`
        : `It’s been ${formatScheduleDuration(minutesSinceLastFeed)} since her last feed. Offer a full bottle and reset Eat–Play–Sleep.`,
      holdUntilIso: new Date(nowMs).toISOString(),
      holdMinutes: 0,
      fullBottleMl,
      bridgeBottleMl: fullBottleMl,
      planASummary: `Adds a short catnap if needed to still land ~${asleepTargetClock} bedtime.`,
      planBSummary: `Resets Eat–Play–Sleep cleanly from right now.`,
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
      headline: `Wait ${holdMinutes}m if you can — protects ${fullBottleMl} mL.`,
      explanation: `She took ${Math.round(lastFeedDigestedMl)} mL ${formatScheduleDuration(minutesSinceLastFeed)} ago. Right on the edge: feeding immediately risks a half-bottle, though a bridge won’t wreck bedtime.`,
      holdUntilIso: new Date(holdTargetMs).toISOString(),
      holdMinutes,
      fullBottleMl,
      bridgeBottleMl,
      planASummary: `Keeps solid naps and protects a full bottle.`,
      planBSummary: `Shifts the next nap earlier + adds a catnap toward ~${asleepTargetClock}.`,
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
    headline: 'Likely still tired, not hungry.',
    explanation: `She drank ${Math.round(lastFeedDigestedMl)} mL just ${formatScheduleDuration(minutesSinceLastFeed)} ago. Offering a bottle now usually causes a small snack and hurts the next full feed.`,
    holdUntilIso: new Date(holdTargetMs).toISOString(),
    holdMinutes,
    fullBottleMl,
    bridgeBottleMl,
    planASummary: `Try 10–15m of resettling first; if wide awake, play ${holdMinutes}m to protect a full bottle.`,
    planBSummary: `Only if unmistakably rooting or unsoothable.`,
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
  timeline: ScheduleTimelineRow[];
  projectedTotalMl: number;
  projectedDaytimeMl: number;
  projectedOvernightMl: number;
  projectedLastFeedIso: string;
  projectedAsleepIso: string;
  nextFeedTargetIso: string;
  nextFeedTargetMl: number;
  nextFeedNote: string;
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
      label: 'Overnight 1',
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
      label: 'Overnight 2',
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
    label: `Feed ${feedNum}`,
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
    const idealEnd = napDown + (remaining > 290 ? 75 : 40);
    const cap = Math.min(
      feedStart + settings.maxFeedGapMin,
      napDown + settings.maxNapMin,
      settings.lastFeedMin - wwLast
    );
    if (cap - napDown < 20) break;
    const napWake = Math.round(Math.max(napDown + 25, Math.min(idealEnd, cap)) / 5) * 5;
    rows.push({
      id: `ideal-n-${napNum}`,
      kind: 'sleep',
      label: napWake - napDown <= 45 ? `Nap ${napNum} (Catnap)` : `Nap ${napNum}`,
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
        label: `Feed ${feedNum}`,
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

  rows.push({
    id: 'ideal-last-feed',
    kind: 'eat',
    label: `Feed ${feedNum} (Last feed)`,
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
    note: `WW ${wwLast}m final`,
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
}

export function computeDailySchedule({
  child,
  feeds,
  sleepLogs,
  daily,
  guideline = null,
  now = new Date(),
  previewEarlyPlan = 'A',
}: ComputeDailyScheduleParams): ComputedDailySchedule {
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
        ? `${formatMinutesClock(localMinOfDay(fMs, tz))} Snooze feed`
        : `Feed ${daytimeFeedCounter}`;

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
  todayNaps.forEach((nap, idx) => {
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
        title: `Nap ${idx + 1}`,
        detail: isShort ? 'Woke early · short cycle' : 'Logged nap',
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
      isAssumedNight = true;
      assumedNightStartMs = isPastBedtimeAuto
        ? hasBedtimeFeed
          ? Date.parse(bedtimeFeeds[bedtimeFeeds.length - 1].startedAt) + asleepOffsetMs
          : asleepTargetMs
        : wallClockMs(prevCycleDate, settings.asleepMin, tz);
    }
  }

  // Compute binding wake-cap helper
  const computeWakeCap = (napStartMs: number, referenceFeedMs: number | null) => {
    const candidates: Array<{ ms: number; reason: WakeCapReason }> = [
      { ms: napStartMs + settings.maxNapMin * 60_000, reason: 'max_nap' },
      { ms: lastFeedTargetMs - wwLast * 60_000, reason: 'bedtime_buffer' },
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
    for (const f of daytimePrimaryFeeds) {
      const fMs = Date.parse(f.startedAt);
      const ww = computeWakeWindowMin(settings, completedDaytimeNaps.length + assumedNapCount, false);
      if (!hasOverlappingLoggedNap(prevAnchorMs, fMs) && fMs - prevAnchorMs >= (ww + 30) * 60_000) {
        const napStart = roundTo5Min(prevAnchorMs + ww * 60_000);
        const napEnd = roundTo5Min(Math.min(fMs, napStart + 90 * 60_000));
        if (napEnd - napStart >= 25 * 60_000 && napEnd <= nowMs) {
          assumedNapCount++;
          timeline.push({
            id: `assumed-nap-${assumedNapCount}`,
            kind: 'sleep',
            status: 'assumed',
            startIso: new Date(napStart).toISOString(),
            endIso: new Date(napEnd).toISOString(),
            title: `Nap ${completedDaytimeNaps.length + assumedNapCount}`,
            detail: 'On rails · tap to confirm or edit',
            durationMin: Math.round((napEnd - napStart) / 60_000),
          });
        }
      }
      prevAnchorMs = Math.max(prevAnchorMs, fMs);
      lastKnownFeedMs = fMs;
      const napAfterFeed = completedDaytimeNaps
        .filter((n) => n.endedAt && Date.parse(n.endedAt) > fMs)
        .sort((a, b) => Date.parse(a.endedAt!) - Date.parse(b.endedAt!))[0];
      if (napAfterFeed?.endedAt && Date.parse(napAfterFeed.endedAt) > prevAnchorMs) {
        prevAnchorMs = Date.parse(napAfterFeed.endedAt);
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
        assumedActiveNapStartMs = napDownMs;
        assumedActiveNapNumber = napIdx + 1;
        break;
      }
      assumedNapCount++;
      timeline.push({
        id: `assumed-nap-${assumedNapCount}`,
        kind: 'sleep',
        status: 'assumed',
        startIso: new Date(napDownMs).toISOString(),
        endIso: new Date(plannedEndMs).toISOString(),
        title: `Nap ${napIdx + 1}`,
        detail: 'On rails · tap to confirm or edit',
        durationMin: Math.round((plannedEndMs - napDownMs) / 60_000),
      });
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

  // Last wake timestamp (completed nap end, day_wake, assumed nap end, or latest daytime primary feed)
  const completedWakeCandidates: number[] = [railCursorMs];
  if (actualMorningWakeMs !== null) completedWakeCandidates.push(actualMorningWakeMs);
  for (const n of completedDaytimeNaps) {
    if (n.endedAt) completedWakeCandidates.push(Date.parse(n.endedAt));
  }
  for (const r of timeline) {
    if (r.status === 'assumed') completedWakeCandidates.push(Date.parse(r.endIso));
  }
  if (daytimePrimaryFeeds.length > 0) {
    completedWakeCandidates.push(Date.parse(daytimePrimaryFeeds[daytimePrimaryFeeds.length - 1].startedAt));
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

  const appendRemainingProjections = (
    projStartWakeMs: number,
    refFeedMs: number | null,
    startNapNum: number,
    initialFeed?: { ms: number; ml: number; detail: string }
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
        status: 'proj',
        startIso: new Date(initialFeed.ms).toISOString(),
        endIso: new Date(initialFeed.ms + 25 * 60_000).toISOString(),
        title: `Feed ${fNum}`,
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
      const remainingMin = (lastFeedTargetMs - cursorWakeMs) / 60_000;
      const isFinalStretch = remainingMin <= wwLast + 25;

      if (isFinalStretch) {
        const minFromLastFeed = currentFeedMs !== null ? currentFeedMs + 120 * 60_000 : lastFeedTargetMs;
        const bedFeedMs = roundTo5Min(
          Math.max(minFromLastFeed, Math.min(lastFeedTargetMs + 15 * 60_000, lastFeedTargetMs))
        );
        const playStartMs = Math.max(cursorWakeMs, (currentFeedMs ?? cursorWakeMs) + 25 * 60_000);
        if (bedFeedMs > playStartMs + 10 * 60_000) {
          timeline.push({
            id: `proj-p-bed`,
            kind: 'play',
            status: 'proj',
            startIso: new Date(playStartMs).toISOString(),
            endIso: new Date(bedFeedMs).toISOString(),
            title: 'Play · Bedtime stretch',
            detail: `${formatScheduleDuration((bedFeedMs - cursorWakeMs) / 60_000)} awake before last feed`,
            durationMin: Math.round((bedFeedMs - cursorWakeMs) / 60_000),
          });
        }
        const bedMl = projectedBottleForMs(bedFeedMs, Math.max(1, settings.overnightCount + 1));
        projectedMl += bedMl;
        const asleepMs = bedFeedMs + asleepOffsetMs;
        projectedLastFeedMs = bedFeedMs;
        projectedAsleepMs = asleepMs;
        if (!setFirstFeed) {
          nextFeedTargetMs = bedFeedMs;
          nextFeedTargetMl = bedMl;
          nextFeedNote = 'Last feed before bedtime';
          setFirstFeed = true;
        }
        timeline.push({
          id: `proj-f-bed`,
          kind: 'eat',
          status: 'proj',
          startIso: new Date(bedFeedMs).toISOString(),
          endIso: new Date(asleepMs).toISOString(),
          title: `Feed ${fNum} (Last feed)`,
          detail: 'Straight to sleep afterward',
          durationMin: Math.round(asleepOffsetMs / 60_000),
          projectedMl: bedMl,
        });
        timeline.push({
          id: `proj-bedtime`,
          kind: 'sleep',
          status: 'proj',
          startIso: new Date(asleepMs).toISOString(),
          endIso: new Date(asleepMs + 60 * 60_000).toISOString(),
          title: 'Asleep for the night',
          detail:
            settings.overnightCount > 0
              ? `Overnight feeds at ${settings.overnightCount === 2 ? `${formatMinutesShort(settings.nightFeed1Min)} & ${formatMinutesShort(settings.nightFeed2Min)}` : formatMinutesShort(settings.nightFeed1Min)}`
              : 'Quiet mode until morning',
          durationMin: 60,
          isBedtime: true,
        });
        return;
      }

      const ww = computeWakeWindowMin(settings, napNum - 1, false);
      const napDownMs = roundTo5Min(Math.max(nowMs + 5 * 60_000, cursorWakeMs + ww * 60_000));
      const binding = computeWakeCap(napDownMs, currentFeedMs);
      const idealEndMs = napDownMs + (remainingMin > 290 ? 75 : 40) * 60_000;

      // Avoid micro-nap (<20m) right before bedtime -> earlier bedtime
      if ((binding.ms - napDownMs) / 60_000 < 20) {
        const earlyFloor = lastFeedTargetMs - settings.bedtimeFlexMin * 60_000;
        const minGapMs = currentFeedMs !== null ? currentFeedMs + 120 * 60_000 : earlyFloor;
        const bedFeedMs = roundTo5Min(Math.max(minGapMs, earlyFloor));
        const bedMl = projectedBottleForMs(bedFeedMs, Math.max(1, settings.overnightCount + 1));
        projectedMl += bedMl;
        const asleepMs = bedFeedMs + asleepOffsetMs;
        projectedLastFeedMs = bedFeedMs;
        projectedAsleepMs = asleepMs;
        if (!setFirstFeed) {
          nextFeedTargetMs = bedFeedMs;
          nextFeedTargetMl = bedMl;
          nextFeedNote = 'Earlier bedtime (skip catnap)';
          setFirstFeed = true;
        }
        timeline.push({
          id: `proj-p-earlybed`,
          kind: 'play',
          status: 'proj',
          startIso: new Date(cursorWakeMs + 20 * 60_000).toISOString(),
          endIso: new Date(bedFeedMs).toISOString(),
          title: 'Wind-down · Earlier bedtime',
          detail: 'Too late for catnap · protects night sleep',
          durationMin: Math.round((bedFeedMs - cursorWakeMs) / 60_000),
        });
        timeline.push({
          id: `proj-f-bed`,
          kind: 'eat',
          status: 'proj',
          startIso: new Date(bedFeedMs).toISOString(),
          endIso: new Date(asleepMs).toISOString(),
          title: `Feed ${fNum} (Last feed)`,
          detail: 'Straight to sleep afterward',
          durationMin: Math.round(asleepOffsetMs / 60_000),
          projectedMl: bedMl,
        });
        timeline.push({
          id: `proj-bedtime`,
          kind: 'sleep',
          status: 'proj',
          startIso: new Date(asleepMs).toISOString(),
          endIso: new Date(asleepMs + 60 * 60_000).toISOString(),
          title: 'Asleep for the night',
          detail: 'Quiet mode until morning',
          durationMin: 60,
          isBedtime: true,
        });
        return;
      }

      const napWakeMs = roundTo5Min(
        Math.max(napDownMs + 25 * 60_000, Math.min(idealEndMs, binding.ms))
      );
      const napLenMin = Math.round((napWakeMs - napDownMs) / 60_000);
      const isCatnap = napLenMin <= 45;
      const playStart = Math.max(cursorWakeMs, (currentFeedMs ?? cursorWakeMs) + 25 * 60_000);
      if (napDownMs > playStart + 10 * 60_000) {
        timeline.push({
          id: `proj-p-${napNum}`,
          kind: 'play',
          status: 'proj',
          startIso: new Date(playStart).toISOString(),
          endIso: new Date(napDownMs).toISOString(),
          title: 'Play',
          detail: `${formatScheduleDuration(ww)} wake window`,
          durationMin: ww,
        });
      }

      const reasonLabel =
        binding.reason === 'feed_cap'
          ? `${formatScheduleDuration(settings.maxFeedGapMin)} feed cap`
          : binding.reason === 'max_nap'
            ? `${formatScheduleDuration(settings.maxNapMin)} max nap`
            : 'protects bedtime';

      timeline.push({
        id: `proj-n-${napNum}`,
        kind: 'sleep',
        status: 'proj',
        startIso: new Date(napDownMs).toISOString(),
        endIso: new Date(napWakeMs).toISOString(),
        title: isCatnap ? `Nap ${napNum} (Catnap)` : `Nap ${napNum}`,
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
          title: `Feed ${fNum}`,
          detail: 'Reset Eat–Play–Sleep',
          durationMin: 25,
          projectedMl: nextMl,
        });
        if (!setFirstFeed) {
          nextFeedTargetMs = napWakeMs;
          nextFeedTargetMl = nextMl;
          nextFeedNote = `After Nap ${napNum - 1}`;
          setFirstFeed = true;
        }
        currentFeedMs = napWakeMs;
        fNum++;
      }
      cursorWakeMs = napWakeMs;
    }
  };

  let rightNow: ScheduleRightNow;

      if (phase === 'night_sleep') {
    const startMs = openNight ? Date.parse(openNight.startedAt) : assumedNightStartMs;
    const asleepMinutes = Math.max(0, Math.round((nowMs - startMs) / 60_000));
    const upcomingNightDateKey = nowMs < dayWakeTargetMs ? cycleDate : addDaysToDateKey(cycleDate, 1);
    const tomorrowWakeMs = wallClockMs(upcomingNightDateKey, settings.wakeMin, tz);
    timeline.push({
      id: openNight ? `now-night-${openNight.id}` : 'now-night-assumed',
      kind: 'sleep',
      status: openNight ? 'now' : 'assumed',
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(Math.max(nowMs + 30 * 60_000, tomorrowWakeMs)).toISOString(),
      title: 'Night Sleep',
      detail: openNight
        ? 'Quiet mode · no wake-window alerts'
        : 'Assumed past bedtime · tap Woke for the Day in the morning',
      durationMin: asleepMinutes,
      isBedtime: true,
      sleepLog: openNight ?? undefined,
    });
    let nextNightFeedSet = false;
    if (settings.overnightCount >= 1) {
      const o1Ms = wallClockMs(upcomingNightDateKey, settings.nightFeed1Min, tz);
      if (o1Ms > nowMs - 30 * 60_000) {
        timeline.push({
          id: 'proj-on-1',
          kind: 'eat',
          status: 'proj',
          startIso: new Date(o1Ms).toISOString(),
          endIso: new Date(o1Ms + 25 * 60_000).toISOString(),
          title: 'Overnight 1',
          detail: 'Back to sleep',
          durationMin: 25,
          projectedMl: overnightBottleMl,
          isNightFeed: true,
        });
        nextFeedTargetMs = o1Ms;
        nextFeedTargetMl = overnightBottleMl;
        nextFeedNote = 'Quiet night feed · back to sleep';
        nextNightFeedSet = true;
      }
    }
    if (settings.overnightCount >= 2) {
      const o2Ms = wallClockMs(upcomingNightDateKey, settings.nightFeed2Min, tz);
      if (o2Ms > nowMs - 30 * 60_000) {
        timeline.push({
          id: 'proj-on-2',
          kind: 'eat',
          status: 'proj',
          startIso: new Date(o2Ms).toISOString(),
          endIso: new Date(o2Ms + 25 * 60_000).toISOString(),
          title: 'Overnight 2',
          detail: 'Back to sleep',
          durationMin: 25,
          projectedMl: overnightBottleMl,
          isNightFeed: true,
        });
        if (!nextNightFeedSet) {
          nextFeedTargetMs = o2Ms;
          nextFeedTargetMl = overnightBottleMl;
          nextFeedNote = 'Quiet night feed · back to sleep';
          nextNightFeedSet = true;
        }
      }
    }
    if (!nextNightFeedSet) {
      nextFeedTargetMs = tomorrowWakeMs;
      nextFeedTargetMl = defaultDayBottleMl;
      nextFeedNote = 'Morning feed · starts tomorrow’s schedule';
    }
    projectedLastFeedMs = startMs;
    projectedAsleepMs = startMs;
    rightNow = {
      phase: 'night_sleep',
      phaseLabel: openNight ? 'Night Sleep · Quiet mode' : 'Night Sleep · Assumed',
      headline: 'Asleep for the night',
      subText: openNight
        ? `Down at ${formatMinutesClock(localMinOfDay(startMs, tz))} · feeds before morning stay in quiet mode`
        : `Assumed since ~${formatMinutesClock(localMinOfDay(startMs, tz))} · tap Woke for the Day in the morning`,
      progressPct: 100,
      leftLabel: `Bed ${formatMinutesShort(localMinOfDay(startMs, tz))}`,
      rightLabel: `Target wake ${formatMinutesShort(settings.wakeMin)}`,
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
    const capReasonText =
      binding.reason === 'feed_cap'
        ? `${formatScheduleDuration(settings.maxFeedGapMin)} feed cap`
        : binding.reason === 'max_nap'
          ? `${formatScheduleDuration(settings.maxNapMin)} max nap`
          : `protects ${formatMinutesShort(settings.asleepMin)} bedtime`;

    timeline.push({
      id: openNap ? `now-nap-${openNap.id}` : `assumed-active-nap-${napNum}`,
      kind: 'sleep',
      status: openNap ? 'now' : 'assumed',
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(wakeByMs).toISOString(),
      title: `Nap ${napNum}`,
      detail: `${isNapAssumed ? 'On schedule · ' : ''}Asleep ${formatScheduleDuration(asleepMinutes)} · wake by ${formatMinutesClock(localMinOfDay(binding.ms, tz))}`,
      durationMin: asleepMinutes,
      wakeByIso: new Date(binding.ms).toISOString(),
      wakeCapReason: binding.reason,
      sleepLog: openNap ?? undefined,
    });

    appendRemainingProjections(binding.ms, lastFeedStartMs, napNum + 1);

    rightNow = {
      phase: 'napping',
      phaseLabel: isNapAssumed ? `Nap ${napNum} · On schedule` : `Nap ${napNum} · Sleeping`,
      headline: `Wake by ${formatMinutesClock(localMinOfDay(binding.ms, tz))}`,
      subText: `${isNapAssumed ? 'Assumed since ~' + formatMinutesShort(localMinOfDay(startMs, tz)) : `Asleep ${formatScheduleDuration(asleepMinutes)}`} · ${minsLeft > 0 ? `${formatScheduleDuration(minsLeft)} left` : 'Due now'} · ${capReasonText}`,
      progressPct: Math.min(100, Math.max(4, (asleepMinutes / capSpanMin) * 100)),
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

    // Optional early-wake Plan B preview OR overdue daytime feed (e.g., 9:30 AM wake after 6 AM snooze)
    const isPreviewingPlanB =
      previewEarlyPlan === 'B' && earlyWake.tier === 'borderline' && completedDaytimeNaps.length > 0;
    const isFeedOverdueNow =
      !isFinalStretch &&
      (lastFeedStartMs === null || nowMs - lastFeedStartMs >= 135 * 60_000);
    const initFeed = isPreviewingPlanB
      ? { ms: nowMs, ml: earlyWake.bridgeBottleMl, detail: 'Plan B · Bridge bottle now' }
      : isFeedOverdueNow
        ? {
            ms: nowMs,
            ml: projectedBottleForMs(nowMs, Math.max(2, 5 - daytimeFeedCounter + settings.overnightCount)),
            detail:
              lastFeedStartMs === null
                ? 'First feed of day'
                : `${formatScheduleDuration((nowMs - lastFeedStartMs) / 60_000)} since last feed · full feed now`,
          }
        : undefined;

    if (!isFinalStretch) {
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

    appendRemainingProjections(lastWakeMs, lastFeedStartMs, nextNapNumber, initFeed);

    rightNow = {
      phase: 'awake',
      phaseLabel: isFinalStretch
        ? 'Awake · Bedtime stretch'
        : `Awake · Wake window ${nextNapNumber}`,
      headline: isFinalStretch
        ? minsLeft > 0
          ? `Bedtime in ${formatScheduleDuration(minsLeft)}`
          : 'Ready for bedtime'
        : minsLeft > 0
          ? `Nap ${nextNapNumber} in ${formatScheduleDuration(minsLeft)}`
          : `Put down for Nap ${nextNapNumber}`,
      subText: `Target ${formatMinutesClock(localMinOfDay(putDownMs, tz))} · Awake ${formatScheduleDuration(awakeMinutes)} of ${formatScheduleDuration(targetWwMin)}`,
      progressPct: Math.min(100, Math.max(4, (awakeMinutes / targetWwMin) * 100)),
      leftLabel: `Woke ${formatMinutesShort(localMinOfDay(lastWakeMs, tz))}`,
      rightLabel: `${isFinalStretch ? 'Bed' : 'Down'} ${formatMinutesShort(localMinOfDay(putDownMs, tz))}`,
      windDown,
      nextNapNumber,
      isFinalStretch,
      putDownIso: new Date(putDownMs).toISOString(),
      wakeByIso: null,
      wakeCapReason: null,
      awakeMinutes,
      targetWakeWindowMin: targetWwMin,
      asleepMinutes: 0,
      isAssumed: false,
      assumedSleepStartIso: null,
    };
  }

  // Add projected remaining overnight feeds to daily total (unless already in night_sleep)
  if (phase !== 'night_sleep') {
    const loggedNightCount = todayFeeds.filter((f) => isSnoozeOrNightFeed(f) && !isCarryOverContinuation(f)).length;
    const remainingNight = Math.max(0, settings.overnightCount - loggedNightCount);
    projectedOvernightMl += remainingNight * overnightBottleMl;
  } else {
    projectedOvernightMl += settings.overnightCount * overnightBottleMl;
  }

  const dayStartIso = new Date(
    timeline.length ? Math.min(effectiveDayStartMs, Date.parse(timeline[0].startIso)) : effectiveDayStartMs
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
    timeline,
    projectedTotalMl: Math.round(projectedMl + projectedOvernightMl),
    projectedDaytimeMl: Math.round(projectedMl),
    projectedOvernightMl: Math.round(projectedOvernightMl),
    projectedLastFeedIso: new Date(projectedLastFeedMs).toISOString(),
    projectedAsleepIso: new Date(projectedAsleepMs).toISOString(),
    nextFeedTargetIso: new Date(nextFeedTargetMs).toISOString(),
    nextFeedTargetMl,
    nextFeedNote,
    idealDayPreview: buildIdealDayPreview(child, defaultDayBottleMl),
  };
}
