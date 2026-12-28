import type { FeedRecord } from './schemas/index.js';

export const VOLUMETRIC_ML_PER_OZ = 29.5735;
export const CLINICAL_ML_PER_OZ = 30;
export const DAY_START_HOUR = 7;
export const CARRYOVER_WINDOW_MS = 2 * 60 * 60 * 1000;
export const CARRYOVER_EXACT_GRACE_MS = 150 * 60 * 1000; // 2h 30m grace for exact-volume leftover-only continuations
export const OZ_PER_LB = 16;
export const GRAMS_PER_OZ = 28.349523125;

export interface LocalWallClockParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour?: number; // 0-23
  minute?: number; // 0-59
  second?: number; // 0-59
}

export interface ComputedFeed extends FeedRecord {
  amountBottle: number;
  amountNotFinished: number;
  emesis: number;
  amountCarriedOver: number;
  amountDiscarded: number;
  amountTubed: number;
  amountEffectiveBottle: number;
  amountPO: number;
  pctPO: number | null;
  amountEntered: number;
  amountDigested: number;
  pctTargetDigested: number | null;
  pctHeldDown: number;
  digestedPO: number;
  digestedTubed: number;
  digestedKcal: number | null;
  fortBonusMl: number;
  isCarryOver: boolean;
  isDiscarded: boolean;
  carriedInAmount: number;
  carriedInFromPriorDay: boolean;
  carryOverUnused: boolean;
  carryOverExpired: boolean;
  amountCarryOverUnused: number;
  carryOriginStartMs: number;
}

export interface DailySummary {
  cycleDate: string;
  feeds: ComputedFeed[];
  feedCount: number;
  totalFed: number;
  totalNotFinished: number;
  totalCarriedOver: number;
  totalTubed: number;
  totalDiscarded: number;
  totalPO: number;
  pctPO: number | null;
  avgPct: number;
  bestPct: number;
  worstPct: number;
  bestMl: number;
  worstMl: number;
  emesis: number;
  totalEntered: number;
  totalDigested: number;
  totalDigestedPO: number;
  totalDigestedTubed: number;
  totalFortBonusMl: number;
  totalEffectiveMl: number;
  hasKcal: boolean;
  totalDigestedKcal: number | null;
  totalDigestedPOKcal: number | null;
  totalDigestedTubedKcal: number | null;
  totalEmesisKcal: number | null;
  pctTargetDigested: number | null;
  pctHeldDown: number | null;
}

export interface FeedAndDailyMetrics {
  feeds: ComputedFeed[];
  daily: DailySummary[];
}

export interface IntakeGuideline {
  grams: number;
  lbs: number;
  oz: number;
  totalOz: number;
  weightLbs: number;
  weightKg: number;
  ageDays: number;
  ageMonths: number;
  ageLabel: string;
  ageBand: string;
  kcalPerKgMin: number;
  kcalPerKgMax: number;
  mlPerKgMin: number;
  mlPerKgMax: number;
  kcalMin: number;
  kcalMax: number;
  mlMin: number;
  mlMax: number;
  ozMin: number;
  ozMax: number;
  sourceLabel: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function getLocalParts(utcDate: Date, timeZone: string): Required<LocalWallClockParts> {
  const parts = getTzFormatter(timeZone).formatToParts(utcDate);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  // Intl may format midnight as hour "24" in some environments
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

export function getLocalTimeParts(
  utcDate: Date,
  timeZone: string
): Required<LocalWallClockParts> {
  return getLocalParts(utcDate, timeZone);
}

/**
 * Converts a local wall-clock date/time in `timeZone` into the exact UTC `Date`.
 * Host-timezone-independent and handles DST transitions accurately via iterative offset refinement.
 */
export function localWallClockToUtcDate(parts: LocalWallClockParts, timeZone: string): Date {
  const hour = parts.hour ?? 0;
  const minute = parts.minute ?? 0;
  const second = parts.second ?? 0;
  const targetAsUtcMs = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, second);

  let guessMs = targetAsUtcMs;
  for (let i = 0; i < 3; i++) {
    const actual = getLocalParts(new Date(guessMs), timeZone);
    const actualAsUtcMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const diffMs = targetAsUtcMs - actualAsUtcMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }
  return new Date(guessMs);
}

/**
 * Computes the feeding cycle date (`YYYY-MM-DD`) in `timeZone` for a UTC timestamp.
 * Feeds starting before `dayStartHour` (default 7:00 AM) belong to the previous calendar day's cycle.
 */
export function computeCycleDate(
  startedAt: Date | string,
  timeZone: string,
  dayStartHour = DAY_START_HOUR
): string {
  const date = startedAt instanceof Date ? startedAt : new Date(startedAt);
  const local = getLocalParts(date, timeZone);
  const cycleUtc = new Date(Date.UTC(local.year, local.month - 1, local.day));
  if (local.hour < dayStartHour) {
    cycleUtc.setUTCDate(cycleUtc.getUTCDate() - 1);
  }
  return cycleUtc.toISOString().slice(0, 10);
}

/**
 * Parses sheet/free-text fortification into kcal/oz (matching app.js parseFortification).
 * None/Unfortified/No/Plain/0 -> 20; numeric 15..35 -> rounded int; blank/unknown -> null.
 */
export function parseFortificationKcal(raw: string | null | undefined): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;

