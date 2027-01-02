import type { WeightLog } from './schemas/index.js';

export interface WhoLmsRow {
  month: number;
  L: number;
  M: number; // kg
  S: number;
}

/**
 * Official WHO 2006 Child Growth Standards — Girls Weight-for-Age (0–24 months).
 * Source: https://ftp.cdc.gov/pub/Health_Statistics/NCHS/growthcharts/WHO-Girls-Weight-for-age%20Percentiles.csv
 */
export const WHO_GIRLS_WEIGHT_FOR_AGE_LMS: readonly WhoLmsRow[] = [
  { month: 0, L: 0.3809, M: 3.2322, S: 0.14171 },
  { month: 1, L: 0.1714, M: 4.1873, S: 0.13724 },
  { month: 2, L: 0.0962, M: 5.1282, S: 0.13 },
  { month: 3, L: 0.0402, M: 5.8458, S: 0.12619 },
  { month: 4, L: -0.005, M: 6.4237, S: 0.12402 },
  { month: 5, L: -0.043, M: 6.8985, S: 0.12274 },
  { month: 6, L: -0.0756, M: 7.297, S: 0.12204 },
  { month: 7, L: -0.1039, M: 7.6422, S: 0.12178 },
  { month: 8, L: -0.1288, M: 7.9487, S: 0.12181 },
  { month: 9, L: -0.1507, M: 8.2254, S: 0.12199 },
  { month: 10, L: -0.17, M: 8.48, S: 0.12223 },
  { month: 11, L: -0.1872, M: 8.7192, S: 0.12247 },
  { month: 12, L: -0.2024, M: 8.9481, S: 0.12268 },
  { month: 13, L: -0.2158, M: 9.1699, S: 0.12283 },
  { month: 14, L: -0.2278, M: 9.387, S: 0.12294 },
  { month: 15, L: -0.2384, M: 9.6008, S: 0.12299 },
  { month: 16, L: -0.2478, M: 9.8124, S: 0.12303 },
  { month: 17, L: -0.2562, M: 10.0226, S: 0.12306 },
  { month: 18, L: -0.2637, M: 10.2315, S: 0.12309 },
  { month: 19, L: -0.2703, M: 10.4393, S: 0.12315 },
  { month: 20, L: -0.2762, M: 10.6464, S: 0.12323 },
  { month: 21, L: -0.2815, M: 10.8534, S: 0.12335 },
  { month: 22, L: -0.2862, M: 11.0608, S: 0.1235 },
  { month: 23, L: -0.2903, M: 11.2688, S: 0.12369 },
  { month: 24, L: -0.2941, M: 11.4775, S: 0.1239 },
];

export const WHO_CURVE_PERCENTILES = [5, 25, 50, 75, 95] as const;
export type WhoCurvePercentile = (typeof WHO_CURVE_PERCENTILES)[number];

export const WHO_PERCENTILE_Z_SCORES: Record<WhoCurvePercentile, number> = {
  5: -1.6448536,
  25: -0.6744898,
  50: 0,
  75: 0.6744898,
  95: 1.6448536,
};

const DAYS_PER_MONTH = 30.4375;
const GRAMS_PER_LB = 453.59237;
const GRAMS_PER_OZ = 28.349523125;

export function lbsOzToGrams(lbs: number, oz: number): number {
  return Math.round((lbs * 16 + oz) * GRAMS_PER_OZ);
}

export function gramsToLbsDecimal(grams: number): number {
  return grams / GRAMS_PER_LB;
}

export function lbsToKg(lbs: number): number {
  return (lbs * GRAMS_PER_LB) / 1000;
}

export function kgToLbs(kg: number): number {
  return (kg * 1000) / GRAMS_PER_LB;
}

export type GrowthZoomMode = 'zoom' | '6m' | '12m';

export interface GrowthViewport {
  xMin: number;
  xMax: number;
  yMinKg: number;
  yMaxKg: number;
}

