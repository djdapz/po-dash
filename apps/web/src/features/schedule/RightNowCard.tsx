import { useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  getLocalTimeParts,
  type ComputedDailySchedule,
  type EarlyWakePlan,
  type EveningPlanChoice,
} from '@po/shared';
import { getNowMs } from '../../lib/clock';
import type { CarryOverExpiry } from '../../lib/dashboardMath';
import { formatClockTime, formatDurationMs, formatVol, type VolUnit } from '../../lib/format';

type TrayKind =
  | 'start_nap'
  | 'wake_up'
  | 'start_bedtime'
  | 'wake_day'
  | 'confirm_bedtime';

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
  onChangeEveningPlan: (plan: EveningPlanChoice) => void;
  onCreateSleep: (kind: 'nap' | 'night' | 'day_wake', startedAtIso: string, endedAtIso?: string | null) => void;
  onEndSleep: (sleepId: string, endedAtIso: string, openEarlyIfShort: boolean, startedAtIso?: string) => void;
  onCompleteAssumedNap: (startedAtIso: string, endedAtIso: string, openEarlyIfShort: boolean) => void;
  onDismissAssumed: (assumedStartIso: string) => void;
  onStartFeed: (prefill: LogPrefill) => void;
}

const OFFSETS = [0, 10, 20, 30, 45] as const;

