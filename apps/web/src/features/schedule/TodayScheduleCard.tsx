import { useState } from 'react';
import '../../styles/schedule.css';
import {
  formatScheduleDuration,
  formatWakeCurveSummary,
  type ComputedDailySchedule,
  type ComputedFeed,
  type ScheduleTimelineRow,
  type SleepLog,
} from '@po/shared';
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
}

export function TodayScheduleCard({
  schedule,
  feeds,
  allFeeds,
  cycleDate,
  volUnit,
  timeZone,
  guidelineMinMl,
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
}: TodayScheduleCardProps) {
  const [filter, setFilter] = useState<'full' | 'feeds'>('full');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [assumedShiftMin, setAssumedShiftMin] = useState<number>(0);
  const [catchUpMode, setCatchUpMode] = useState<'woke' | 'napping' | 'day_start'>('woke');
  const [catchUpOffsetMin, setCatchUpOffsetMin] = useState<number>(0);

  const totalKcal = feeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0);
  const totalDigested = feeds.reduce((s, f) => s + f.amountDigested, 0);
  const totalEmesis = feeds.reduce((s, f) => s + f.emesisMl, 0);

  const chainMeta = buildDayFeedChainMeta(feeds);
  const chainById = new Map<string, (typeof chainMeta)[number]>();
  feeds.forEach((f, idx) => chainById.set(f.id, chainMeta[idx]));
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

  const inGoal = schedule.projectedTotalMl >= guidelineMinMl;
  const catchUpTimeIso = new Date(Date.now() - catchUpOffsetMin * 60_000).toISOString();

  const applyCatchUp = () => {
    if (catchUpMode === 'napping') {
      onCreateSleep('nap', catchUpTimeIso, null);
    } else if (catchUpMode === 'day_start') {
      onCreateSleep('day_wake', catchUpTimeIso, catchUpTimeIso);
    } else {
      if (schedule.activeSleepLog && schedule.activeSleepLog.kind === 'nap') {
        onUpdateSleep(schedule.activeSleepLog.id, { endedAt: catchUpTimeIso });
      } else {
        onCreateSleep('day_wake', catchUpTimeIso, catchUpTimeIso);
      }
    }
    setCatchUpOffsetMin(0);
    onToggleCatchUp(false);
  };

  const shiftSleep = (sleep: SleepLog, deltaMin: number) => {
    const startMs = Date.parse(sleep.startedAt) + deltaMin * 60_000;
    const endMs = sleep.endedAt ? Date.parse(sleep.endedAt) + deltaMin * 60_000 : null;
    onUpdateSleep(sleep.id, {
      startedAt: new Date(startMs).toISOString(),
      endedAt: endMs !== null ? new Date(endMs).toISOString() : null,
    });
  };

  const renderEditor = (row: ScheduleTimelineRow) => {
    if (expandedRowId !== row.id) return null;

    if (row.status === 'assumed') {
      const baseStartMs = Date.parse(row.startIso);
      const baseEndMs = Date.parse(row.endIso);
      const maxStartMs = Date.now();
      const shiftedStartMs = Math.min(maxStartMs, baseStartMs + assumedShiftMin * 60_000);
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
                  onClick={() => setAssumedShiftMin((m) => m - 15)}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes later"
                  disabled={isBusy || baseStartMs + (assumedShiftMin + 15) * 60_000 > maxStartMs}
                  onClick={() => setAssumedShiftMin((m) => m + 15)}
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
                  setAssumedShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Confirm asleep
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() => {
                  setAssumedShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Cancel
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
                  onClick={() => setAssumedShiftMin((m) => m - 15)}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatClockTime(shiftedStartIso, timeZone)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="15 minutes later"
                  disabled={isBusy || baseStartMs + (assumedShiftMin + 15) * 60_000 > maxStartMs}
                  onClick={() => setAssumedShiftMin((m) => m + 15)}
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
                  setAssumedShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Confirm napping
              </button>
              <button
                type="button"
                className="sched-btn sched-btn-secondary"
                onClick={() => {
                  setAssumedShiftMin(0);
                  setExpandedRowId(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        );
      }

      const shiftedEndIso = new Date(baseEndMs + assumedShiftMin * 60_000).toISOString();
      const startClock = formatClockTime(shiftedStartIso, timeZone);
      const endClock = formatClockTime(shiftedEndIso, timeZone);
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Nap window</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift nap 15 minutes earlier"
                disabled={isBusy}
                onClick={() => setAssumedShiftMin((m) => m - 15)}
              >
                −15
              </button>
              <span className="sched-stepper-val">
                {startClock.replace(':00 ', ' ')}–{endClock.replace(':00 ', ' ')}
              </span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift nap 15 minutes later"
                disabled={isBusy}
                onClick={() => setAssumedShiftMin((m) => m + 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-editor-actions">
            <button
              type="button"
              className="sched-btn sched-btn-good"
              disabled={isBusy}
              onClick={() => {
                onCreateSleep('nap', shiftedStartIso, shiftedEndIso);
                setAssumedShiftMin(0);
                setExpandedRowId(null);
              }}
            >
              Confirm nap
            </button>
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setAssumedShiftMin(0);
                setExpandedRowId(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    if (row.sleepLog && row.sleepLog.kind === 'night') {
      const night = row.sleepLog;
      const startClock = formatClockTime(night.startedAt, timeZone);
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
                onClick={() => shiftSleep(night, -15)}
              >
                −15
              </button>
              <span className="sched-stepper-val">{startClock}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift bedtime 15 minutes later"
                disabled={isBusy || Date.parse(night.startedAt) + 15 * 60_000 > Date.now()}
                onClick={() => shiftSleep(night, 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-editor-actions">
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
              onClick={() => setExpandedRowId(null)}
            >
              Done
            </button>
          </div>
        </div>
      );
    }

    if (row.sleepLog && row.sleepLog.kind === 'nap') {
      const nap = row.sleepLog;
      const startClock = formatClockTime(nap.startedAt, timeZone);
      const endClock = nap.endedAt ? formatClockTime(nap.endedAt, timeZone) : 'now';
      return (
        <div className="sched-tl-editor">
          <div className="sched-editor-row">
            <span className="sched-tray-label">Shift nap window</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift nap 15 minutes earlier"
                disabled={isBusy}
                onClick={() => shiftSleep(nap, -15)}
              >
                −15
              </button>
              <span className="sched-stepper-val">
                {startClock.replace(':00 ', ' ')}–{endClock.replace(':00 ', ' ')}
              </span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="Shift nap 15 minutes later"
                disabled={isBusy}
                onClick={() => shiftSleep(nap, 15)}
              >
                +15
              </button>
            </div>
          </div>
          <div className="sched-editor-actions">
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
              onClick={() => setExpandedRowId(null)}
            >
              Done
            </button>
          </div>
        </div>
      );
    }

    if (row.status === 'proj') {
      return (
        <div className="sched-tl-editor">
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
                Log this feed
              </button>
            )}
            {row.kind === 'sleep' && (
              <button
                type="button"
                className="sched-btn sched-btn-sleep"
                disabled={isBusy}
                onClick={() => {
                  onCreateSleep(row.isBedtime ? 'night' : 'nap', new Date().toISOString(), null);
                  setExpandedRowId(null);
                }}
              >
                {row.isBedtime ? 'Start bedtime now' : 'Start nap now'}
              </button>
            )}
            <button
              type="button"
              className="sched-btn sched-btn-secondary"
              onClick={() => {
                setExpandedRowId(null);
                onToggleCatchUp(true);
              }}
            >
              Adjust time
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  let nowInserted = false;

  return (
    <section className="card today-feeds-card today-schedule-card" aria-label="Today's schedule">
      <div className="sched-head">
        <div className="sched-head-info">
          <h2>Today&apos;s Schedule</h2>
          <p className="card-sub">
            Cycle {cycleDate} • {feeds.length} feed{feeds.length === 1 ? '' : 's'} •{' '}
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
            onClick={() => onToggleCatchUp(!catchUpOpen)}
          >
            Catch up
          </button>
          <button
            type="button"
            className="sched-btn sched-btn-secondary sched-btn-compact"
            onClick={onOpenSettings}
          >
            Targets
          </button>
        </div>
      </div>

      {catchUpOpen && (
        <div className="sched-tray" aria-label="Catch up schedule">
          <span className="sched-tray-label">
            Snap the day to what just happened (no need to backfill missed blocks)
          </span>
          <div className="sched-seg" role="group" aria-label="Catch up state">
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'woke' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'woke'}
              onClick={() => setCatchUpMode('woke')}
            >
              Woke up
            </button>
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'napping' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'napping'}
              onClick={() => setCatchUpMode('napping')}
            >
              Napping
            </button>
            <button
              type="button"
              className={`sched-seg-btn${catchUpMode === 'day_start' ? ' is-active' : ''}`}
              aria-pressed={catchUpMode === 'day_start'}
              onClick={() => setCatchUpMode('day_start')}
            >
              Day start
            </button>
          </div>
          <div className="sched-editor-row">
            <span className="sched-tray-label">Time</span>
            <div className="sched-stepper">
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes earlier"
                onClick={() => setCatchUpOffsetMin((m) => Math.min(360, m + 15))}
              >
                −15
              </button>
              <span className="sched-stepper-val">{formatClockTime(catchUpTimeIso, timeZone)}</span>
              <button
                type="button"
                className="sched-stepper-btn"
                aria-label="15 minutes later"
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
              Apply &amp; reroute day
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

      {/* Slim proportional Eat / Play / Sleep rhythm strip */}
      <div className="sched-strip-wrap">
        <div className="sched-strip" aria-hidden="true">
          {schedule.timeline.map((r) => {
            const s = Math.max(stripStartMs, Date.parse(r.startIso));
            const e = Math.min(stripEndMs, Date.parse(r.endIso));
            if (e <= s) return null;
            const w = ((e - s) / stripSpanMs) * 100;
            const projCls = r.status === 'proj' || r.status === 'assumed' ? ' is-proj' : '';
            return (
              <div
                key={`strip-${r.id}`}
                className={`sched-strip-seg is-${r.kind}${projCls}`}
                style={{ width: `${w.toFixed(2)}%` }}
              />
            );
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

      {feeds.length === 0 && (
        <div className="web-empty-state">No feeds logged yet for this 7 AM cycle.</div>
      )}

      <div className="sched-timeline">
        {visibleRows.map((row) => {
          let showNow = false;
          if (!nowInserted && row.status !== 'past' && row.status !== 'assumed') {
            nowInserted = true;
            showNow = true;
          }

          const isPast = row.status === 'past';
          const isProj = row.status === 'proj';
          const isAssumed = row.status === 'assumed';
          const feed = row.feed;
          const meta = feed ? chainById.get(feed.id) : undefined;
          const pendingCarry =
            feed && expiry && !expiry.isStale && expiry.latestFeed.id === feed.id ? expiry : null;
          const timeLabel = feed
            ? `${feed.startedAtInferred ? '~' : ''}${formatClockTime(feed.startedAt, timeZone)}`
            : `${isProj ? '~' : ''}${formatClockTime(row.startIso, timeZone)}`;

          const dotCls = `sched-tl-dot is-${row.kind}${isProj ? ' is-proj' : ''}${isAssumed ? ' is-assumed' : ''}`;
          const itemCls = [
            'sched-tl-item',
            meta?.isSameDayChild ? 'is-carry-child' : '',
          ]
            .filter(Boolean)
            .join(' ');

          if (feed) {
            return (
              <div
                key={row.id}
                className={itemCls}
                style={
                  meta?.isSameDayChild
                    ? ({ '--carry-depth': meta.visualDepth } as React.CSSProperties)
                    : undefined
                }
              >
                {showNow && (
                  <div className="sched-now-sep" role="separator">
                    <span>NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
                    <span className="sched-now-line" />
                  </div>
                )}
                <div className="sched-tl-row is-past">
                  <span className="sched-tl-time">
                    {meta?.isSameDayChild ? '↳ ' : ''}
                    {timeLabel}
                  </span>
                  <span className="sched-tl-dot-col">
                    <span className={dotCls} />
                  </span>
                  <div className="sched-tl-main">
                    <div className="sched-tl-title-line">
                      <span className="sched-tl-title">{row.title}</span>
                      {row.isNightFeed && <span className="sched-tag sched-tag-sleep">Night feed</span>}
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
                          {formatVol(feed.amountCarriedOver, volUnit)} carry over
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
                    </div>
                    <span className="sched-tl-detail">
                      of {formatVol(feed.bottleMl, volUnit)}
                      {meta && meta.carriedInAmount > 0
                        ? ` (incl. ${formatVol(meta.carriedInAmount, volUnit)} carryover)`
                        : ''}
                      {feed.digestedKcal !== null ? ` · ${Math.round(feed.digestedKcal)} kcal` : ''}
                      {feed.additions.length > 0 ? ` · ${feed.additions.join(', ')}` : ''}
                    </span>
                    {feed.note && <span className="web-feed-note">{feed.note}</span>}
                  </div>
                  <div className="sched-tl-val-col">
                    <span className="sched-tl-val">{formatVol(feed.amountDigested, volUnit)} digested</span>
                    <span className="sched-tl-val-sub">Logged</span>
                  </div>
                </div>
                <div className="sched-feed-actions">
                  <button
                    type="button"
                    className="feed-action-btn"
                    aria-label={`Edit feed at ${timeLabel}`}
                    onClick={() => onEditFeed(feed)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="feed-action-btn feed-action-danger"
                    aria-label={`Delete feed at ${timeLabel}`}
                    onClick={() => onDeleteFeed(feed)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          }

          const isExpandable =
            isAssumed ||
            isProj ||
            Boolean(row.sleepLog && (row.sleepLog.kind === 'nap' || row.sleepLog.kind === 'night'));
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
                  ? 'Logged'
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
                  <span>NOW · {formatClockTime(schedule.nowIso, timeZone)}</span>
                  <span className="sched-now-line" />
                </div>
              )}
              {isExpandable ? (
                <button
                  type="button"
                  className={`sched-tl-row sched-tl-row-btn${isPast ? ' is-past' : ''}`}
                  aria-expanded={expandedRowId === row.id}
                  onClick={() => {
                    setAssumedShiftMin(0);
                    setExpandedRowId((cur) => (cur === row.id ? null : row.id));
                  }}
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
                    <span className="sched-tl-val-sub">{subLabel}</span>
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
      </div>

      <div className="sched-footer">
        <div>
          Projected day:{' '}
          <span className="sched-num-med" style={{ color: 'var(--text-primary)' }}>
            ~{formatVol(schedule.projectedTotalMl, volUnit)}
          </span>{' '}
          <span className={`sched-tag ${inGoal ? 'sched-tag-good' : 'sched-tag-warn'}`}>
            {inGoal ? 'In goal' : 'Below min'}
          </span>
        </div>
        <span>
          Asleep{' '}
          <span className="sched-num-med" style={{ color: 'var(--text-primary)' }}>
            ~{formatClockTime(schedule.projectedAsleepIso, timeZone)}
          </span>
        </span>
      </div>
      <div className="sched-hint">Tap any nap or planned block to confirm, shift, or jump ahead.</div>
    </section>
  );
}
