import { useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  getLocalTimeParts,
  type ComputedDailySchedule,
  type EarlyWakePlan,
} from '@po/shared';
import { getNowMs } from '../../lib/clock';
import type { CarryOverExpiry } from '../../lib/dashboardMath';
import { formatClockTime, formatDurationMs, formatVol, type VolUnit } from '../../lib/format';

type TrayKind =
  | 'start_nap'
  | 'wake_up'
  | 'start_bedtime'
  | 'wake_day'
  | 'confirm_bedtime'
  | 'catch_up';

interface LogPrefill {
  bottleMl?: number | null;
  attachCarryOver?: boolean;
  addedFreshMl?: number | null;
}

export interface EarlyWakePlanComparison {
  planA: {
    nextFeedIso: string;
    nextFeedMl: number;
    nextNapIso: string | null;
    asleepIso: string;
  };
  planB: {
    nextFeedIso: string;
    nextFeedMl: number;
    nextNapIso: string | null;
    asleepIso: string;
  };
}

interface RightNowCardProps {
  schedule: ComputedDailySchedule;
  timeZone: string;
  volUnit: VolUnit;
  carryOverExpiry: CarryOverExpiry | null;
  planComparison: EarlyWakePlanComparison | null;
  canReopenEarlyWake: boolean;
  earlyWakeOpen: boolean;
  previewEarlyPlan: EarlyWakePlan;
  isBusy: boolean;
  onChangeEarlyWakeOpen: (open: boolean) => void;
  onChangePreviewPlan: (plan: EarlyWakePlan) => void;
  onCreateSleep: (kind: 'nap' | 'night' | 'day_wake', startedAtIso: string, endedAtIso?: string | null) => void;
  onEndSleep: (sleepId: string, endedAtIso: string, openEarlyIfShort: boolean) => void;
  onCompleteAssumedNap: (startedAtIso: string, endedAtIso: string, openEarlyIfShort: boolean) => void;
  onDismissAssumed: (assumedStartIso: string) => void;
  onStartFeed: (prefill: LogPrefill) => void;
}

const OFFSETS = [0, 5, 10, 15, 30] as const;

