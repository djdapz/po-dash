import { VOLUMETRIC_ML_PER_OZ, type ComputedFeed, type DailySummary } from '@po/shared';
import { addDaysToDateOnly, getCycleMinutes } from './dashboardMath';
import { formatVol, formatVolNum, type VolUnit } from './format';

export const CANONICAL_SLOTS = [
  '3 (8 AM)',
  '4 (11 AM)',
  '5 (2 PM)',
  '6 (5 PM)',
  '7 (8 PM)',
  '8 (11 PM)',
  '1 (12/2 AM)',
  '2 (4/5 AM)',
] as const;

const SLOT_BY_DIGIT: Record<number, string> = {
  1: '1 (12/2 AM)',
  2: '2 (4/5 AM)',
  3: '3 (8 AM)',
  4: '4 (11 AM)',
  5: '5 (2 PM)',
  6: '6 (5 PM)',
  7: '7 (8 PM)',
  8: '8 (11 PM)',
};

const SLOT_CENTER_CYCLE_MIN = [60, 240, 420, 600, 780, 960, 1140, 1320]; // 8a, 11a, 2p, 5p, 8p, 11p, 2a, 5a
const OVERNIGHT_SLOTS = new Set(['1 (12/2 AM)', '2 (4/5 AM)', '8 (11 PM)']);
const TRIAL_START_DATE = '2026-12-12';

export interface ExtraEmesisConfig {
  unfort: number;
  fort: number;
}

export const DEFAULT_EXTRA_EMESIS: ExtraEmesisConfig = { unfort: 7, fort: 40 };
export const EXTRA_EMESIS_STORAGE_KEY = 'po-extra-emesis';

export function sanitizeExtraEmesis(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(300, Math.max(0, Math.round(n)));
}

