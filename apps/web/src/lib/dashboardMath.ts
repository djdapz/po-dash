import {
  CARRYOVER_WINDOW_MS,
  computeCycleDate,
  computeIntakeGuideline,
  DAY_START_HOUR,
  type ChildProfile,
  type ComputedFeed,
  type DailySummary,
  type IntakeGuideline,
} from '@po/shared';

const DAYTIME_END_CYCLE_MIN = 16 * 60; // 11:00 PM (960 min)
const LATE_NIGHT_WINDOW_START_MIN = 15.5 * 60; // 10:30 PM (930 min)
const LATE_NIGHT_PACE_END_MIN = 18 * 60; // 1:00 AM (1080 min)
const LATE_NIGHT_WINDOW_END_MIN = 19 * 60; // 2:00 AM (1140 min)
const EARLY_AM_PACE_START_MIN = 20.5 * 60; // 3:30 AM (1230 min)
const EARLY_AM_PACE_END_MIN = 23 * 60; // 6:00 AM (1380 min)
const NIGHT_FEED_SHARE = 0.125;
const CARRYOVER_SOON_MS = 30 * 60 * 1000;
const CARRYOVER_STALE_EXPIRED_MS = 12 * 60 * 60 * 1000;
const DOUBLE_SUBMIT_WINDOW_MS = 5 * 60 * 1000;

export function getCycleMinutes(isoOrDate: string | Date, timeZone: string, dayStartHour = DAY_START_HOUR): number {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(d);
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value);
    if (p.type === 'minute') minute = Number(p.value);
  }
  if (hour === 24) hour = 0;
  const totalMin = hour * 60 + minute;
  return (totalMin - dayStartHour * 60 + 24 * 60) % (24 * 60);
}

export function addDaysToDateOnly(dateOnly: string, delta: number): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function computeWeightedCycleFraction(elapsedMinutes: number, overnightFeeds: 0 | 1 | 2): number {
  const m = Math.max(0, Math.min(24 * 60, elapsedMinutes));
  const nightShare = overnightFeeds * NIGHT_FEED_SHARE;
  const daytimeShare = 1 - nightShare;

  if (overnightFeeds === 2) {
    if (m <= DAYTIME_END_CYCLE_MIN) return (m / DAYTIME_END_CYCLE_MIN) * daytimeShare;
    if (m <= LATE_NIGHT_PACE_END_MIN) {
      const t = (m - DAYTIME_END_CYCLE_MIN) / (LATE_NIGHT_PACE_END_MIN - DAYTIME_END_CYCLE_MIN);
      return daytimeShare + t * NIGHT_FEED_SHARE;
    }
    if (m <= EARLY_AM_PACE_START_MIN) return daytimeShare + NIGHT_FEED_SHARE;
    if (m <= EARLY_AM_PACE_END_MIN) {
      const t = (m - EARLY_AM_PACE_START_MIN) / (EARLY_AM_PACE_END_MIN - EARLY_AM_PACE_START_MIN);
      return daytimeShare + NIGHT_FEED_SHARE + t * NIGHT_FEED_SHARE;
    }
    return 1;
  }

  if (overnightFeeds === 1) {
    if (m <= DAYTIME_END_CYCLE_MIN) return (m / DAYTIME_END_CYCLE_MIN) * daytimeShare;
    if (m <= EARLY_AM_PACE_END_MIN) {
      const t = (m - DAYTIME_END_CYCLE_MIN) / (EARLY_AM_PACE_END_MIN - DAYTIME_END_CYCLE_MIN);
      return daytimeShare + t * nightShare;
    }
    return 1;
  }

  return m <= DAYTIME_END_CYCLE_MIN ? m / DAYTIME_END_CYCLE_MIN : 1;
}

export interface OvernightSlotStatus {
  id: string;
  label: string;
  done: boolean;
  missed: boolean;
  digestedMl: number;
  timeIso: string | null;
}

export interface OvernightPlanStatus {
  slots: OvernightSlotStatus[];
  remainingSlots: OvernightSlotStatus[];
  doneCount: number;
  remainingCount: number;
  summaryLabel: string;
}