export const GROWTH_MIN_X_SPAN = 0.15;
export const GROWTH_MAX_X = 24;
export const GROWTH_MIN_Y_SPAN_KG = 0.2;
export const GROWTH_MAX_Y_KG = 16;
export const GROWTH_ZOOM_FACTOR = 0.6;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

function floorStep(val: number, step: number): number {
  return round3(Math.floor((val + 1e-9) / step) * step);
}

function ceilStep(val: number, step: number): number {
  return round3(Math.ceil((val - 1e-9) / step) * step);
}

function shiftRangeIntoBounds(
  start: number,
  span: number,
  minBound: number,
  maxBound: number
): [number, number] {
  const safeSpan = Math.min(span, maxBound - minBound);
  let lo = start;
  let hi = lo + safeSpan;
  if (lo < minBound) {
    lo = minBound;
    hi = lo + safeSpan;
  } else if (hi > maxBound) {
    hi = maxBound;
    lo = hi - safeSpan;
  }
  return [round3(lo), round3(hi)];
}

export function computeBaseGrowthViewport(
  points: readonly Pick<GrowthPoint, 'ageMonths' | 'weightGrams'>[],
  mode: GrowthZoomMode
): GrowthViewport {
  const ages = points.map((p) => p.ageMonths);
  const kgs = points.map((p) => p.weightGrams / 1000);
  const maxAge = ages.length ? Math.max(...ages) : 3;

  if (mode === '6m' || mode === '12m') {
    const xMin = 0;
    const xMax = Math.min(GROWTH_MAX_X, Math.max(mode === '6m' ? 6 : 12, Math.ceil(maxAge + 0.5)));
    const whoLowKg = whoGirlsWeightGramsAtPercentile(xMin, 5) / 1000;
    const whoHighKg = whoGirlsWeightGramsAtPercentile(xMax, 95) / 1000;
    const rawMin = Math.min(...kgs, whoLowKg);
    const rawMax = Math.max(...kgs, whoHighKg);
    return {
      xMin,
      xMax,
      yMinKg: Math.max(0, floorStep(rawMin - 0.25, 0.5)),
      yMaxKg: Math.min(GROWTH_MAX_Y_KG, ceilStep(rawMax + 0.25, 0.5)),
    };
  }

  // 'zoom' — tight data-fit default
  if (points.length === 0) {
    const whoLowKg = whoGirlsWeightGramsAtPercentile(0, 5) / 1000;
    const whoHighKg = whoGirlsWeightGramsAtPercentile(6, 95) / 1000;
    return {
      xMin: 0,
      xMax: 6,
      yMinKg: Math.max(0, floorStep(whoLowKg - 0.25, 0.5)),
      yMaxKg: Math.min(GROWTH_MAX_Y_KG, ceilStep(whoHighKg + 0.25, 0.5)),
    };
  }

  if (points.length === 1) {
    const age = ages[0];
    const kg = kgs[0];
    const xMin = Math.max(0, age - 0.45);
    const xMax = Math.min(GROWTH_MAX_X, xMin + 1.0);
    return {
      xMin: round3(xMin),
      xMax: round3(Math.max(xMax, Math.min(GROWTH_MAX_X, xMin + 0.35))),
      yMinKg: Math.max(0, floorStep(kg - 0.55, 0.1)),
      yMaxKg: Math.min(GROWTH_MAX_Y_KG, ceilStep(kg + 0.55, 0.1)),
    };
  }

  const minAge = Math.min(...ages);
  const ageSpan = maxAge - minAge;
  const xMin = Math.max(0, minAge - Math.max(0.1, ageSpan * 0.12));
  const xMax = Math.min(
    GROWTH_MAX_X,
    Math.max(maxAge + Math.max(0.12, ageSpan * 0.15), xMin + 0.35)
  );

  const minKg = Math.min(...kgs);
  const maxKg = Math.max(...kgs);
  const ySpan = maxKg - minKg;
  const minDefaultSpan = 0.7;
  const yPad = Math.max(0.25, ySpan * 0.25);

  let rawMin = Math.max(0, minKg - yPad);
  let rawMax = Math.min(GROWTH_MAX_Y_KG, maxKg + yPad);
  if (rawMax - rawMin < minDefaultSpan) {
    const center = (minKg + maxKg) / 2;
    [rawMin, rawMax] = shiftRangeIntoBounds(
      center - minDefaultSpan / 2,
      minDefaultSpan,
      0,
      GROWTH_MAX_Y_KG
    );
  }

  const span = rawMax - rawMin;
  const step = span < 2 ? 0.1 : span < 5 ? 0.2 : 0.5;
  return {
    xMin: round3(xMin),
    xMax: round3(xMax),
    yMinKg: Math.max(0, floorStep(rawMin, step)),
    yMaxKg: Math.min(GROWTH_MAX_Y_KG, ceilStep(rawMax, step)),
  };
}

