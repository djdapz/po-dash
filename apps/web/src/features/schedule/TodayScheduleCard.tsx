import { useEffect, useRef, useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  formatWakeCurveSummary,
  localWallClockToUtcDate,
  type ComputedDailySchedule,
  type ComputedFeed,
  type ScheduleTimelineRow,
  type SleepLog,
} from '@po/shared';
import { getNowMs } from '../../lib/clock';
import { buildDayFeedChainMeta, computeCarryOverExpiry } from '../../lib/dashboardMath';
import { formatClockTime, formatVol, toLocalTimeInputValue, type VolUnit } from '../../lib/format';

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
  onDismissAssumed: (assumedStartIso: string, reason?: 'awake' | 'removed') => void;
}

const NAP_DURATION_CHIPS = [30, 40, 45, 60, 90] as const;
const CATCHUP_OFFSETS = [0, 10, 20, 30, 45] as const;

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
  const [inlineAddNapKey, setInlineAddNapKey] = useState<string | null>(null);
  const [earlierDayExpanded, setEarlierDayExpanded] = useState<boolean>(false);
  const [draftStartShiftMin, setDraftStartShiftMin] = useState<number>(0);
  const [draftDurationMin, setDraftDurationMin] = useState<number | null>(null);
  const [catchUpMode, setCatchUpMode] = useState<'woke_nap' | 'napping' | 'day_start'>('napping');
  const [catchUpOffsetMin, setCatchUpOffsetMin] = useState<number>(0);
  const [catchUpStartTime, setCatchUpStartTime] = useState<string>('');
  const [catchUpEndTime, setCatchUpEndTime] = useState<string>('');
  const [catchUpCustomSingleTime, setCatchUpCustomSingleTime] = useState<string>('');
  const [catchUpUseCustomTime, setCatchUpUseCustomTime] = useState<boolean>(false);
  const catchUpRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (schedule.phase !== 'night_sleep' && earlierDayExpanded) {
      setEarlierDayExpanded(false);
    }
  }, [schedule.phase, earlierDayExpanded]);

  const roundMsTo5 = (ms: number) => Math.round(ms / (5 * 60_000)) * (5 * 60_000);

  const pickFeedFreeNapWindow = (
    windowStartMs: number,
    windowEndMs: number,
    spanFeeds: ComputedFeed[]
  ): { startMs: number; endMs: number } => {
    const busy = spanFeeds
      .map((f) => {
        const s = Date.parse(f.startedAt);
        return [s - 5 * 60_000, s + 25 * 60_000] as [number, number];
      })
      .filter(([s, e]) => e > windowStartMs && s < windowEndMs)
      .sort((a, b) => a[0] - b[0]);

    const freeGaps: Array<[number, number]> = [];
    let cursor = windowStartMs;
    for (const [bStart, bEnd] of busy) {
      if (bStart > cursor) freeGaps.push([cursor, Math.min(windowEndMs, bStart)]);
      cursor = Math.max(cursor, bEnd);
    }
    if (cursor < windowEndMs) freeGaps.push([cursor, windowEndMs]);

    const viable = freeGaps.filter(([s, e]) => e - s >= 30 * 60_000);
    if (viable.length > 0) {
      // Pick the longest feed-free gap so + Nap never opens with an overlap warning
      viable.sort((a, b) => b[1] - b[0] - (a[1] - a[0]));
      const [gStart, gEnd] = viable[0];
      const gapLen = gEnd - gStart;
      const desired = Math.min(60 * 60_000, Math.max(30 * 60_000, roundMsTo5(gapLen - 10 * 60_000)));
      const padStart = gapLen > desired + 10 * 60_000 ? 5 * 60_000 : 0;
      const startMs = roundMsTo5(gStart + padStart);
      const endMs = Math.min(gEnd, startMs + desired);
      if (endMs - startMs >= 20 * 60_000) {
        return { startMs, endMs };
      }
      return { startMs: gStart, endMs: Math.min(gEnd, gStart + desired) };
    }
    const fallbackStart = Math.max(windowStartMs, windowEndMs - 45 * 60_000);
    return { startMs: fallbackStart, endMs: windowEndMs };
  };

  const initCatchUpTimes = (startMs: number, endMs: number) => {
    const roundedEnd = Math.min(getNowMs(), roundMsTo5(endMs));
    const roundedStart = Math.min(roundedEnd - 5 * 60_000, roundMsTo5(startMs));
    setCatchUpStartTime(toLocalTimeInputValue(new Date(roundedStart), timeZone));
    setCatchUpEndTime(toLocalTimeInputValue(new Date(roundedEnd), timeZone));
    setCatchUpCustomSingleTime(toLocalTimeInputValue(new Date(roundedEnd), timeZone));
  };

  const addDaysToDateKey = (dateKey: string, delta: number): string => {
    const [y, m, d] = dateKey.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  };

  const wallTimeToCycleMs = (hhmm: string): number | null => {
    const match = hhmm.trim().match(/^(\d{2}):(\d{2})$/);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    const targetDateKey = hour < 7 ? addDaysToDateKey(cycleDate, 1) : cycleDate;
    const [year, month, day] = targetDateKey.split('-').map(Number);
    const dt = localWallClockToUtcDate({ year, month, day, hour, minute, second: 0 }, timeZone);
    return Number.isNaN(dt.getTime()) ? null : dt.getTime();
  };

  useEffect(() => {
    if (catchUpOpen) {
      catchUpRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const firstBtn = catchUpRef.current?.querySelector<HTMLButtonElement>('button');
      firstBtn?.focus({ preventScroll: true });
    }
  }, [catchUpOpen]);

  const totalDigested = feeds.reduce((s, f) => s + f.amountDigested, 0);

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

  const hasOpenOrAssumedNap =
    Boolean(schedule.activeSleepLog && schedule.activeSleepLog.kind === 'nap') ||
    Boolean(schedule.rightNow.phase === 'napping' && schedule.rightNow.assumedSleepStartIso);
  const isAddPastNapMode = inlineAddNapKey !== null || (catchUpMode === 'woke_nap' && !hasOpenOrAssumedNap);

  const catchUpTimeMs = catchUpUseCustomTime
    ? wallTimeToCycleMs(catchUpCustomSingleTime)
    : getNowMs() - catchUpOffsetMin * 60_000;
  const catchUpTimeIso = new Date(catchUpTimeMs ?? getNowMs()).toISOString();

  const pastNapStartMs = isAddPastNapMode ? wallTimeToCycleMs(catchUpStartTime) : null;
  const pastNapEndMs = isAddPastNapMode ? wallTimeToCycleMs(catchUpEndTime) : null;
  const pastNapNowMs = getNowMs();
  const pastNapDurMin =
    pastNapStartMs !== null && pastNapEndMs !== null && pastNapEndMs > pastNapStartMs
      ? Math.round((pastNapEndMs - pastNapStartMs) / 60_000)
      : null;
  const pastNapError: string | null = isAddPastNapMode
    ? pastNapStartMs === null || pastNapEndMs === null
      ? 'Enter valid start and end times'
      : pastNapEndMs <= pastNapStartMs
        ? 'End time must be after start time'
        : pastNapEndMs > pastNapNowMs + 60_000
          ? "Nap can't end in the future"
          : null
    : !catchUpUseCustomTime || catchUpTimeMs !== null
      ? null
      : 'Enter a valid time';
  const pastNapOverlapFeed =
    isAddPastNapMode && !pastNapError && pastNapStartMs !== null && pastNapEndMs !== null
      ? feeds.find((f) => {
          const fm = Date.parse(f.startedAt);
          return fm > pastNapStartMs + 5 * 60_000 && fm < pastNapEndMs - 5 * 60_000;
        }) ?? null
      : null;

  const applyCatchUp = () => {
    if (pastNapError) return;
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
      } else if (pastNapStartMs !== null && pastNapEndMs !== null) {
        onCreateSleep(
          'nap',
          new Date(pastNapStartMs).toISOString(),
          new Date(pastNapEndMs).toISOString()
        );
      }
    }
    setCatchUpOffsetMin(0);
    setCatchUpUseCustomTime(false);
    setInlineAddNapKey(null);
    onToggleCatchUp(false);
  };

  const renderAddNapFields = () => (
    <>
      <div className="sched-time-pair">
        <div className="sched-time-field">
          <label htmlFor="sched-nap-start">Start</label>
          <input
            id="sched-nap-start"
            type="time"
            className="sched-time-input"
            value={catchUpStartTime}
            onChange={(e) => setCatchUpStartTime(e.target.value)}
          />
        </div>
        <div className="sched-time-field">
          <label htmlFor="sched-nap-end">End</label>
          <input
            id="sched-nap-end"
            type="time"
            className="sched-time-input"
            value={catchUpEndTime}
            onChange={(e) => setCatchUpEndTime(e.target.value)}
          />
        </div>
      </div>
      <div className="sched-tray-head">
        <span className="sched-tray-label">Nap length</span>
        {pastNapDurMin !== null && (
          <span className="sched-num" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            {formatScheduleDuration(pastNapDurMin)}
          </span>
        )}
      </div>
      <div className="sched-seg is-subtle" role="group" aria-label="Completed nap length">
        {NAP_DURATION_CHIPS.map((d) => (
          <button
            key={d}
            type="button"
            className={`sched-seg-btn${pastNapDurMin === d ? ' is-active' : ''}`}
            aria-pressed={pastNapDurMin === d}
            onClick={() => {
              const now = getNowMs();
              const startMs = pastNapStartMs ?? roundMsTo5(now - d * 60_000);
              const candidateEnd = startMs + d * 60_000;
              if (candidateEnd <= now) {
                setCatchUpStartTime(toLocalTimeInputValue(new Date(startMs), timeZone));
                setCatchUpEndTime(toLocalTimeInputValue(new Date(candidateEnd), timeZone));
              } else {
                const clampedEnd = roundMsTo5(Math.min(now, candidateEnd));
                setCatchUpStartTime(toLocalTimeInputValue(new Date(clampedEnd - d * 60_000), timeZone));
                setCatchUpEndTime(toLocalTimeInputValue(new Date(clampedEnd), timeZone));
              }
            }}
          >
            {formatScheduleDuration(d)}
          </button>
        ))}
      </div>
      {pastNapError && (
        <div className="sched-overlap-warn" role="alert">
          {pastNapError}
        </div>
      )}
      {pastNapOverlapFeed && (
        <div className="sched-overlap-warn" role="status">
          Overlaps logged feed at {formatClockTime(pastNapOverlapFeed.startedAt, timeZone)}
        </div>
      )}
    </>
  );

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
              className="sched-btn sched-btn-danger"
              disabled={isBusy}
              onClick={() => {
                onDismissAssumed(row.startIso, 'removed');
                setDraftStartShiftMin(0);
                setDraftDurationMin(null);
                setExpandedRowId(null);
              }}
            >
              Remove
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
                const now = getNowMs();
                setExpandedRowId(null);
                setDraftStartShiftMin(0);
                setCatchUpMode(row.kind === 'sleep' ? 'napping' : 'woke_nap');
                setCatchUpUseCustomTime(false);
                initCatchUpTimes(now - 60 * 60_000, now);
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

  // Sequential daytime feed numbers across full timeline (kept consistent in Full Day & Feeds Only)
  const feedNumberByRowId = new Map<string, number>();
  let dayFeedSeq = 0;
  for (const r of schedule.timeline) {
    if (r.kind === 'eat' && !r.isNightFeed && r.title !== 'Continuation') {
      dayFeedSeq += 1;
      feedNumberByRowId.set(r.id, dayFeedSeq);
    }
  }

  const getDisplayTitle = (row: ScheduleTimelineRow): string => {
    const feedNum = feedNumberByRowId.get(row.id);
    if (feedNum !== undefined && (row.title === 'Feed' || row.title === 'Last feed')) {
      return `Feed ${feedNum}`;
    }
    return row.title;
  };

  // Place NOW divider strictly chronologically before the FIRST row starting after nowMs
  const nowInsertIdx = visibleRows.findIndex((r) => Date.parse(r.startIso) > nowMs);
  const nightStartIdx = visibleRows.findIndex((r) => r.isBedtime);

  const isConfirmedBedtime = schedule.activeSleepLog?.kind === 'night';
  const showFooterAsleep = !isConfirmedBedtime && schedule.phase !== 'night_sleep';

  const renderNowSep = (key = 'now-sep') => (
    <div key={key} className="sched-now-sep" role="separator">
      <span className="sched-now-pill">NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
      <span className="sched-now-line" />
    </div>
  );

  const renderTimelineItem = (
    row: ScheduleTimelineRow,
    prevVisibleRow: ScheduleTimelineRow | null,
    inNightSpan: boolean,
    showNowBefore: boolean
  ) => {
    const isPast = row.status === 'past';
    const isProj = row.status === 'proj';
    const isAssumed = row.status === 'assumed';
    const isNow = row.status === 'now';
    const feed = row.feed;
    const displayTitle = getDisplayTitle(row);
    const meta = feed ? chainById.get(feed.id) : undefined;
    // Only indent continuation when the immediately preceding visible row is its parent feed (never under a nap!)
    const indentUnderPrev = Boolean(
      meta?.isSameDayChild &&
        prevVisibleRow?.feed &&
        (prevVisibleRow.feed.id === feed?.parentFeedId || chainById.get(prevVisibleRow.feed.id)?.isSameDayChild)
    );
    const parentFeed = feed?.parentFeedId ? feedById.get(feed.parentFeedId) : null;
    const pendingCarry =
      feed && expiry && !expiry.isStale && expiry.latestFeed.id === feed.id ? expiry : null;
    const timeLabel = feed
      ? `${feed.startedAtInferred ? '~' : ''}${formatClockTime(feed.startedAt, timeZone)}`
      : `${isProj ? '~' : ''}${formatClockTime(row.startIso, timeZone)}`;

    const dotCls = `sched-tl-dot is-${row.kind}${isProj ? ' is-proj' : ''}${isAssumed ? ' is-assumed' : ''}${isNow ? ' is-now' : ''}`;
    const itemCls = [
      'sched-tl-item',
      indentUnderPrev ? 'is-carry-child' : '',
      isNow ? 'is-now' : '',
      inNightSpan && row.isNightFeed ? 'is-night-feed' : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (feed) {
      const hasCarryIn = Boolean(meta && meta.carriedInAmount > 0);
      const carryDetail =
        hasCarryIn && meta
          ? `incl. ${formatVol(meta.carriedInAmount, volUnit)} carryover${!indentUnderPrev && parentFeed ? ` from ${formatClockTime(parentFeed.startedAt, timeZone)}` : ''}`
          : '';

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
          {showNowBefore && renderNowSep(`now-${row.id}`)}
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
                <span className="sched-tl-title">{displayTitle}</span>
                {!inNightSpan && row.isNightFeed && row.title !== 'Night feed' && (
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
              </span>
              {carryDetail && <span className="sched-tl-detail">{carryDetail}</span>}
              {feed.note && <span className="web-feed-note">{feed.note}</span>}
            </span>
            <span className="sched-tl-val-col">
              <span className="sched-tl-val">{formatVol(feed.amountDigested, volUnit)}</span>
              <span className="sched-row-cue" aria-hidden="true">
                {expandedRowId === row.id ? '▴' : '▾'}
              </span>
            </span>
          </button>
          {renderEditor(row)}
        </div>
      );
    }

    const isExpandable = isAssumed || isProj || Boolean(row.sleepLog);
    const valueLabel = row.projectedMl
      ? `~${formatVol(row.projectedMl, volUnit)}`
      : row.isBedtime && isProj
        ? ''
        : `${isProj ? '~' : ''}${formatScheduleDuration(row.durationMin)}`;
    const displayDetail =
      row.kind === 'eat'
        ? row.detail.startsWith('Due now')
          ? 'Due now'
          : ''
        : '';

    return (
      <div key={row.id} className={itemCls}>
        {showNowBefore && renderNowSep(`now-${row.id}`)}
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
                <span className="sched-tl-title">{displayTitle}</span>
                {isAssumed && <span className="sched-tag sched-tag-muted">Assumed</span>}
                {row.wakeCapReason === 'bedtime_buffer' && (
                  <span className="sched-tag sched-tag-sleep">Bedtime cap</span>
                )}
              </span>
              {displayDetail && <span className="sched-tl-detail">{displayDetail}</span>}
            </span>
            <span className="sched-tl-val-col">
              <span className="sched-tl-val">{valueLabel}</span>
              <span className="sched-row-cue" aria-hidden="true">
                {expandedRowId === row.id ? '▴' : '▾'}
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
                <span className="sched-tl-title">{displayTitle}</span>
              </div>
              {displayDetail && <span className="sched-tl-detail">{displayDetail}</span>}
            </div>
            <div className="sched-tl-val-col">
              <span className="sched-tl-val">{valueLabel}</span>
            </div>
          </div>
        )}
        {renderEditor(row)}
      </div>
    );
  };

  return (
    <section className="card today-feeds-card today-schedule-card" aria-label="Today's schedule">
      <div className="sched-head">
        <div className="sched-head-info">
          <h2>Today&apos;s Schedule</h2>
          <p className="card-sub">
            {feeds.length} feed{feeds.length === 1 ? '' : 's'} • {formatVol(totalDigested, volUnit)}
          </p>
        </div>
        <div className="sched-head-actions">
          <button
            type="button"
            className="sched-btn sched-btn-secondary sched-btn-compact"
            aria-expanded={catchUpOpen}
            onClick={() => {
              if (!catchUpOpen) {
                const now = getNowMs();
                setInlineAddNapKey(null);
                setCatchUpMode(schedule.phase === 'napping' ? 'woke_nap' : 'napping');
                setCatchUpOffsetMin(0);
                setCatchUpUseCustomTime(false);
                initCatchUpTimes(now - 60 * 60_000, now);
              }
              onToggleCatchUp(!catchUpOpen);
            }}
          >
            Log sleep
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
          {isAddPastNapMode ? renderAddNapFields() : (
            <>
              <div className="sched-editor-row">
                <span className="sched-tray-label">
                  {catchUpMode === 'woke_nap' ? 'Woke at' : catchUpMode === 'napping' ? 'Started' : 'Woke'}
                </span>
                <button
                  type="button"
                  className="sched-inline-link"
                  onClick={() => {
                    if (!catchUpUseCustomTime) {
                      setCatchUpCustomSingleTime(
                        toLocalTimeInputValue(new Date(getNowMs() - catchUpOffsetMin * 60_000), timeZone)
                      );
                    }
                    setCatchUpUseCustomTime((v) => !v);
                  }}
                >
                  {catchUpUseCustomTime ? 'Use stepper' : 'Pick time'}
                </button>
              </div>
              {catchUpUseCustomTime ? (
                <div className="sched-time-field">
                  <label htmlFor="sched-sleep-time" className="sr-only">
                    {catchUpMode === 'woke_nap' ? 'Wake time' : 'Start time'}
                  </label>
                  <input
                    id="sched-sleep-time"
                    type="time"
                    className="sched-time-input"
                    value={catchUpCustomSingleTime}
                    onChange={(e) => setCatchUpCustomSingleTime(e.target.value)}
                  />
                  {pastNapError && (
                    <div className="sched-overlap-warn" role="alert">
                      {pastNapError}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="sched-editor-row">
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
                </>
              )}
            </>
          )}
          <div className="sched-confirm-row">
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setCatchUpUseCustomTime(false);
                onToggleCatchUp(false);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-primary"
              disabled={isBusy || Boolean(pastNapError)}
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
              Feed
            </span>
            <span className="sched-legend-key">
              <span className="sched-swatch is-play" />
              Awake
            </span>
            <span className="sched-legend-key">
              <span className="sched-swatch is-sleep" />
              Sleep
            </span>
          </div>
          <span>
            Wake: <span className="sched-num">{formatWakeCurveSummary(schedule.settings)}</span>
          </span>
        </div>
      </div>
      )}

      {feeds.length === 0 && (
        <div className="web-empty-state">No feeds logged yet for this 7 AM cycle.</div>
      )}

      <div className="sched-timeline">
        {filter === 'feeds' ? (
          <>
            {visibleRows.map((row, idx) =>
              renderTimelineItem(row, idx > 0 ? visibleRows[idx - 1] : null, false, idx === nowInsertIdx)
            )}
            {nowInsertIdx === -1 && visibleRows.length > 0 && renderNowSep('now-end-feeds')}
          </>
        ) : (
          (() => {
            type TimelineBlock =
              | { type: 'awake'; key: string; rows: ScheduleTimelineRow[]; feedRows: ScheduleTimelineRow[]; startMs: number; endMs: number; isProj: boolean; isNow: boolean }
              | { type: 'sleep'; key: string; row: ScheduleTimelineRow; startMs: number; endMs: number; isProj: boolean; isNow: boolean }
              | { type: 'night'; key: string; rows: ScheduleTimelineRow[]; startMs: number; endMs: number; isProj: boolean };

            const blocks: TimelineBlock[] = [];
            const daySlice = nightStartIdx === -1 ? visibleRows : visibleRows.slice(0, nightStartIdx);
            const nightSlice = nightStartIdx === -1 ? [] : visibleRows.slice(nightStartIdx);

            let run: ScheduleTimelineRow[] = [];
            const flushAwake = () => {
              if (run.length === 0) return;
              const startMs = Math.min(...run.map((r) => Date.parse(r.startIso)));
              const endMs = Math.max(...run.map((r) => Date.parse(r.endIso)));
              const isProj = run.every((r) => r.status === 'proj');
              const isNow = run.some((r) => r.status === 'now') || (!isProj && startMs <= nowMs && nowMs < endMs);
              blocks.push({
                type: 'awake',
                key: `awake-${run[0].id}`,
                rows: run,
                feedRows: run.filter((r) => r.kind === 'eat'),
                startMs,
                endMs,
                isProj,
                isNow,
              });
              run = [];
            };

            for (const r of daySlice) {
              if (r.kind === 'sleep') {
                flushAwake();
                const startMs = Date.parse(r.startIso);
                const endMs = Date.parse(r.endIso);
                blocks.push({
                  type: 'sleep',
                  key: `sleep-${r.id}`,
                  row: r,
                  startMs,
                  endMs,
                  isProj: r.status === 'proj' || r.status === 'assumed',
                  isNow: r.status === 'now',
                });
              } else {
                run.push(r);
              }
            }
            flushAwake();

            if (nightSlice.length > 0) {
              const startMs = Date.parse(nightSlice[0].startIso);
              const endMs = Math.max(...nightSlice.map((r) => Date.parse(r.endIso)));
              blocks.push({
                type: 'night',
                key: 'night-sleep-block',
                rows: nightSlice,
                startMs,
                endMs,
                isProj: nightSlice[0].status === 'proj',
              });
            }

            // Snap each awake block flush to adjacent sleep/night boundaries (zero phantom 5–20m gaps)
            for (let i = 0; i < blocks.length; i++) {
              const cur = blocks[i];
              if (cur.type !== 'awake') continue;
              const prev = i > 0 ? blocks[i - 1] : null;
              const next = i < blocks.length - 1 ? blocks[i + 1] : null;
              if (prev && prev.type === 'sleep' && prev.endMs <= cur.endMs) {
                cur.startMs = prev.endMs;
              }
              if (next && (next.type === 'sleep' || next.type === 'night') && next.startMs >= cur.startMs) {
                cur.endMs = next.startMs;
              }
            }

            const hasNightBlock = blocks.some((b) => b.type === 'night');
            const dayBlocksBeforeNight = hasNightBlock
              ? blocks.filter((b) => b.type !== 'night')
              : [];
            const canCollapseEarlier =
              schedule.phase === 'night_sleep' && hasNightBlock && dayBlocksBeforeNight.length > 0;
            const earlierFeedCount = dayBlocksBeforeNight.reduce(
              (s, b) => s + (b.type === 'awake' ? b.feedRows.length : 0),
              0
            );
            const earlierNapCount = dayBlocksBeforeNight.filter((b) => b.type === 'sleep').length;
            const blocksToRender =
              canCollapseEarlier && !earlierDayExpanded
                ? blocks.filter((b) => b.type === 'night')
                : blocks;

            let nowRendered = false;
            const rendered: React.ReactNode[] = [];

            if (canCollapseEarlier) {
              const summaryParts: string[] = [];
              if (earlierFeedCount > 0) {
                summaryParts.push(`${earlierFeedCount} feed${earlierFeedCount === 1 ? '' : 's'}`);
              }
              if (earlierNapCount > 0) {
                summaryParts.push(`${earlierNapCount} nap${earlierNapCount === 1 ? '' : 's'}`);
              }
              rendered.push(
                <button
                  key="earlier-today-toggle"
                  type="button"
                  className="sched-earlier-toggle"
                  aria-expanded={earlierDayExpanded}
                  onClick={() => {
                    setExpandedRowId(null);
                    setInlineAddNapKey(null);
                    setEarlierDayExpanded((v) => !v);
                  }}
                >
                  <span>
                    Earlier today
                    {summaryParts.length > 0 ? ` · ${summaryParts.join(' · ')}` : ''}
                  </span>
                  <span className="sched-row-cue" aria-hidden="true">
                    {earlierDayExpanded ? '▴' : '▾'}
                  </span>
                </button>
              );
            }

            for (const block of blocksToRender) {
              if (!nowRendered && nowMs < block.startMs) {
                rendered.push(renderNowSep(`now-before-${block.key}`));
                nowRendered = true;
              }

              const formatCompactRange = (sMs: number, eMs: number, proj: boolean): string => {
                const s = formatClockTime(new Date(sMs), timeZone);
                const e = formatClockTime(new Date(eMs), timeZone);
                const sMatch = s.match(/^(.*) (AM|PM)$/);
                const eMatch = e.match(/^(.*) (AM|PM)$/);
                const prefix = proj ? '~' : '';
                if (sMatch && eMatch && sMatch[2] === eMatch[2]) {
                  return `${prefix}${sMatch[1]}–${e}`;
                }
                return `${prefix}${s}–${e}`;
              };

              const renderSleepStateHeader = (row: ScheduleTimelineRow) => {
                const sMs = Date.parse(row.startIso);
                const eMs = Date.parse(row.endIso);
                const isProj = row.status === 'proj';
                const isAssumed = row.status === 'assumed';
                const isNow = row.status === 'now';
                const isExpandable = isAssumed || isProj || Boolean(row.sleepLog);
                const wakeByShort =
                  !row.isBedtime && (isNow || isProj) && row.detail.startsWith('Wake by ')
                    ? row.detail.split(' · ')[0]
                    : '';
                let metaText = '';
                if (row.isBedtime) {
                  metaText = `${isProj || isAssumed ? '~' : ''}${formatClockTime(row.startIso, timeZone)}`;
                } else if (isNow || isProj) {
                  metaText = `${isProj ? '~' : ''}${formatClockTime(row.startIso, timeZone)}${wakeByShort ? ` · ${wakeByShort}` : ''}`;
                } else {
                  metaText = formatCompactRange(sMs, eMs, false);
                }
                const durText =
                  row.isBedtime && isProj
                    ? ''
                    : `${isProj ? '~' : ''}${formatScheduleDuration(row.durationMin)}`;
                const content = (
                  <>
                    <span className="sched-state-head-left">
                      <span className="sched-state-head-label is-sleep">{row.title}</span>
                      {isAssumed && <span className="sched-tag sched-tag-muted">Assumed</span>}
                      {row.wakeCapReason === 'bedtime_buffer' && (
                        <span className="sched-tag sched-tag-sleep">Bedtime cap</span>
                      )}
                      <span className="sched-state-head-meta">{metaText}</span>
                    </span>
                    <span className="sched-state-head-right">
                      {durText && <span className="sched-state-head-dur">{durText}</span>}
                      {isExpandable && (
                        <span className="sched-row-cue" aria-hidden="true">
                          {expandedRowId === row.id ? '▴' : '▾'}
                        </span>
                      )}
                    </span>
                  </>
                );
                return (
                  <div key={row.id} className="sched-sleep-state-item">
                    {isExpandable ? (
                      <button
                        type="button"
                        className="sched-state-head sched-state-head-btn"
                        aria-expanded={expandedRowId === row.id}
                        onClick={() => openRowEditor(row)}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="sched-state-head">{content}</div>
                    )}
                    {renderEditor(row)}
                  </div>
                );
              };

              if (block.type === 'awake') {
                const playRows = block.rows.filter((r) => r.kind === 'play');
                const windDownPlay = playRows.find((r) => r.title.startsWith('Wind-down')) ?? null;
                const kickerLabel = windDownPlay ? windDownPlay.title : 'Awake';
                const totalMin = Math.max(1, Math.round((block.endMs - block.startMs) / 60_000));
                const startStr = `${block.isProj ? '~' : ''}${formatClockTime(new Date(block.startMs), timeZone)}`;
                const endStr = `${block.isProj ? '~' : ''}${formatClockTime(new Date(block.endMs), timeZone)}`;
                const metaText = block.isNow
                  ? startStr
                  : formatCompactRange(block.startMs, block.endMs, block.isProj);
                const elapsedMin = Math.max(0, Math.round((nowMs - block.startMs) / 60_000));
                const durText = block.isNow
                  ? formatScheduleDuration(elapsedMin)
                  : `${block.isProj ? '~' : ''}${formatScheduleDuration(totalMin)}`;

                const awakeChildren: React.ReactNode[] = [];
                let prevFeed: ScheduleTimelineRow | null = null;
                for (const feedRow of block.feedRows) {
                  const feedStartMs = Date.parse(feedRow.startIso);
                  const showBeforeFeed = !nowRendered && (feedRow.status === 'now' || feedStartMs >= nowMs);
                  if (showBeforeFeed) nowRendered = true;
                  awakeChildren.push(renderTimelineItem(feedRow, prevFeed, false, showBeforeFeed));
                  prevFeed = feedRow;
                }
                if (!nowRendered && nowMs < block.endMs) {
                  awakeChildren.push(renderNowSep(`now-end-${block.key}`));
                  nowRendered = true;
                }

                const windowEndMs = Math.min(block.endMs, nowMs);
                const canAddNapHere = !block.isProj && windowEndMs - block.startMs >= 60 * 60_000;
                const isInlineAddOpen = inlineAddNapKey === block.key;
                const spanLoggedFeeds = block.feedRows
                  .map((fr) => fr.feed)
                  .filter((f): f is ComputedFeed => Boolean(f));

                rendered.push(
                  <div
                    key={block.key}
                    className={`sched-awake-span${block.isProj ? ' is-proj' : ''}${block.isNow ? ' is-now' : ''}`}
                    data-testid="awake-span"
                  >
                    <div className="sched-state-head">
                      <span className="sched-state-head-left">
                        <span className="sched-state-head-label is-awake">{kickerLabel}</span>
                        <span className="sched-state-head-meta">{metaText}</span>
                      </span>
                      <span className="sched-state-head-right">
                        <span className="sched-state-head-dur">{durText}</span>
                        {canAddNapHere && (
                          <button
                            type="button"
                            className="sched-kicker-add-btn"
                            aria-expanded={isInlineAddOpen}
                            aria-label={`Add nap between ${startStr} and ${endStr}`}
                            onClick={() => {
                              if (isInlineAddOpen) {
                                setInlineAddNapKey(null);
                                return;
                              }
                              const picked = pickFeedFreeNapWindow(block.startMs, windowEndMs, spanLoggedFeeds);
                              onToggleCatchUp(false);
                              setExpandedRowId(null);
                              setCatchUpMode('woke_nap');
                              setCatchUpUseCustomTime(false);
                              initCatchUpTimes(picked.startMs, picked.endMs);
                              setInlineAddNapKey(block.key);
                            }}
                          >
                            {isInlineAddOpen ? 'Cancel' : '+ Nap'}
                          </button>
                        )}
                      </span>
                    </div>
                    {isInlineAddOpen && (
                      <div className="sched-tl-editor sched-inline-nap-editor" aria-label="Log sleep">
                        {renderAddNapFields()}
                        <div className="sched-confirm-row">
                          <button
                            type="button"
                            className="sched-btn sched-btn-secondary"
                            onClick={() => setInlineAddNapKey(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="sched-btn sched-btn-primary"
                            disabled={isBusy || Boolean(pastNapError)}
                            onClick={applyCatchUp}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    )}
                    {awakeChildren}
                  </div>
                );
              } else if (block.type === 'sleep') {
                const showAfterNap =
                  !nowRendered && (block.isNow || (block.startMs <= nowMs && nowMs < block.endMs));
                if (showAfterNap) nowRendered = true;
                rendered.push(
                  <div
                    key={block.key}
                    className={`sched-sleep-span${block.isProj ? ' is-proj' : ''}${block.isNow ? ' is-now' : ''}`}
                    data-testid="sleep-span"
                  >
                    {renderSleepStateHeader(block.row)}
                    {showAfterNap && renderNowSep(`now-in-${block.key}`)}
                  </div>
                );
              } else {
                const nightChildren: React.ReactNode[] = [];
                let prevNight: ScheduleTimelineRow | null = null;
                block.rows.forEach((nRow, nIdx) => {
                  if (nIdx === 0) {
                    nightChildren.push(renderSleepStateHeader(nRow));
                    return;
                  }
                  const showBeforeNightRow =
                    !nowRendered && Date.parse(nRow.startIso) > nowMs;
                  if (showBeforeNightRow) nowRendered = true;
                  nightChildren.push(renderTimelineItem(nRow, prevNight, true, showBeforeNightRow));
                  prevNight = nRow;
                });
                if (!nowRendered) {
                  nightChildren.push(renderNowSep('now-end-night'));
                  nowRendered = true;
                }
                rendered.push(
                  <div
                    key={block.key}
                    className={`sched-night-span${block.isProj ? ' is-proj' : ''}`}
                    data-testid="night-sleep-span"
                  >
                    {nightChildren}
                  </div>
                );
              }
            }

            if (!nowRendered && blocks.length > 0) {
              rendered.push(renderNowSep('now-end-day'));
            }

            return rendered;
          })()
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
        {showFooterAsleep && (
          <span>
            Asleep{' '}
            <strong className="sched-num-med">
              ~{formatClockTime(schedule.projectedAsleepIso, timeZone)}
            </strong>
          </span>
        )}
      </div>
    </section>
  );
}