export function computeOvernightPlanStatus(
  activeFeeds: ComputedFeed[],
  elapsedMinutes: number,
  overnightFeeds: 0 | 1 | 2,
  isActiveCycle: boolean,
  timeZone: string,
  dayStartHour = DAY_START_HOUR
): OvernightPlanStatus {
  const build = (id: string, label: string, matching: ComputedFeed[], endMin: number): OvernightSlotStatus => {
    const done = matching.length > 0;
    return {
      id,
      label,
      done,
      missed: !done && (!isActiveCycle || elapsedMinutes >= endMin),
      digestedMl: matching.reduce((s, f) => s + f.amountDigested, 0),
      timeIso: matching[0]?.startedAt ?? null,
    };
  };

  let slots: OvernightSlotStatus[] = [];
  let summaryLabel = 'Daytime only';

  if (overnightFeeds === 2) {
    const lateNight = activeFeeds.filter((f) => {
      const cm = getCycleMinutes(f.startedAt, timeZone, dayStartHour);
      return cm >= LATE_NIGHT_WINDOW_START_MIN && cm < LATE_NIGHT_WINDOW_END_MIN;
    });
    const earlyAm = activeFeeds.filter(
      (f) => getCycleMinutes(f.startedAt, timeZone, dayStartHour) >= LATE_NIGHT_WINDOW_END_MIN
    );
    slots = [
      build('late_night', '11/12 AM', lateNight, LATE_NIGHT_WINDOW_END_MIN),
      build('early_am', '~4 AM', earlyAm, EARLY_AM_PACE_END_MIN),
    ];
    summaryLabel = '11/12 AM + ~4 AM';
  } else if (overnightFeeds === 1) {
    const overnight = activeFeeds.filter(
      (f) => getCycleMinutes(f.startedAt, timeZone, dayStartHour) >= LATE_NIGHT_WINDOW_START_MIN
    );
    slots = [build('overnight', '1 overnight', overnight, EARLY_AM_PACE_END_MIN)];
    summaryLabel = '1 overnight feed';
  }

  const remainingSlots = isActiveCycle ? slots.filter((s) => !s.done && !s.missed) : [];
  return {
    slots,
    remainingSlots,
    doneCount: slots.filter((s) => s.done).length,
    remainingCount: remainingSlots.length,
    summaryLabel,
  };
}

export interface TodayPace {
  cycleDate: string;
  isCurrentCycle: boolean;
  isFreshCycleEmpty: boolean;
  activeFeeds: ComputedFeed[];
  digestedMl: number;
  digestedKcal: number;
  hasKcal: boolean;
  currentKcalPerOz: number | null;
  kcalPerMl: number | null;
  blendedKcalPerOz: number | null;
  distinctKcalLevels: number[];
  isMixedFortification: boolean;
  densityLabel: string | null;
  guideline: IntakeGuideline;
  targetMlMin: number;
  targetMlMax: number;
  isFortAdjustedTarget: boolean;
  elapsedMinutes: number;
  remainingMs: number;
  weightedFraction: number;
  daytimeTargetMl: number;
  perNightFeedMl: number;
  nightPct: number;
  daytimePctLabel: string;
  paceTargetMl: number;
  deltaMl: number;
  paceTargetKcal: number;
  deltaKcal: number;
  luriePaceMl: number;
  yesterdaySameTimeMl: number | null;
  yesterdaySameTimeKcal: number | null;
  neededMl: number;
  mlToMax: number;
  neededKcal: number;
  kcalToMax: number;
  mlPerHourForVolMin: number;
  mlPerRemainingNightFeed: number;
  statusLabel: string;
  statusClass: 'good' | 'mid' | 'warn';
  overnight: OvernightPlanStatus;
}

export function resolveLatestFortificationKcal(
  daily: DailySummary[],
  child?: Pick<ChildProfile, 'defaultFortificationKcal'> | null
): number | null {
  for (let i = daily.length - 1; i >= 0; i--) {
    const feeds = daily[i].feeds;
    for (let j = feeds.length - 1; j >= 0; j--) {
      if (feeds[j].fortificationKcal !== null) {
        return feeds[j].fortificationKcal;
      }
    }
  }
  return child?.defaultFortificationKcal ?? null;
}

