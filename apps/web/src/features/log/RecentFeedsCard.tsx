import type { ComputedFeed } from '@po/shared';
import { formatClockTime, formatVol, type VolUnit } from '../../lib/format';

interface RecentFeedsCardProps {
  recentFeeds: ComputedFeed[];
  timezone: string | undefined;
  volUnit: VolUnit;
  onEditFeed: (feed: ComputedFeed) => void;
  onDeleteFeed: (feed: ComputedFeed) => void;
}

export function RecentFeedsCard({
  recentFeeds,
  timezone,
  volUnit,
  onEditFeed,
  onDeleteFeed,
}: RecentFeedsCardProps) {
  if (recentFeeds.length === 0) return null;

  return (
    <section className="card log-recent-card" aria-label="Recent feeds">
      <div className="log-recent-head">
        <span className="log-settings-heading">Recent Feeds</span>
        <span className="log-field-hint">Tap Edit or Delete anytime</span>
      </div>
      <div className="expanded-day-list">
        {recentFeeds.map((f) => {
          const t = `${f.startedAtInferred ? '~' : ''}${formatClockTime(f.startedAt, timezone)}`;
          return (
            <div key={f.id} className="web-feed-item">
              <div className="web-feed-top">
                <div className="web-feed-main">
                  <span className="web-feed-time">{t}</span>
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
