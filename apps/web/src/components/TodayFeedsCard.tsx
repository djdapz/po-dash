import '../styles/feeds.css';
import type { ComputedFeed } from '@po/shared';
import { buildDayFeedChainMeta, computeCarryOverExpiry } from '../lib/dashboardMath';
import { formatClockTime, formatVol, type VolUnit } from '../lib/format';

interface FeedRowListProps {
  feeds: ComputedFeed[];
  allFeeds: ComputedFeed[];
  volUnit: VolUnit;
  timeZone: string;
  onEdit: (feed: ComputedFeed) => void;
  onDelete: (feed: ComputedFeed) => void;
}

export function FeedRowList({
  feeds,
  allFeeds,
  volUnit,
  timeZone,
  onEdit,
  onDelete,
}: FeedRowListProps) {
  const chainMeta = buildDayFeedChainMeta(feeds);
  const expiry = computeCarryOverExpiry(allFeeds);

  return (
    <div className="expanded-day-list">
      {feeds.map((feed, idx) => {
        const meta = chainMeta[idx];
        const pendingCarry = expiry && !expiry.isStale && expiry.latestFeed.id === feed.id ? expiry : null;
        const itemClass = [
          'web-feed-item',
          meta.isSameDayChild ? 'is-carry-child' : '',
          meta.carriedInFromPriorDay ? 'is-carry-prior' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const timeLabel = `${feed.startedAtInferred ? '~' : ''}${formatClockTime(feed.startedAt, timeZone)}`;

        return (
          <div
            key={feed.id}
            className={itemClass}
            style={meta.isSameDayChild ? ({ '--carry-depth': meta.visualDepth } as React.CSSProperties) : undefined}
          >
            <div className="web-feed-top">
              <div className="web-feed-main">
                <span className="web-feed-time">
                  {meta.isSameDayChild ? '↳ ' : ''}
                  {timeLabel}
                </span>
                <span className="web-feed-vol">{formatVol(feed.amountDigested, volUnit)} digested</span>
                <span className="web-feed-sub">
                  of {formatVol(feed.bottleMl, volUnit)}
                  {meta.carriedInAmount > 0 ? ` (incl. ${formatVol(meta.carriedInAmount, volUnit)} carryover)` : ''}
                  {feed.digestedKcal !== null ? ` · ${Math.round(feed.digestedKcal)} kcal` : ''}
                </span>
              </div>

              <div className="feed-row-actions">
                <button
                  type="button"
                  className="feed-action-btn"
                  aria-label={`Edit feed at ${timeLabel}`}
                  onClick={() => onEdit(feed)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="feed-action-btn feed-action-danger"
                  aria-label={`Delete feed at ${timeLabel}`}
                  onClick={() => onDelete(feed)}
                >
                  Delete
                </button>
              </div>
            </div>

            <div className="web-feed-tags">
              {meta.carriedInFromPriorDay && <span className="web-chip web-chip-accent">From prior day</span>}
              {meta.isChainEnd && (
                <span className="web-chip web-chip-good">{formatVol(meta.chainDigested, volUnit)} combined</span>
              )}
              {feed.amountCarriedOver > 0 && (
                <span className={`web-chip ${pendingCarry?.status === 'expired' ? 'web-chip-danger' : 'web-chip-warn'}`}>
                  {formatVol(feed.amountCarriedOver, volUnit)} carry over
                  {pendingCarry ? (pendingCarry.isExpired ? ' · expired' : ' · pending') : ''}
                </span>
              )}
              {feed.carryOverUnused && (
                <span className="web-chip web-chip-danger">
                  {formatVol(feed.amountCarryOverUnused, volUnit)} unused (discarded)
                </span>
              )}
              {feed.amountDiscarded > 0 && !feed.carryOverUnused && (
                <span className="web-chip web-chip-warn">{formatVol(feed.amountDiscarded, volUnit)} discarded</span>
              )}
              {feed.amountTubed > 0 && (
                <span className="web-chip web-chip-accent">{formatVol(feed.amountTubed, volUnit)} tubed</span>
              )}
              {feed.emesisMl > 0 && (
                <span className="web-chip web-chip-danger">{formatVol(feed.emesisMl, volUnit)} emesis</span>
              )}
              {feed.fortificationKcal !== null && (
                <span className="web-chip">{feed.fortificationKcal === 20 ? 'Unfortified' : `${feed.fortificationKcal} kcal/oz`}</span>
              )}
              {(feed.bottleType || feed.nippleType) && (
                <span className="web-chip">{[feed.bottleType, feed.nippleType].filter(Boolean).join(' • ')}</span>
              )}
              {feed.additions.map((tag) => (
                <span key={tag} className="web-chip">{tag}</span>
              ))}
            </div>

            {feed.note && <div className="web-feed-note">{feed.note}</div>}
          </div>
        );
      })}
    </div>
  );
}

interface TodayFeedsCardProps {
  feeds: ComputedFeed[];
  allFeeds: ComputedFeed[];
  cycleDate: string;
  volUnit: VolUnit;
  timeZone: string;
  onLogNew: () => void;
  onEdit: (feed: ComputedFeed) => void;
  onDelete: (feed: ComputedFeed) => void;
}

export function TodayFeedsCard({
  feeds,
  allFeeds,
  cycleDate,
  volUnit,
  timeZone,
  onLogNew,
  onEdit,
  onDelete,
}: TodayFeedsCardProps) {
  const totalKcal = feeds.reduce((s, f) => s + (f.digestedKcal ?? 0), 0);
  const totalDigested = feeds.reduce((s, f) => s + f.amountDigested, 0);
  const totalEmesis = feeds.reduce((s, f) => s + f.emesisMl, 0);

  return (
    <section className="card today-feeds-card" aria-label="Today's feeds">
      <div className="card-header">
        <div>
          <h2>Today&apos;s Feeds</h2>
          <p className="card-sub">
            Cycle {cycleDate} • {feeds.length} feed{feeds.length === 1 ? '' : 's'} • {formatVol(totalDigested, volUnit)} digested
            {totalKcal > 0 ? ` • ${Math.round(totalKcal)} kcal` : ''}
            {totalEmesis > 0 ? ` • ${formatVol(totalEmesis, volUnit)} emesis` : ''}
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={onLogNew}>
          + Log
        </button>
      </div>

      {feeds.length === 0 ? (
        <div className="web-empty-state">No feeds logged yet for this 7 AM cycle.</div>
      ) : (
        <FeedRowList
          feeds={feeds}
          allFeeds={allFeeds}
          volUnit={volUnit}
          timeZone={timeZone}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      )}
    </section>
  );
}