export function computeTodayPace(
  daily: DailySummary[],
  child: ChildProfile,
  weightGrams: number,
  now = new Date()
): TodayPace {
  const currentCycleDate = computeCycleDate(now, child.timezone, child.dayStartHour);
  const elapsedMinutes = getCycleMinutes(now, child.timezone, child.dayStartHour);
  const remainingMinutes = Math.max(0, 24 * 60 - elapsedMinutes);
  const remainingMs = remainingMinutes * 60_000;
  const remainingHours = remainingMinutes / 60;

  const activeDay = daily.find((d) => d.cycleDate === currentCycleDate) ?? null;
  const activeFeeds = activeDay ? activeDay.feeds : [];
  const digestedMl = activeDay ? activeDay.totalDigested : 0;
  const digestedKcal = activeDay?.totalDigestedKcal ?? 0;

  const guideline = computeIntakeGuideline(weightGrams, child.dob, currentCycleDate);
  const weightedFraction = computeWeightedCycleFraction(elapsedMinutes, child.overnightFeedsPlanned);
  const nightShare = child.overnightFeedsPlanned * NIGHT_FEED_SHARE;
  const daytimeShare = 1 - nightShare;
  const nightPct = Math.round(nightShare * 100);
  const daytimePctLabel = child.overnightFeedsPlanned === 1 ? '87.5%' : `${100 - nightPct}%`;

  // Latest recorded fortification density across active day (fallback to prior days, then profile default)
  let refKcal: number | null = null;
  for (let i = activeFeeds.length - 1; i >= 0; i--) {
    if (activeFeeds[i].fortificationKcal !== null) {
      refKcal = activeFeeds[i].fortificationKcal;
      break;
    }
  }
  if (refKcal === null) {
    refKcal = resolveLatestFortificationKcal(daily, child);
  }

  // Blended density across today's digested feeds (detects mixed 20/22/24 days)
  const knownDigestFeeds = activeFeeds.filter(
    (f) => f.fortificationKcal !== null && f.amountDigested > 0
  );
  const distinctKcalLevels = Array.from(
    new Set(knownDigestFeeds.map((f) => f.fortificationKcal as number))
  ).sort((a, b) => a - b);
  const knownDigestedMl = knownDigestFeeds.reduce((s, f) => s + f.amountDigested, 0);
  const knownDigestedKcal = knownDigestFeeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0);
  const blendedKcalPerOz =
    knownDigestedMl > 0 ? (knownDigestedKcal / knownDigestedMl) * 29.5735 : refKcal;
  const isMixedFortification = distinctKcalLevels.length > 1;
  const densityLabel =
    isMixedFortification && blendedKcalPerOz !== null
      ? `${blendedKcalPerOz.toFixed(1)} kcal/oz avg (${distinctKcalLevels.join(' & ')})`
      : distinctKcalLevels.length === 1
        ? `${distinctKcalLevels[0]} kcal/oz`
        : refKcal !== null
          ? `${refKcal} kcal/oz`
          : null;

  const hasKcal = refKcal !== null;
  const kcalPerMl = refKcal !== null ? refKcal / 29.5735 : null;
  const allActiveHaveKcal = activeFeeds.every(
    (f) => f.fortificationKcal !== null || f.amountDigested <= 0
  );

  // Fortification-adjusted volume target: exact mL required to reach AAP calorie range,
  // blending what was already digested today + assuming remaining feeds use the last feed's strength.
  const isFortAdjustedTarget = kcalPerMl !== null;
  const targetMlMin =
    kcalPerMl !== null
      ? allActiveHaveKcal
        ? Math.max(0, Math.round(digestedMl + (guideline.kcalMin - digestedKcal) / kcalPerMl))
        : Math.round(guideline.kcalMin / kcalPerMl)
      : guideline.mlMin;
  const targetMlMax =
    kcalPerMl !== null
      ? allActiveHaveKcal
        ? Math.max(
            targetMlMin,
            Math.round(digestedMl + (guideline.kcalMax - digestedKcal) / kcalPerMl)
          )
        : Math.round(guideline.kcalMax / kcalPerMl)
      : guideline.mlMax;

  const daytimeTargetMl = targetMlMin * daytimeShare;
  const perNightFeedMl =
    child.overnightFeedsPlanned > 0 ? (targetMlMin * nightShare) / child.overnightFeedsPlanned : 0;

  const paceTargetMl = targetMlMin * weightedFraction;
  const deltaMl = digestedMl - paceTargetMl;
  const paceTargetKcal = guideline.kcalMin * weightedFraction;
  const deltaKcal = digestedKcal - paceTargetKcal;
  const luriePaceMl = child.nicuDailyGoalMl * weightedFraction;

  const yesterdayDate = addDaysToDateOnly(currentCycleDate, -1);
  const yesterdayDay = daily.find((d) => d.cycleDate === yesterdayDate) ?? null;
  const yesterdaySameTimeFeeds = yesterdayDay
    ? yesterdayDay.feeds.filter(
        (f) => getCycleMinutes(f.startedAt, child.timezone, child.dayStartHour) <= elapsedMinutes
      )
    : null;
  const yesterdaySameTimeMl = yesterdaySameTimeFeeds
    ? yesterdaySameTimeFeeds.reduce((s, f) => s + f.amountDigested, 0)
    : null;
  const yesterdaySameTimeKcal =
    yesterdaySameTimeFeeds && yesterdayDay?.hasKcal
      ? yesterdaySameTimeFeeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0)
      : null;

  const neededKcal = hasKcal && allActiveHaveKcal
    ? Math.max(0, guideline.kcalMin - digestedKcal)
    : kcalPerMl !== null
      ? Math.max(0, targetMlMin - digestedMl) * kcalPerMl
      : 0;
  const kcalToMax = hasKcal && allActiveHaveKcal
    ? Math.max(0, guideline.kcalMax - digestedKcal)
    : 0;

  const neededMl =
    kcalPerMl !== null && allActiveHaveKcal
      ? neededKcal / kcalPerMl
      : Math.max(0, targetMlMin - digestedMl);
  const mlToMax = Math.max(0, targetMlMax - digestedMl);

  const overnight = computeOvernightPlanStatus(
    activeFeeds,
    elapsedMinutes,
    child.overnightFeedsPlanned,
    true,
    child.timezone,
    child.dayStartHour
  );
  const mlPerHourForVolMin = remainingHours > 0 && neededMl > 0 ? neededMl / remainingHours : 0;
  const mlPerRemainingNightFeed =
    overnight.remainingCount > 0 && neededMl > 0 ? neededMl / overnight.remainingCount : 0;

  let statusLabel: string;
  let statusClass: TodayPace['statusClass'];
  if (neededMl <= 0.5) {
    statusClass = 'good';
    statusLabel = digestedMl > targetMlMax ? '✓ Above Daily Goal' : '✓ Daily Goal Hit';
  } else if (deltaMl >= -targetMlMin * 0.04) {
    statusClass = 'good';
    statusLabel = 'On Track · Daily Goal';
  } else if (deltaMl >= -targetMlMin * 0.15) {
    statusClass = 'mid';
    statusLabel = 'Close · Daily Goal';
  } else {
    statusClass = 'warn';
    statusLabel = 'Behind · Daily Goal';
  }

  return {
    cycleDate: currentCycleDate,
    isCurrentCycle: Boolean(activeDay),
    isFreshCycleEmpty: !activeDay,
    activeFeeds,
    digestedMl,
    digestedKcal,
    hasKcal,
    currentKcalPerOz: refKcal,
    kcalPerMl,
    blendedKcalPerOz,
    distinctKcalLevels,
    isMixedFortification,
    densityLabel,
    guideline,
    targetMlMin,
    targetMlMax,
    isFortAdjustedTarget,
    elapsedMinutes,
    remainingMs,
    weightedFraction,
    daytimeTargetMl,
    perNightFeedMl,
    nightPct,
    daytimePctLabel,
    paceTargetMl,
    deltaMl,
    paceTargetKcal,
    deltaKcal,
    luriePaceMl,
    yesterdaySameTimeMl,
    yesterdaySameTimeKcal,
    neededMl,
    mlToMax,
    neededKcal,
    kcalToMax,
    mlPerHourForVolMin,
    mlPerRemainingNightFeed,
    statusLabel,
    statusClass,
    overnight,
  };
}