export function zoomGrowthViewport(
  current: GrowthViewport,
  factor: number,
  anchor?: { x: number; yKg: number; xFrac?: number; yFrac?: number }
): GrowthViewport {
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const curXSpan = Math.max(GROWTH_MIN_X_SPAN, current.xMax - current.xMin);
  const curYSpan = Math.max(GROWTH_MIN_Y_SPAN_KG, current.yMaxKg - current.yMinKg);

  const nextXSpan = clamp(curXSpan * safeFactor, GROWTH_MIN_X_SPAN, GROWTH_MAX_X);
  const nextYSpan = clamp(curYSpan * safeFactor, GROWTH_MIN_Y_SPAN_KG, GROWTH_MAX_Y_KG);

  const xFrac = clamp(anchor?.xFrac ?? 0.5, 0, 1);
  const yFrac = clamp(anchor?.yFrac ?? 0.5, 0, 1);
  const anchorX = anchor?.x ?? current.xMin + curXSpan * 0.5;
  const anchorYKg = anchor?.yKg ?? current.yMinKg + curYSpan * 0.5;

  const [xMin, xMax] = shiftRangeIntoBounds(
    anchorX - xFrac * nextXSpan,
    nextXSpan,
    0,
    GROWTH_MAX_X
  );
  const [yMinKg, yMaxKg] = shiftRangeIntoBounds(
    anchorYKg - yFrac * nextYSpan,
    nextYSpan,
    0,
    GROWTH_MAX_Y_KG
  );

  return { xMin, xMax, yMinKg, yMaxKg };
}

export function panGrowthViewport(
  current: GrowthViewport,
  deltaXMonths: number,
  deltaYKg: number
): GrowthViewport {
  const xSpan = current.xMax - current.xMin;
  const ySpan = current.yMaxKg - current.yMinKg;
  const [xMin, xMax] = shiftRangeIntoBounds(current.xMin + deltaXMonths, xSpan, 0, GROWTH_MAX_X);
  const [yMinKg, yMaxKg] = shiftRangeIntoBounds(
    current.yMinKg + deltaYKg,
    ySpan,
    0,
    GROWTH_MAX_Y_KG
  );
  return { xMin, xMax, yMinKg, yMaxKg };
}

export function canZoomInGrowthViewport(v: GrowthViewport): boolean {
  return (
    v.xMax - v.xMin > GROWTH_MIN_X_SPAN + 1e-4 ||
    v.yMaxKg - v.yMinKg > GROWTH_MIN_Y_SPAN_KG + 1e-4
  );
}

export function canZoomOutGrowthViewport(v: GrowthViewport): boolean {
  return (
    v.xMax - v.xMin < GROWTH_MAX_X - 1e-4 ||
    v.yMaxKg - v.yMinKg < GROWTH_MAX_Y_KG - 1e-4
  );
}

