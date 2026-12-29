import {
  DAY_START_HOUR,
  getLocalTimeParts,
  type ComputedFeed,
  type DailySummary,
} from './clinical.js';

export const HOURLY_SMOOTH_SIGMA_HOURS = 1.5;
export const HOURLY_NEARBY_WINDOW_HOURS = 1.5;
export const HOURLY_LOOKBACK_DAYS = 7;

export function slotIndexToHour(slotIdx: number, dayStartHour = DAY_START_HOUR): number {
  return (((dayStartHour + slotIdx) % 24) + 24) % 24;
}

export function hourToSlotIndex(hour: number, dayStartHour = DAY_START_HOUR): number {
  return (((hour - dayStartHour) % 24) + 24) % 24;
}

export function formatHourLabel(hour: number, compact = false): string {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  const isPm = h >= 12;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (compact) return `${h12}${isPm ? 'p' : 'a'}`;
  return `${h12} ${isPm ? 'PM' : 'AM'}`;
}

export function circularHourDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

function percentileSorted(sortedAsc: number[], q: number): number {
  if (!sortedAsc.length) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}

export function ceilToHalfOzMl(ml: number): number {
  return Math.max(30, Math.ceil(ml / 15) * 15);
}

export function isCarryOverContinuation(
  feed: Pick<ComputedFeed, 'carriedInAmount' | 'parentFeedId' | 'usedCarryover'>
): boolean {
  return feed.carriedInAmount > 0 || feed.parentFeedId !== null || feed.usedCarryover === true;
}

export interface HourlyFeedSample {
  id: string;
  cycleDate: string;
  startedAt: string;
  localHour: number;
  localHourDecimal: number;
  slotX: number;
  amountPO: number;
  amountBottle: number;
  isCarryOverContinuation: boolean;
}

export interface HourlyIntakeBucket {
  slotIndex: number;
  hour: number;
  label: string;
  shortLabel: string;
  smoothMl: number;
  smoothLowMl: number;
  smoothHighMl: number;
  pushTargetMl: number;
  suggestedPourMl: number;
  directCount: number;
  directAvgMl: number | null;
  nearbyCount: number;
  nearbyMinMl: number | null;
  nearbyMaxMl: number | null;
  nearbyP80Ml: number | null;
}

export interface HourlyIntakeProfile {
  lookbackDays: number;
  dayCount: number;
  feedCount: number;
  excludedFeedCount: number;
  overallAvgMl: number | null;
  buckets: HourlyIntakeBucket[];
  samples: HourlyFeedSample[];
  excludedSamples: HourlyFeedSample[];
}

export interface ComputeHourlyIntakeOptions {
  days?: number;
  sigmaHours?: number;
  dayStartHour?: number;
}