export interface RollingStats {
  count: number;
  avgDigestedMl: number;
  avgDigestedKcal: number | null;
  avgFeedsPerDay: number;
  avgEmesisMl: number;
  pctHeldDown: number | null;
}

export function computeRollingStats(daily: DailySummary[], windowDays: number): RollingStats | null {
  if (!daily.length) return null;
  const completed = daily.length > 1 ? (() => {
    const prior = daily.slice(0, -1);
    const avgPriorFed = prior.reduce((s, d) => s + d.totalFed, 0) / prior.length;
    const latest = daily[daily.length - 1];
    const isPartial = avgPriorFed > 0 && latest.totalFed / avgPriorFed < 0.9;
    return isPartial ? prior : daily;
  })() : daily;

  const slice = completed.slice(-windowDays);
  if (!slice.length) return null;

  const sumDigested = slice.reduce((s, d) => s + d.totalDigested, 0);
  const sumEntered = slice.reduce((s, d) => s + d.totalEntered, 0);
  const sumEmesis = slice.reduce((s, d) => s + d.emesis, 0);
  const sumFeeds = slice.reduce((s, d) => s + d.feedCount, 0);
  const kcalDays = slice.filter((d) => d.totalDigestedKcal !== null);
  const sumKcal = kcalDays.reduce((s, d) => s + (d.totalDigestedKcal ?? 0), 0);

  return {
    count: slice.length,
    avgDigestedMl: sumDigested / slice.length,
    avgDigestedKcal: kcalDays.length ? sumKcal / kcalDays.length : null,
    avgFeedsPerDay: sumFeeds / slice.length,
    avgEmesisMl: sumEmesis / slice.length,
    pctHeldDown: sumEntered > 0 ? Math.max(0, sumEntered - sumEmesis) / sumEntered : null,
  };
}

