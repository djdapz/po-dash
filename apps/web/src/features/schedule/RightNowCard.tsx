import { useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  type ComputedDailySchedule,
  type EarlyWakePlan,
} from '@po/shared';
import { formatClockTime, formatVol, type VolUnit } from '../../lib/format';

type TrayKind = 'start_nap' | 'wake_up' | 'start_bedtime' | 'wake_day' | 'confirm_bedtime';

interface RightNowCardProps {
  schedule: ComputedDailySchedule;
  timeZone: string;
  volUnit: VolUnit;
  earlyWakeOpen: boolean;
  previewEarlyPlan: EarlyWakePlan;
  isBusy: boolean;
  onChangeEarlyWakeOpen: (open: boolean) => void;
  onChangePreviewPlan: (plan: EarlyWakePlan) => void;
  onCreateSleep: (kind: 'nap' | 'night' | 'day_wake', startedAtIso: string) => void;
  onEndSleep: (sleepId: string, endedAtIso: string, openEarlyIfShort: boolean) => void;
  onCompleteAssumedNap: (startedAtIso: string, endedAtIso: string, openEarlyIfShort: boolean) => void;
  onOpenCatchUp: () => void;
  onStartFeed: (bottleMl: number) => void;
}

const OFFSETS = [0, 5, 10, 15] as const;

export function RightNowCard({
  schedule,
  timeZone,
  volUnit,
  earlyWakeOpen,
  previewEarlyPlan,
  isBusy,
  onChangeEarlyWakeOpen,
  onChangePreviewPlan,
  onCreateSleep,
  onEndSleep,
  onCompleteAssumedNap,
  onOpenCatchUp,
  onStartFeed,
}: RightNowCardProps) {
  const [tray, setTray] = useState<TrayKind | null>(null);
  const [offsetMin, setOffsetMin] = useState<number>(0);
  const [bedtimeShiftMin, setBedtimeShiftMin] = useState<number>(0);

  const rn = schedule.rightNow;
  const activeSleep = schedule.activeSleepLog;

  const confirmTray = () => {
    if (!tray) return;
    if (tray === 'confirm_bedtime') {
      const baseMs = rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : Date.now();
      const clampedMs = Math.min(Date.now(), baseMs + bedtimeShiftMin * 60_000);
      onCreateSleep('night', new Date(clampedMs).toISOString());
      setTray(null);
      setBedtimeShiftMin(0);
      return;
    }
    const atIso = new Date(Date.now() - offsetMin * 60_000).toISOString();
    if (tray === 'start_nap') {
      onCreateSleep('nap', atIso);
    } else if (tray === 'start_bedtime') {
      onCreateSleep('night', atIso);
    } else if (tray === 'wake_day') {
      onCreateSleep('day_wake', atIso);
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
  };

  // Early-wake panel only appears when explicitly triggered from Napping or right after confirming a short nap wake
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
                  onClick={() => onStartFeed(ew.fullBottleMl)}
                >
                  Log Feed (~{formatVol(ew.fullBottleMl, volUnit)})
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
                <div className="ew-option-impact">{ew.planASummary}</div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'A' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('A')}
                  >
                    {previewEarlyPlan === 'A' ? '✓ Previewing Plan A' : 'Preview Plan A'}
                  </button>
                </div>
              </div>
              <div className="ew-option">
                <div className="ew-option-title">
                  Plan B: Bridge bottle ~{formatVol(ew.bridgeBottleMl, volUnit)} now
                </div>
                <div className="ew-option-impact">{ew.planBSummary}</div>
                <div className="ew-option-cta">
                  <button
                    type="button"
                    className={`sched-btn ${previewEarlyPlan === 'B' ? 'sched-btn-primary' : 'sched-btn-secondary'}`}
                    onClick={() => onChangePreviewPlan('B')}
                  >
                    {previewEarlyPlan === 'B' ? '✓ Previewing Plan B' : 'Preview Plan B'}
                  </button>
                  <button
                    type="button"
                    className="sched-btn sched-btn-secondary"
                    onClick={() => onStartFeed(ew.bridgeBottleMl)}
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
                    onClick={() => onStartFeed(ew.bridgeBottleMl)}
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
    rn.phase === 'night_sleep' && rn.isAssumed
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

  const trayMeta: Record<TrayKind, { label: string; confirm: string; btnCls: string }> = {
    start_nap: { label: 'Started nap', confirm: 'Confirm nap start', btnCls: 'sched-btn-sleep' },
    start_bedtime: { label: 'Fell asleep', confirm: 'Start night sleep', btnCls: 'sched-btn-sleep' },
    confirm_bedtime: { label: 'Fell asleep at', confirm: 'Confirm asleep', btnCls: 'sched-btn-sleep' },
    wake_up: { label: 'Woke up', confirm: 'Confirm woke up', btnCls: 'sched-btn-primary' },
    wake_day: { label: 'Woke for the day', confirm: 'Start today’s plan', btnCls: 'sched-btn-primary' },
  };

  return (
    <section className={`card rn-card ${cardAccentCls}`} aria-label="Right now sleep and wake status">
      <div className="rn-head">
        <h2 className="rn-phase-label">{rn.phaseLabel}</h2>
        {statusTag ? (
          <span className={`sched-tag ${statusTag.cls}`}>{statusTag.text}</span>
        ) : (
          <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
            {formatClockTime(schedule.nowIso, timeZone)}
          </span>
        )}
      </div>

      <div>
        <div className="rn-headline">{rn.headline}</div>
        <div className="rn-sub">{rn.subText}</div>
      </div>

      <div>
        <div className="rn-bar-track">
          <div className={barFillCls} style={{ width: `${Math.min(100, Math.max(4, rn.progressPct))}%` }} />
        </div>
        <div className="rn-bar-meta">
          <span>{rn.leftLabel}</span>
          <span>{rn.rightLabel}</span>
        </div>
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
              <span className="sched-stepper-val">
                {formatClockTime(
                  new Date(
                    Math.min(
                      Date.now(),
                      (rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : Date.now()) +
                        bedtimeShiftMin * 60_000
                    )
                  ).toISOString(),
                  timeZone
                )}
              </span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
                disabled={
                  isBusy ||
                  (rn.assumedSleepStartIso ? Date.parse(rn.assumedSleepStartIso) : Date.now()) +
                    (bedtimeShiftMin + 15) * 60_000 >
                    Date.now()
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
          <div className="sched-tray-head">
            <span className="sched-tray-label">{trayMeta[tray].label}</span>
            <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              {offsetMin === 0 ? 'Right now' : `${offsetMin}m ago`}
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
                onClick={onOpenCatchUp}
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
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() => onChangeEarlyWakeOpen(true)}
              >
                Woke early?
              </button>
            </>
          )}

          {rn.phase === 'night_sleep' && (
            <>
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => openTray('wake_day')}
              >
                Woke for the Day
              </button>
              {rn.isAssumed ? (
                <button
                  type="button"
                  className="sched-btn sched-btn-sleep"
                  disabled={isBusy}
                  onClick={() => openTray('confirm_bedtime')}
                >
                  Confirm Bedtime
                </button>
              ) : (
                <button
                  type="button"
                  className="sched-btn sched-btn-secondary"
                  onClick={() => onStartFeed(schedule.nextFeedTargetMl)}
                >
                  Log Night Feed
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