function isWayEarlyWake(startMs: number, endMs: number, wakeByIso: string | null): boolean {
  const durMin = (endMs - startMs) / 60_000;
  if (durMin <= 0) return false;
  const minsBeforeCap = wakeByIso ? (Date.parse(wakeByIso) - endMs) / 60_000 : null;
  if (minsBeforeCap !== null && minsBeforeCap < 20) return false;
  return durMin < 45 || (minsBeforeCap !== null && minsBeforeCap >= 35 && durMin < 55);
}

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
  onChangeEveningPlan,
  onCreateSleep,
  onEndSleep,
  onCompleteAssumedNap,
  onDismissAssumed,
  onStartFeed,
}: RightNowCardProps) {
  const [tray, setTray] = useState<TrayKind | null>(null);
  const [offsetMin, setOffsetMin] = useState<number>(0);
  const [wakeStartShiftMin, setWakeStartShiftMin] = useState<number>(0);
  const [editingWakeStart, setEditingWakeStart] = useState<boolean>(false);
  const [bedtimeShiftMin, setBedtimeShiftMin] = useState<number>(0);

  const rn = schedule.rightNow;
  const activeSleep = schedule.activeSleepLog;
  const localParts = getLocalTimeParts(new Date(schedule.nowIso), timeZone);
  const localHour = localParts.hour;
  const localMinutes = localParts.hour * 60 + localParts.minute;
  const isNightHours = localHour >= 18 || localHour < 5;
  const isMiddleOfNight = localMinutes >= 22 * 60 || localMinutes < 5 * 60 + 30;
  const showNightWakeGuard = tray === 'wake_day' && rn.phase === 'night_sleep' && isMiddleOfNight;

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
    const atIso = new Date(nowMs - offsetMin * 60_000).toISOString();
    if (tray === 'start_nap') {
      onCreateSleep('nap', atIso, null);
    } else if (tray === 'start_bedtime') {
      onCreateSleep('night', atIso, null);
    } else if (tray === 'wake_day') {
      onCreateSleep('day_wake', atIso, atIso);
    } else if (tray === 'wake_up') {
      const baseStartIso = activeSleep?.startedAt ?? rn.assumedSleepStartIso;
      if (baseStartIso) {
        const endMs = Date.parse(atIso);
        const rawStartMs = Date.parse(baseStartIso) + wakeStartShiftMin * 60_000;
        const clampedStartMs = Math.min(endMs - 5 * 60_000, rawStartMs);
        const finalStartIso = new Date(clampedStartMs).toISOString();
        // Automatically suggest what to do when she woke way early (unless logged >20m retroactively)
        const shouldOfferEarly =
          offsetMin <= 20 && isWayEarlyWake(clampedStartMs, endMs, rn.wakeByIso);
        if (activeSleep) {
          onEndSleep(
            activeSleep.id,
            atIso,
            shouldOfferEarly,
            wakeStartShiftMin !== 0 ? finalStartIso : undefined
          );
        } else {
          onCompleteAssumedNap(finalStartIso, atIso, shouldOfferEarly);
        }
      }
    }
    setTray(null);
    setOffsetMin(0);
    setWakeStartShiftMin(0);
    setEditingWakeStart(false);
  };

  const openTray = (kind: TrayKind, initialIso?: string) => {
    setTray(kind);
    if (initialIso) {
      const diffMin = Math.round((getNowMs() - Date.parse(initialIso)) / 60_000);
      setOffsetMin(Number.isFinite(diffMin) ? Math.max(0, Math.min(240, diffMin)) : 0);
    } else {
      setOffsetMin(0);
    }
    setWakeStartShiftMin(0);
    setEditingWakeStart(false);
    setBedtimeShiftMin(0);
  };

  // Early-wake suggestion card (auto-opened after logging a way-early wake)
  if (earlyWakeOpen && schedule.earlyWake) {
    const ew = schedule.earlyWake;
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
        ? 'Short nap'
        : ew.tier === 'borderline'
          ? 'Borderline'
          : 'Safe to feed';
    const holdClock = formatClockTime(ew.holdUntilIso, timeZone);

    return (
      <section className={`card rn-card ${accentCls}`} aria-label="Early wake guidance">
        <div className="rn-head">
          <h2 className="rn-phase-label">Woke up early · What next</h2>
          <div className="rn-head-actions">
            <span className={`sched-tag ${tagCls}`}>{tagText}</span>
            <button
              type="button"
              className="sched-btn sched-btn-secondary sched-btn-compact"
              onClick={() => onChangeEarlyWakeOpen(false)}
            >
              Done
            </button>
          </div>
        </div>

        <div>
          <div className="rn-headline">{ew.headline}</div>
          <div className="rn-sub">
            <span className="sched-num">{formatScheduleDuration(ew.minutesSinceLastFeed)}</span> since last feed ·{' '}
            <span className="sched-num">{formatVol(ew.lastFeedDigestedMl, volUnit)}</span>
          </div>
        </div>

        {activeCarry && (
          <div className={`ew-carry-alert ${isCarryExpiringVerySoon ? 'is-urgent' : ''}`}>
            <div className="ew-option-title">
              {formatVol(activeCarry.amountMl, volUnit)} carryover · {formatDurationMs(activeCarry.remainingMs)} left
            </div>
            <div className="ew-option-impact">
              {isCarryExpiringVerySoon
                ? `Offer separately first — don’t mix fresh milk into milk expiring in ${formatDurationMs(activeCarry.remainingMs)}.`
                : `Offer carryover first or top up with fresh milk.`}
            </div>
            <div className="ew-option-cta">
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() =>
                  onStartFeed({
                    attachCarryOver: true,
                    addedFreshMl: isCarryExpiringVerySoon ? 0 : null,
                  })
                }
              >
                {isCarryExpiringVerySoon
                  ? `Offer ${formatVol(activeCarry.amountMl, volUnit)} first`
                  : `Use ${formatVol(activeCarry.amountMl, volUnit)} carryover`}
              </button>
            </div>
          </div>
        )}

        <div className="ew-section">
          {ew.tier === 'safe' && (
            <div className="ew-option">
              <div className="ew-option-title">Full bottle (~{formatVol(ew.fullBottleMl, volUnit)})</div>
              <div className="ew-option-impact">{ew.planASummary}</div>
              <div className="ew-option-cta">
                <button
                  type="button"
                  className="sched-btn sched-btn-good"
                  onClick={() => onStartFeed({ bottleMl: ew.fullBottleMl })}
                >
                  Log {formatVol(ew.fullBottleMl, volUnit)}
                </button>
              </div>
            </div>
          )}

          {ew.tier === 'borderline' && (
            <>
              <div className="ew-option">
                <div className="ew-option-title">
                  Plan A · {holdClock} ({formatVol(ew.fullBottleMl, volUnit)})
                </div>
                <div className="ew-option-impact">
                  {planComparison ? (
                    <span className="ew-compare-meta">
                      Nap {planComparison.planA.nextNapIso ? formatClockTime(planComparison.planA.nextNapIso, timeZone) : 'none'} · Bed ~{formatClockTime(planComparison.planA.asleepIso, timeZone)}
                    </span>
                  ) : (
                    ew.planASummary
                  )}
                </div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'A' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('A')}
                  >
                    {previewEarlyPlan === 'A' ? '✓ Plan A' : 'Use Plan A'}
                  </button>
                </div>
              </div>
              <div className="ew-option">
                <div className="ew-option-title">
                  Plan B · Now (~{formatVol(ew.bridgeBottleMl, volUnit)} bridge)
                </div>
                <div className="ew-option-impact">
                  {planComparison ? (
                    <span className="ew-compare-meta">
                      Nap {planComparison.planB.nextNapIso ? formatClockTime(planComparison.planB.nextNapIso, timeZone) : 'none'} · Bed ~{formatClockTime(planComparison.planB.asleepIso, timeZone)}
                    </span>
                  ) : (
                    ew.planBSummary
                  )}
                </div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'B' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('B')}
                  >
                    {previewEarlyPlan === 'B' ? '✓ Plan B' : 'Use Plan B'}
                  </button>
                  <button
                    type="button"
                    className="sched-btn sched-btn-secondary"
                    onClick={() => onStartFeed({ bottleMl: ew.bridgeBottleMl })}
                  >
                    Log {formatVol(ew.bridgeBottleMl, volUnit)}
                  </button>
                </div>
              </div>
            </>
          )}

          {ew.tier === 'too_soon' && (
            <>
              <div className="ew-option">
                <div className="ew-option-title">Hold until {holdClock}</div>
                <div className="ew-option-impact">{ew.planASummary}</div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className="sched-btn sched-btn-primary"
                    onClick={() => onChangeEarlyWakeOpen(false)}
                  >
                    Hold to {holdClock}
                  </button>
                </div>
              </div>
              <div className="ew-option">
                <div className="ew-option-title">Bridge ~{formatVol(ew.bridgeBottleMl, volUnit)}</div>
                <div className="ew-option-impact">{ew.planBSummary}</div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className="sched-btn sched-btn-secondary"
                    onClick={() => onStartFeed({ bottleMl: ew.bridgeBottleMl })}
                  >
                    Log {formatVol(ew.bridgeBottleMl, volUnit)}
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

  const trayMeta: Record<Exclude<TrayKind, 'confirm_bedtime'>, { label: string; confirm: string; btnCls: string }> = {
    start_nap: { label: 'Started nap', confirm: 'Confirm nap start', btnCls: 'sched-btn-sleep' },
    start_bedtime: { label: 'Fell asleep', confirm: 'Start night sleep', btnCls: 'sched-btn-sleep' },
    wake_up: { label: 'Woke up', confirm: 'Confirm woke up', btnCls: 'sched-btn-primary' },
    wake_day: { label: 'Woke for the day', confirm: 'Start today’s plan', btnCls: 'sched-btn-primary' },
  };

  const resolvedOffsetIso = new Date(getNowMs() - offsetMin * 60_000).toISOString();
  const nextFeedClock = formatClockTime(schedule.nextFeedTargetIso, timeZone);
  const nextFeedMins = Math.round((Date.parse(schedule.nextFeedTargetIso) - Date.parse(schedule.nowIso)) / 60_000);
  const nextFeedWhen =
    nextFeedMins <= 5 ? 'Due now' : `in ${formatScheduleDuration(nextFeedMins)}`;

  return (
    <section className={`card rn-card ${cardAccentCls}`} aria-label="Right now sleep and wake status">
      <div className="rn-head">
        <h2 className="rn-phase-label">
          {rn.phase === 'napping' && rn.isAssumed ? 'Assumed napping?' : rn.phaseLabel}
        </h2>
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
      </div>

      {schedule.eveningBridge && !tray && (() => {
        const eb = schedule.eveningBridge;
        const earlyClock = formatClockTime(eb.earlyBed.asleepIso, timeZone);
        const catnapClock = formatClockTime(eb.catnap.asleepIso, timeZone);
        let activeHint = 'Volume on track · favor sleep';
        let hintCls = 'rn-evening-hint is-good';
        if (eb.priority === 'sleep') {
          if (eb.selected === 'catnap') {
            activeHint =
              eb.volumeDeltaMl > 0
                ? `On track · +${formatVol(eb.volumeDeltaMl, volUnit)} w/ catnap`
                : 'Volume on track';
            hintCls = 'rn-evening-hint';
          }
        } else {
          hintCls = 'rn-evening-hint is-warn';
          activeHint =
            eb.selected === 'catnap'
              ? 'Volume low · favor full bottle'
              : eb.volumeDeltaMl > 0
                ? `Volume low · −${formatVol(eb.volumeDeltaMl, volUnit)} vs catnap`
                : 'Volume low';
        }
        return (
          <div className="rn-evening-plan">
            <div className="sched-tray-head">
              <span className="sched-tray-label">Evening plan</span>
              <span className={hintCls}>{activeHint}</span>
            </div>
            <div className="sched-seg is-subtle rn-evening-seg" role="group" aria-label="Evening plan">
              <button
                type="button"
                className={`sched-seg-btn${eb.selected === 'early_bed' ? ' is-active' : ''}`}
                aria-pressed={eb.selected === 'early_bed'}
                onClick={() => onChangeEveningPlan('early_bed')}
              >
                <span>Early bed ·</span>{' '}
                <span className="sched-num">{earlyClock}</span>
              </button>
              <button
                type="button"
                className={`sched-seg-btn${eb.selected === 'catnap' ? ' is-active' : ''}`}
                aria-pressed={eb.selected === 'catnap'}
                onClick={() => onChangeEveningPlan('catnap')}
              >
                <span>{eb.catnapDurationMin}m catnap ·</span>{' '}
                <span className="sched-num">{catnapClock}</span>
              </button>
            </div>
          </div>
        );
      })()}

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
      ) : tray ? (
        <div className="sched-tray">
          {showNightWakeGuard && (
            <div className="rn-night-guard-warn" role="alert">
              <div className="rn-night-guard-title">
                It’s {formatClockTime(schedule.nowIso, timeZone)} — did you mean Log Night Feed?
              </div>
              <p className="rn-night-guard-copy">
                Starting the day now ends night sleep and resets today’s nap plan.
              </p>
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => {
                  setTray(null);
                  onStartFeed({ bottleMl: schedule.nextFeedTargetMl });
                }}
              >
                Log Night Feed instead
              </button>
            </div>
          )}
          {tray === 'wake_up' && (activeSleep?.startedAt || rn.assumedSleepStartIso) && (() => {
            const baseStartIso = (activeSleep?.startedAt ?? rn.assumedSleepStartIso)!;
            const endMs = Date.parse(resolvedOffsetIso);
            const startMs = Math.min(endMs - 5 * 60_000, Date.parse(baseStartIso) + wakeStartShiftMin * 60_000);
            const startIso = new Date(startMs).toISOString();
            const durMin = Math.max(5, Math.round((endMs - startMs) / 60_000));
            const wayEarly = isWayEarlyWake(startMs, endMs, rn.wakeByIso);
            return (
              <>
                <div className="sched-tray-head">
                  <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                    {formatClockTime(startIso, timeZone)}–{formatClockTime(resolvedOffsetIso, timeZone)} ·{' '}
                    {formatScheduleDuration(durMin)}
                    {wayEarly && offsetMin <= 20 && (
                      <span style={{ color: 'var(--status-warn)', fontFamily: 'var(--font-sans)', marginLeft: 6 }}>
                        · Early wake
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="sched-inline-link"
                    onClick={() => setEditingWakeStart((v) => !v)}
                  >
                    {editingWakeStart ? 'Hide start' : 'Edit start'}
                  </button>
                </div>
                {editingWakeStart && (
                  <div className="sched-editor-row">
                    <span className="sched-tray-label">Started</span>
                    <div className="sched-stepper">
                      <button
                        type="button"
                        className="sched-stepper-btn"
                        aria-label="Start 15 minutes earlier"
                        onClick={() => setWakeStartShiftMin((m) => m - 15)}
                      >
                        −15
                      </button>
                      <button
                        type="button"
                        className="sched-stepper-btn"
                        aria-label="Start 5 minutes earlier"
                        onClick={() => setWakeStartShiftMin((m) => m - 5)}
                      >
                        −5
                      </button>
                      <span className="sched-stepper-val">{formatClockTime(startIso, timeZone)}</span>
                      <button
                        type="button"
                        className="sched-stepper-btn"
                        aria-label="Start 5 minutes later"
                        disabled={Date.parse(baseStartIso) + (wakeStartShiftMin + 5) * 60_000 > endMs - 5 * 60_000}
                        onClick={() => setWakeStartShiftMin((m) => m + 5)}
                      >
                        +5
                      </button>
                      <button
                        type="button"
                        className="sched-stepper-btn"
                        aria-label="Start 15 minutes later"
                        disabled={Date.parse(baseStartIso) + (wakeStartShiftMin + 15) * 60_000 > endMs - 5 * 60_000}
                        onClick={() => setWakeStartShiftMin((m) => m + 15)}
                      >
                        +15
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
          <div className="sched-editor-row">
            <span className="sched-tray-label">{trayMeta[tray].label}</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes earlier"
                onClick={() => setOffsetMin((m) => Math.min(240, m + 15))}
              >
                −15
              </button>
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
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
                disabled={offsetMin <= 0}
                onClick={() => setOffsetMin((m) => Math.max(0, m - 15))}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-seg is-subtle" role="group" aria-label={`${trayMeta[tray].label} time`}>
            {OFFSETS.map((o) => (
              <button
                key={o}
                type="button"
                className={`sched-seg-btn${offsetMin === o ? ' is-active' : ''}`}
                aria-pressed={offsetMin === o}
                onClick={() => setOffsetMin(o)}
              >
                {o === 0 ? 'Now' : `${o}m ago`}
              </button>
            ))}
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
              className={`sched-btn ${showNightWakeGuard ? 'sched-btn-danger' : trayMeta[tray].btnCls}`}
              disabled={isBusy}
              onClick={confirmTray}
            >
              {showNightWakeGuard ? 'End night sleep anyway' : trayMeta[tray].confirm}
            </button>
          </div>
        </div>
      ) : (
        <>
        <div className={`rn-actions${rn.phase === 'night_sleep' && !rn.isAssumed && isMiddleOfNight ? ' is-night-guard' : ''}`}>
          {rn.phase === 'awake' && (
            <button
              type="button"
              className="sched-btn sched-btn-sleep"
              disabled={isBusy}
              onClick={() => openTray(rn.isFinalStretch ? 'start_bedtime' : 'start_nap')}
            >
              {rn.isFinalStretch ? 'Start Bedtime' : 'Start Nap'}
            </button>
          )}

          {rn.phase === 'napping' && rn.isAssumed && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => openTray('start_nap', rn.assumedSleepStartIso ?? undefined)}
              >
                Confirm nap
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

          {rn.phase === 'napping' && !rn.isAssumed && (
            <button
              type="button"
              className="sched-btn sched-btn-primary"
              disabled={isBusy}
              onClick={() => openTray('wake_up')}
            >
              She Woke Up
            </button>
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
        {rn.phase === 'napping' && rn.isAssumed && (
          <div className="rn-assumed-sub-action">
            <button
              type="button"
              className="sched-inline-link"
              disabled={isBusy}
              onClick={() => openTray('wake_up')}
            >
              Already woke up? Log wake time
            </button>
          </div>
        )}
        </>
      )}
    </section>
  );
}
