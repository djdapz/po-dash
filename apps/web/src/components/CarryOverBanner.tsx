import { useEffect, useState } from 'react';
import {
  computeCycleDate,
  type ChildProfile,
  type ComputedFeed,
  type FeedRecord,
} from '@po/shared';
import { useCreateFeed, useUpdateFeed } from '../features/feeds/queries';
import { generateClientUuid } from '../features/log/logMath';
import { getNow } from '../lib/clock';
import { computeCarryOverExpiry } from '../lib/dashboardMath';
import { formatClockTime, formatDurationMs, formatVol, logOzToMl, type VolUnit } from '../lib/format';

interface CarryOverBannerProps {
  child: ChildProfile;
  feeds: ComputedFeed[];
  volUnit: VolUnit;
  onPartialCarryOver: () => void;
  onQuickLogged?: (feed: FeedRecord) => void;
  onMarkedDumped?: (amountMl: number) => void;
}

const OFFSET_OPTIONS = [0, 10, 20, 30] as const;

export function CarryOverBanner({
  child,
  feeds,
  volUnit,
  onPartialCarryOver,
  onQuickLogged,
  onMarkedDumped,
}: CarryOverBannerProps) {
  const [now, setNow] = useState(() => getNow());
  const [confirmMode, setConfirmMode] = useState<'finish' | 'dump' | null>(null);
  const [offsetMin, setOffsetMin] = useState<number>(0);
  const [emesisMl, setEmesisMl] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);

  const createFeedMut = useCreateFeed();
  const updateFeedMut = useUpdateFeed();

  useEffect(() => {
    const id = window.setInterval(() => setNow(getNow()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const expiry = computeCarryOverExpiry(feeds, now);
  const latestFeedId = expiry?.latestFeed.id ?? null;

  useEffect(() => {
    setConfirmMode(null);
    setActionError(null);
  }, [latestFeedId]);

  if (!expiry || expiry.isStale) return null;

  const timeZone = child.timezone;
  const approx = expiry.isApprox ? '~' : '';
  const startClock = `${approx}${formatClockTime(expiry.originStartTime, timeZone)}`;
  const expClock = `${approx}${formatClockTime(expiry.expiresAt, timeZone)}`;
  const volText = formatVol(expiry.amountMl, volUnit);
  const startPrefix = expiry.isChained ? 'Bottle started' : 'Started';
  const approxNote = expiry.isApprox ? ' (inferred)' : '';

  const latestStartMs = Date.parse(expiry.latestFeed.startedAt);
  const rawStartMs = now.getTime() - offsetMin * 60_000;
  const clampedStartMs = Math.min(now.getTime(), Math.max(latestStartMs + 60_000, rawStartMs));
  const clampedStartDate = new Date(clampedStartMs);

  const validOffsets = OFFSET_OPTIONS.filter(
    (m) => m === 0 || now.getTime() - m * 60_000 >= latestStartMs
  );
  const emesisOptions =
    volUnit === 'oz'
      ? [
          { label: 'No spit-up', ml: 0 },
          { label: '0.25 oz', ml: logOzToMl(0.25) },
          { label: '0.5 oz', ml: logOzToMl(0.5) },
        ]
      : [
          { label: 'No spit-up', ml: 0 },
          { label: '+5', ml: 5 },
          { label: '+10', ml: 10 },
          { label: '+15', ml: 15 },
        ];

  const handleConfirmFinish = async () => {
    setActionError(null);
    try {
      const res = await createFeedMut.mutateAsync({
        id: generateClientUuid(),
        startedAt: clampedStartDate.toISOString(),
        startedAtInferred: false,
        cycleDate: computeCycleDate(clampedStartDate, child.timezone, child.dayStartHour),
        bottleMl: expiry.amountMl,
        notFinishedMl: 0,
        leftoverAction: 'discarded',
        emesisMl,
        parentFeedId: expiry.latestFeed.id,
        usedCarryover: true,
        carryoverUsedMl: expiry.amountMl,
        carryoverExpiredOverride: expiry.isExpired,
        fortificationKcal: expiry.latestFeed.fortificationKcal ?? child.defaultFortificationKcal,
        bottleType: expiry.latestFeed.bottleType ?? child.defaultBottleType,
        nippleType: expiry.latestFeed.nippleType ?? child.defaultNippleType,
        additions: [],
        note: null,
        updateDefaults: false,
      });
      setConfirmMode(null);
      onQuickLogged?.(res.feed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not log feed.');
    }
  };

  const handleConfirmDump = async () => {
    setActionError(null);
    try {
      await updateFeedMut.mutateAsync({
        id: expiry.latestFeed.id,
        patch: { leftoverAction: 'discarded' },
      });
      setConfirmMode(null);
      onMarkedDumped?.(expiry.amountMl);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark dumped.');
    }
  };

  let headline: string;
  let sub: string;
  let pill: string;
  if (expiry.isExpired) {
    const agoStr = expiry.expiredAgoMs < 60_000 ? 'just now' : `${formatDurationMs(expiry.expiredAgoMs)} ago`;
    headline = `${volText} carryover · Expired at ${expClock}`;
    sub = `${startPrefix} ${startClock}${approxNote} · Past 2h limit — discard leftover`;
    pill = expiry.expiredAgoMs < 60_000 ? 'Expired' : `Expired ${agoStr}`;
  } else if (expiry.status === 'soon') {
    headline = `${volText} carryover · Expires ${expClock}`;
    sub = `${startPrefix} ${startClock}${approxNote} · Use soon (2h limit)`;
    pill = `${formatDurationMs(expiry.remainingMs)} left`;
  } else {
    headline = `${volText} carryover · Good until ${expClock}`;
    sub = `${startPrefix} ${startClock}${approxNote} · 2h limit`;
    pill = `${formatDurationMs(expiry.remainingMs)} left`;
  }

  return (
    <section
      className={`carryover-expiry-banner is-${expiry.status}`}
      aria-live="polite"
      aria-label="Carry-over milk expiration"
    >
      <div className="carryover-expiry-row">
        <div className="carryover-expiry-copy">
          <span className="carryover-expiry-headline">{headline}</span>
          <span className="carryover-expiry-sub">{sub}</span>
        </div>
        <span className="carryover-expiry-pill">{pill}</span>
      </div>
      <div className="carryover-expiry-track" aria-hidden="true">
        <div className="carryover-expiry-fill" style={{ width: `${expiry.progressPct.toFixed(1)}%` }} />
      </div>

      {confirmMode === null && (
        <div className="carryover-expiry-actions">
          {!expiry.isExpired ? (
            <>
              <button
                type="button"
                className="carryover-action-btn is-primary"
                onClick={() => {
                  setConfirmMode('finish');
                  setOffsetMin(0);
                  setEmesisMl(0);
                  setActionError(null);
                }}
              >
                ✓ Finished {volText}
              </button>
              <button
                type="button"
                className="carryover-action-btn"
                onClick={onPartialCarryOver}
              >
                Partial / Top-up →
              </button>
              <button
                type="button"
                className="carryover-action-btn is-quiet"
                onClick={() => {
                  setConfirmMode('dump');
                  setActionError(null);
                }}
              >
                Dumped
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="carryover-action-btn"
                onClick={() => {
                  setConfirmMode('dump');
                  setActionError(null);
                }}
              >
                Mark dumped
              </button>
              <button
                type="button"
                className="carryover-action-btn"
                onClick={onPartialCarryOver}
              >
                Drank earlier →
              </button>
            </>
          )}
        </div>
      )}

      {confirmMode === 'finish' && (
        <div className="carryover-confirm-tray" role="region" aria-label="Confirm finished carryover">
          <div className="carryover-confirm-head">
            <strong>Polished off all {volText}?</strong>
            <span className="carryover-confirm-time">
              Started {formatClockTime(clampedStartDate, timeZone)}
            </span>
          </div>
          <div className="carryover-seg-row">
            <span className="carryover-seg-label">Started</span>
            <div className="carryover-seg-group" role="group" aria-label="When she started">
              {validOffsets.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={offsetMin === m ? 'carryover-seg-btn active' : 'carryover-seg-btn'}
                  aria-pressed={offsetMin === m}
                  onClick={() => setOffsetMin(m)}
                >
                  {m === 0 ? 'Now' : `${m}m ago`}
                </button>
              ))}
            </div>
          </div>
          <div className="carryover-seg-row">
            <span className="carryover-seg-label">Spit-up</span>
            <div className="carryover-seg-group" role="group" aria-label="Spit-up amount">
              {emesisOptions.map((opt) => {
                const active = Math.abs(emesisMl - opt.ml) < 0.1;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    className={active ? 'carryover-seg-btn active' : 'carryover-seg-btn'}
                    aria-pressed={active}
                    onClick={() => setEmesisMl(opt.ml)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
          {actionError && <p className="carryover-confirm-error">{actionError}</p>}
          <div className="carryover-confirm-buttons">
            <button
              type="button"
              className="carryover-action-btn"
              disabled={createFeedMut.isPending}
              onClick={() => setConfirmMode(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="carryover-action-btn is-primary is-flex-fill"
              disabled={createFeedMut.isPending}
              onClick={() => void handleConfirmFinish()}
            >
              {createFeedMut.isPending ? 'Saving…' : `Confirm · Log ${volText}`}
            </button>
          </div>
        </div>
      )}

      {confirmMode === 'dump' && (
        <div className="carryover-confirm-tray" role="region" aria-label="Confirm dumped carryover">
          <div className="carryover-confirm-head">
            <strong>Mark {volText} carryover as dumped?</strong>
          </div>
          {actionError && <p className="carryover-confirm-error">{actionError}</p>}
          <div className="carryover-confirm-buttons">
            <button
              type="button"
              className="carryover-action-btn"
              disabled={updateFeedMut.isPending}
              onClick={() => setConfirmMode(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="carryover-action-btn is-danger is-flex-fill"
              disabled={updateFeedMut.isPending}
              onClick={() => void handleConfirmDump()}
            >
              {updateFeedMut.isPending ? 'Saving…' : 'Confirm dumped'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
