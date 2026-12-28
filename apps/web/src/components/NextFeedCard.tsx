import { useEffect, useMemo, useState } from 'react';
import '../styles/hero-charts.css';
import {
  computeNextFeedRecommendation,
  formatHourLabel,
  type ChildProfile,
  type ComputedFeed,
  type DailySummary,
  type IntakeGuideline,
} from '@po/shared';
import { computeTodayPace } from '../lib/dashboardMath';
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
  volUnit: VolUnit;
  onStartFeed: (prefill: LogPrefill) => void;
}

export function NextFeedCard({
  child,
  latestWeightGrams,
  feeds,
  daily,
  guideline,
  volUnit,
  onStartFeed,
}: NextFeedCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customBottleMl, setCustomBottleMl] = useState<number | null>(null);
  const [earlyMode, setEarlyMode] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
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

  // Reset manual tweak whenever the underlying recommendation changes
  useEffect(() => {
    setCustomBottleMl(null);
  }, [rec.recommendedMl, rec.earlyFeed?.recommendedNowMl, rec.lastFeedStartIso, earlyMode]);

  // Reset earlyMode when no longer early or a new feed was logged
  useEffect(() => {
    if (!rec.earlyFeed) setEarlyMode(false);
  }, [rec.earlyFeed]);

  useEffect(() => {
    setEarlyMode(false);
  }, [rec.lastFeedStartIso]);

  const activeEarly = earlyMode && rec.earlyFeed ? rec.earlyFeed : null;
  const activeBaseMl = activeEarly ? activeEarly.recommendedNowMl : rec.recommendedMl;
  const selectedMl = customBottleMl ?? activeBaseMl;
  const stepMl = volUnit === 'oz' ? logOzToMl(0.25) : 5;
  const stepLabel = volUnit === 'oz' ? '0.25' : '5';

  const targetClock = formatClockTime(rec.targetTimeIso, child.timezone);
  const winStartClock = formatClockTime(rec.windowStartIso, child.timezone);
  const winEndClock = formatClockTime(rec.windowEndIso, child.timezone);

  const countdownLabel = rec.isDueNow
    ? rec.minutesUntilTarget < -15
      ? `Due (${formatDurationMs(Math.abs(rec.minutesUntilTarget) * 60_000)} past)`
      : 'Due now'
    : `in ${formatDurationMs(rec.minutesUntilTarget * 60_000)}`;

  const isExtraSelected =
    rec.offerExtraOzMl !== null && Math.abs(selectedMl - rec.offerExtraOzMl) < 0.5;
  const isFullOverrideSelected =
    activeEarly !== null && Math.abs(selectedMl - activeEarly.fullBottleMl) < 0.5;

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
    activeEarly !== null && activeEarly.activeCarryOverMl > 0 && activeEarly.freshTopUpMl > 0;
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
            · {activeEarly ? 'Early feed' : rec.slotTitle}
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
          <span className={rec.isDueNow ? 'next-feed-countdown is-due' : 'next-feed-countdown'}>
            <span className="next-feed-countdown-dot" aria-hidden="true" />
            {countdownLabel}
          </span>
        )}
      </div>

      {rec.earlyFeed && !earlyMode && (
        <div className="next-feed-substatus">
          <span className={rec.isDueNow ? 'next-feed-countdown is-due' : 'next-feed-countdown'}>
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
              <div className="next-feed-note">{rec.scheduleNote}</div>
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
        <div className="next-feed-carryover-note">
          {activeEarly.freshTopUpMl <= 0
            ? `Offer ${formatVol(activeEarly.activeCarryOverMl, volUnit)} carryover on counter first`
            : `Use ${formatVol(activeEarly.activeCarryOverMl, volUnit)} carryover + ${formatVol(activeEarly.freshTopUpMl, volUnit)} fresh`}
        </div>
      )}

      {activeEarly && activeEarly.recommendedNowMl < activeEarly.fullBottleMl && (
        <div className="next-feed-full-override">
          <span>Acting extra hungry?</span>
          <button
            type="button"
            className={isFullOverrideSelected ? 'log-chip active' : 'log-chip log-chip-accent'}
            aria-pressed={isFullOverrideSelected}
            onClick={() =>
              setCustomBottleMl(isFullOverrideSelected ? null : activeEarly.fullBottleMl)
            }
          >
            {isFullOverrideSelected
              ? `Using full (${formatVol(activeEarly.fullBottleMl, volUnit)}) ✓`
              : `Full bottle (${formatVol(activeEarly.fullBottleMl, volUnit)})`}
          </button>
        </div>
      )}

      {!activeEarly && rec.usuallyFinishesBottle && rec.offerExtraOzMl !== null && (
        <div className="next-feed-extra-oz">
          <span>
            Usually finishes bottles around {formatHourLabel(rec.targetHour)} ({rec.finishCount}/
            {rec.nearbyCount}) — could offer an additional oz
          </span>
          <button
            type="button"
            className={isExtraSelected ? 'log-chip active' : 'log-chip log-chip-accent'}
            aria-pressed={isExtraSelected}
            onClick={() =>
              setCustomBottleMl(isExtraSelected ? null : rec.offerExtraOzMl)
            }
          >
            {isExtraSelected
              ? `Using ${formatVol(rec.offerExtraOzMl, volUnit)} ✓`
              : `+1 oz (${formatVol(rec.offerExtraOzMl, volUnit)})`}
          </button>
        </div>
      )}

      <div className="next-feed-foot">
        <span className="next-feed-meta">{metaParts.join(' • ')}</span>
        <button
          type="button"
          className="btn-primary next-feed-cta"
          onClick={() => {
            if (useCarryOverCta) {
              onStartFeed({ attachCarryOver: true, addedFreshMl: freshForSelectedMl });
            } else {
              onStartFeed({ bottleMl: selectedMl });
            }
          }}
        >
          {useCarryOverCta
            ? `Log Carryover + ${formatVol(freshForSelectedMl, volUnit)} →`
            : activeEarly
              ? `Log Early Feed (${formatVol(selectedMl, volUnit)}) →`
              : `Log This Feed (${formatVol(selectedMl, volUnit)}) →`}
        </button>
      </div>
    </section>
  );
}