export function RightNowCard({
  schedule,
  timeZone,
  volUnit,
  carryOverExpiry,
  planComparison,
  canReopenEarlyWake,
  earlyWakeOpen,
  previewEarlyPlan,
  isBusy,
  onChangeEarlyWakeOpen,
  onChangePreviewPlan,
  onCreateSleep,
  onEndSleep,
  onCompleteAssumedNap,
  onDismissAssumed,
  onStartFeed,
}: RightNowCardProps) {
  const [tray, setTray] = useState<TrayKind | null>(null);
  const [offsetMin, setOffsetMin] = useState<number>(0);
  const [bedtimeShiftMin, setBedtimeShiftMin] = useState<number>(0);
  const [catchUpMode, setCatchUpMode] = useState<'napping' | 'woke_nap' | 'day_start'>('napping');
  const [catchUpOffsetMin, setCatchUpOffsetMin] = useState<number>(0);

  const rn = schedule.rightNow;
  const activeSleep = schedule.activeSleepLog;
  const localHour = getLocalTimeParts(new Date(schedule.nowIso), timeZone).hour;
  const isNightHours = localHour >= 18 || localHour < 5;

  const activeCarry =
    carryOverExpiry && !carryOverExpiry.isExpired && !carryOverExpiry.isStale
      ? carryOverExpiry
      : null;
  const isCarryExpiringVerySoon = Boolean(activeCarry && activeCarry.remainingMs <= 15 * 60_000);

  const confirmTray = () => {
    if (!tray) return;
    const nowMs = getNowMs();
    if (tray === 'confirm_bedtime') {
      const baseMs = rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : nowMs;
      const clampedMs = Math.min(nowMs, baseMs + bedtimeShiftMin * 60_000);
      onCreateSleep('night', new Date(clampedMs).toISOString(), null);
      setTray(null);
      setBedtimeShiftMin(0);
      return;
    }
    if (tray === 'catch_up') {
      const atIso = new Date(nowMs - catchUpOffsetMin * 60_000).toISOString();
      if (catchUpMode === 'napping') {
        onCreateSleep('nap', atIso, null);
      } else if (catchUpMode === 'day_start') {
        onCreateSleep('day_wake', atIso, atIso);
      } else {
        // Woke from nap — NEVER logs day_wake!
        if (activeSleep && activeSleep.kind === 'nap') {
          onEndSleep(activeSleep.id, atIso, false);
        } else if (rn.phase === 'napping' && rn.assumedSleepStartIso) {
          onCompleteAssumedNap(rn.assumedSleepStartIso, atIso, false);
        } else {
          const endMs = Date.parse(atIso);
          const startIso = new Date(endMs - 45 * 60_000).toISOString();
          onCreateSleep('nap', startIso, atIso);
        }
      }
      setTray(null);
      setCatchUpOffsetMin(0);
      return;
    }
    const atIso = new Date(nowMs - offsetMin * 60_000).toISOString();
    if (tray === 'start_nap') {
      onCreateSleep('nap', atIso, null);
    } else if (tray === 'start_bedtime') {
      onCreateSleep('night', atIso, null);
    } else if (tray === 'wake_day') {
      onCreateSleep('day_wake', atIso, atIso);
    } else if (tray === 'wake_up') {
      const startRefIso = activeSleep?.startedAt ?? rn.assumedSleepStartIso;
      if (startRefIso) {
        const durMin = (Date.parse(atIso) - Date.parse(startRefIso)) / 60_000;
        const shouldOfferEarly =
          durMin > 0 && durMin < 45 && (schedule.earlyWake?.minutesSinceLastFeed ?? 999) < 135;
        if (activeSleep) {
          onEndSleep(activeSleep.id, atIso, shouldOfferEarly);
        } else {
          onCompleteAssumedNap(startRefIso, atIso, shouldOfferEarly);
        }
      }
    }
    setTray(null);
    setOffsetMin(0);
  };

  const openTray = (kind: TrayKind) => {
    setTray(kind);
    setOffsetMin(0);
    setBedtimeShiftMin(0);
    if (kind === 'catch_up') {
      const overdueNap = rn.phase === 'awake' && (rn.windDown || rn.awakeMinutes >= rn.targetWakeWindowMin);
      setCatchUpMode(overdueNap ? 'napping' : rn.phase === 'napping' ? 'woke_nap' : 'napping');
      setCatchUpOffsetMin(0);
    }
  };

  const logWakeNowFromEarlyCheck = () => {
    const atIso = new Date(getNowMs()).toISOString();
    const startRefIso = activeSleep?.startedAt ?? rn.assumedSleepStartIso;
    if (!startRefIso) return;
    if (activeSleep) {
      onEndSleep(activeSleep.id, atIso, true);
    } else {
      onCompleteAssumedNap(startRefIso, atIso, true);
    }
  };

  // Early-wake panel
  if (earlyWakeOpen && schedule.earlyWake) {
    const ew = schedule.earlyWake;
    const isStillSleeping = rn.phase === 'napping';
    const accentCls =
      ew.tier === 'too_soon' ? 'is-danger' : ew.tier === 'borderline' ? 'is-warn' : 'is-good';
    const tagCls =
      ew.tier === 'too_soon'
        ? 'sched-tag-danger'
        : ew.tier === 'borderline'
          ? 'sched-tag-warn'
          : 'sched-tag-good';
    const tagText =
      ew.tier === 'too_soon'
        ? 'Too soon'
        : ew.tier === 'borderline'
          ? 'Borderline'
          : 'Safe to feed';
    const holdClock = formatClockTime(ew.holdUntilIso, timeZone);

    return (
      <section className={`card rn-card ${accentCls}`} aria-label="Early wake guidance">
        <div className="rn-head">
          <h2 className="rn-phase-label">Early wake check</h2>
          <div className="rn-head-actions">
            <span className={`sched-tag ${tagCls}`}>{tagText}</span>
            <button
              type="button"
              className="sched-btn sched-btn-secondary sched-btn-compact"
              onClick={() => onChangeEarlyWakeOpen(false)}
            >
              Dismiss
            </button>
          </div>
        </div>

        <div>
          <div className="rn-headline">
            <span className="sched-num-med">{formatScheduleDuration(ew.minutesSinceLastFeed)}</span>{' '}
            since last feed
          </div>
          <div className="rn-sub">
            Last bottle:{' '}
            <span className="sched-num">{formatVol(ew.lastFeedDigestedMl, volUnit)}</span>
          </div>
        </div>

        {isStillSleeping && (
          <div className="ew-wake-strip">
            <span>Nap still running — log wake-up to reroute the afternoon.</span>
            <button
              type="button"
              className="sched-btn sched-btn-primary sched-btn-compact"
              disabled={isBusy}
              onClick={logWakeNowFromEarlyCheck}
            >
              Log wake-up now
            </button>
          </div>
        )}

        {activeCarry && (
          <div className={`ew-carry-alert ${isCarryExpiringVerySoon ? 'is-urgent' : ''}`}>
            <div className="ew-option-title">
              {formatVol(activeCarry.amountMl, volUnit)} carryover on counter ·{' '}
              {formatDurationMs(activeCarry.remainingMs)} left (expires{' '}
              {formatClockTime(activeCarry.expiresAt, timeZone)})
            </div>
            <p className="ew-copy">
              {isCarryExpiringVerySoon
                ? `Offer the ${formatVol(activeCarry.amountMl, volUnit)} separately right now before it expires, then pour a fresh bottle if still hungry. Don’t mix fresh milk into milk expiring in ${formatDurationMs(activeCarry.remainingMs)}.`
                : `You can offer this ${formatVol(activeCarry.amountMl, volUnit)} first (or top up with fresh milk) before pouring a brand-new bottle.`}
            </p>
            <div className="ew-option-cta">
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                onClick={() =>
                  onStartFeed({
                    attachCarryOver: true,
                    addedFreshMl: isCarryExpiringVerySoon ? 0 : null,
                  })
                }
              >
                {isCarryExpiringVerySoon
                  ? `Offer ${formatVol(activeCarry.amountMl, volUnit)} carryover first`
                  : `Use ${formatVol(activeCarry.amountMl, volUnit)} carryover`}
              </button>
            </div>
          </div>
        )}

        <div className="ew-section">
          <div className="ew-verdict">{ew.headline}</div>
          <p className="ew-copy">{ew.explanation}</p>

          {ew.tier === 'safe' && (
            <div className="ew-option">
              <div className="ew-option-title">
                Offer full bottle (~{formatVol(ew.fullBottleMl, volUnit)}) now
              </div>
              <div className="ew-option-impact">{ew.planASummary}</div>
              <div className="ew-option-cta">
                <button
                  type="button"
                  className="sched-btn sched-btn-good"
                  onClick={() => onStartFeed({ bottleMl: ew.fullBottleMl })}
                >
                  Log Fresh Bottle (~{formatVol(ew.fullBottleMl, volUnit)})
                </button>
              </div>
            </div>
          )}

          {ew.tier === 'borderline' && (
            <>
              <div className="ew-option">
                <div className="ew-option-title">
                  Plan A: Play {ew.holdMinutes}m until {holdClock} → full{' '}
                  {formatVol(ew.fullBottleMl, volUnit)}
                </div>
                <div className="ew-option-impact">
                  {ew.planASummary}
                  {planComparison && (
                    <span className="ew-compare-meta">
                      {' '}
                      · Next nap {planComparison.planA.nextNapIso ? formatClockTime(planComparison.planA.nextNapIso, timeZone) : 'bedtime'} · Bed ~{formatClockTime(planComparison.planA.asleepIso, timeZone)}
                    </span>
                  )}
                </div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'A' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('A')}
                  >
                    {previewEarlyPlan === 'A' ? '✓ Plan A active' : 'Switch to Plan A'}
                  </button>
                </div>
              </div>
              <div className="ew-option">
                <div className="ew-option-title">
                  Plan B: Bridge bottle ~{formatVol(ew.bridgeBottleMl, volUnit)} now
                </div>
                <div className="ew-option-impact">
                  {ew.planBSummary}
                  {planComparison && (
                    <span className="ew-compare-meta">
                      {' '}
                      · Next nap {planComparison.planB.nextNapIso ? formatClockTime(planComparison.planB.nextNapIso, timeZone) : 'bedtime'} · Bed ~{formatClockTime(planComparison.planB.asleepIso, timeZone)}
                    </span>
                  )}
                </div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'B' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('B')}
                  >
                    {previewEarlyPlan === 'B' ? '✓ Plan B active' : 'Switch to Plan B'}
                  </button>
                  <button
                    type="button"
                    className="sched-btn sched-btn-secondary"
                    onClick={() => onStartFeed({ bottleMl: ew.bridgeBottleMl })}
                  >
                    Log (~{formatVol(ew.bridgeBottleMl, volUnit)})
                  </button>
                </div>
              </div>
            </>
          )}

          {ew.tier === 'too_soon' && (
            <>
              <div className="ew-option">
                <div className="ew-option-title">
                  Resettle or play until {holdClock}
                </div>
                <div className="ew-option-impact">{ew.planASummary}</div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className="sched-btn sched-btn-primary"
                    onClick={() => onChangeEarlyWakeOpen(false)}
                  >
                    Got it · hold until {holdClock}
                  </button>
                </div>
              </div>
              <div className="ew-option">
                <div className="ew-option-title">
                  Only if unmistakably rooting or unsoothable
                </div>
                <div className="ew-option-impact">
                  Bridge ~{formatVol(ew.bridgeBottleMl, volUnit)} ({ew.planBSummary})
                </div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className="sched-btn sched-btn-secondary"
                    onClick={() => onStartFeed({ bottleMl: ew.bridgeBottleMl })}
                  >
                    Log bridge (~{formatVol(ew.bridgeBottleMl, volUnit)})
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    );
  }

  const cardAccentCls =
    rn.phase === 'napping' || rn.phase === 'night_sleep'
      ? 'is-sleep'
      : rn.windDown
        ? 'is-warn'
        : '';

  const barFillCls =
    rn.phase === 'napping' || rn.phase === 'night_sleep'
      ? rn.windDown && rn.phase === 'napping'
        ? 'rn-bar-fill is-warn'
        : 'rn-bar-fill is-sleep'
      : rn.windDown
        ? 'rn-bar-fill is-warn'
        : 'rn-bar-fill';

  const statusTag =
    rn.isAssumed
      ? { text: 'Assumed', cls: 'sched-tag-muted' }
      : rn.phase === 'napping' && rn.wakeCapReason
        ? {
            text:
              rn.wakeCapReason === 'feed_cap'
                ? 'Feed cap'
                : rn.wakeCapReason === 'max_nap'
                  ? 'Max nap'
                  : 'Bedtime cap',
            cls: rn.wakeCapReason === 'feed_cap' ? 'sched-tag-warn' : 'sched-tag-sleep',
          }
        : rn.phase === 'awake' && rn.windDown
          ? { text: 'Wind down', cls: 'sched-tag-warn' }
          : null;

  const trayMeta: Record<Exclude<TrayKind, 'confirm_bedtime' | 'catch_up'>, { label: string; confirm: string; btnCls: string }> = {
    start_nap: { label: 'Started nap', confirm: 'Confirm nap start', btnCls: 'sched-btn-sleep' },
    start_bedtime: { label: 'Fell asleep', confirm: 'Start night sleep', btnCls: 'sched-btn-sleep' },
    wake_up: { label: 'Woke up', confirm: 'Confirm woke up', btnCls: 'sched-btn-primary' },
    wake_day: { label: 'Woke for the day', confirm: 'Start today’s plan', btnCls: 'sched-btn-primary' },
  };

  const resolvedOffsetIso = new Date(getNowMs() - offsetMin * 60_000).toISOString();
  const resolvedCatchUpIso = new Date(getNowMs() - catchUpOffsetMin * 60_000).toISOString();
  const nextFeedClock = formatClockTime(schedule.nextFeedTargetIso, timeZone);
  const nextFeedMins = Math.round((Date.parse(schedule.nextFeedTargetIso) - Date.parse(schedule.nowIso)) / 60_000);
  const nextFeedWhen =
    nextFeedMins <= 5 ? 'Due now' : `in ${formatScheduleDuration(nextFeedMins)}`;

  return (
    <section className={`card rn-card ${cardAccentCls}`} aria-label="Right now sleep and wake status">
      <div className="rn-head">
        <h2 className="rn-phase-label">{rn.phaseLabel}</h2>
        <div className="rn-head-actions">
          {canReopenEarlyWake && (
            <button
              type="button"
              className="sched-btn sched-btn-secondary sched-btn-compact"
              onClick={() => onChangeEarlyWakeOpen(true)}
            >
              Early wake advice
            </button>
          )}
          {statusTag ? (
            <span className={`sched-tag ${statusTag.cls}`}>{statusTag.text}</span>
          ) : (
            <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              {formatClockTime(schedule.nowIso, timeZone)}
            </span>
          )}
        </div>
      </div>

      <div>
        <div className="rn-headline">{rn.headline}</div>
        <div className="rn-sub">{rn.subText}</div>
      </div>

      <div>
        <div className="rn-bar-track">
          <div className={barFillCls} style={{ width: `${Math.min(100, Math.max(0, rn.progressPct))}%` }} />
        </div>
        <div className="rn-bar-meta">
          <span>{rn.leftLabel}</span>
          <span>{rn.rightLabel}</span>
        </div>
      </div>

      {/* Synced Next Bottle 1-line summary visible above the fold */}
      <div className="rn-next-feed-strip">
        <div className="rn-next-feed-copy">
          <span className="rn-next-feed-kicker">Next bottle</span>
          <strong className="sched-num-med">
            {nextFeedClock} · ~{formatVol(schedule.nextFeedTargetMl, volUnit)}
          </strong>
          <span className="rn-next-feed-when">{nextFeedWhen}</span>
        </div>
        {!(rn.phase === 'night_sleep' && !rn.isAssumed && isNightHours) && (
          <button
            type="button"
            className="sched-btn sched-btn-secondary sched-btn-compact"
            onClick={() => onStartFeed({ bottleMl: schedule.nextFeedTargetMl })}
          >
            Log bottle
          </button>
        )}
      </div>

      {tray === 'confirm_bedtime' ? (
        <div className="sched-tray">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Fell asleep at</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes earlier"
                disabled={isBusy}
                onClick={() => setBedtimeShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes earlier"
                disabled={isBusy}
                onClick={() => setBedtimeShiftMin((m) => m - 5)}
              >
                −5
              </button>
              <span className="sched-stepper-val">
                {formatClockTime(
                  new Date(
                    Math.min(
                      getNowMs(),
                      (rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : getNowMs()) +
                        bedtimeShiftMin * 60_000
                    )
                  ).toISOString(),
                  timeZone
                )}
              </span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes later"
                disabled={
                  isBusy ||
                  (rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : getNowMs()) +
                    (bedtimeShiftMin + 5) * 60_000 >
                    getNowMs()
                }
                onClick={() => setBedtimeShiftMin((m) => m + 5)}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
                disabled={
                  isBusy ||
                  (rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : getNowMs()) +
                    (bedtimeShiftMin + 15) * 60_000 >
                    getNowMs()
                }
                onClick={() => setBedtimeShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-confirm-row">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => setTray(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-sleep"
              disabled={isBusy}
              onClick={confirmTray}
            >
              Confirm asleep
            </button>
          </div>
        </div>
      ) : tray === 'catch_up' ? (
        <div className="sched-tray" aria-label="Inline catch up">
          <span className="sched-tray-label">What happened? (Reroutes rest of day)</span>
          <div className="sched-seg" role="group" aria-label="Catch up state">
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'napping' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'napping'}
              onClick={() => setCatchUpMode('napping')}
            >
              Started nap
            </button>
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'woke_nap' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'woke_nap'}
              onClick={() => setCatchUpMode('woke_nap')}
            >
              Woke from nap
            </button>
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'day_start' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'day_start'}
              onClick={() => setCatchUpMode('day_start')}
            >
              Morning wake
            </button>
          </div>
          <div className="sched-editor-row">
            <span className="sched-tray-label">Time</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes earlier"
                onClick={() => setCatchUpOffsetMin((m) => Math.min(720, m + 15))}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes earlier"
                onClick={() => setCatchUpOffsetMin((m) => Math.min(720, m + 5))}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(resolvedCatchUpIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes later"
                disabled={catchUpOffsetMin <= 0}
                onClick={() => setCatchUpOffsetMin((m) => Math.max(0, m - 5))}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
                disabled={catchUpOffsetMin <= 0}
                onClick={() => setCatchUpOffsetMin((m) => Math.max(0, m - 15))}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-confirm-row">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => setTray(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-primary"
              disabled={isBusy}
              onClick={confirmTray}
            >
              Apply &amp; reroute day
            </button>
          </div>
        </div>
      ) : tray ? (
        <div className="sched-tray">
          <div className="sched-tray-head">
            <span className="sched-tray-label">{trayMeta[tray].label}</span>
            <span className="sched-num-med" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-primary)' }}>
              {formatClockTime(resolvedOffsetIso, timeZone)}
              <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                {' '}
                · {offsetMin === 0 ? 'Now' : `${offsetMin}m ago`}
              </span>
            </span>
          </div>
          <div className="sched-seg" role="group" aria-label={`${trayMeta[tray].label} time`}>
            {OFFSETS.map((o) => (
              <button
                key={o}
                type="button"
                className={`sched-seg-btn${offsetMin === o ? ' is-active' : ''}`}
                aria-pressed={offsetMin === o}
                onClick={() => setOffsetMin(o)}
              >
                {o === 0 ? 'Now' : `${o}m`}
              </button>
            ))}
          </div>
          <div className="sched-editor-row">
            <span className="sched-tray-label">Fine-tune</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes earlier"
                onClick={() => setOffsetMin((m) => Math.min(240, m + 5))}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(resolvedOffsetIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes later"
                disabled={offsetMin <= 0}
                onClick={() => setOffsetMin((m) => Math.max(0, m - 5))}
              >
                +5
              </button>
            </div>
          </div>
          <div className="sched-confirm-row">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => setTray(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`sched-btn ${trayMeta[tray].btnCls}`}
              disabled={isBusy}
              onClick={confirmTray}
            >
              {trayMeta[tray].confirm}
            </button>
          </div>
        </div>
      ) : (
        <div className="rn-actions">
          {rn.phase === 'awake' && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => openTray(rn.isFinalStretch ? 'start_bedtime' : 'start_nap')}
              >
                {rn.isFinalStretch ? 'Start Bedtime' : 'Start Nap'}
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() => openTray('catch_up')}
              >
                Catch up
              </button>
            </>
          )}

          {rn.phase === 'napping' && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => openTray('wake_up')}
              >
                She Woke Up
              </button>
              {rn.isAssumed && rn.assumedSleepStartIso ? (
                <button
                  type="button"
                  className="sched-btn sched-btn-secondary"
                  disabled={isBusy}
                  onClick={() => onDismissAssumed(rn.assumedSleepStartIso!)}
                >
                  Not napping
                </button>
              ) : (
                <button
                  type="button"
                  className="sched-btn sched-btn-secondary"
                  onClick={() => onChangeEarlyWakeOpen(true)}
                >
                  Woke early?
                </button>
              )}
            </>
          )}

          {rn.phase === 'night_sleep' && rn.isAssumed && isNightHours && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => openTray('confirm_bedtime')}
              >
                Confirm Bedtime
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                disabled={isBusy}
                onClick={() => {
                  if (rn.assumedSleepStartIso) onDismissAssumed(rn.assumedSleepStartIso);
                }}
              >
                Still awake
              </button>
            </>
          )}

          {rn.phase === 'night_sleep' && rn.isAssumed && !isNightHours && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => openTray('wake_day')}
              >
                Woke for the Day
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                disabled={isBusy}
                onClick={() => openTray('confirm_bedtime')}
              >
                Confirm Bedtime
              </button>
            </>
          )}

          {rn.phase === 'night_sleep' && !rn.isAssumed && isNightHours && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                onClick={() => onStartFeed({ bottleMl: schedule.nextFeedTargetMl })}
              >
                Log Night Feed
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                disabled={isBusy}
                onClick={() => openTray('wake_day')}
              >
                Woke for the Day
              </button>
            </>
          )}

          {rn.phase === 'night_sleep' && !rn.isAssumed && !isNightHours && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => openTray('wake_day')}
              >
                Woke for the Day
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() => onStartFeed({ bottleMl: schedule.nextFeedTargetMl })}
              >
                Log Night Feed
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