export function localDateKeyInZone(isoOrDate: string | Date, timeZone = 'America/Chicago'): string {
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    return typeof isoOrDate === 'string' ? isoOrDate.slice(0, 10) : '';
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

function parseDateOnlyUtcMs(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return Number.NaN;
  const [, y, m, d] = match;
  return Date.UTC(Number(y), Number(m) - 1, Number(d));
}

export function ageMonthsFromDob(
  dob: string,
  dateKeyOrIso: string,
  timeZone = 'America/Chicago'
): number {
  const measureKey = dateKeyOrIso.includes('T')
    ? localDateKeyInZone(dateKeyOrIso, timeZone)
    : dateKeyOrIso.slice(0, 10);
  const dobMs = parseDateOnlyUtcMs(dob.slice(0, 10));
  const measureMs = parseDateOnlyUtcMs(measureKey);
  if (!Number.isFinite(dobMs) || !Number.isFinite(measureMs)) return 0;
  const diffDays = (measureMs - dobMs) / 86_400_000;
  return Math.max(0, diffDays / DAYS_PER_MONTH);
}

export function getWhoGirlsWeightLms(ageMonths: number): { L: number; M: number; S: number } {
  const clamped = Math.max(0, Math.min(24, Number.isFinite(ageMonths) ? ageMonths : 0));
  const loIdx = Math.floor(clamped);
  const hiIdx = Math.min(24, Math.ceil(clamped));
  const lo = WHO_GIRLS_WEIGHT_FOR_AGE_LMS[loIdx];
  const hi = WHO_GIRLS_WEIGHT_FOR_AGE_LMS[hiIdx];
  if (loIdx === hiIdx) {
    return { L: lo.L, M: lo.M, S: lo.S };
  }
  const t = clamped - loIdx;
  return {
    L: lo.L + (hi.L - lo.L) * t,
    M: lo.M + (hi.M - lo.M) * t,
    S: lo.S + (hi.S - lo.S) * t,
  };
}

export function whoGirlsWeightGramsAtZ(ageMonths: number, z: number): number {
  const { L, M, S } = getWhoGirlsWeightLms(ageMonths);
  const kg =
    Math.abs(L) < 1e-6
      ? M * Math.exp(S * z)
      : M * Math.pow(Math.max(0.0001, 1 + L * S * z), 1 / L);
  return Math.round(kg * 1000 * 10) / 10;
}

export function whoGirlsWeightGramsAtPercentile(
  ageMonths: number,
  pct: WhoCurvePercentile
): number {
  return whoGirlsWeightGramsAtZ(ageMonths, WHO_PERCENTILE_Z_SCORES[pct]);
}

/**
 * Standard normal CDF Φ(z) via Abramowitz & Stegun 7.1.26 erf approximation (< 1.5e-7 max error).
 */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * x);
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function computeWhoGirlsWeightPercentile(
  weightGrams: number,
  ageMonths: number
): { zScore: number; percentile: number; ageMonths: number } {
  const clampedAge = Math.max(0, Math.min(24, Number.isFinite(ageMonths) ? ageMonths : 0));
  const { L, M, S } = getWhoGirlsWeightLms(clampedAge);
  const kg = Math.max(0.001, weightGrams / 1000);
  const zScore =
    Math.abs(L) < 1e-6 ? Math.log(kg / M) / S : (Math.pow(kg / M, L) - 1) / (L * S);
  const percentile = Math.max(0.1, Math.min(99.9, normalCdf(zScore) * 100));
  return { zScore, percentile, ageMonths: clampedAge };
}

