import {
  DAY_START_HOUR,
  getLocalTimeParts,
  type ComputedFeed,
  type DailySummary,
} from './clinical.js';

export const HOURLY_SMOOTH_SIGMA_HOURS = 1.5;
export const HOURLY_NEARBY_WINDOW_HOURS = 1.5;
export const HOURLY_LOOKBACK_DAYS = 7;

export const SNACK_MIN_SAMPLE_COUNT = 3;
export const SNACK_SMALL_BOTTLE_RATIO = 0.5;
export const SNACK_SMALL_INTAKE_RATIO = 0.55;
export const SNACK_SHORT_GAP_MIN = 120;
export const SNACK_SHORT_GAP_INTAKE_RATIO = 0.65;
export const SNACK_BRIDGE_GAP_MIN = 135;
export const SNACK_BRIDGE_BOTTLE_RATIO = 0.72;
export const SNACK_BRIDGE_INTAKE_RATIO = 0.7;
export const SNACK_NOTE_MAX_INTAKE_RATIO = 0.8;

export type HourlyExclusionReason = 'carryover' | 'snack';

export interface SnackDetectionContext {
  gapSincePrevFeedMin: number | null;
  typicalBottleMl: number | null;
  typicalIntakeMl: number | null;
  nonCarryCount: number;
}

const SNACK_NOTE_POSITIVE_RE = /\b(snack|top[\s-]?off|top[\s-]?up|bridge)\b/i;
const SNACK_NOTE_NEGATED_RE = /\b(no|not\s+a?)\s+(snack|top[\s-]?off|top[\s-]?up|bridge)\b/i;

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

