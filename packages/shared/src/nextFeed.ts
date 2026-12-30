import {
  CARRYOVER_WINDOW_MS,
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
  HOURLY_NEARBY_WINDOW_HOURS,
  ceilToHalfOzMl,
  circularHourDistance,
  computeHourlyIntakeProfile,
  hourToSlotIndex,
  isCarryOverContinuation,
} from './hourlyIntake.js';
import type { ChildProfile } from './schemas/index.js';

export const MIN_DAYTIME_GAP_MIN = 150; // 2h 30m
export const MAX_DAYTIME_GAP_MIN = 180; // 3h 00m
export const IDEAL_DAYTIME_GAP_MIN = 165; // 2h 45m
export const DAYTIME_TARGET_FEEDS = 5;
export const DAYTIME_ANCHOR_HOUR = 19; // 7:30 PM
export const DAYTIME_ANCHOR_MIN = 30;
export const OVERNIGHT_1_HOUR = 0; // 12:00 AM
export const OVERNIGHT_2_HOUR = 4; // 4:00 AM
export const MORNING_1_HOUR = 7; // 7:30 AM
export const MORNING_1_MIN = 30;
export const FINISH_THRESHOLD_LEFTOVER_ML = 5;
export const FINISH_RATE_TRIGGER = 0.65;
export const EXTRA_OZ_ML = 30;

// Cycle minutes relative to 7:00 AM reset:
// 9:30 PM = 14.5h * 60 = 870; 2:00 AM = 19h * 60 = 1140
const OVERNIGHT_1_START_CYCLE_MIN = 870;
const OVERNIGHT_2_START_CYCLE_MIN = 1140;

export type NextFeedPhase = 'daytime' | 'overnight_1' | 'overnight_2' | 'next_morning';

export interface EarlyFeedGuidance {
  minutesSinceLastFeed: number;
  minutesEarly: number;
  lastFeedDigestedMl: number;
  recommendedNowMl: number;
  fullBottleMl: number;
  stretchDailyTargetMl: number;
  remainingToStretchMl: number;
  perRemainingFeedStretchMl: number | null;
  nextFeedAfterNowIso: string;
  reason: string;
  historySampleCount: number;
  historyAvgMl: number | null;
  historyP75Ml: number | null;
  activeCarryOverMl: number;
  freshTopUpMl: number;
}