export interface CarryOverExpiry {
  latestFeed: ComputedFeed;
  originFeed: ComputedFeed;
  isChained: boolean;
  amountMl: number;
  originStartTime: Date;
  expiresAt: Date;
  isApprox: boolean;
  remainingMs: number;
  expiredAgoMs: number;
  progressPct: number;
  isExpired: boolean;
  isStale: boolean;
  status: 'fresh' | 'soon' | 'expired';
}

export function computeCarryOverExpiry(feeds: ComputedFeed[], now = new Date()): CarryOverExpiry | null {
  if (!feeds.length) return null;
  const latestIdx = feeds.length - 1;
  const latestFeed = feeds[latestIdx];
  if (!(latestFeed.amountCarriedOver > 0)) return null;

  let originIdx = latestIdx;
  while (originIdx > 0 && feeds[originIdx].carriedInAmount > 0) {
    originIdx -= 1;
  }
  const originFeed = feeds[originIdx];
  const originStartTime = new Date(originFeed.startedAt);
  if (Number.isNaN(originStartTime.getTime())) return null;

  const expiresAt = new Date(originStartTime.getTime() + CARRYOVER_WINDOW_MS);
  const remainingMs = expiresAt.getTime() - now.getTime();
  const elapsedMs = Math.max(0, now.getTime() - originStartTime.getTime());
  const progressPct = Math.max(0, Math.min(100, (elapsedMs / CARRYOVER_WINDOW_MS) * 100));
  const isExpired = remainingMs <= 0;
  const expiredAgoMs = isExpired ? Math.abs(remainingMs) : 0;
  const isStale = isExpired && expiredAgoMs > CARRYOVER_STALE_EXPIRED_MS;
  const status = isExpired ? 'expired' : remainingMs <= CARRYOVER_SOON_MS ? 'soon' : 'fresh';

  return {
    latestFeed,
    originFeed,
    isChained: originIdx !== latestIdx,
    amountMl: latestFeed.amountCarriedOver,
    originStartTime,
    expiresAt,
    isApprox: originFeed.startedAtInferred,
    remainingMs,
    expiredAgoMs,
    progressPct,
    isExpired,
    isStale,
    status,
  };
}

export interface FeedChainMeta {
  isSameDayChild: boolean;
  carriedInFromPriorDay: boolean;
  carriedInAmount: number;
  chainDepth: number;
  visualDepth: number;
  isChainEnd: boolean;
  chainDigested: number;
}