export function isSnackFeed(
  feed: Pick<ComputedFeed, 'amountBottle' | 'amountPO' | 'note'>,
  ctx: SnackDetectionContext
): boolean {
  const note = feed.note ?? '';
  if (note && SNACK_NOTE_POSITIVE_RE.test(note) && !SNACK_NOTE_NEGATED_RE.test(note)) {
    if (
      ctx.nonCarryCount < SNACK_MIN_SAMPLE_COUNT ||
      ctx.typicalIntakeMl === null ||
      feed.amountPO <= ctx.typicalIntakeMl * SNACK_NOTE_MAX_INTAKE_RATIO
    ) {
      return true;
    }
  }

  if (
    ctx.nonCarryCount < SNACK_MIN_SAMPLE_COUNT ||
    ctx.typicalBottleMl === null ||
    !(ctx.typicalBottleMl > 0) ||
    ctx.typicalIntakeMl === null ||
    !(ctx.typicalIntakeMl > 0)
  ) {
    return false;
  }

  // Rule 2: Small intentional snack/top-off pour (any gap)
  if (
    feed.amountBottle <= ctx.typicalBottleMl * SNACK_SMALL_BOTTLE_RATIO &&
    feed.amountPO <= ctx.typicalIntakeMl * SNACK_SMALL_INTAKE_RATIO
  ) {
    return true;
  }

  // Rule 3: Short-gap snack or borderline bridge bottle
  if (ctx.gapSincePrevFeedMin !== null && ctx.gapSincePrevFeedMin >= 0) {
    if (
      ctx.gapSincePrevFeedMin < SNACK_SHORT_GAP_MIN &&
      feed.amountPO <= ctx.typicalIntakeMl * SNACK_SHORT_GAP_INTAKE_RATIO
    ) {
      return true;
    }
    if (
      ctx.gapSincePrevFeedMin < SNACK_BRIDGE_GAP_MIN &&
      feed.amountBottle <= ctx.typicalBottleMl * SNACK_BRIDGE_BOTTLE_RATIO &&
      feed.amountPO <= ctx.typicalIntakeMl * SNACK_BRIDGE_INTAKE_RATIO
    ) {
      return true;
    }
  }

  return false;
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
  isSnack: boolean;
  exclusionReason: HourlyExclusionReason | null;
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
  excludedCarryOverCount: number;
  excludedSnackCount: number;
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
      excludedCarryOverCount: 0,
      excludedSnackCount: 0,
      overallAvgMl: null,
      buckets: [],
      samples: [],
      excludedSamples: [],
    };
  }

  // Precompute gap since previous valid PO feed across ALL feeds so Day 1 knows its gap from prior night
  const gapSincePrevFeedMinById = new Map<string, number | null>();
  const validChronological = feeds
    .map((f) => ({
      f,
      startMs: Date.parse(f.startedAt),
      loggedMs: Date.parse(f.loggedAt),
    }))
    .filter((entry) => entry.f.amountPO > 0 && Number.isFinite(entry.startMs))
    .sort((a, b) => {
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      const logA = Number.isFinite(a.loggedMs) ? a.loggedMs : 0;
      const logB = Number.isFinite(b.loggedMs) ? b.loggedMs : 0;
      if (logA !== logB) return logA - logB;
      return a.f.id.localeCompare(b.f.id);
    });

  for (let i = 0; i < validChronological.length; i++) {
    const curr = validChronological[i];
    if (i === 0) {
      gapSincePrevFeedMinById.set(curr.f.id, null);
    } else {
      const prev = validChronological[i - 1];
      gapSincePrevFeedMinById.set(curr.f.id, (curr.startMs - prev.startMs) / 60_000);
    }
  }

  const recentDays = daily.slice(-lookbackDays);
  const allowedCycleDates = new Set(recentDays.map((d) => d.cycleDate));

  // First pass: collect in-window valid feeds and compute snack-resistant 75th-percentile baselines
  const inWindowFeeds: Array<{ f: ComputedFeed; dt: Date }> = [];
  const nonCarryBottles: number[] = [];
  const nonCarryIntakes: number[] = [];
  for (const f of feeds) {
    if (!allowedCycleDates.has(f.cycleDate)) continue;
    if (!(f.amountPO > 0)) continue;
    const dt = new Date(f.startedAt);
    if (Number.isNaN(dt.getTime())) continue;
    inWindowFeeds.push({ f, dt });
    if (!isCarryOverContinuation(f)) {
      nonCarryBottles.push(f.amountBottle);
      nonCarryIntakes.push(f.amountPO);
    }
  }

  nonCarryBottles.sort((a, b) => a - b);
  nonCarryIntakes.sort((a, b) => a - b);
  const nonCarryCount = nonCarryIntakes.length;
  const typicalBottleMl = nonCarryBottles.length
    ? percentileSorted(nonCarryBottles, 0.75)
    : null;
  const typicalIntakeMl = nonCarryIntakes.length
    ? percentileSorted(nonCarryIntakes, 0.75)
    : null;

  // Second pass: partition into included samples vs. excluded carryover/snack samples
  const samples: HourlyFeedSample[] = [];
  const excludedSamples: HourlyFeedSample[] = [];
  let excludedCarryOverCount = 0;
  let excludedSnackCount = 0;

  for (const { f, dt } of inWindowFeeds) {
    const parts = getLocalTimeParts(dt, timeZone);
    const localHourDecimal = parts.hour + parts.minute / 60;
    const slotX = (((localHourDecimal - dayStartHour) % 24) + 24) % 24;
    const isContinuation = isCarryOverContinuation(f);
    const snack =
      !isContinuation &&
      isSnackFeed(f, {
        gapSincePrevFeedMin: gapSincePrevFeedMinById.get(f.id) ?? null,
        typicalBottleMl,
        typicalIntakeMl,
        nonCarryCount,
      });
    const exclusionReason: HourlyExclusionReason | null = isContinuation
      ? 'carryover'
      : snack
        ? 'snack'
        : null;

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
      isSnack: snack,
      exclusionReason,
    };

    if (exclusionReason === 'carryover') {
      excludedCarryOverCount += 1;
      excludedSamples.push(sample);
    } else if (exclusionReason === 'snack') {
      excludedSnackCount += 1;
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
      excludedCarryOverCount,
      excludedSnackCount,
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
    excludedCarryOverCount,
    excludedSnackCount,
    overallAvgMl: Math.round(overallAvgMl * 10) / 10,
    buckets,
    samples,
    excludedSamples,
  };
}
