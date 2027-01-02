import { useEffect, useRef, useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  formatWakeCurveSummary,
  type ComputedDailySchedule,
  type ComputedFeed,
  type ScheduleTimelineRow,
  type SleepLog,
} from '@po/shared';
import { getNowMs } from '../../lib/clock';
import { buildDayFeedChainMeta, computeCarryOverExpiry } from '../../lib/dashboardMath';
import { formatClockTime, formatVol, type VolUnit } from '../../lib/format';

interface TodayScheduleCardProps {
  schedule: ComputedDailySchedule;
  feeds: ComputedFeed[];
  allFeeds: ComputedFeed[];
  cycleDate: string;
  volUnit: VolUnit;
  timeZone: string;
  guidelineMinMl: number;
  guidelineMaxMl: number;
  catchUpOpen: boolean;
  isBusy: boolean;
  onToggleCatchUp: (open: boolean) => void;
  onOpenSettings: () => void;
  onEditFeed: (feed: ComputedFeed) => void;
  onDeleteFeed: (feed: ComputedFeed) => void;
  onStartFeed: (prefill: { bottleMl?: number | null }) => void;
  onCreateSleep: (kind: 'nap' | 'night' | 'day_wake', startedAtIso: string, endedAtIso?: string | null) => void;
  onUpdateSleep: (id: string, patch: { startedAt?: string; endedAt?: string | null }) => void;
  onDeleteSleep: (sleep: SleepLog) => void;
  onDismissAssumed: (assumedStartIso: string) => void;
}

const NAP_DURATION_CHIPS = [30, 40, 45, 60, 90] as const;
const CATCHUP_OFFSETS = [0, 10, 20, 30, 45] as const;
const CATCHUP_DURATIONS = [30, 45, 60, 90] as const;

