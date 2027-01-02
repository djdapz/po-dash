import type { ComputedFeed } from '@po/shared';
import { getNow } from '../../lib/clock';
import { formatClockTime, formatShortDate, formatVol, type VolUnit } from '../../lib/format';

interface RecentFeedsCardProps {
  recentFeeds: ComputedFeed[];
  timezone: string | undefined;
  volUnit: VolUnit;
  onEditFeed: (feed: ComputedFeed) => void;
  onDeleteFeed: (feed: ComputedFeed) => void;
}

function getLocalDateKey(isoOrDate: string | Date, timeZone: string | undefined): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  return new Intl.DateTimeFormat('en-CA', {
    ...(timeZone ? { timeZone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function addDaysToKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export function RecentFeedsCard({
  recentFeeds,
  timezone,
  volUnit,
  onEditFeed,
  onDeleteFeed,
}: RecentFeedsCardProps) {
  if (recentFeeds.length === 0) return null;

  const todayKey = getLocalDateKey(getNow(), timezone);
  const yesterdayKey = addDaysToKey(todayKey, -1);

  return (
    <section className="card log-recent-card" aria-label="Recent feeds">
      <div className="log-recent-head">
        <h2 className="log-settings-heading">Recent Feeds</h2>
        <span className="log-field-hint">Tap Edit or Delete anytime</span>
      </div>
      <div className="expanded-day-list">
        {recentFeeds.map((f) => {
          const t = `${f.startedAtInferred ? '~' : ''}${formatClockTime(f.startedAt, timezone)}`;
          const dateKey = getLocalDateKey(f.startedAt, timezone);
          const dayLabel =
            dateKey === todayKey
              ? 'Today'
              : dateKey === yesterdayKey
                ? 'Yesterday'
                : formatShortDate(dateKey);
          return (
            <div key={f.id} className="web-feed-item">
              <div className="web-feed-top">
                <div className="web-feed-main">
                  <span className="web-feed-time">
                    <span className="web-feed-date">{dayLabel}</span> · {t}
                  </span>
                  <span className="web-feed-vol">{formatVol(f.amountDigested, volUnit)} digested</span>
                  <span className="web-feed-sub">of {formatVol(f.bottleMl, volUnit)}</span>
                </div>
                <div className="feed-row-actions">
                  <button type="button" className="feed-action-btn" onClick={() => onEditFeed(f)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="feed-action-btn feed-action-danger"
                    onClick={() => onDeleteFeed(f)}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {f.note && <div className="web-feed-note">{f.note}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