  const low = s.toLowerCase();
  const numMatch = low.match(/(\d+(?:\.\d+)?)/);

  if (
    low === 'none' ||
    low === 'unfortified' ||
    low === 'no' ||
    low === 'plain' ||
    low.includes('unfort') ||
    (numMatch && Number(numMatch[1]) === 0)
  ) {
    return 20;
  }

  if (numMatch) {
    const kcal = Number(numMatch[1]);
    if (kcal >= 15 && kcal <= 35) {
      return Math.round(kcal);
    }
  }

  return null;
}

/**
 * Splits legacy `Additions` + `Note` matching app.js parseAdditionsAndNote heuristic.
 */
export function splitAdditionsAndNote(
  rawAdditions?: string | null,
  rawNote?: string | null
): { additions: string[]; note: string | null } {
  const additions: string[] = [];
  const notes: string[] = [];

  const addStr = String(rawAdditions ?? '').trim();
  if (addStr) {
    const looksLikeTagList =
      addStr.length <= 48 &&
      !/[.!?:\n]/.test(addStr) &&
      addStr.split(/\s+/).length <= 8;
    if (looksLikeTagList) {
      addStr
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .forEach((t) => additions.push(t));
    } else {
      notes.push(addStr);
    }
  }

  const noteStr = String(rawNote ?? '').trim();
  if (noteStr) {
    notes.push(noteStr);
  }

  return {
    additions,
    note: notes.length > 0 ? notes.join('\n') : null,
  };
}

function recomputeFeedDerivedFields(feed: ComputedFeed): void {
  const amountEffectiveBottle = Math.max(0, feed.amountBottle - feed.amountCarriedOver);
  const amountPO = feed.amountBottle - feed.amountNotFinished;
  const pctPO = amountEffectiveBottle > 0 ? amountPO / amountEffectiveBottle : null;
  const amountEntered = Math.max(0, amountEffectiveBottle - feed.amountDiscarded);
  const amountDigested = Math.max(0, amountEffectiveBottle - feed.amountDiscarded - feed.emesis);
  const pctTargetDigested = amountEffectiveBottle > 0 ? amountDigested / amountEffectiveBottle : null;
  const pctHeldDown =
    amountEntered > 0 ? Math.max(0, amountEntered - feed.emesis) / amountEntered : 1;

  let digestedPO = 0;
  let digestedTubed = 0;
  if (amountEntered > 0) {
    digestedPO = amountDigested * (Math.max(0, amountPO) / amountEntered);
    digestedTubed = amountDigested - digestedPO;
  }

  const digestedKcal =
    feed.fortificationKcal !== null
      ? amountDigested * (feed.fortificationKcal / VOLUMETRIC_ML_PER_OZ)
      : null;
  const fortBonusMl =
    feed.fortificationKcal !== null && feed.fortificationKcal > 20
      ? amountDigested * ((feed.fortificationKcal - 20) / 20)
      : 0;

  feed.amountEffectiveBottle = amountEffectiveBottle;
  feed.amountPO = amountPO;
  feed.pctPO = pctPO;
  feed.amountEntered = amountEntered;
  feed.amountDigested = amountDigested;
  feed.pctTargetDigested = pctTargetDigested;
  feed.pctHeldDown = pctHeldDown;
  feed.digestedPO = digestedPO;
  feed.digestedTubed = digestedTubed;
  feed.digestedKcal = digestedKcal;
  feed.fortBonusMl = fortBonusMl;
}

