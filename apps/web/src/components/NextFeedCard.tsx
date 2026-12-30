import { useEffect, useMemo, useState } from 'react';
import '../styles/hero-charts.css';
import {
  computeNextFeedRecommendation,
  formatHourLabel,
  getLocalTimeParts,
  type ChildProfile,
  type ComputedDailySchedule,
  type ComputedFeed,
  type DailySummary,
  type IntakeGuideline,
} from '@po/shared';
import { getNowMs } from '../lib/clock';
import { computeTodayPace, type CarryOverExpiry } from '../lib/dashboardMath';
import {
  formatClockTime,
  formatDurationMs,
  formatVol,
  logOzToMl,
  roundClean,
  type VolUnit,
} from '../lib/format';

interface LogPrefill {
  bottleMl?: number | null;
  attachCarryOver?: boolean;
  addedFreshMl?: number | null;
}

interface NextFeedCardProps {
  child: ChildProfile;
  latestWeightGrams: number;
  feeds: ComputedFeed[];
  daily: DailySummary[];
  guideline: IntakeGuideline;
  schedule?: ComputedDailySchedule | null;
  carryOverExpiry?: CarryOverExpiry | null;
  volUnit: VolUnit;
  onStartFeed: (prefill: LogPrefill) => void;
}

export function NextFeedCard({
  child,
  latestWeightGrams,
  feeds,
  daily,
  guideline,
  schedule = null,
  carryOverExpiry = null,
  volUnit,
  onStartFeed,
}: NextFeedCardProps) {
  const [nowMs, setNowMs] = useState(() => getNowMs());
  const [customBottleMl, setCustomBottleMl] = useState<number | null>(null);
  const [earlyMode, setEarlyMode] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(getNowMs()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const rec = useMemo(
    () =>
      computeNextFeedRecommendation({
        child,
        feeds,
        daily,
        guideline,
        now: new Date(nowMs),
      }),
    [child, feeds, daily, guideline, nowMs]
  );

  const todayPace = useMemo(
    () => computeTodayPace(daily, child, latestWeightGrams, new Date(nowMs)),
    [daily, child, latestWeightGrams, nowMs]
  );

  // Sync On-schedule time, slot title & suggested bottle to unified schedule engine so cards NEVER contradict!
  const syncedTargetIso = schedule?.nextFeedTargetIso ?? rec.targetTimeIso;
  const syncedRecommendedMl = schedule?.nextFeedTargetMl ?? rec.recommendedMl;
  const syncedMinutesUntil = Math.round((Date.parse(syncedTargetIso) - nowMs) / 60_000);
  const syncedIsDueNow = syncedMinutesUntil <= 5;
  const syncedTargetHour = getLocalTimeParts(new Date(syncedTargetIso), child.timezone).hour;
  const syncedOfferExtraOzMl =
    rec.usuallyFinishesBottle && syncedRecommendedMl > 0
      ? Math.min(240, syncedRecommendedMl + 30)
      : null;

  const syncedSlotTitle = useMemo(() => {
    if (!schedule) return rec.slotTitle;
    const nextProjFeed = schedule.timeline.find((r) => r.status === 'proj' && r.kind === 'eat');
    if (schedule.phase === 'night_sleep') {
      if (nextProjFeed && nextProjFeed.isNightFeed) {
        return `${nextProjFeed.title} (${formatClockTime(nextProjFeed.startIso, child.timezone)})`;
      }
      return `Morning Feed (${formatClockTime(schedule.nextFeedTargetIso, child.timezone)})`;
    }
    const daytimeFeeds = schedule.timeline.filter(
      (r) => r.kind === 'eat' && !r.isNightFeed && r.title !== 'Continuation'
    );
    const totalDaytime = Math.max(1, daytimeFeeds.length);
    const nextIdx = daytimeFeeds.findIndex((r) => r.status === 'proj');
    if (nextIdx >= 0) {
      const num = nextIdx + 1;
      return num === totalDaytime
        ? `Feed ${num} of ${totalDaytime} (Bedtime)`
        : `Feed ${num} of ${totalDaytime}`;
    }
    return rec.slotTitle;
  }, [schedule, rec.slotTitle, child.timezone]);

  // Reset manual tweak whenever the underlying recommendation changes
  useEffect(() => {
    setCustomBottleMl(null);
  }, [syncedRecommendedMl, rec.earlyFeed?.recommendedNowMl, rec.lastFeedStartIso, earlyMode]);

  // Reset earlyMode when no longer early or a new feed was logged
  useEffect(() => {
    if (!rec.earlyFeed) setEarlyMode(false);
  }, [rec.earlyFeed]);

  useEffect(() => {
    setEarlyMode(false);
  }, [rec.lastFeedStartIso]);

  const activeEarly = earlyMode && rec.earlyFeed ? rec.earlyFeed : null;
  const activeBaseMl = activeEarly ? activeEarly.recommendedNowMl : syncedRecommendedMl;
  const selectedMl = customBottleMl ?? activeBaseMl;
  const stepMl = volUnit === 'oz' ? logOzToMl(0.25) : 5;
  const stepLabel = volUnit === 'oz' ? '0.25' : '5';

  const targetClock = formatClockTime(syncedTargetIso, child.timezone);
  const winStartMs = Math.max(nowMs, Date.parse(syncedTargetIso) - 15 * 60_000);
  const winEndMs = Date.parse(syncedTargetIso) + 15 * 60_000;
  const winStartClock = formatClockTime(new Date(winStartMs).toISOString(), child.timezone);
  const winEndClock = formatClockTime(new Date(winEndMs).toISOString(), child.timezone);

  const countdownLabel = syncedIsDueNow
    ? syncedMinutesUntil < -15
      ? `Due (${formatDurationMs(Math.abs(syncedMinutesUntil) * 60_000)} past)`
      : 'Due now'
    : `in ${formatDurationMs(syncedMinutesUntil * 60_000)}`;

  const isExtraSelected =
    syncedOfferExtraOzMl !== null && Math.abs(selectedMl - syncedOfferExtraOzMl) < 0.5;
  const isFullOverrideSelected =
    activeEarly !== null && Math.abs(selectedMl - syncedRecommendedMl) < 0.5;

  const isCarryExpiringVerySoon = Boolean(
    carryOverExpiry &&
      !carryOverExpiry.isExpired &&
      !carryOverExpiry.isStale &&
      carryOverExpiry.remainingMs <= 15 * 60_000
  );

  const syncedScheduleNote = schedule
    ? schedule.phase === 'night_sleep'
      ? schedule.nextFeedNote
      : `${schedule.nextFeedNote} · Last feed ~${formatClockTime(schedule.projectedLastFeedIso, child.timezone)}`
    : rec.scheduleNote;

  const metaParts: string[] = [];
  if (activeEarly) {
    metaParts.push(`Target: ${formatVol(activeEarly.stretchDailyTargetMl, volUnit)}/day`);
    if (activeEarly.remainingToStretchMl > 0) {
      metaParts.push(
        activeEarly.perRemainingFeedStretchMl
          ? `${formatVol(activeEarly.remainingToStretchMl, volUnit)} left (~${formatVol(activeEarly.perRemainingFeedStretchMl, volUnit)}/feed)`
          : `${formatVol(activeEarly.remainingToStretchMl, volUnit)} left`
      );
    }
    if (activeEarly.historySampleCount >= 2 && activeEarly.historyAvgMl !== null) {
      metaParts.push(
        `Similar early feeds (${activeEarly.historySampleCount}): avg ${formatVol(activeEarly.historyAvgMl, volUnit)}`
      );
    }
  } else {
    metaParts.push(
      rec.usedHistory
        ? rec.highEndMl > rec.baseUsualMl + 2
          ? `7d high end: ${formatVol(rec.highEndMl, volUnit)} (avg ${formatVol(rec.baseUsualMl, volUnit)})`
          : `7d usual: ~${formatVol(rec.baseUsualMl, volUnit)}`
        : `Default bottle: ${formatVol(rec.baseUsualMl, volUnit)}`
    );
    if (rec.gapAdjustmentMl !== 0) {
      const sign = rec.gapAdjustmentMl > 0 ? '+' : '';
      metaParts.push(`${sign}${formatVol(rec.gapAdjustmentMl, volUnit)} gap adj`);
    }
    if (todayPace.neededEqMl > 0.5) {
      metaParts.push(
        todayPace.meanFortKcal > 20.05
          ? `~${formatVol(Math.ceil(todayPace.neededPourMl), volUnit)} @ ${todayPace.meanFortLabel} left to daily min`
          : `${formatVol(Math.ceil(todayPace.neededPourMl), volUnit)} left to daily min`
      );
    }
  }

  const useCarryOverCta =
    activeEarly !== null &&
    activeEarly.activeCarryOverMl > 0 &&
    !isCarryExpiringVerySoon &&
    activeEarly.freshTopUpMl > 0;
  const useCarryOverOnlyCta =
    activeEarly !== null &&
    activeEarly.activeCarryOverMl > 0 &&
    (isCarryExpiringVerySoon || activeEarly.freshTopUpMl <= 0);
  const freshForSelectedMl = useCarryOverCta
    ? Math.max(0, roundClean(selectedMl - activeEarly.activeCarryOverMl, 1))
    : 0;

  return (
    <section
      id="next-feed-card"
      className="card next-feed-card"
      aria-label="Next feed plan"
    >
      <div className="next-feed-head">
        <div className="next-feed-title-row">
          <h2 className="kpi-label">Next Feed</h2>
          <span className="next-feed-slot-text">
            · {activeEarly ? 'Early feed' : syncedSlotTitle}
          </span>
        </div>
        {rec.earlyFeed ? (
          <div className="mini-segmented next-feed-mode-toggle" role="group" aria-label="Feed timing mode">
            <button
              type="button"
              className={!earlyMode ? 'mini-seg-btn active' : 'mini-seg-btn'}
              aria-pressed={!earlyMode}
              onClick={() => setEarlyMode(false)}
            >
              On schedule
            </button>
            <button
              type="button"
              className={earlyMode ? 'mini-seg-btn active' : 'mini-seg-btn'}
              aria-pressed={earlyMode}
              onClick={() => setEarlyMode(true)}
            >
              Hungry now
            </button>
          </div>
        ) : (
          <span className={syncedIsDueNow ? 'next-feed-countdown is-due' : 'next-feed-countdown'}>
            <span className="next-feed-countdown-dot" aria-hidden="true" />
            {countdownLabel}
          </span>
        )}
      </div>

      {rec.earlyFeed && !earlyMode && (
        <div className="next-feed-substatus">
          <span className={syncedIsDueNow ? 'next-feed-countdown is-due' : 'next-feed-countdown'}>
            <span className="next-feed-countdown-dot" aria-hidden="true" />
            {countdownLabel}
          </span>
        </div>
      )}

      <div className="next-feed-grid">
        <div className="next-feed-timing">
          {activeEarly ? (
            <>
              <div className="next-feed-time">Feed now</div>
              <div className="next-feed-window">
                {formatDurationMs(activeEarly.minutesSinceLastFeed * 60_000)} since last feed (
                {formatVol(activeEarly.lastFeedDigestedMl, volUnit)})
              </div>
              <div className="next-feed-note">
                {activeEarly.reason} · next feed shifts to ~
                {formatClockTime(activeEarly.nextFeedAfterNowIso, child.timezone)}
              </div>
            </>
          ) : (
            <>
              <div className="next-feed-time">{targetClock}</div>
              <div className="next-feed-window">
                Window {winStartClock} – {winEndClock}
              </div>
              <div className="next-feed-note">{syncedScheduleNote}</div>
            </>
          )}
        </div>

        <div className="next-feed-vol-inline">
          <span className="next-feed-vol-kicker">
            {activeEarly ? 'Early pour (less waste)' : 'Suggested bottle'}
          </span>
          <div className="next-feed-stepper">
            <button
              type="button"
              className="next-feed-step-btn"
              aria-label={`Decrease suggested bottle by ${stepLabel} ${volUnit}`}
              onClick={() => setCustomBottleMl(Math.max(20, roundClean(selectedMl - stepMl, 1)))}
            >
              −{stepLabel}
            </button>
            <strong className="next-feed-vol-val">{formatVol(selectedMl, volUnit)}</strong>
            <button
              type="button"
              className="next-feed-step-btn"
              aria-label={`Increase suggested bottle by ${stepLabel} ${volUnit}`}
              onClick={() => setCustomBottleMl(Math.min(400, roundClean(selectedMl + stepMl, 1)))}
            >
              +{stepLabel}
            </button>
          </div>
        </div>
      </div>

      {activeEarly && activeEarly.activeCarryOverMl > 0 && (
        <div className={`next-feed-carryover-note${isCarryExpiringVerySoon ? ' is-urgent' : ''}`}>
          {isCarryExpiringVerySoon && carryOverExpiry
            ? `Expires in ${formatDurationMs(carryOverExpiry.remainingMs)} — offer ${formatVol(activeEarly.activeCarryOverMl, volUnit)} separately first (don’t mix fresh milk into expiring milk)`
            : activeEarly.freshTopUpMl <= 0
              ? `Offer ${formatVol(activeEarly.activeCarryOverMl, volUnit)} carryover on counter first`
              : `Use ${formatVol(activeEarly.activeCarryOverMl, volUnit)} carryover + ${formatVol(activeEarly.freshTopUpMl, volUnit)} fresh`}
        </div>
      )}

      {activeEarly && activeEarly.recommendedNowMl < syncedRecommendedMl && (
        <div className="next-feed-full-override">
          <span>Acting extra hungry?</span>
          <button
            type="button"
            className={isFullOverrideSelected ? 'log-chip active' : 'log-chip log-chip-accent'}
            aria-pressed={isFullOverrideSelected}
            onClick={() =>
              setCustomBottleMl(isFullOverrideSelected ? null : syncedRecommendedMl)
            }
          >
            {isFullOverrideSelected
              ? `Using full (${formatVol(syncedRecommendedMl, volUnit)}) ✓`
              : `Full bottle (${formatVol(syncedRecommendedMl, volUnit)})`}
          </button>
        </div>
      )}

      {!activeEarly && rec.usuallyFinishesBottle && syncedOfferExtraOzMl !== null && (
        <div className="next-feed-extra-oz">
          <span>
            Usually finishes bottles around {formatHourLabel(syncedTargetHour)} ({rec.finishCount}/
            {rec.nearbyCount}) — could offer +1 oz
          </span>
          <button
            type="button"
            className={isExtraSelected ? 'log-chip active' : 'log-chip log-chip-accent'}
            aria-pressed={isExtraSelected}
            onClick={() =>
              setCustomBottleMl(isExtraSelected ? null : syncedOfferExtraOzMl)
            }
          >
            {isExtraSelected
              ? `Using ${formatVol(syncedOfferExtraOzMl, volUnit)} ✓`
              : `+1 oz (${formatVol(syncedOfferExtraOzMl, volUnit)})`}
          </button>
        </div>
      )}

      <div className="next-feed-foot">
        <span className="next-feed-meta">{metaParts.join(' • ')}</span>
        <button
          type="button"
          className="btn-primary next-feed-cta"
          onClick={() => {
            if (useCarryOverOnlyCta) {
              onStartFeed({ attachCarryOver: true, addedFreshMl: 0 });
            } else if (useCarryOverCta) {
              onStartFeed({ attachCarryOver: true, addedFreshMl: freshForSelectedMl });
            } else {
              onStartFeed({ bottleMl: selectedMl });
            }
          }}
        >
          {useCarryOverOnlyCta && activeEarly
            ? `Log ${formatVol(activeEarly.activeCarryOverMl, volUnit)} Carryover First →`
            : useCarryOverCta
              ? `Log Carryover + ${formatVol(freshForSelectedMl, volUnit)} →`
              : activeEarly
                ? `Log Early Feed (${formatVol(selectedMl, volUnit)}) →`
                : `Log This Feed (${formatVol(selectedMl, volUnit)}) →`}
        </button>
      </div>
    </section>
  );
}
