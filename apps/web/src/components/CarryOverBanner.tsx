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
  const statusClass =
    expiry.status === 'expired' ? 'is-expired' : expiry.status === 'soon' ? 'is-soon' : 'is-fresh';

  const heading = expiry.isExpired
    ? `Carry-over expired at ${expClock}`
    : expiry.status === 'soon'
      ? `Carry-over expires ${expClock}`
      : `Carry-over good until ${expClock}`;

  const pillText = expiry.isExpired
    ? `Expired ${formatDurationMs(expiry.expiredAgoMs)} ago`
    : `${formatDurationMs(expiry.remainingMs)} left`;

  return (
    <section
      className={`carryover-expiry-banner ${statusClass}`}
      aria-live="polite"
      aria-label="Carry-over milk expiration"
    >
      <div className="carryover-expiry-top">
        <div>
          <strong>{heading}</strong>
          <div className="carryover-expiry-sub">
            {formatVol(expiry.amountMl, volUnit)} remaining • {expiry.isChained ? 'Bottle started' : 'Started'} {startClock}
            {expiry.isApprox ? ' (inferred)' : ''}
          </div>
        </div>
        <span className="carryover-expiry-pill">{pillText}</span>
      </div>
      <div className="carryover-expiry-track" aria-hidden="true">
        <div className="carryover-expiry-fill" style={{ width: `${expiry.progressPct}%` }} />
      </div>
    </section>
  );
}