/**
 * Computes per-feed and daily clinical aggregates from active feed records.
 * Strictly matches app.js clinical formulas (including carry-over expiration reclassification).
 * Intentionally excludes dream-feed threshold metrics.
 */
export function computeFeedAndDailyMetrics(rawFeeds: FeedRecord[]): FeedAndDailyMetrics {
  const active = rawFeeds.filter((f) => f.deletedAt === null);

  const sorted = [...active].sort((a, b) => {
    if (a.cycleDate !== b.cycleDate) return a.cycleDate.localeCompare(b.cycleDate);
    const startDiff = Date.parse(a.startedAt) - Date.parse(b.startedAt);
    if (startDiff !== 0) return startDiff;
    const logDiff = Date.parse(a.loggedAt) - Date.parse(b.loggedAt);
    if (logDiff !== 0) return logDiff;
    return a.id.localeCompare(b.id);
  });

  const feeds: ComputedFeed[] = sorted.map((f) => {
    const isCarryOver = f.leftoverAction === 'carry_over';
    const isDiscarded = f.leftoverAction === 'discarded';
    const amountCarriedOver = isCarryOver ? f.notFinishedMl : 0;
    const amountDiscarded = isDiscarded ? f.notFinishedMl : 0;
    const amountTubed = !isCarryOver && !isDiscarded ? f.notFinishedMl : 0;

    const computed: ComputedFeed = {
      ...f,
      amountBottle: f.bottleMl,
      amountNotFinished: f.notFinishedMl,
      emesis: f.emesisMl,
      amountCarriedOver,
      amountDiscarded,
      amountTubed,
      amountEffectiveBottle: 0,
      amountPO: 0,
      pctPO: null,
      amountEntered: 0,
      amountDigested: 0,
      pctTargetDigested: null,
      pctHeldDown: 1,
      digestedPO: 0,
      digestedTubed: 0,
      digestedKcal: null,
      fortBonusMl: 0,
      isCarryOver,
      isDiscarded,
      carriedInAmount: 0,
      carriedInFromPriorDay: false,
      carryOverUnused: false,
      carryOverExpired: false,
      amountCarryOverUnused: 0,
      carryOriginStartMs: Date.parse(f.startedAt),
    };
    recomputeFeedDerivedFields(computed);
    return computed;
  });

  // Index explicit parentFeedId links so explicit links always win over adjacency heuristics
  const explicitChildrenByParent = new Map<string, ComputedFeed[]>();
  for (const f of feeds) {
    if (f.parentFeedId) {
      const list = explicitChildrenByParent.get(f.parentFeedId) ?? [];
      list.push(f);
      explicitChildrenByParent.set(f.parentFeedId, list);
    }
  }

  for (let i = 0; i < feeds.length; i++) {
    const prev = feeds[i];
    if (!(prev.amountCarriedOver > 0)) continue;

    const originMs = prev.carryOriginStartMs;
    const explicitChildren = explicitChildrenByParent.get(prev.id) ?? [];

    if (explicitChildren.length > 0) {
      // Explicitly linked carry-over continuation(s)
      for (const child of explicitChildren) {
        child.carriedInAmount =
          child.carryoverUsedMl > 0 ? child.carryoverUsedMl : prev.amountCarriedOver;
        child.carriedInFromPriorDay = prev.cycleDate !== child.cycleDate;
        child.carryOriginStartMs = originMs;
      }
      continue;
    }

    // Legacy / unlinked fallback: check the immediately following chronological feed
    if (i + 1 >= feeds.length) continue;
    const curr = feeds[i + 1];
    // If curr already explicitly points to another parent, prev's carryover was not used by curr
    const currPointsElsewhere = curr.parentFeedId !== null && curr.parentFeedId !== prev.id;
    const currMs = Date.parse(curr.startedAt);
    const elapsedMs = currMs - originMs;

    let usedPrevCarry: boolean;
    if (currPointsElsewhere) {
      usedPrevCarry = false;
    } else if (curr.usedCarryover === true) {
      usedPrevCarry = true;
    } else if (curr.usedCarryover === false) {
      usedPrevCarry = false;
    } else if (curr.amountBottle + 0.01 < prev.amountCarriedOver) {
      usedPrevCarry = false;
    } else if (Number.isFinite(elapsedMs)) {
      const isExactMatch = Math.abs(curr.amountBottle - prev.amountCarriedOver) < 0.01;
      const maxMs = isExactMatch ? CARRYOVER_EXACT_GRACE_MS : CARRYOVER_WINDOW_MS;
      usedPrevCarry = elapsedMs >= -5 * 60 * 1000 && elapsedMs <= maxMs;
    } else {
      usedPrevCarry = prev.cycleDate === curr.cycleDate;
    }

    if (usedPrevCarry) {
      curr.carriedInAmount =
        curr.carryoverUsedMl > 0 ? curr.carryoverUsedMl : prev.amountCarriedOver;
      curr.carriedInFromPriorDay = prev.cycleDate !== curr.cycleDate;
      curr.carryOriginStartMs = originMs;
    } else {
      prev.carryOverUnused = true;
      prev.carryOverExpired = Boolean(Number.isFinite(elapsedMs) && elapsedMs > CARRYOVER_WINDOW_MS);
      prev.amountCarryOverUnused = prev.amountCarriedOver;
      prev.amountCarriedOver = 0;
      prev.amountDiscarded += prev.amountCarryOverUnused;
      recomputeFeedDerivedFields(prev);
    }
  }

  const byDay = new Map<string, ComputedFeed[]>();
  for (const f of feeds) {
    const bucket = byDay.get(f.cycleDate);
    if (bucket) {
      bucket.push(f);
    } else {
      byDay.set(f.cycleDate, [f]);
    }
  }

  const daily: DailySummary[] = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cycleDate, dayFeeds]) => {
      const totalFed = dayFeeds.reduce((s, f) => s + f.amountEffectiveBottle, 0);
      const totalNotFinished = dayFeeds.reduce((s, f) => s + f.amountNotFinished, 0);
      const totalCarriedOver = dayFeeds.reduce((s, f) => s + f.amountCarriedOver, 0);
      const totalTubed = dayFeeds.reduce((s, f) => s + f.amountTubed, 0);
      const totalDiscarded = dayFeeds.reduce((s, f) => s + f.amountDiscarded, 0);
      const totalPO = dayFeeds.reduce((s, f) => s + f.amountPO, 0);
      const pctPO = totalFed > 0 ? totalPO / totalFed : null;
      const emesis = dayFeeds.reduce((s, f) => s + f.emesis, 0);
      const totalEntered = Math.max(0, totalFed - totalDiscarded);
      const totalDigested = dayFeeds.reduce((s, f) => s + f.amountDigested, 0);
      const totalDigestedPO = dayFeeds.reduce((s, f) => s + f.digestedPO, 0);
      const totalDigestedTubed = dayFeeds.reduce((s, f) => s + f.digestedTubed, 0);
      const totalFortBonusMl = dayFeeds.reduce((s, f) => s + f.fortBonusMl, 0);
      const totalEffectiveMl = totalDigested + totalFortBonusMl;
      const pctTargetDigested = totalFed > 0 ? totalDigested / totalFed : null;
      const pctHeldDown =
        totalEntered > 0 ? Math.max(0, totalEntered - emesis) / totalEntered : null;

      const kcalFeeds = dayFeeds.filter((f) => f.digestedKcal !== null && f.fortificationKcal !== null);
      const hasKcal = kcalFeeds.length > 0;
      const totalDigestedKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0)
        : null;
      const totalDigestedPOKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.digestedPO * ((f.fortificationKcal ?? 0) / VOLUMETRIC_ML_PER_OZ), 0)
        : null;
      const totalDigestedTubedKcal = hasKcal
        ? kcalFeeds.reduce(
            (s, f) => s + f.digestedTubed * ((f.fortificationKcal ?? 0) / VOLUMETRIC_ML_PER_OZ),
            0
          )
        : null;
      const totalEmesisKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.emesis * ((f.fortificationKcal ?? 0) / VOLUMETRIC_ML_PER_OZ), 0)
        : null;

      const pcts = dayFeeds.map((f) => f.pctPO).filter((v): v is number => v !== null);
      const bestPct = pcts.length ? Math.max(...pcts) : 0;
      const worstPct = pcts.length ? Math.min(...pcts) : 0;
      const avgPct = pcts.length ? pcts.reduce((s, v) => s + v, 0) / pcts.length : 0;

      const mls = dayFeeds.map((f) => f.amountPO);
      const bestMl = mls.length ? Math.max(...mls) : 0;
      const worstMl = mls.length ? Math.min(...mls) : 0;

      return {
        cycleDate,
        feeds: dayFeeds,
        feedCount: dayFeeds.length,
        totalFed,
        totalNotFinished,
        totalCarriedOver,
        totalTubed,
        totalDiscarded,
        totalPO,
        pctPO,
        avgPct,
        bestPct,
        worstPct,
        bestMl,
        worstMl,
        emesis,
        totalEntered,
        totalDigested,
        totalDigestedPO,
        totalDigestedTubed,
        totalFortBonusMl,
        totalEffectiveMl,
        hasKcal,
        totalDigestedKcal,
        totalDigestedPOKcal,
        totalDigestedTubedKcal,
        totalEmesisKcal,
        pctTargetDigested,
        pctHeldDown,
      };
    });

  return { feeds, daily };
}

