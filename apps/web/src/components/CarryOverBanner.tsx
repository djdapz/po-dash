import { useEffect, useState } from 'react';
import type { ComputedFeed } from '@po/shared';
import { computeCarryOverExpiry } from '../lib/dashboardMath';
import { formatClockTime, formatDurationMs, formatVol, type VolUnit } from '../lib/format';

interface CarryOverBannerProps {
  feeds: ComputedFeed[];
  volUnit: VolUnit;
  timeZone: string;
}

export function CarryOverBanner({ feeds, volUnit, timeZone }: CarryOverBannerProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const expiry = computeCarryOverExpiry(feeds, now);
  if (!expiry || expiry.isStale) return null;

  const approx = expiry.isApprox ? '~' : '';
  const startClock = `${approx}${formatClockTime(expiry.originStartTime, timeZone)}`;
  const expClock = `${approx}${formatClockTime(expiry.expiresAt, timeZone)}`;
  const volText = formatVol(expiry.amountMl, volUnit);
  const startPrefix = expiry.isChained ? 'Bottle started' : 'Started';
  const approxNote = expiry.isApprox ? ' (inferred)' : '';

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
    </section>
  );
}