export interface NextFeedRecommendation {
  phase: NextFeedPhase;
  slotTitle: string;
  targetTimeIso: string;
  windowStartIso: string;
  windowEndIso: string;
  minutesUntilTarget: number;
  isDueNow: boolean;
  minutesSinceLastFeed: number | null;
  lastFeedStartIso: string | null;
  scheduleNote: string;
  daytimeFeedsCompleted: number;
  remainingPlannedFeeds: number;
  targetHour: number;
  baseUsualMl: number;
  highEndMl: number;
  usedHistory: boolean;
  gapAdjustmentMl: number;
  recommendedMl: number;
  usuallyFinishesBottle: boolean;
  finishCount: number;
  nearbyCount: number;
  finishRate: number | null;
  offerExtraOzMl: number | null;
  remainingGoalMl: number | null;
  evenSplitGoalMl: number | null;
  earlyFeed: EarlyFeedGuidance | null;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function dateKeyParts(dateKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dateKey.split('-').map(Number);
  return { year, month, day };
}

function cycleMinutesOf(utcDate: Date, timeZone: string, dayStartHour: number): number {
  const p = getLocalTimeParts(utcDate, timeZone);
  const rawMin = p.hour * 60 + p.minute;
  const startMin = dayStartHour * 60;
  return rawMin >= startMin ? rawMin - startMin : rawMin + (1440 - startMin);
}

function formatClockShort(utcMs: number, timeZone: string): string {
  const p = getLocalTimeParts(new Date(utcMs), timeZone);
  const isPm = p.hour >= 12;
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${String(p.minute).padStart(2, '0')} ${isPm ? 'PM' : 'AM'}`;
}

function roundTo5(val: number): number {
  return Math.round(val / 5) * 5;
}

function formatDurationShort(minutes: number): string {
  const totalMin = Math.max(0, Math.round(minutes));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function percentileAsc(sortedAsc: number[], q: number): number {
  if (!sortedAsc.length) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}

export interface ComputeNextFeedParams {
  child: ChildProfile;
  feeds: ComputedFeed[];
  daily: DailySummary[];
  guideline?: IntakeGuideline | null;
  now?: Date;
}

export function computeNextFeedRecommendation({
  child,
  feeds,
  daily,
  guideline = null,
  now = new Date(),
}: ComputeNextFeedParams): NextFeedRecommendation {
  const tz = child.timezone;
  const dayStartHour = child.dayStartHour ?? DAY_START_HOUR;
  const nowMs = now.getTime();
  const todayCycleDate = computeCycleDate(now, tz, dayStartHour);
  const tomorrowCycleDate = addDaysToDateKey(todayCycleDate, 1);
  const nowCycleMin = cycleMinutesOf(now, tz, dayStartHour);

  const todayParts = dateKeyParts(todayCycleDate);
  const tomorrowParts = dateKeyParts(tomorrowCycleDate);

  const wakeMin = child.scheduleWakeMin ?? MORNING_1_HOUR * 60 + MORNING_1_MIN;
  const lastFeedMin = child.scheduleLastFeedMin ?? DAYTIME_ANCHOR_HOUR * 60 + DAYTIME_ANCHOR_MIN;
  const night1Min = child.scheduleNightFeed1Min ?? OVERNIGHT_1_HOUR * 60;
  const night2Min = child.scheduleNightFeed2Min ?? OVERNIGHT_2_HOUR * 60;

  const minToParts = (totalMin: number) => ({
    hour: Math.floor(((totalMin % 1440) + 1440) % 1440 / 60),
    minute: ((totalMin % 1440) + 1440) % 1440 % 60,
  });

  const anchor730Ms = localWallClockToUtcDate(
    { ...todayParts, ...minToParts(lastFeedMin) },
    tz
  ).getTime();
  const today730AmMs = localWallClockToUtcDate(
    { ...todayParts, ...minToParts(wakeMin) },
    tz
  ).getTime();
  const midnightMs = localWallClockToUtcDate(
    { ...tomorrowParts, ...minToParts(night1Min) },
    tz
  ).getTime();
  const fourAmMs = localWallClockToUtcDate(
    { ...tomorrowParts, ...minToParts(night2Min) },
    tz
  ).getTime();
  const next730AmMs = localWallClockToUtcDate(
    { ...tomorrowParts, ...minToParts(wakeMin) },
    tz
  ).getTime();

  // Chronologically latest feed across all records; anchor spacing to primary feed (not tiny carryover continuations!)
  const sortedByStart = [...feeds].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
  );
  const lastFeed = sortedByStart.length ? sortedByStart[sortedByStart.length - 1] : null;
  const lastSpacingFeed =
    [...sortedByStart]
      .reverse()
      .find((f) => !isCarryOverContinuation(f) && !(f.parentFeedId && f.bottleMl <= 45)) ?? lastFeed;
  const lastFeedStartMs = lastSpacingFeed ? Date.parse(lastSpacingFeed.startedAt) : null;
  const minutesSinceLastFeed =
    lastFeedStartMs !== null && Number.isFinite(lastFeedStartMs)
      ? Math.round((nowMs - lastFeedStartMs) / 60_000)
      : null;

  // Count distinct feeding slots (ignore carry-over continuation rows)
  const todaySlotFeeds = sortedByStart.filter(
    (f) => f.cycleDate === todayCycleDate && !f.parentFeedId
  );
  const daytimeSlots = todaySlotFeeds.filter(
    (f) => cycleMinutesOf(new Date(f.startedAt), tz, dayStartHour) < OVERNIGHT_1_START_CYCLE_MIN
  );
  const overnight1Done = todaySlotFeeds.some((f) => {
    const m = cycleMinutesOf(new Date(f.startedAt), tz, dayStartHour);
    return m >= OVERNIGHT_1_START_CYCLE_MIN && m < OVERNIGHT_2_START_CYCLE_MIN;
  });
  const overnight2Done = todaySlotFeeds.some(
    (f) => cycleMinutesOf(new Date(f.startedAt), tz, dayStartHour) >= OVERNIGHT_2_START_CYCLE_MIN
  );

  const daytimeFeedsCompleted = daytimeSlots.length;
  const plannedOvernight = child.overnightFeedsPlanned;
  const minGapMs = MIN_DAYTIME_GAP_MIN * 60_000;
  const maxGapMs = MAX_DAYTIME_GAP_MIN * 60_000;

  let phase: NextFeedPhase;
  let slotTitle: string;
  let targetTimeMs: number;
  let windowStartMs: number;
  let windowEndMs: number;
  let scheduleNote: string;
  let remainingPlannedFeeds: number;

  if (daytimeFeedsCompleted < DAYTIME_TARGET_FEEDS && nowCycleMin < OVERNIGHT_1_START_CYCLE_MIN) {
    phase = 'daytime';
    const nextNum = daytimeFeedsCompleted + 1;
    const remainingDaytime = DAYTIME_TARGET_FEEDS - daytimeFeedsCompleted;
    const remainingNight =
      (plannedOvernight >= 1 && !overnight1Done ? 1 : 0) +
      (plannedOvernight >= 2 && !overnight2Done ? 1 : 0);
    remainingPlannedFeeds = remainingDaytime + remainingNight;
    slotTitle = nextNum === DAYTIME_TARGET_FEEDS ? 'Feed 5 of 5 (Bedtime)' : `Feed ${nextNum} of ${DAYTIME_TARGET_FEEDS}`;

    if (daytimeFeedsCompleted === 0) {
      const fromLastMin = lastFeedStartMs !== null ? lastFeedStartMs + minGapMs : 0;
      const fromLastMax = lastFeedStartMs !== null ? lastFeedStartMs + maxGapMs : 0;
      if (lastFeedStartMs !== null && fromLastMax > nowMs && fromLastMin > today730AmMs) {
        targetTimeMs = fromLastMin;
        windowStartMs = fromLastMin;
        windowEndMs = fromLastMax;
        scheduleNote = '2h 30m–3h after overnight feed';
      } else {
        targetTimeMs = Math.max(today730AmMs, nowMs);
        windowStartMs = targetTimeMs;
        windowEndMs = targetTimeMs + 30 * 60_000;
        scheduleNote = 'Start of daytime pace toward 7:30 PM';
      }
    } else {
      const baseStartMs = lastFeedStartMs ?? nowMs - IDEAL_DAYTIME_GAP_MIN * 60_000;
      windowStartMs = baseStartMs + minGapMs;
      windowEndMs = baseStartMs + maxGapMs;

      if (remainingDaytime === 1) {
        // 5th daytime feed: target 7:30 PM, clamped to [2h 30m, 3h 00m] from feed #4
        if (anchor730Ms < windowStartMs) {
          targetTimeMs = windowStartMs;
          scheduleNote = `2h 30m min gap — shifts past 7:30 PM`;
        } else if (anchor730Ms > windowEndMs) {
          targetTimeMs = windowEndMs;
          scheduleNote = '3h max gap from last feed';
        } else {
          targetTimeMs = anchor730Ms;
          scheduleNote = 'Hits 7:30 PM bedtime target';
        }
      } else {
        // Dynamically space remaining daytime feeds evenly toward 7:30 PM
        const idealStepMs = (anchor730Ms - baseStartMs) / remainingDaytime;
        if (idealStepMs < minGapMs) {
          targetTimeMs = windowStartMs;
          const projected5thMs = targetTimeMs + (remainingDaytime - 1) * minGapMs;
          scheduleNote = `2h 30m min gap — 5th feed shifts to ~${formatClockShort(projected5thMs, tz)}`;
        } else if (idealStepMs > maxGapMs) {
          targetTimeMs = windowEndMs;
          scheduleNote = '3h max spacing toward 7:30 PM';
        } else {
          targetTimeMs = Math.round((baseStartMs + idealStepMs) / (5 * 60_000)) * (5 * 60_000);
          scheduleNote = 'On pace for 7:30 PM 5th feed';
        }
      }
    }
  } else if (plannedOvernight >= 1 && !overnight1Done) {
    phase = 'overnight_1';
    slotTitle = 'Overnight #1 (12 AM)';
    remainingPlannedFeeds = 1 + (plannedOvernight >= 2 && !overnight2Done ? 1 : 0);
    const minAfterLast = lastFeedStartMs !== null ? lastFeedStartMs + minGapMs : midnightMs;
    targetTimeMs = Math.max(midnightMs, minAfterLast);
    windowStartMs = targetTimeMs - 30 * 60_000;
    windowEndMs = targetTimeMs + 30 * 60_000;
    scheduleNote =
      targetTimeMs > midnightMs
        ? '2h 30m min gap after bedtime feed'
        : 'Midnight overnight feed target';
  } else if (plannedOvernight >= 2 && !overnight2Done) {
    phase = 'overnight_2';
    slotTitle = 'Overnight #2 (4 AM)';
    remainingPlannedFeeds = 1;
    const minAfterLast = lastFeedStartMs !== null ? lastFeedStartMs + minGapMs : fourAmMs;
    targetTimeMs = Math.max(fourAmMs, minAfterLast);
    windowStartMs = targetTimeMs - 30 * 60_000;
    windowEndMs = targetTimeMs + 30 * 60_000;
    scheduleNote =
      targetTimeMs > fourAmMs ? '2h 30m min gap after midnight feed' : '4:00 AM overnight target';
  } else {
    phase = 'next_morning';
    slotTitle = 'Morning Feed #1 (7:30 AM)';
    remainingPlannedFeeds = 1;
    const minAfterLast = lastFeedStartMs !== null ? lastFeedStartMs + minGapMs : next730AmMs;
    targetTimeMs = Math.max(next730AmMs, minAfterLast);
    windowStartMs = targetTimeMs - 30 * 60_000;
    windowEndMs = targetTimeMs;
    scheduleNote = 'First daytime feed of next cycle';
  }

  const minutesUntilTarget = Math.round((targetTimeMs - nowMs) / 60_000);
  const isDueNow = minutesUntilTarget <= 10;

  // Volume calculation: 7d hourly usual intake + gap adjustment
  const effectiveFeedMs = Math.max(nowMs, targetTimeMs);
  const targetHour = getLocalTimeParts(new Date(effectiveFeedMs), tz).hour;
  const hourlyProfile = computeHourlyIntakeProfile(feeds, daily, tz, {
    days: HOURLY_LOOKBACK_DAYS,
    dayStartHour,
  });
  const excludedFeedIds = new Set(hourlyProfile.excludedSamples.map((s) => s.id));
  const usedHistory = hourlyProfile.buckets.length > 0;
  const hourBucket = usedHistory
    ? hourlyProfile.buckets[hourToSlotIndex(targetHour, dayStartHour)]
    : undefined;
  const baseUsualMl = hourBucket?.smoothMl ?? child.defaultBottleMl;
  const highEndMl = hourBucket?.pushTargetMl ?? child.defaultBottleMl;

  let gapAdjustmentMl = 0;
  if (lastFeedStartMs !== null && Number.isFinite(lastFeedStartMs)) {
    const effectiveGapMin = (effectiveFeedMs - lastFeedStartMs) / 60_000;
    const isOvernight = phase === 'overnight_1' || phase === 'overnight_2';
    // Only nudge when the gap is materially outside normal range so we don't over-index on timing
    const gapMinBound = isOvernight ? 180 : 120;
    const gapMaxBound = isOvernight ? 300 : 210;
    if (effectiveGapMin > gapMaxBound) {
      gapAdjustmentMl = 15;
    } else if (effectiveGapMin < gapMinBound) {
      gapAdjustmentMl = -15;
    }
  }

  // Push target: 80th percentile of nearby 7d feeds + 5 mL headroom rounded up to 0.5 oz (15 mL)
  const baseBottleMl = hourBucket ? hourBucket.suggestedPourMl : ceilToHalfOzMl(child.defaultBottleMl + 5);
  const recommendedMl = Math.max(30, baseBottleMl + gapAdjustmentMl);

  // Finish-rate check over the last 7 cycle days within ±1.5h of targetHour
  const recentCycleDates = new Set(daily.slice(-HOURLY_LOOKBACK_DAYS).map((d) => d.cycleDate));
  let nearbyCount = 0;
  let finishCount = 0;
  for (const f of feeds) {
    if (!recentCycleDates.has(f.cycleDate)) continue;
    if (!(f.amountBottle > 0)) continue;
    if (isCarryOverContinuation(f) || excludedFeedIds.has(f.id)) continue;
    const dt = new Date(f.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const p = getLocalTimeParts(dt, tz);
    const localHourDec = p.hour + p.minute / 60;
    if (circularHourDistance(localHourDec, targetHour) <= HOURLY_NEARBY_WINDOW_HOURS) {
      nearbyCount += 1;
      const finished =
        f.amountNotFinished <= FINISH_THRESHOLD_LEFTOVER_ML ||
        (f.amountBottle > 0 && f.amountPO / f.amountBottle >= 0.95);
      if (finished) finishCount += 1;
    }
  }

  const finishRate = nearbyCount > 0 ? finishCount / nearbyCount : null;
  const usuallyFinishesBottle =
    nearbyCount >= 2 && finishRate !== null && finishRate >= FINISH_RATE_TRIGGER;
  const offerExtraOzMl = usuallyFinishesBottle ? roundTo5(recommendedMl + EXTRA_OZ_ML) : null;

  // Remaining daily goal context
  let remainingGoalMl: number | null = null;
  let evenSplitGoalMl: number | null = null;
  const todaySummary = daily.find((d) => d.cycleDate === todayCycleDate);
  if (guideline) {
    const todayEffectiveMl = todaySummary?.totalEffectiveMl ?? 0;
    remainingGoalMl = Math.max(0, Math.round(guideline.mlMin - todayEffectiveMl));
    if (remainingGoalMl > 0 && remainingPlannedFeeds > 0) {
      evenSplitGoalMl = Math.ceil(remainingGoalMl / remainingPlannedFeeds / 5) * 5;
    }
  }

  // "Hungry early?" waste-conscious sizing aiming toward max(guideline.mlMax, nicuDailyGoalMl)
  let earlyFeed: EarlyFeedGuidance | null = null;
  if (
    lastFeed !== null &&
    lastFeedStartMs !== null &&
    minutesSinceLastFeed !== null &&
    minutesSinceLastFeed >= 0 &&
    minutesUntilTarget > 10
  ) {
    // 1. Active carryover detection (non-expired)
    let activeCarryOverMl = 0;
    let carryOriginIdx = sortedByStart.length - 1;
    while (carryOriginIdx > 0 && sortedByStart[carryOriginIdx].carriedInAmount > 0) {
      carryOriginIdx -= 1;
    }
    if (lastFeed.amountCarriedOver > 0) {
      const originFeedForCarry = sortedByStart[carryOriginIdx];
      const originStartForCarryMs = Date.parse(originFeedForCarry.startedAt);
      if (Number.isFinite(originStartForCarryMs) && nowMs <= originStartForCarryMs + CARRYOVER_WINDOW_MS) {
        activeCarryOverMl = lastFeed.amountCarriedOver;
      }
    }

    // 2. Combined last-feed-episode digested volume (walking backward across carry-over chains)
    let episodeIdx = sortedByStart.length - 1;
    let lastFeedDigestedMl = sortedByStart[episodeIdx].amountDigested;
    while (episodeIdx > 0) {
      const curr = sortedByStart[episodeIdx];
      const prev = sortedByStart[episodeIdx - 1];
      const isLinked = curr.carriedInAmount > 0 || (curr.parentFeedId !== null && curr.parentFeedId === prev.id);
      if (!isLinked) break;
      lastFeedDigestedMl += prev.amountDigested;
      episodeIdx -= 1;
    }
    const originFeed = sortedByStart[episodeIdx];
    const originFeedMs = Date.parse(originFeed.startedAt);
    const effectiveMinutesSinceOrigin =
      Number.isFinite(originFeedMs) ? Math.max(0, Math.round((nowMs - originFeedMs) / 60_000)) : minutesSinceLastFeed;

    // 3. Current-hour usual appetite
    const nowHour = getLocalTimeParts(now, tz).hour;
    const nowHourBucket = usedHistory
      ? hourlyProfile.buckets[hourToSlotIndex(nowHour, dayStartHour)]
      : undefined;
    const nowUsualMl = nowHourBucket?.smoothMl ?? child.defaultBottleMl;
    const nowHighEndMl = nowHourBucket?.pushTargetMl ?? child.defaultBottleMl;

    const originHour = Number.isFinite(originFeedMs)
      ? getLocalTimeParts(new Date(originFeedMs), tz).hour
      : nowHour;
    const originHourBucket = usedHistory
      ? hourlyProfile.buckets[hourToSlotIndex(originHour, dayStartHour)]
      : undefined;
    const lastHourUsualMl = originHourBucket?.smoothMl ?? nowUsualMl;

    // 4. Waste-conscious appetite estimate
    const isOvernight = phase === 'overnight_1' || phase === 'overnight_2';
    const normalGapMin = isOvernight ? 210 : IDEAL_DAYTIME_GAP_MIN;
    const gapRatio = Math.max(0.25, Math.min(1, minutesSinceLastFeed / normalGapMin));
    const timeRefillMl = nowHighEndMl * gapRatio;
    const shortFeedMakeupMl = Math.max(0, lastHourUsualMl - lastFeedDigestedMl) * 0.75;
    const stomachEstimateMl = Math.min(nowHighEndMl, timeRefillMl + shortFeedMakeupMl);

    // 5. Personal 14-day early-feed history reality check (grouped into feed episodes)
    const historyCycleDates = new Set(daily.slice(-14).map((d) => d.cycleDate));
    interface Episode {
      id: string;
      startMs: number;
      totalPO: number;
    }
    const episodes: Episode[] = [];
    const episodeByFeedId = new Map<string, Episode>();
    for (const f of sortedByStart) {
      if (!historyCycleDates.has(f.cycleDate)) continue;
      const startMs = Date.parse(f.startedAt);
      if (!Number.isFinite(startMs)) continue;
      const parentEpisode =
        f.parentFeedId ? episodeByFeedId.get(f.parentFeedId) : undefined;
      if (parentEpisode) {
        parentEpisode.totalPO += Math.max(0, f.amountPO);
        episodeByFeedId.set(f.id, parentEpisode);
      } else {
        const ep: Episode = {
          id: f.id,
          startMs,
          totalPO: Math.max(0, f.amountPO),
        };
        episodes.push(ep);
        episodeByFeedId.set(f.id, ep);
      }
    }
    const matches: number[] = [];
    for (let i = 1; i < episodes.length; i++) {
      const prev = episodes[i - 1];
      const curr = episodes[i];
      const gapMin = (curr.startMs - prev.startMs) / 60_000;
      if (
        gapMin >= 20 &&
        gapMin < MIN_DAYTIME_GAP_MIN &&
        Math.abs(gapMin - minutesSinceLastFeed) <= 40 &&
        curr.totalPO > 0
      ) {
        matches.push(curr.totalPO);
      }
    }
    matches.sort((a, b) => a - b);
    const historySampleCount = matches.length;
    let historyAvgMl: number | null = null;
    let historyP75Ml: number | null = null;
    let likelyIntakeMl = stomachEstimateMl;
    if (historySampleCount >= 2) {
      historyAvgMl = Math.round((matches.reduce((s, v) => s + v, 0) / historySampleCount) * 10) / 10;
      historyP75Ml = Math.round(percentileAsc(matches, 0.75) * 10) / 10;
      const weight = historySampleCount >= 3 ? 0.5 : 0.3;
      likelyIntakeMl = stomachEstimateMl * (1 - weight) + historyP75Ml * weight;
    }

    // 6. Stretch daily target: max(guideline.mlMax, child.nicuDailyGoalMl)
    const stretchDailyTargetMl = Math.max(guideline?.mlMax ?? 0, child.nicuDailyGoalMl);
    const todayEffectiveMl = todaySummary?.totalEffectiveMl ?? 0;
    const remainingToStretchMl = Math.max(0, Math.round(stretchDailyTargetMl - todayEffectiveMl));
    const perRemainingFeedStretchMl =
      remainingToStretchMl > 0 && remainingPlannedFeeds > 0
        ? Math.ceil(remainingToStretchMl / remainingPlannedFeeds / 5) * 5
        : null;

    let candidateMl = likelyIntakeMl;
    if (perRemainingFeedStretchMl !== null && perRemainingFeedStretchMl > likelyIntakeMl && gapRatio >= 0.4) {
      const stretchPush =
        Math.min(15, (perRemainingFeedStretchMl - likelyIntakeMl) * 0.5) *
        Math.min(1, (gapRatio - 0.35) / 0.4);
      candidateMl += stretchPush;
    }

    const rounded = Math.max(30, Math.round(candidateMl / 15) * 15);
    const recommendedNowMl = Math.min(recommendedMl, rounded);
    const freshTopUpMl = Math.max(0, Math.round((recommendedNowMl - activeCarryOverMl) * 10) / 10);

    // 7. Projected feed after feeding now
    let nextFeedAfterNowMs: number;
    if (phase === 'daytime') {
      const remainingDaytimeAfter = Math.max(0, DAYTIME_TARGET_FEEDS - (daytimeFeedsCompleted + 1));
      if (remainingDaytimeAfter > 0) {
        const stepMs = (anchor730Ms - nowMs) / remainingDaytimeAfter;
        const clampedStepMs = Math.max(minGapMs, Math.min(maxGapMs, stepMs));
        nextFeedAfterNowMs = nowMs + clampedStepMs;
      } else {
        nextFeedAfterNowMs = Math.max(midnightMs, nowMs + minGapMs);
      }
    } else {
      nextFeedAfterNowMs = nowMs + minGapMs;
    }

    // 8. Crisp 1-line reason
    const elapsedStr = formatDurationShort(effectiveMinutesSinceOrigin);
    const lastDigRounded = Math.round(lastFeedDigestedMl);
    let reason: string;
    if (shortFeedMakeupMl >= 15) {
      reason = `${elapsedStr} since smaller ${lastDigRounded} mL feed · sized to catch up without waste`;
    } else if (gapRatio < 0.45) {
      reason = `${elapsedStr} since ${lastDigRounded} mL feed · smaller bridge pour to limit waste`;
    } else {
      reason = `${elapsedStr} since ${lastDigRounded} mL feed · sized to limit waste toward ${stretchDailyTargetMl} mL target`;
    }

    earlyFeed = {
      minutesSinceLastFeed: effectiveMinutesSinceOrigin,
      minutesEarly: Math.max(0, minutesUntilTarget),
      lastFeedDigestedMl: Math.round(lastFeedDigestedMl * 10) / 10,
      recommendedNowMl,
      fullBottleMl: recommendedMl,
      stretchDailyTargetMl,
      remainingToStretchMl,
      perRemainingFeedStretchMl,
      nextFeedAfterNowIso: new Date(nextFeedAfterNowMs).toISOString(),
      reason,
      historySampleCount,
      historyAvgMl,
      historyP75Ml,
      activeCarryOverMl,
      freshTopUpMl,
    };
  }

  return {
    phase,
    slotTitle,
    targetTimeIso: new Date(targetTimeMs).toISOString(),
    windowStartIso: new Date(windowStartMs).toISOString(),
    windowEndIso: new Date(windowEndMs).toISOString(),
    minutesUntilTarget,
    isDueNow,
    minutesSinceLastFeed,
    lastFeedStartIso: lastFeed?.startedAt ?? null,
    scheduleNote,
    daytimeFeedsCompleted,
    remainingPlannedFeeds,
    targetHour,
    baseUsualMl: Math.round(baseUsualMl * 10) / 10,
    highEndMl: Math.round(highEndMl * 10) / 10,
    usedHistory,
    gapAdjustmentMl,
    recommendedMl,
    usuallyFinishesBottle,
    finishCount,
    nearbyCount,
    finishRate,
    offerExtraOzMl,
    remainingGoalMl,
    evenSplitGoalMl,
    earlyFeed,
  };
}