export function computeHourlyIntakeProfile(
  feeds: ComputedFeed[],
  daily: DailySummary[],
  timeZone = 'America/Chicago',
  options?: ComputeHourlyIntakeOptions
): HourlyIntakeProfile {
  const lookbackDays = options?.days ?? HOURLY_LOOKBACK_DAYS;
  const sigmaHours = options?.sigmaHours ?? HOURLY_SMOOTH_SIGMA_HOURS;
  const dayStartHour = options?.dayStartHour ?? DAY_START_HOUR;

  if (!daily.length || !feeds.length) {
    return {
      lookbackDays,
      dayCount: 0,
      feedCount: 0,
      excludedFeedCount: 0,
      overallAvgMl: null,
      buckets: [],
      samples: [],
      excludedSamples: [],
    };
  }

  const recentDays = daily.slice(-lookbackDays);
  const allowedCycleDates = new Set(recentDays.map((d) => d.cycleDate));

  const samples: HourlyFeedSample[] = [];
  const excludedSamples: HourlyFeedSample[] = [];
  for (const f of feeds) {
    if (!allowedCycleDates.has(f.cycleDate)) continue;
    if (!(f.amountPO > 0)) continue;
    const dt = new Date(f.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const parts = getLocalTimeParts(dt, timeZone);
    const localHourDecimal = parts.hour + parts.minute / 60;
    const slotX = (((localHourDecimal - dayStartHour) % 24) + 24) % 24;
    const isContinuation = isCarryOverContinuation(f);
    const sample: HourlyFeedSample = {
      id: f.id,
      cycleDate: f.cycleDate,
      startedAt: f.startedAt,
      localHour: parts.hour,
      localHourDecimal,
      slotX,
      amountPO: f.amountPO,
      amountBottle: f.amountBottle,
      isCarryOverContinuation: isContinuation,
    };
    if (isContinuation) {
      excludedSamples.push(sample);
    } else {
      samples.push(sample);
    }
  }

  if (!samples.length) {
    return {
      lookbackDays,
      dayCount: recentDays.length,
      feedCount: 0,
      excludedFeedCount: excludedSamples.length,
      overallAvgMl: null,
      buckets: [],
      samples: [],
      excludedSamples,
    };
  }

  const overallAvgMl = samples.reduce((s, x) => s + x.amountPO, 0) / samples.length;
  const twoSigmaSq = 2 * sigmaHours * sigmaHours;

  const buckets: HourlyIntakeBucket[] = [];
  for (let slotIndex = 0; slotIndex < 24; slotIndex++) {
    const hour = slotIndexToHour(slotIndex, dayStartHour);
    let weightSum = 0;
    let weightedPoSum = 0;
    const weights: number[] = new Array(samples.length);

    for (let i = 0; i < samples.length; i++) {
      const dist = circularHourDistance(samples[i].localHourDecimal, hour);
      const w = Math.exp(-(dist * dist) / twoSigmaSq);
      weights[i] = w;
      weightSum += w;
      weightedPoSum += w * samples[i].amountPO;
    }

    const smoothMl = weightSum > 0 ? weightedPoSum / weightSum : overallAvgMl;

    let weightedVarSum = 0;
    if (weightSum > 0) {
      for (let i = 0; i < samples.length; i++) {
        const diff = samples[i].amountPO - smoothMl;
        weightedVarSum += weights[i] * diff * diff;
      }
    }
    const sd = weightSum > 0 ? Math.sqrt(weightedVarSum / weightSum) : 0;
    const smoothLowMl = Math.max(0, smoothMl - sd);
    const smoothHighMl = smoothMl + sd;

    const direct = samples.filter((s) => s.localHour === hour);
    const directAvgMl = direct.length
      ? direct.reduce((s, x) => s + x.amountPO, 0) / direct.length
      : null;

    const nearby = samples.filter(
      (s) => circularHourDistance(s.localHourDecimal, hour) <= HOURLY_NEARBY_WINDOW_HOURS
    );
    const sortedNearbyPo = nearby.map((x) => x.amountPO).sort((a, b) => a - b);
    const nearbyMinMl = sortedNearbyPo.length ? sortedNearbyPo[0] : null;
    const nearbyMaxMl = sortedNearbyPo.length ? sortedNearbyPo[sortedNearbyPo.length - 1] : null;
    const nearbyP80Ml = sortedNearbyPo.length ? percentileSorted(sortedNearbyPo, 0.8) : null;

    // Size bottles for her upper end (80th percentile) + 5 mL headroom rounded to 0.5 oz (15 mL)
    // so we don't have to warm extra milk mid-feed and gently push volume.
    const highEndMl =
      sortedNearbyPo.length >= 2 && nearbyP80Ml !== null
        ? Math.max(smoothMl, nearbyP80Ml)
        : Math.max(smoothMl, Math.min(smoothHighMl, smoothMl + 20));
    const suggestedPourMl = ceilToHalfOzMl(highEndMl + 5);

    buckets.push({
      slotIndex,
      hour,
      label: formatHourLabel(hour),
      shortLabel: formatHourLabel(hour, true),
      smoothMl: Math.round(smoothMl * 10) / 10,
      smoothLowMl: Math.round(smoothLowMl * 10) / 10,
      smoothHighMl: Math.round(smoothHighMl * 10) / 10,
      pushTargetMl: Math.round(highEndMl * 10) / 10,
      suggestedPourMl,
      directCount: direct.length,
      directAvgMl: directAvgMl === null ? null : Math.round(directAvgMl * 10) / 10,
      nearbyCount: nearby.length,
      nearbyMinMl: nearbyMinMl === null ? null : Math.round(nearbyMinMl * 10) / 10,
      nearbyMaxMl: nearbyMaxMl === null ? null : Math.round(nearbyMaxMl * 10) / 10,
      nearbyP80Ml: nearbyP80Ml === null ? null : Math.round(nearbyP80Ml * 10) / 10,
    });
  }

  return {
    lookbackDays,
    dayCount: recentDays.length,
    feedCount: samples.length,
    excludedFeedCount: excludedSamples.length,
    overallAvgMl: Math.round(overallAvgMl * 10) / 10,
    buckets,
    samples,
    excludedSamples,
  };
}