export function buildDayFeedChainMeta(feeds: ComputedFeed[]): FeedChainMeta[] {
  let chainDigested = 0;
  let chainCount = 0;
  let chainDepth = 0;

  return feeds.map((f, idx) => {
    const prev = idx > 0 ? feeds[idx - 1] : null;
    const next = idx < feeds.length - 1 ? feeds[idx + 1] : null;
    const isSameDayChild = Boolean(prev && f.carriedInAmount > 0 && !f.carriedInFromPriorDay);
    const carriedInFromPriorDay = !isSameDayChild && f.carriedInFromPriorDay && f.carriedInAmount > 0;
    const carriedInAmount = isSameDayChild || carriedInFromPriorDay ? f.carriedInAmount : 0;
    const hasSameDayNext = Boolean(
      f.amountCarriedOver > 0 && next && next.carriedInAmount > 0 && !next.carriedInFromPriorDay
    );

    if (isSameDayChild) {
      chainDigested += f.amountDigested;
      chainCount += 1;
      chainDepth += 1;
    } else {
      chainDigested = f.amountDigested;
      chainCount = 1;
      chainDepth = 0;
    }

    return {
      isSameDayChild,
      carriedInFromPriorDay,
      carriedInAmount,
      chainDepth,
      visualDepth: Math.min(chainDepth, 3),
      isChainEnd: isSameDayChild && !hasSameDayNext && chainCount >= 2,
      chainDigested,
    };
  });
}

export interface QuietWarning {
  key: string;
  kind: 'missing-day' | 'possible-duplicate';
  title: string;
  detail: string;
}

export function computeQuietWarnings(feeds: ComputedFeed[], daily: DailySummary[]): QuietWarning[] {
  const warnings: QuietWarning[] = [];

  // Missing full days strictly between earliest and latest recorded dates
  if (daily.length >= 2) {
    const present = new Set(daily.map((d) => d.cycleDate));
    let cursor = addDaysToDateOnly(daily[0].cycleDate, 1);
    const end = daily[daily.length - 1].cycleDate;
    while (cursor < end) {
      if (!present.has(cursor)) {
        warnings.push({
          key: `missing-day:${cursor}`,
          kind: 'missing-day',
          title: `No feeds logged on ${cursor}`,
          detail: 'Possible missing day in the feeding log.',
        });
      }
      cursor = addDaysToDateOnly(cursor, 1);
    }
  }

  // Accidental identical double-submits within 5 minutes
  const byLogged = [...feeds].sort((a, b) => Date.parse(a.loggedAt) - Date.parse(b.loggedAt));
  for (let i = 1; i < byLogged.length; i++) {
    const a = byLogged[i - 1];
    const b = byLogged[i];
    const gapMs = Date.parse(b.loggedAt) - Date.parse(a.loggedAt);
    if (gapMs > DOUBLE_SUBMIT_WINDOW_MS) continue;
    const sameCore =
      a.bottleMl === b.bottleMl &&
      a.notFinishedMl === b.notFinishedMl &&
      a.leftoverAction === b.leftoverAction &&
      a.emesisMl === b.emesisMl &&
      a.fortificationKcal === b.fortificationKcal &&
      (a.note ?? '') === (b.note ?? '') &&
      a.additions.join('|') === b.additions.join('|');
    if (sameCore) {
      warnings.push({
        key: `possible-duplicate:${b.id}`,
        kind: 'possible-duplicate',
        title: `Possible duplicate feed (${b.bottleMl} mL on ${b.cycleDate})`,
        detail: 'Submitted within 5 minutes with identical amounts and notes.',
      });
    }
  }

  return warnings;
}

export function getChartPalette(isDark: boolean) {
  if (isDark) {
    return {
      text: '#e8ebef',
      muted: '#9ba4ae',
      grid: 'rgba(255, 255, 255, 0.08)',
      digested: '#6db2d1',
      tubed: '#4c8fb0',
      emesis: '#89a34c',
      heldLine: '#e6b44c',
      bandFill: 'rgba(86, 190, 140, 0.14)',
      bandStroke: 'rgba(86, 190, 140, 0.55)',
      bandText: '#56be8c',
    };
  }
  return {
    text: '#16191d',
    muted: '#56606b',
    grid: 'rgba(22, 25, 29, 0.08)',
    digested: '#1e5c78',
    tubed: '#4f92ad',
    emesis: '#6d8a34',
    heldLine: '#c68716',
    bandFill: 'rgba(34, 122, 82, 0.10)',
    bandStroke: 'rgba(34, 122, 82, 0.45)',
    bandText: '#227a52',
  };
}