export function gramsToLbsOz(grams: number): { grams: number; lbs: number; oz: number; totalOz: number } {
  const safeGrams = Math.round(Math.min(20000, Math.max(1000, Number.isFinite(grams) ? grams : 4624)));
  const totalOz = Number((safeGrams / GRAMS_PER_OZ).toFixed(1));
  let lbs = Math.floor(totalOz / OZ_PER_LB);
  let oz = Number((totalOz - lbs * OZ_PER_LB).toFixed(1));
  if (oz >= OZ_PER_LB) {
    lbs += 1;
    oz = 0;
  }
  return { grams: safeGrams, lbs, oz, totalOz };
}

function dateOnlyToSerial(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Weight-based daily breast milk volume target: 2.0–2.5 oz/lb capped at the
 * 24–30 oz/d (720–900 mL) breastmilk plateau for 0–6 mo, and 18–24 oz/d after 6 mo
 * as solids begin. Baseline calories are derived at unfortified 20 kcal/oz.
 */
export function computeIntakeGuideline(
  weightGrams: number,
  dobDateOnly: string,
  refDateOnly: string
): IntakeGuideline {
  const { grams, lbs, oz, totalOz } = gramsToLbsOz(weightGrams);
  const weightKg = grams / 1000;
  const weightLbs = totalOz / OZ_PER_LB;
  const ageDays = Math.max(0, dateOnlyToSerial(refDateOnly) - dateOnlyToSerial(dobDateOnly));
  const ageMonths = ageDays / 30.4375;

  let ageBand: string;
  let ozMin: number;
  let ozMax: number;
  let sourceLabel: string;

  if (ageMonths < 6) {
    ageBand = '0–6 mo';
    ozMin = Math.min(24, Number((weightLbs * 2.0).toFixed(1)));
    ozMax = Math.min(30, Number((weightLbs * 2.5).toFixed(1)));
    sourceLabel = '2–2.5 oz/lb (capped at 24–30 oz breast milk)';
  } else {
    ageBand = '6+ mo';
    ozMin = 18;
    ozMax = 24;
    sourceLabel = '18–24 oz/d (6+ mo with solids)';
  }

  const mlMin = Math.round(ozMin * CLINICAL_ML_PER_OZ);
  const mlMax = Math.round(ozMax * CLINICAL_ML_PER_OZ);
  const kcalMin = Math.round(mlMin * (20 / VOLUMETRIC_ML_PER_OZ));
  const kcalMax = Math.round(mlMax * (20 / VOLUMETRIC_ML_PER_OZ));
  const ageLabel = ageDays < 60 ? `${Math.floor(ageDays / 7)} wk` : `${ageMonths.toFixed(1)} mo`;

  return {
    grams,
    lbs,
    oz,
    totalOz,
    weightLbs,
    weightKg,
    ageDays,
    ageMonths,
    ageLabel,
    ageBand,
    ozMin,
    ozMax,
    mlMin,
    mlMax,
    kcalMin,
    kcalMax,
    mlPerKgMin: Math.round(mlMin / weightKg),
    mlPerKgMax: Math.round(mlMax / weightKg),
    kcalPerKgMin: Math.round(kcalMin / weightKg),
    kcalPerKgMax: Math.round(kcalMax / weightKg),
    sourceLabel,
  };
}