export function loadExtraEmesis(): ExtraEmesisConfig {
  try {
    const raw = localStorage.getItem(EXTRA_EMESIS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ExtraEmesisConfig>;
      return {
        unfort: sanitizeExtraEmesis(parsed.unfort, DEFAULT_EXTRA_EMESIS.unfort),
        fort: sanitizeExtraEmesis(parsed.fort, DEFAULT_EXTRA_EMESIS.fort),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_EXTRA_EMESIS };
}

export function saveExtraEmesis(cfg: ExtraEmesisConfig): void {
  try {
    localStorage.setItem(
      EXTRA_EMESIS_STORAGE_KEY,
      JSON.stringify({
        unfort: sanitizeExtraEmesis(cfg.unfort, DEFAULT_EXTRA_EMESIS.unfort),
        fort: sanitizeExtraEmesis(cfg.fort, DEFAULT_EXTRA_EMESIS.fort),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

export function mapFeedToCanonicalSlot(feed: ComputedFeed, timeZone: string): string {
  if (feed.legacySlotCode && SLOT_BY_DIGIT[feed.legacySlotCode]) {
    return SLOT_BY_DIGIT[feed.legacySlotCode];
  }
  const cycleMin = getCycleMinutes(feed.startedAt, timeZone, 7);
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < SLOT_CENTER_CYCLE_MIN.length; i++) {
    const diff = Math.abs(cycleMin - SLOT_CENTER_CYCLE_MIN[i]);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return CANONICAL_SLOTS[bestIdx];
}

function dateOnlyToSerial(dateOnly: string): number {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export interface DailyRegression {
  weightsByDate: Map<string, number>;
  slope: number;
  intercept: number;
  projectedDate: string | null;
  daysRemaining: number | null;
}

export function computeDailyWeightsAndRegression(daily: DailySummary[]): DailyRegression {
  const weightsByDate = new Map<string, number>();
  for (const d of daily) weightsByDate.set(d.cycleDate, 1);

  if (daily.length > 1) {
    const prior = daily.slice(0, -1);
    const avgPriorFed = prior.reduce((s, d) => s + d.totalFed, 0) / prior.length;
    const latest = daily[daily.length - 1];
    const w = avgPriorFed > 0 ? Math.min(1, latest.totalFed / avgPriorFed) : 1;
    weightsByDate.set(latest.cycleDate, w);
  }

  if (daily.length < 2) {
    return { weightsByDate, slope: 0, intercept: 0, projectedDate: null, daysRemaining: null };
  }

  const sumW = daily.reduce((s, d) => s + (weightsByDate.get(d.cycleDate) ?? 1), 0);
  const xBar =
    daily.reduce((s, d) => s + (weightsByDate.get(d.cycleDate) ?? 1) * dateOnlyToSerial(d.cycleDate), 0) /
    sumW;
  const yBar =
    daily.reduce((s, d) => s + (weightsByDate.get(d.cycleDate) ?? 1) * d.avgPct, 0) / sumW;

  let num = 0;
  let den = 0;
  for (const d of daily) {
    const w = weightsByDate.get(d.cycleDate) ?? 1;
    const dx = dateOnlyToSerial(d.cycleDate) - xBar;
    num += w * dx * (d.avgPct - yBar);
    den += w * dx * dx;
  }

  const slope = den > 0 ? num / den : 0;
  const intercept = yBar - slope * xBar;
  const latestSerial = dateOnlyToSerial(daily[daily.length - 1].cycleDate);

  let projectedDate: string | null = null;
  let daysRemaining: number | null = null;
  if (slope > 0) {
    const projectedSerial = Math.floor((1 - intercept) / slope);
    const dt = new Date(projectedSerial * 86_400_000);
    projectedDate = dt.toISOString().slice(0, 10);
    daysRemaining = Math.max(0, projectedSerial - latestSerial);
  }

  return { weightsByDate, slope, intercept, projectedDate, daysRemaining };
}

export interface TrialDial {
  id: string;
  title: string;
  value: number | null;
  displayValue: string;
  status: 'win' | 'mixed' | 'danger' | 'waiting';
  min: number;
  max: number;
  t1: number;
  t2: number;
  t1Label: string;
  t2Label: string;
  zones: ['danger', 'mixed', 'win'] | ['win', 'mixed', 'danger'];
  detail: string;
  goal: string;
}

export interface TrialDialsResult {
  feeds: ComputedFeed[];
  label: string;
  dayEquivalents: number;
  refDailyMl: number;
  dials: TrialDial[];
}

export function computeTrialDials(
  allFeeds: ComputedFeed[],
  daily: DailySummary[],
  scope: 'trial' | 'unfort',
  timeZone: string,
  volUnit: VolUnit
): TrialDialsResult {
  const { weightsByDate } = computeDailyWeightsAndRegression(daily);
  const fullDaysAll = daily.filter((d) => (weightsByDate.get(d.cycleDate) ?? 1) >= 0.9);
  const typicalFullDays = fullDaysAll.filter((d) => d.feedCount >= 6);
  const fullDays = typicalFullDays.length ? typicalFullDays : fullDaysAll;
  const refDailyMl = fullDays.length
    ? fullDays[fullDays.length - 1].totalFed
    : daily.length
      ? daily[daily.length - 1].totalFed
      : 760;

  const dayFullMlMap = new Map<string, number>();
  for (const d of daily) {
    const isFull =
      (weightsByDate.get(d.cycleDate) ?? 1) >= 0.9 && (!typicalFullDays.length || d.feedCount >= 6);
    dayFullMlMap.set(d.cycleDate, isFull || !fullDays.length ? d.totalFed : refDailyMl);
  }

  let feeds: ComputedFeed[] = [];
  let label = 'No feeds logged yet';
  if (allFeeds.length) {
    if (scope === 'unfort') {
      const unfort = allFeeds.filter((f) => f.fortificationKcal === 20);
      if (unfort.length) {
        feeds = unfort;
        label = 'All unfortified feeds';
      } else {
        feeds = allFeeds;
        label = 'All logged feeds (no unfortified feeds yet)';
      }
    } else {
      const anchored = allFeeds.filter((f) => f.cycleDate >= TRIAL_START_DATE);
      if (anchored.length) {
        feeds = anchored;
        label = 'Trial since Dec 12 • 8 AM feed';
      } else {
        const latestDate = allFeeds[allFeeds.length - 1].cycleDate;
        const minDate = addDaysToDateOnly(latestDate, -1);
        feeds = allFeeds.filter((f) => f.cycleDate >= minDate);
        label = 'Latest 2 days';
      }
    }
  }

  let dayEquivalents = 0;
  let sumDigestedShare = 0;
  let sumDigestedKcalShare = 0;
  let kcalDayEquivalents = 0;
  let sumEmesisShare = 0;
  let sumBottle = 0;
  let sumPO = 0;
  let episodes = 0;
  let nightBottle = 0;
  let nightPO = 0;
  let nightCount = 0;

  for (const f of feeds) {
    const eff = f.amountEffectiveBottle;
    const dayFullMl = dayFullMlMap.get(f.cycleDate) || refDailyMl || eff;
    const inv = dayFullMl > 0 ? 1 / dayFullMl : 0;

    dayEquivalents += eff * inv;
    sumDigestedShare += f.amountDigested * inv;
    if (f.digestedKcal !== null) {
      sumDigestedKcalShare += f.digestedKcal * inv;
      kcalDayEquivalents += eff * inv;
    }
    sumEmesisShare += f.emesis * inv;
    sumBottle += eff;
    sumPO += f.amountPO;
    if (f.emesis > 0) episodes += 1;

    const slot = mapFeedToCanonicalSlot(f, timeZone);
    if (OVERNIGHT_SLOTS.has(slot)) {
      nightBottle += eff;
      nightPO += f.amountPO;
      nightCount += 1;
    }
  }

  const pctDigested = dayEquivalents > 0 ? sumDigestedShare / dayEquivalents : null;
  const dailyDigestedMl = pctDigested !== null ? pctDigested * refDailyMl : null;
  const dailyDigestedKcal =
    kcalDayEquivalents > 0 ? (sumDigestedKcalShare / kcalDayEquivalents) * refDailyMl : null;
  const overallPctPO = sumBottle > 0 ? (sumPO / sumBottle) * 100 : null;
  const overnightPctPO = nightBottle > 0 ? (nightPO / nightBottle) * 100 : null;
  const emesisPct = dayEquivalents > 0 ? (sumEmesisShare / dayEquivalents) * 100 : null;
  const dailyEmesisMl = emesisPct !== null ? (emesisPct / 100) * refDailyMl : null;

  const digMax = Math.max(780, Math.ceil(refDailyMl / 20) * 20);
  const digKcalSuffix = dailyDigestedKcal !== null ? ` • ~${Math.round(dailyDigestedKcal)} kcal/d` : '';

  const dials: TrialDial[] = [
    {
      id: 'digested',
      title: 'Daily Digested Pace',
      value: dailyDigestedMl,
      displayValue: dailyDigestedMl !== null ? `${formatVol(dailyDigestedMl, volUnit)}/d` : '—',
      status:
        dailyDigestedMl === null
          ? 'waiting'
          : dailyDigestedMl >= 650
            ? 'win'
            : dailyDigestedMl >= 580
              ? 'mixed'
              : 'danger',
      min: 400,
      max: digMax,
      t1: 580,
      t2: 650,
      t1Label: formatVolNum(580, volUnit),
      t2Label: formatVolNum(650, volUnit),
      zones: ['danger', 'mixed', 'win'],
      detail:
        pctDigested !== null ? `${(pctDigested * 100).toFixed(1)}% target${digKcalSuffix}` : 'Waiting for feeds',
      goal: `Win ≥ ${formatVolNum(650, volUnit)} • Red < ${formatVol(580, volUnit)}`,
    },
    {
      id: 'overall-po',
      title: 'Overall %PO',
      value: overallPctPO,
      displayValue: overallPctPO !== null ? `${overallPctPO.toFixed(1)}%` : '—',
      status:
        overallPctPO === null
          ? 'waiting'
          : overallPctPO >= 85
            ? 'win'
            : overallPctPO >= 75
              ? 'mixed'
              : 'danger',
      min: 40,
      max: 100,
      t1: 75,
      t2: 85,
      t1Label: '75%',
      t2Label: '85%',
      zones: ['danger', 'mixed', 'win'],
      detail:
        sumBottle > 0
          ? `${formatVolNum(sumPO, volUnit)} / ${formatVol(sumBottle, volUnit)} • ${feeds.length} feed${feeds.length === 1 ? '' : 's'}`
          : 'Waiting for feeds',
      goal: 'Win ≥ 85% • Red < 75%',
    },
    {
      id: 'overnight-po',
      title: 'Overnight %PO',
      value: overnightPctPO,
      displayValue: overnightPctPO !== null ? `${overnightPctPO.toFixed(1)}%` : '—',
      status:
        overnightPctPO === null
          ? 'waiting'
          : overnightPctPO >= 80
            ? 'win'
            : overnightPctPO >= 65
              ? 'mixed'
              : 'danger',
      min: 35,
      max: 100,
      t1: 65,
      t2: 80,
      t1Label: '65%',
      t2Label: '80%',
      zones: ['danger', 'mixed', 'win'],
      detail:
        nightCount > 0
          ? `${formatVolNum(nightPO, volUnit)} / ${formatVol(nightBottle, volUnit)} • ${nightCount} night feed${nightCount === 1 ? '' : 's'}`
          : 'No overnight feeds yet (11p/2a/5a)',
      goal: 'Win ≥ 80% • Red < 65%',
    },
    {
      id: 'emesis-rate',
      title: 'Emesis Rate',
      value: emesisPct,
      displayValue: emesisPct !== null ? `${emesisPct.toFixed(1)}%` : '—',
      status:
        emesisPct === null ? 'waiting' : emesisPct < 5 ? 'win' : emesisPct < 8 ? 'mixed' : 'danger',
      min: 0,
      max: 15,
      t1: 5,
      t2: 8,
      t1Label: '5%',
      t2Label: '8%',
      zones: ['win', 'mixed', 'danger'],
      detail:
        dailyEmesisMl !== null
          ? `${episodes}/${feeds.length} feeds • ${formatVol(dailyEmesisMl, volUnit)}/d`
          : 'Waiting for feeds',
      goal: 'Win < 5% • Red ≥ 8%',
    },
  ];

  return { feeds, label, dayEquivalents, refDailyMl, dials };
}

export interface FortificationGroup {
  key: string;
  label: string;
  shortLabel: string;
  kcalPerOz: number | null;
  isUnfortified: boolean;
  isRecorded: boolean;
  sortOrder: number;
  count: number;
  episodes: number;
  dayEquivalents: number;
  refDailyMl: number;
  extraEmesisMl: number;
  extraEmesisStackMl: number;
  extraEmesisKcal: number | null;
  extraEmesisStackKcal: number | null;
  loggedDailyEmesisMl: number;
  loggedDailyEmesisStackMl: number;
  loggedDailyEmesisKcal: number | null;
  pctDigested: number;
  pctExtraEmesisStack: number;
  pctEmesisRaw: number;
  pctDiscarded: number;
  pctHeldDown: number | null;
  avgPctPO: number | null;
  normDailyDigestedMl: number;
  normDailyEmesisMl: number;
  normDailyDiscardedMl: number;
  normDailyOfferedKcal: number | null;
  normDailyDigestedKcal: number | null;
  normDailyDiscardedKcal: number | null;
}

export function computeFortificationGroups(
  allFeeds: ComputedFeed[],
  daily: DailySummary[],
  extraEmesis: ExtraEmesisConfig
): FortificationGroup[] {
  const { weightsByDate } = computeDailyWeightsAndRegression(daily);
  const fullDays = daily.filter((d) => (weightsByDate.get(d.cycleDate) ?? 1) >= 0.9);
  const refDailyMl = fullDays.length
    ? fullDays[fullDays.length - 1].totalFed
    : daily.length
      ? daily[daily.length - 1].totalFed
      : 0;

  const dayFullMlMap = new Map<string, number>();
  for (const d of daily) {
    const fullMl = (weightsByDate.get(d.cycleDate) ?? 1) >= 0.9 || !fullDays.length ? d.totalFed : refDailyMl;
    dayFullMlMap.set(d.cycleDate, fullMl);
  }

  const extraUnfort = sanitizeExtraEmesis(extraEmesis.unfort, 0);
  const extraFort = sanitizeExtraEmesis(extraEmesis.fort, 0);

  const map = new Map<
    string,
    {
      key: string;
      label: string;
      shortLabel: string;
      kcalPerOz: number | null;
      isUnfortified: boolean;
      isRecorded: boolean;
      sortOrder: number;
      feeds: ComputedFeed[];
    }
  >();

  for (const f of allFeeds) {
    const kcal = f.fortificationKcal;
    const info =
      kcal === null
        ? {
            key: 'unrecorded',
            label: 'Unrecorded',
            shortLabel: 'Unrecorded',
            kcalPerOz: null,
            isUnfortified: false,
            isRecorded: false,
            sortOrder: 99,
          }
        : kcal === 20
          ? {
              key: 'unfortified-20',
              label: 'Unfortified (20 kcal)',
              shortLabel: 'Unfortified',
              kcalPerOz: 20,
              isUnfortified: true,
              isRecorded: true,
              sortOrder: 20,
            }
          : {
              key: `kcal-${kcal}`,
              label: `${kcal} kcal/oz`,
              shortLabel: `${kcal} kcal`,
              kcalPerOz: kcal,
              isUnfortified: false,
              isRecorded: true,
              sortOrder: kcal,
            };

    const existing = map.get(info.key);
    if (existing) existing.feeds.push(f);
    else map.set(info.key, { ...info, feeds: [f] });
  }

  return Array.from(map.values())
    .map((g) => {
      const count = g.feeds.length;
      const episodes = g.feeds.filter((f) => f.emesis > 0).length;

      let dayEquivalents = 0;
      let sumDigestedShare = 0;
      let sumEmesisStackShare = 0;
      let sumEmesisRawShare = 0;
      let sumDiscardedShare = 0;
      let sumEnteredShare = 0;
      let sumHeldShare = 0;
      let sumPOShare = 0;
      let sumBottle = 0;

      for (const f of g.feeds) {
        const eff = f.amountEffectiveBottle;
        const dayFullMl = dayFullMlMap.get(f.cycleDate) || refDailyMl || eff;
        const emesisStack = Math.max(0, eff - f.amountDiscarded - f.amountDigested);
        const inv = dayFullMl > 0 ? 1 / dayFullMl : 0;

        sumBottle += eff;
        dayEquivalents += eff * inv;
        sumDigestedShare += f.amountDigested * inv;
        sumEmesisStackShare += emesisStack * inv;
        sumEmesisRawShare += f.emesis * inv;
        sumDiscardedShare += f.amountDiscarded * inv;
        sumEnteredShare += f.amountEntered * inv;
        sumHeldShare += Math.max(0, f.amountEntered - f.emesis) * inv;
        sumPOShare += f.amountPO * inv;
      }

      const avgOffered = sumBottle / count;
      const loggedPctDigested = dayEquivalents > 0 ? sumDigestedShare / dayEquivalents : 0;
      const loggedPctEmesisRaw = dayEquivalents > 0 ? sumEmesisRawShare / dayEquivalents : 0;
      const pctDiscarded = dayEquivalents > 0 ? sumDiscardedShare / dayEquivalents : 0;
      const loggedPctHeldDown = sumEnteredShare > 0 ? sumHeldShare / sumEnteredShare : null;
      const avgPctPO = dayEquivalents > 0 ? sumPOShare / dayEquivalents : null;

      const normDailyMl = refDailyMl > 0 ? refDailyMl : avgOffered;
      const loggedDailyDigestedMl = loggedPctDigested * normDailyMl;
      const loggedDailyEmesisMl = loggedPctEmesisRaw * normDailyMl;
      const loggedDailyEmesisStackMl =
        dayEquivalents > 0 ? (sumEmesisStackShare / dayEquivalents) * normDailyMl : 0;
      const normDailyDiscardedMl = pctDiscarded * normDailyMl;

      const extraEmesisMl = g.isUnfortified ? extraUnfort : g.isRecorded ? extraFort : 0;
      const extraEmesisStackMl = Math.min(extraEmesisMl, loggedDailyDigestedMl);
      const normDailyDigestedMl = Math.max(0, loggedDailyDigestedMl - extraEmesisStackMl);
      const normDailyEmesisMl = loggedDailyEmesisMl + extraEmesisMl;

      const pctDigested = normDailyMl > 0 ? normDailyDigestedMl / normDailyMl : 0;
      const pctExtraEmesisStack = normDailyMl > 0 ? extraEmesisStackMl / normDailyMl : 0;
      const pctEmesisRaw = normDailyMl > 0 ? normDailyEmesisMl / normDailyMl : 0;
      const enteredMl = Math.max(0, normDailyMl - normDailyDiscardedMl);
      const pctHeldDown =
        enteredMl > 0 ? Math.max(0, enteredMl - normDailyEmesisMl) / enteredMl : loggedPctHeldDown;

      const kcalFactor = g.kcalPerOz !== null ? g.kcalPerOz / VOLUMETRIC_ML_PER_OZ : null;

      return {
        key: g.key,
        label: g.label,
        shortLabel: g.shortLabel,
        kcalPerOz: g.kcalPerOz,
        isUnfortified: g.isUnfortified,
        isRecorded: g.isRecorded,
        sortOrder: g.sortOrder,
        count,
        episodes,
        dayEquivalents,
        refDailyMl: normDailyMl,
        extraEmesisMl,
        extraEmesisStackMl,
        extraEmesisKcal: kcalFactor !== null ? extraEmesisMl * kcalFactor : null,
        extraEmesisStackKcal: kcalFactor !== null ? extraEmesisStackMl * kcalFactor : null,
        loggedDailyEmesisMl,
        loggedDailyEmesisStackMl,
        loggedDailyEmesisKcal: kcalFactor !== null ? loggedDailyEmesisMl * kcalFactor : null,
        pctDigested,
        pctExtraEmesisStack,
        pctEmesisRaw,
        pctDiscarded,
        pctHeldDown,
        avgPctPO,
        normDailyDigestedMl,
        normDailyEmesisMl,
        normDailyDiscardedMl,
        normDailyOfferedKcal: kcalFactor !== null ? normDailyMl * kcalFactor : null,
        normDailyDigestedKcal: kcalFactor !== null ? normDailyDigestedMl * kcalFactor : null,
        normDailyDiscardedKcal: kcalFactor !== null ? normDailyDiscardedMl * kcalFactor : null,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || b.count - a.count);
}

export interface EmesisSlotStat {
  slot: string;
  shortLabel: string;
  totalMl: number;
  avgMl: number;
  feedCount: number;
  episodeCount: number;
  labelText: string;
  episodeDetails: string[];
}

export function computeEmesisBySlot(
  days: DailySummary[],
  timeZone: string,
  volUnit: VolUnit
): EmesisSlotStat[] {
  const bySlot = new Map<string, { totalMl: number; feedCount: number; episodeCount: number; details: string[] }>();

  for (const d of days) {
    const dayBySlot = new Map<string, number>();
    for (const f of d.feeds) {
      const slot = mapFeedToCanonicalSlot(f, timeZone);
      const entry = bySlot.get(slot) ?? { totalMl: 0, feedCount: 0, episodeCount: 0, details: [] };
      entry.feedCount += 1;
      entry.totalMl += f.emesis;
      if (f.emesis > 0) entry.episodeCount += 1;
      bySlot.set(slot, entry);
      dayBySlot.set(slot, (dayBySlot.get(slot) ?? 0) + f.emesis);
    }
    for (const [slot, emMl] of dayBySlot.entries()) {
      if (emMl > 0) {
        bySlot.get(slot)!.details.push(`${d.cycleDate.slice(5)}: ${formatVol(emMl, volUnit)}`);
      }
    }
  }

  const orderedSlots = CANONICAL_SLOTS.filter((s) => bySlot.has(s));
  return orderedSlots.map((slot) => {
    const st = bySlot.get(slot)!;
    return {
      slot,
      shortLabel: slot.replace(/^\d+\s*\((.*)\)$/, '$1'),
      totalMl: Math.round(st.totalMl),
      avgMl: st.feedCount > 0 ? st.totalMl / st.feedCount : 0,
      feedCount: st.feedCount,
      episodeCount: st.episodeCount,
      labelText: st.feedCount > 0 ? `${st.episodeCount}/${st.feedCount}` : '',
      episodeDetails: st.details,
    };
  });
}

export interface BreakdownItem {
  label: string;
  count: number;
  avgPctPO: number;
  avgEmesis: number;
  episodes: number;
  pctHeldDown: number | null;
  avgPOml: number;
}

export function computeBreakdownGroups(days: DailySummary[]): {
  items: BreakdownItem[];
  unrecordedCount: number;
  totalFeeds: number;
} {
  const feeds = days.flatMap((d) => d.feeds);
  const groups = new Map<string, ComputedFeed[]>();
  let unrecordedCount = 0;

  for (const f of feeds) {
    const parts = [f.bottleType, f.nippleType].filter(Boolean);
    if (!parts.length) {
      unrecordedCount += 1;
      continue;
    }
    const key = parts.join(' • ');
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  }

  const items = Array.from(groups.entries())
    .map(([label, list]) => {
      const count = list.length;
      const sumEntered = list.reduce((s, f) => s + f.amountEntered, 0);
      const sumPO = list.reduce((s, f) => s + f.amountPO, 0);
      const sumEmesis = list.reduce((s, f) => s + f.emesis, 0);
      const episodes = list.filter((f) => f.emesis > 0).length;
      const validPct = list.filter((f) => f.pctPO !== null);
      const avgPctPO = validPct.length
        ? validPct.reduce((s, f) => s + (f.pctPO ?? 0), 0) / validPct.length
        : 0;
      const pctHeldDown = sumEntered > 0 ? Math.max(0, sumEntered - sumEmesis) / sumEntered : null;
      return {
        label,
        count,
        avgPctPO,
        avgEmesis: sumEmesis / count,
        episodes,
        pctHeldDown,
        avgPOml: sumPO / count,
      };
    })
    .sort((a, b) => b.avgPctPO - a.avgPctPO);

  return { items, unrecordedCount, totalFeeds: feeds.length };
}