export function TodayScheduleCard({
  schedule,
  feeds,
  allFeeds,
  cycleDate,
  volUnit,
  timeZone,
  guidelineMinMl,
  guidelineMaxMl,
  catchUpOpen,
  isBusy,
  onToggleCatchUp,
  onOpenSettings,
  onEditFeed,
  onDeleteFeed,
  onStartFeed,
  onCreateSleep,
  onUpdateSleep,
  onDeleteSleep,
  onDismissAssumed,
}: TodayScheduleCardProps) {
  const [filter, setFilter] = useState<'full' | 'feeds'>('full');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [draftStartShiftMin, setDraftStartShiftMin] = useState<number>(0);
  const [draftDurationMin, setDraftDurationMin] = useState<number | null>(null);
  const [catchUpMode, setCatchUpMode] = useState<'woke_nap' | 'napping' | 'day_start'>('napping');
  const [catchUpOffsetMin, setCatchUpOffsetMin] = useState<number>(0);
  const [catchUpNapDurMin, setCatchUpNapDurMin] = useState<number>(60);
  const catchUpRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (catchUpOpen) {
      catchUpRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const firstBtn = catchUpRef.current?.querySelector<HTMLButtonElement>('button');
      firstBtn?.focus({ preventScroll: true });
    }
  }, [catchUpOpen]);

  const totalKcal = feeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0);
  const totalDigested = feeds.reduce((s, f) => s + f.amountDigested, 0);
  const totalEmesis = feeds.reduce((s, f) => s + f.emesisMl, 0);

  const chainMeta = buildDayFeedChainMeta(feeds);
  const chainById = new Map<string, (typeof chainMeta)[number]>();
  feeds.forEach((f, idx) => chainById.set(f.id, chainMeta[idx]));
  const feedById = new Map<string, ComputedFeed>();
  allFeeds.forEach((f) => feedById.set(f.id, f));
  const expiry = computeCarryOverExpiry(allFeeds);

  const visibleRows =
    filter === 'feeds'
      ? schedule.timeline.filter((r) => r.kind === 'eat')
      : schedule.timeline;

  const stripStartMs = Date.parse(schedule.dayStartIso);
  const stripEndMs = Math.max(stripStartMs + 2 * 3600_000, Date.parse(schedule.dayEndIso));
  const stripSpanMs = stripEndMs - stripStartMs;
  const nowMs = Date.parse(schedule.nowIso);
  const nowPct = Math.max(0, Math.min(100, ((nowMs - stripStartMs) / stripSpanMs) * 100));

  const projectedStatus: 'below' | 'in' | 'above' =
    schedule.projectedTotalMl < guidelineMinMl
      ? 'below'
      : schedule.projectedTotalMl > guidelineMaxMl
        ? 'above'
        : 'in';

  const catchUpTimeIso = new Date(getNowMs() - catchUpOffsetMin * 60_000).toISOString();

  const applyCatchUp = () => {
    if (catchUpMode === 'napping') {
      onCreateSleep('nap', catchUpTimeIso, null);
    } else if (catchUpMode === 'day_start') {
      onCreateSleep('day_wake', catchUpTimeIso, catchUpTimeIso);
    } else {
      // Woke from nap — NEVER silently logs a day_wake!
      if (schedule.activeSleepLog && schedule.activeSleepLog.kind === 'nap') {
        onUpdateSleep(schedule.activeSleepLog.id, { endedAt: catchUpTimeIso });
      } else if (schedule.rightNow.phase === 'napping' && schedule.rightNow.assumedSleepStartIso) {
        onCreateSleep('nap', schedule.rightNow.assumedSleepStartIso, catchUpTimeIso);
      } else {
        const endMs = Date.parse(catchUpTimeIso);
        const startIso = new Date(endMs - catchUpNapDurMin * 60_000).toISOString();
        onCreateSleep('nap', startIso, catchUpTimeIso);
      }
    }
    setCatchUpOffsetMin(0);
    onToggleCatchUp(false);
  };

  const openRowEditor = (row: ScheduleTimelineRow) => {
    if (expandedRowId === row.id) {
      setExpandedRowId(null);
      return;
    }
    setDraftStartShiftMin(0);
    if (row.sleepLog?.kind === 'nap' && row.sleepLog.endedAt) {
      const dur = Math.max(
        10,
        Math.round((Date.parse(row.sleepLog.endedAt) - Date.parse(row.sleepLog.startedAt)) / 60_000)
      );
      setDraftDurationMin(dur);
    } else if (row.status === 'assumed' && !row.isBedtime && !row.id.startsWith('assumed-active-nap-')) {
      const dur = Math.max(
        15,
        Math.round((Date.parse(row.endIso) - Date.parse(row.startIso)) / 60_000)
      );
      setDraftDurationMin(dur);
    } else {
      setDraftDurationMin(null);
    }
    setExpandedRowId(row.id);
  };

  const renderEditor = (row: ScheduleTimelineRow) => {
    if (expandedRowId !== row.id) return null;
    const maxNowMs = getNowMs();

    // Expanded logged feed actions (compact, matches sleep rows!)
    if (row.feed) {
      const feed = row.feed;
      const timeLabel = `${feed.startedAtInferred ? '~' : ''}${formatClockTime(feed.startedAt, timeZone)}`;
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-actions">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              aria-label={`Edit feed at ${timeLabel}`}
              onClick={() => {
                setExpandedRowId(null);
                onEditFeed(feed);
              }}
            >
              Edit feed
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-danger"
              aria-label={`Delete feed at ${timeLabel}`}
              onClick={() => {
                setExpandedRowId(null);
                onDeleteFeed(feed);
              }}
            >
              Delete feed
            </button>
          </div>
        </div>
      );
    }

    if (row.status === 'assumed') {
      const baseStartMs = Date.parse(row.startIso);
      const shiftedStartMs = Math.min(maxNowMs, baseStartMs + draftStartShiftMin * 60_000);
      const shiftedStartIso = new Date(shiftedStartMs).toISOString();

      if (row.isBedtime) {
        return (
          <div className="sched-tl-editor">
            <div className="sched-editor-row">
              <span className="sched-tray-label">Fell asleep at</span>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 15)}
                >
                  −15
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 5)}
                >
                  −5
                </button>
                <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes later"
                  disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                  onClick={() => setDraftStartShiftMin((m) => m + 5)}
                >
                  +5
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes later"
                  disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                  onClick={() => setDraftStartShiftMin((m) => m + 15)}
                >
                  +15
                </button>
              </div>
            </div>
            <div className="sched-editor-actions">
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => {
                  onCreateSleep('night', shiftedStartIso, null);
                  setDraftStartShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Confirm asleep
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                disabled={isBusy}
                onClick={() => {
                  onDismissAssumed(row.startIso);
                  setExpandedRowId(null);
                }}
              >
                Still awake
              </button>
            </div>
          </div>
        );
      }

      const isActiveAssumedNap = row.id.startsWith('assumed-active-nap-');
      if (isActiveAssumedNap) {
        return (
          <div className="sched-tl-editor">
            <div className="sched-editor-row">
              <span className="sched-tray-label">Fell asleep at</span>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 15)}
                >
                  −15
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 5)}
                >
                  −5
                </button>
                <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes later"
                  disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                  onClick={() => setDraftStartShiftMin((m) => m + 5)}
                >
                  +5
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes later"
                  disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                  onClick={() => setDraftStartShiftMin((m) => m + 15)}
                >
                  +15
                </button>
              </div>
            </div>
            <div className="sched-editor-actions">
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => {
                  onCreateSleep('nap', shiftedStartIso, null);
                  setDraftStartShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Confirm napping
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                disabled={isBusy}
                onClick={() => {
                  onDismissAssumed(row.startIso);
                  setExpandedRowId(null);
                }}
              >
                Still awake
              </button>
            </div>
          </div>
        );
      }

      // Past assumed nap — independent Start time + Duration chips + End time!
      const durMin = draftDurationMin ?? Math.max(15, row.durationMin);
      const endMs = Math.min(maxNowMs, shiftedStartMs + durMin * 60_000);
      const endIso = new Date(endMs).toISOString();
      const overlappingFeed = feeds.find((f) => {
        const fm = Date.parse(f.startedAt);
        return fm > shiftedStartMs + 5 * 60_000 && fm < endMs - 5 * 60_000;
      });
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Started</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 15 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 5 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 5)}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 5 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 5)}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 15 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>

          <div className="sched-editor-row">
            <span className="sched-tray-label">
              Length <span className="sched-num">({formatClockTime(shiftedStartIso, timeZone)}–{formatClockTime(endIso, timeZone)})</span>
            </span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes shorter"
                disabled={isBusy || durMin <= 15}
                onClick={() => setDraftDurationMin(Math.max(15, durMin - 5))}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatScheduleDuration(durMin)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes longer"
                disabled={isBusy || shiftedStartMs + (durMin + 5) * 60_000 > maxNowMs}
                onClick={() => setDraftDurationMin(Math.min(240, durMin + 5))}
              >
                +5
              </button>
            </div>
          </div>

          <div className="sched-seg is-subtle" role="group" aria-label="Quick nap length">
            {NAP_DURATION_CHIPS.map((d) => (
              <button
                key={d}
                type="button"
                className={`sched-seg-btn${durMin === d ? ' is-active' : ''}`}
                disabled={isBusy || shiftedStartMs + d * 60_000 > maxNowMs}
                onClick={() => setDraftDurationMin(d)}
              >
                {formatScheduleDuration(d)}
              </button>
            ))}
          </div>

          {overlappingFeed && (
            <div className="sched-overlap-warn" role="status">
              Overlaps logged feed at {formatClockTime(overlappingFeed.startedAt, timeZone)}
            </div>
          )}

          <div className="sched-editor-actions">
            <button
              type="button"
              className="sched-btn sched-btn-good"
              disabled={isBusy}
              onClick={() => {
                onCreateSleep('nap', shiftedStartIso, endIso);
                setDraftStartShiftMin(0);
                setDraftDurationMin(null);
                setExpandedRowId(null);
              }}
            >
              Confirm nap ({formatScheduleDuration(Math.round((endMs - shiftedStartMs) / 60_000))})
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setDraftStartShiftMin(0);
                setDraftDurationMin(null);
                setExpandedRowId(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    if (row.sleepLog && row.sleepLog.kind === 'day_wake') {
      const wake = row.sleepLog;
      const baseStartMs = Date.parse(wake.startedAt);
      const shiftedMs = Math.min(maxNowMs, baseStartMs + draftStartShiftMin * 60_000);
      const shiftedIso = new Date(shiftedMs).toISOString();
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Woke for the day</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 5)}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(shiftedIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="5 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 5)}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-editor-actions">
            {draftStartShiftMin !== 0 && (
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => {
                  onUpdateSleep(wake.id, { startedAt: shiftedIso, endedAt: shiftedIso });
                  setDraftStartShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Save time
              </button>
            )}
            <button
              type="button"
              className="sched-btn sched-btn-danger"
              disabled={isBusy}
              onClick={() => {
                onDeleteSleep(wake);
                setExpandedRowId(null);
              }}
            >
              Delete morning wake
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setDraftStartShiftMin(0);
                setExpandedRowId(null);
              }}
            >
              {draftStartShiftMin !== 0 ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      );
    }

    if (row.sleepLog && row.sleepLog.kind === 'night') {
      const night = row.sleepLog;
      const baseStartMs = Date.parse(night.startedAt);
      const shiftedMs = Math.min(maxNowMs, baseStartMs + draftStartShiftMin * 60_000);
      const shiftedIso = new Date(shiftedMs).toISOString();
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Fell asleep at</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift bedtime 15 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift bedtime 5 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 5)}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(shiftedIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift bedtime 5 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 5)}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift bedtime 15 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-editor-actions">
            {draftStartShiftMin !== 0 && (
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => {
                  onUpdateSleep(night.id, { startedAt: shiftedIso });
                  setDraftStartShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Save bedtime
              </button>
            )}
            <button
              type="button"
              className="sched-btn sched-btn-danger"
              disabled={isBusy}
              onClick={() => {
                onDeleteSleep(night);
                setExpandedRowId(null);
              }}
            >
              Delete bedtime
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setDraftStartShiftMin(0);
                setExpandedRowId(null);
              }}
            >
              {draftStartShiftMin !== 0 ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      );
    }

    if (row.sleepLog && row.sleepLog.kind === 'nap') {
      const nap = row.sleepLog;
      const baseStartMs = Date.parse(nap.startedAt);
      const shiftedStartMs = Math.min(maxNowMs, baseStartMs + draftStartShiftMin * 60_000);
      const shiftedStartIso = new Date(shiftedStartMs).toISOString();
      const isCompleted = nap.endedAt !== null;
      const baseDurMin = isCompleted
        ? Math.max(10, Math.round((Date.parse(nap.endedAt!) - baseStartMs) / 60_000))
        : null;
      const durMin = isCompleted ? (draftDurationMin ?? baseDurMin ?? 45) : null;
      const endMs = durMin !== null ? Math.min(maxNowMs, shiftedStartMs + durMin * 60_000) : null;
      const endIso = endMs !== null ? new Date(endMs).toISOString() : null;
      const hasChanges =
        draftStartShiftMin !== 0 || (isCompleted && durMin !== null && durMin !== baseDurMin);
      const overlappingFeed =
        endMs !== null
          ? feeds.find((f) => {
              const fm = Date.parse(f.startedAt);
              return fm > shiftedStartMs + 5 * 60_000 && fm < endMs - 5 * 60_000;
            })
          : null;

      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Started</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 15 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 5 minutes earlier"
                disabled={isBusy}
                onClick={() => setDraftStartShiftMin((m) => m - 5)}
              >
                −5
              </button>
              <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 5 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 5) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 5)}
              >
                +5
              </button>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Start 15 minutes later"
                disabled={isBusy || baseStartMs + (draftStartShiftMin + 15) * 60_000 > maxNowMs}
                onClick={() => setDraftStartShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>

          {isCompleted && durMin !== null && endIso && (
            <>
              <div className="sched-editor-row">
                <span className="sched-tray-label">
                  Length <span className="sched-num">(ended {formatClockTime(endIso, timeZone)})</span>
                </span>
                <div className="sched-stepper">
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="5 minutes shorter"
                    disabled={isBusy || durMin <= 10}
                    onClick={() => setDraftDurationMin(Math.max(10, durMin - 5))}
                  >
                    −5
                  </button>
                  <span className="sched-stepper-val">{formatScheduleDuration(durMin)}</span>
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="5 minutes longer"
                    disabled={isBusy || shiftedStartMs + (durMin + 5) * 60_000 > maxNowMs}
                    onClick={() => setDraftDurationMin(Math.min(240, durMin + 5))}
                  >
                    +5
                  </button>
                </div>
              </div>
              <div className="sched-seg is-subtle" role="group" aria-label="Quick nap length">
                {NAP_DURATION_CHIPS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`sched-seg-btn${durMin === d ? ' is-active' : ''}`}
                    disabled={isBusy || shiftedStartMs + d * 60_000 > maxNowMs}
                    onClick={() => setDraftDurationMin(d)}
                  >
                    {formatScheduleDuration(d)}
                  </button>
                ))}
              </div>
            </>
          )}

          {overlappingFeed && (
            <div className="sched-overlap-warn" role="status">
              Overlaps logged feed at {formatClockTime(overlappingFeed.startedAt, timeZone)}
            </div>
          )}

          <div className="sched-editor-actions">
            {hasChanges && (
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                disabled={isBusy}
                onClick={() => {
                  onUpdateSleep(nap.id, {
                    startedAt: shiftedStartIso,
                    endedAt: endIso,
                  });
                  setDraftStartShiftMin(0);
                  setDraftDurationMin(null);
                  setExpandedRowId(null);
                }}
              >
                Save changes
              </button>
            )}
            <button
              type="button"
              className="sched-btn sched-btn-danger"
              disabled={isBusy}
              onClick={() => {
                onDeleteSleep(nap);
                setExpandedRowId(null);
              }}
            >
              Delete nap
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setDraftStartShiftMin(0);
                setDraftDurationMin(null);
                setExpandedRowId(null);
              }}
            >
              {hasChanges ? 'Cancel' : 'Close'}
            </button>
          </div>
        </div>
      );
    }

    if (row.status === 'proj') {
      const startMs = Math.min(maxNowMs, getNowMs() + draftStartShiftMin * 60_000);
      const startIso = new Date(startMs).toISOString();
      return (
        <div className="sched-tl-editor">
          {row.kind === 'sleep' && (
            <div className="sched-editor-row">
              <span className="sched-tray-label">Started</span>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 15)}
                >
                  −15
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes earlier"
                  disabled={isBusy}
                  onClick={() => setDraftStartShiftMin((m) => m - 5)}
                >
                  −5
                </button>
                <span className="sched-stepper-val">{formatClockTime(startIso, timeZone)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="5 minutes later"
                  disabled={isBusy || draftStartShiftMin >= 0}
                  onClick={() => setDraftStartShiftMin((m) => Math.min(0, m + 5))}
                >
                  +5
                </button>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes later"
                  disabled={isBusy || draftStartShiftMin >= 0}
                  onClick={() => setDraftStartShiftMin((m) => Math.min(0, m + 15))}
                >
                  +15
                </button>
              </div>
            </div>
          )}
          <div className="sched-editor-actions">
            {row.kind === 'eat' && (
              <button
                type="button"
                className="sched-btn sched-btn-primary"
                onClick={() => {
                  onStartFeed({ bottleMl: row.projectedMl ?? null });
                  setExpandedRowId(null);
                }}
              >
                Log feed
              </button>
            )}
            {row.kind === 'sleep' && (
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => {
                  onCreateSleep(row.isBedtime ? 'night' : 'nap', startIso, null);
                  setDraftStartShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                {row.isBedtime ? 'Start bedtime' : 'Start nap'} ({formatClockTime(startIso, timeZone)})
              </button>
            )}
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setExpandedRowId(null);
                setDraftStartShiftMin(0);
                setCatchUpMode(row.kind === 'sleep' ? 'napping' : 'woke_nap');
                onToggleCatchUp(true);
              }}
            >
              Log past sleep
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  // Place NOW divider strictly chronologically before the FIRST row starting after nowMs
  const nowInsertIdx = visibleRows.findIndex((r) => Date.parse(r.startIso) > nowMs);

  const isConfirmedBedtime = schedule.activeSleepLog?.kind === 'night';

  return (
    <section className="card today-feeds-card today-schedule-card" aria-label="Today's schedule">
      <div className="sched-head">
        <div className="sched-head-info">
          <h2>Today&apos;s Schedule</h2>
          <p className="card-sub">
            {feeds.length} feed{feeds.length === 1 ? '' : 's'} •{' '}
            {formatVol(totalDigested, volUnit)} digested
            {totalKcal > 0 ? ` • ${Math.round(totalKcal)} kcal` : ''}
            {totalEmesis > 0 ? ` • ${formatVol(totalEmesis, volUnit)} emesis` : ''}
          </p>
        </div>
        <div className="sched-head-actions">
          <button
            type="button"
            className="sched-btn sched-btn-secondary sched-btn-compact"
            aria-expanded={catchUpOpen}
            onClick={() => {
              if (!catchUpOpen) {
                setCatchUpMode(schedule.phase === 'napping' ? 'woke_nap' : 'napping');
                setCatchUpOffsetMin(0);
              }
              onToggleCatchUp(!catchUpOpen);
            }}
          >
            Log sleep
          </button>
          <button
            type="button"
            className="sched-btn sched-btn-secondary sched-btn-compact"
            onClick={onOpenSettings}
          >
            Settings
          </button>
        </div>
      </div>

      {catchUpOpen && (
        <div ref={catchUpRef} className="sched-tray" aria-label="Log sleep">
          <div className="sched-seg" role="group" aria-label="Sleep event type">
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
              Finished nap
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
            <span className="sched-tray-label">
              {catchUpMode === 'woke_nap' ? 'Woke at' : catchUpMode === 'napping' ? 'Started' : 'Woke'}
            </span>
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
              <span className="sched-stepper-val">{formatClockTime(catchUpTimeIso, timeZone)}</span>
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
          <div className="sched-seg is-subtle" role="group" aria-label="Sleep time presets">
            {CATCHUP_OFFSETS.map((o) => (
              <button
                key={o}
                type="button"
                className={`sched-seg-btn${catchUpOffsetMin === o ? ' is-active' : ''}`}
                aria-pressed={catchUpOffsetMin === o}
                onClick={() => setCatchUpOffsetMin(o)}
              >
                {o === 0 ? 'Now' : `${o}m ago`}
              </button>
            ))}
          </div>
          {catchUpMode === 'woke_nap' &&
            !(schedule.activeSleepLog && schedule.activeSleepLog.kind === 'nap') &&
            !(schedule.rightNow.phase === 'napping' && schedule.rightNow.assumedSleepStartIso) && (
              <>
                <div className="sched-tray-head">
                  <span className="sched-tray-label">Nap length</span>
                  <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                    {formatClockTime(
                      new Date(Date.parse(catchUpTimeIso) - catchUpNapDurMin * 60_000).toISOString(),
                      timeZone
                    )}
                    –{formatClockTime(catchUpTimeIso, timeZone)}
                  </span>
                </div>
                <div className="sched-seg is-subtle" role="group" aria-label="Completed nap length">
                  {CATCHUP_DURATIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`sched-seg-btn${catchUpNapDurMin === d ? ' is-active' : ''}`}
                      aria-pressed={catchUpNapDurMin === d}
                      onClick={() => setCatchUpNapDurMin(d)}
                    >
                      {formatScheduleDuration(d)}
                    </button>
                  ))}
                </div>
              </>
            )}
          <div className="sched-confirm-row">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => onToggleCatchUp(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-primary"
              disabled={isBusy}
              onClick={applyCatchUp}
            >
              Save
            </button>
          </div>
        </div>
      )}

      <div className="sched-seg is-subtle" role="group" aria-label="Schedule timeline filter">
        <button
          type="button"
          className={`sched-seg-btn${filter === 'full' ? ' is-active' : ''}`}
          aria-pressed={filter === 'full'}
          onClick={() => {
            setFilter('full');
            setExpandedRowId(null);
          }}
        >
          Full Day
        </button>
        <button
          type="button"
          className={`sched-seg-btn${filter === 'feeds' ? ' is-active' : ''}`}
          aria-pressed={filter === 'feeds'}
          onClick={() => {
            setFilter('feeds');
            setExpandedRowId(null);
          }}
        >
          Feeds Only
        </button>
      </div>

      {/* Slim proportional Eat / Play / Sleep rhythm strip (hidden in Feeds Only mode) */}
      {filter === 'full' && (
      <div className="sched-strip-wrap">
        <div className="sched-strip" aria-hidden="true">
          {schedule.timeline.flatMap((r) => {
            const s = Math.max(stripStartMs, Date.parse(r.startIso));
            const e = Math.min(stripEndMs, Date.parse(r.endIso));
            if (e <= s) return [];
            // Split active 'now' rows at nowMs so elapsed time is solid and upcoming remainder is translucent
            if (r.status === 'now' && s < nowMs && e > nowMs) {
              const leftA = ((s - stripStartMs) / stripSpanMs) * 100;
              const widthA = ((nowMs - s) / stripSpanMs) * 100;
              const leftB = ((nowMs - stripStartMs) / stripSpanMs) * 100;
              const widthB = ((e - nowMs) / stripSpanMs) * 100;
              return [
                <div
                  key={`strip-${r.id}-a`}
                  className={`sched-strip-seg is-${r.kind}`}
                  style={{ left: `${leftA.toFixed(2)}%`, width: `${widthA.toFixed(2)}%` }}
                />,
                <div
                  key={`strip-${r.id}-b`}
                  className={`sched-strip-seg is-${r.kind} is-proj`}
                  style={{ left: `${leftB.toFixed(2)}%`, width: `${widthB.toFixed(2)}%` }}
                />,
              ];
            }
            const leftPct = ((s - stripStartMs) / stripSpanMs) * 100;
            const widthPct = ((e - s) / stripSpanMs) * 100;
            const projCls = r.status === 'proj' || r.status === 'assumed' ? ' is-proj' : '';
            return [
              <div
                key={`strip-${r.id}`}
                className={`sched-strip-seg is-${r.kind}${projCls}`}
                style={{ left: `${leftPct.toFixed(2)}%`, width: `${widthPct.toFixed(2)}%` }}
              />,
            ];
          })}
          <div className="sched-strip-now" style={{ left: `${nowPct.toFixed(1)}%` }} />
        </div>
        <div className="sched-strip-legend">
          <div className="sched-legend-keys">
            <span className="sched-legend-key">
              <span className="sched-swatch is-eat" />
              Eat
            </span>
            <span className="sched-legend-key">
              <span className="sched-swatch is-play" />
              Play
            </span>
            <span className="sched-legend-key">
              <span className="sched-swatch is-sleep" />
              Sleep
            </span>
          </div>
          <span className="sched-num">{formatWakeCurveSummary(schedule.settings)}</span>
        </div>
      </div>
      )}

      {feeds.length === 0 && (
        <div className="web-empty-state">No feeds logged yet for this 7 AM cycle.</div>
      )}

      <div className="sched-timeline">
        {visibleRows.map((row, rowIdx) => {
          const showNow = rowIdx === nowInsertIdx;
          const isPast = row.status === 'past';
          const isProj = row.status === 'proj';
          const isAssumed = row.status === 'assumed';
          const feed = row.feed;
          const meta = feed ? chainById.get(feed.id) : undefined;
          const prevRow = rowIdx > 0 ? visibleRows[rowIdx - 1] : null;
          // Only indent continuation when the immediately preceding visible row is its parent feed (never under a nap!)
          const indentUnderPrev = Boolean(
            meta?.isSameDayChild &&
              prevRow?.feed &&
              (prevRow.feed.id === feed?.parentFeedId || chainById.get(prevRow.feed.id)?.isSameDayChild)
          );
          const parentFeed = feed?.parentFeedId ? feedById.get(feed.parentFeedId) : null;
          const pendingCarry =
            feed && expiry && !expiry.isStale && expiry.latestFeed.id === feed.id ? expiry : null;
          const timeLabel = feed
            ? `${feed.startedAtInferred ? '~' : ''}${formatClockTime(feed.startedAt, timeZone)}`
            : `${isProj ? '~' : ''}${formatClockTime(row.startIso, timeZone)}`;

          const dotCls = `sched-tl-dot is-${row.kind}${isProj ? ' is-proj' : ''}${isAssumed ? ' is-assumed' : ''}`;
          const itemCls = [
            'sched-tl-item',
            indentUnderPrev ? 'is-carry-child' : '',
          ]
            .filter(Boolean)
            .join(' ');

          if (feed) {
            return (
              <div
                key={row.id}
                className={itemCls}
                style={
                  indentUnderPrev && meta
                    ? ({ '--carry-depth': meta.visualDepth } as React.CSSProperties)
                    : undefined
                }
              >
                {showNow && (
                  <div className="sched-now-sep" role="separator">
                    <span className="sched-now-pill">NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
                    <span className="sched-now-line" />
                  </div>
                )}
                <button
                  type="button"
                  className="sched-tl-row sched-tl-row-btn is-past"
                  aria-expanded={expandedRowId === row.id}
                  onClick={() => openRowEditor(row)}
                >
                  <span className="sched-tl-time">
                    {indentUnderPrev ? '↳ ' : ''}
                    {timeLabel}
                  </span>
                  <span className="sched-tl-dot-col">
                    <span className={dotCls} />
                  </span>
                  <span className="sched-tl-main">
                    <span className="sched-tl-title-line">
                      <span className="sched-tl-title">{row.title}</span>
                      {row.isNightFeed && row.title !== 'Night feed' && (
                        <span className="sched-tag sched-tag-sleep">Night feed</span>
                      )}
                      {meta?.carriedInFromPriorDay && (
                        <span className="sched-tag sched-tag-muted">From prior day</span>
                      )}
                      {meta?.isChainEnd && (
                        <span className="sched-tag sched-tag-good">
                          {formatVol(meta.chainDigested, volUnit)} combined
                        </span>
                      )}
                      {pendingCarry && feed.amountCarriedOver > 0 && (
                        <span
                          className={`sched-tag ${pendingCarry.status === 'expired' ? 'sched-tag-danger' : 'sched-tag-warn'}`}
                        >
                          {formatVol(feed.amountCarriedOver, volUnit)} carryover
                          {pendingCarry.isExpired ? ' · expired' : ' · pending'}
                        </span>
                      )}
                      {feed.amountTubed > 0 && (
                        <span className="sched-tag sched-tag-muted">
                          {formatVol(feed.amountTubed, volUnit)} tubed
                        </span>
                      )}
                      {feed.emesisMl > 0 && (
                        <span className="sched-tag sched-tag-danger">
                          {formatVol(feed.emesisMl, volUnit)} emesis
                        </span>
                      )}
                    </span>
                    <span className="sched-tl-detail">
                      of {formatVol(feed.bottleMl, volUnit)}
                      {meta && meta.carriedInAmount > 0
                        ? ` (incl. ${formatVol(meta.carriedInAmount, volUnit)} carryover${!indentUnderPrev && parentFeed ? ` from ${formatClockTime(parentFeed.startedAt, timeZone)}` : ''})`
                        : ''}
                      {feed.digestedKcal !== null ? ` · ${Math.round(feed.digestedKcal)} kcal` : ''}
                      {feed.additions.length > 0 ? ` · ${feed.additions.join(', ')}` : ''}
                    </span>
                    {feed.note && <span className="web-feed-note">{feed.note}</span>}
                  </span>
                  <span className="sched-tl-val-col">
                    <span className="sched-tl-val">{formatVol(feed.amountDigested, volUnit)} digested</span>
                    <span className="sched-tl-val-sub">
                      Logged <span className="sched-row-cue" aria-hidden="true">{expandedRowId === row.id ? '▴' : '▾'}</span>
                    </span>
                  </span>
                </button>
                {renderEditor(row)}
              </div>
            );
          }

          const isExpandable =
            isAssumed ||
            isProj ||
            Boolean(row.sleepLog);
          const valueLabel = row.projectedMl
            ? `~${formatVol(row.projectedMl, volUnit)}`
            : row.isBedtime && isProj
              ? `~${formatClockTime(row.startIso, timeZone)}`
              : `${isProj ? '~' : ''}${formatScheduleDuration(row.durationMin)}`;
          const subLabel =
            row.status === 'assumed'
              ? 'Assumed'
              : row.status === 'now'
                ? row.kind === 'sleep'
                  ? 'Sleeping'
                  : 'Active'
                : row.status === 'past'
                  ? row.kind === 'play'
                    ? 'Play'
                    : 'Logged'
                  : row.kind === 'eat'
                    ? 'Eat'
                    : row.kind === 'play'
                      ? 'Play'
                      : row.isBedtime
                        ? 'Bedtime'
                        : 'Nap';

          return (
            <div key={row.id} className="sched-tl-item">
              {showNow && (
                <div className="sched-now-sep" role="separator">
                  <span className="sched-now-pill">NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
                  <span className="sched-now-line" />
                </div>
              )}
              {isExpandable ? (
                <button
                  type="button"
                  className={`sched-tl-row sched-tl-row-btn${isPast ? ' is-past' : ''}`}
                  aria-expanded={expandedRowId === row.id}
                  onClick={() => openRowEditor(row)}
                >
                  <span className="sched-tl-time">{timeLabel}</span>
                  <span className="sched-tl-dot-col">
                    <span className={dotCls} />
                  </span>
                  <span className="sched-tl-main">
                    <span className="sched-tl-title-line">
                      <span className="sched-tl-title">{row.title}</span>
                      {isAssumed && <span className="sched-tag sched-tag-muted">Assumed</span>}
                      {row.isShortNap && <span className="sched-tag sched-tag-warn">Short nap</span>}
                      {row.wakeCapReason === 'bedtime_buffer' && (
                        <span className="sched-tag sched-tag-sleep">Bedtime cap</span>
                      )}
                    </span>
                    <span className="sched-tl-detail">{row.detail}</span>
                  </span>
                  <span className="sched-tl-val-col">
                    <span className="sched-tl-val">{valueLabel}</span>
                    <span className="sched-tl-val-sub">
                      {subLabel}{' '}
                      <span className="sched-row-cue" aria-hidden="true">
                        {expandedRowId === row.id ? '▴' : '▾'}
                      </span>
                    </span>
                  </span>
                </button>
              ) : (
                <div className={`sched-tl-row${isPast ? ' is-past' : ''}`}>
                  <span className="sched-tl-time">{timeLabel}</span>
                  <span className="sched-tl-dot-col">
                    <span className={dotCls} />
                  </span>
                  <div className="sched-tl-main">
                    <div className="sched-tl-title-line">
                      <span className="sched-tl-title">{row.title}</span>
                    </div>
                    <span className="sched-tl-detail">{row.detail}</span>
                  </div>
                  <div className="sched-tl-val-col">
                    <span className="sched-tl-val">{valueLabel}</span>
                    <span className="sched-tl-val-sub">{subLabel}</span>
                  </div>
                </div>
              )}
              {renderEditor(row)}
            </div>
          );
        })}
        {nowInsertIdx === -1 && visibleRows.length > 0 && (
          <div className="sched-now-sep" role="separator">
            <span className="sched-now-pill">NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
            <span className="sched-now-line" />
          </div>
        )}
      </div>

      <div className="sched-footer">
        <span>
          Projected:{' '}
          <strong className="sched-num-med">~{formatVol(schedule.projectedTotalMl, volUnit)}</strong>
          {schedule.projectedOvernightRemainingMl > 0 && schedule.phase !== 'night_sleep' && (
            <span className="sched-footer-split">
              {' '}
              ({formatVol(schedule.projectedDaytimeMl, volUnit)} day +{' '}
              {formatVol(schedule.projectedOvernightRemainingMl, volUnit)} night)
            </span>
          )}{' '}
          <span
            className={`sched-tag ${
              projectedStatus === 'below' ? 'sched-tag-warn' : 'sched-tag-good'
            }`}
          >
            {projectedStatus === 'below'
              ? 'Below min'
              : projectedStatus === 'above'
                ? 'Above goal'
                : 'In goal'}
          </span>
        </span>
        <span>
          Asleep{' '}
          <strong className="sched-num-med">
            {isConfirmedBedtime ? '' : '~'}
            {formatClockTime(schedule.projectedAsleepIso, timeZone)}
          </strong>
        </span>
      </div>
    </section>
  );
}