export function formatPercentileOrdinal(pct: number): string {
  if (pct < 1) return '<1st';
  if (pct > 99) return '>99th';
  const rounded = Math.round(pct);
  const mod100 = rounded % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rounded}th`;
  switch (rounded % 10) {
    case 1:
      return `${rounded}st`;
    case 2:
      return `${rounded}nd`;
    case 3:
      return `${rounded}rd`;
    default:
      return `${rounded}th`;
  }
}

export interface GrowthPoint {
  id: string;
  measuredAt: string;
  dateKey: string;
  ageMonths: number;
  weightGrams: number;
  zScore: number;
  percentile: number;
  deltaGrams: number | null;
  deltaDays: number | null;
  gainGPerDay: number | null;
  source: string | null;
  note: string | null;
}

export interface WeightTrendStats {
  points: GrowthPoint[];
  latest: GrowthPoint | null;
  recentGainGPerDay: number | null;
  recentSpanDays: number | null;
  totalGainGrams: number | null;
  totalSpanDays: number | null;
}

export function computeWeightTrendStats(
  weights: WeightLog[],
  dob: string,
  timeZone = 'America/Chicago'
): WeightTrendStats {
  if (!weights.length) {
    return {
      points: [],
      latest: null,
      recentGainGPerDay: null,
      recentSpanDays: null,
      totalGainGrams: null,
      totalSpanDays: null,
    };
  }

  const sorted = [...weights].sort((a, b) => {
    const diff = Date.parse(a.measuredAt) - Date.parse(b.measuredAt);
    if (diff !== 0) return diff;
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });

  const points: GrowthPoint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const dateKey = localDateKeyInZone(w.measuredAt, timeZone);
    const ageMonths = ageMonthsFromDob(dob, dateKey, timeZone);
    const { zScore, percentile } = computeWhoGirlsWeightPercentile(w.weightGrams, ageMonths);
    const prev = i > 0 ? points[i - 1] : null;
    let deltaGrams: number | null = null;
    let deltaDays: number | null = null;
    let gainGPerDay: number | null = null;

    if (prev) {
      deltaGrams = w.weightGrams - prev.weightGrams;
      const dayDiff = (parseDateOnlyUtcMs(dateKey) - parseDateOnlyUtcMs(prev.dateKey)) / 86_400_000;
      const msDiffDays = (Date.parse(w.measuredAt) - Date.parse(prev.measuredAt)) / 86_400_000;
      deltaDays = dayDiff >= 1 ? dayDiff : msDiffDays > 0 ? msDiffDays : 0;
      if (deltaDays >= 0.5) {
        gainGPerDay = deltaGrams / deltaDays;
      }
    }

    points.push({
      id: w.id,
      measuredAt: w.measuredAt,
      dateKey,
      ageMonths,
      weightGrams: w.weightGrams,
      zScore,
      percentile,
      deltaGrams,
      deltaDays,
      gainGPerDay,
      source: w.source,
      note: w.note,
    });
  }

  const first = points[0];
  const latest = points[points.length - 1];
  const latestMs = parseDateOnlyUtcMs(latest.dateKey);
  const firstMs = parseDateOnlyUtcMs(first.dateKey);

  let totalGainGrams: number | null = null;
  let totalSpanDays: number | null = null;
  if (points.length >= 2) {
    totalGainGrams = latest.weightGrams - first.weightGrams;
    const days = (latestMs - firstMs) / 86_400_000;
    totalSpanDays = days >= 1 ? Math.round(days) : null;
  }

  let recentGainGPerDay: number | null = null;
  let recentSpanDays: number | null = null;

  if (points.length >= 2) {
    // Earliest point within the last 14 days from latest that is at least 1 calendar day prior
    let anchor: GrowthPoint | null = null;
    for (let i = 0; i < points.length - 1; i++) {
      const daysAgo = (latestMs - parseDateOnlyUtcMs(points[i].dateKey)) / 86_400_000;
      if (daysAgo >= 1 && daysAgo <= 14) {
        anchor = points[i];
        break;
      }
    }
    if (!anchor) {
      const fullDays = (latestMs - firstMs) / 86_400_000;
      if (fullDays >= 1) anchor = first;
    }
    if (anchor) {
      const span = (latestMs - parseDateOnlyUtcMs(anchor.dateKey)) / 86_400_000;
      recentSpanDays = Math.round(span);
      recentGainGPerDay = (latest.weightGrams - anchor.weightGrams) / span;
    }
  }

  return {
    points,
    latest,
    recentGainGPerDay,
    recentSpanDays,
    totalGainGrams,
    totalSpanDays,
  };
}
