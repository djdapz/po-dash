import { Fragment, useState } from 'react';
import '../styles/feeds.css';
import type { ComputedFeed, DailySummary } from '@po/shared';
import { formatVol, formatWeekdayShortDate, type VolUnit } from '../lib/format';
import { FeedRowList } from './TodayFeedsCard';

interface DailySummaryTableProps {
  daily: DailySummary[];
  allFeeds: ComputedFeed[];
  volUnit: VolUnit;
  timeZone: string;
  onEdit: (feed: ComputedFeed) => void;
  onDelete: (feed: ComputedFeed) => void;
}

export function DailySummaryTable({
  daily,
  allFeeds,
  volUnit,
  timeZone,
  onEdit,
  onDelete,
}: DailySummaryTableProps) {
  const [newestFirst, setNewestFirst] = useState(true);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  const rows = newestFirst ? [...daily].reverse() : daily;

  return (
    <section className="card table-card" aria-label="Daily Feeding Summary">
      <div className="card-header">
        <div>
          <h2>Daily Feeding Summary</h2>
          <p className="card-sub">Tap a day to view individual feeds, edit, or delete</p>
        </div>
        <button
          type="button"
          className="sort-btn"
          onClick={() => setNewestFirst((v) => !v)}
        >
          <span>{newestFirst ? 'Newest first' : 'Oldest first'}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M7 15l5 5 5-5M7 9l5-5 5 5" />
          </svg>
        </button>
      </div>

      <div className="table-scroll" tabIndex={0} role="region" aria-label="Daily Feeding Summary table">
        <table className="summary-table">
          <thead>
            <tr>
              <th className="sticky-col">Date</th>
              <th className="num">Feeds</th>
              <th className="num">Digested</th>
              <th className="num">Emesis</th>
              <th className="num">kcal</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="table-empty">
                  No feeds recorded yet.
                </td>
              </tr>
            ) : (
              rows.map((day) => {
                const isExpanded = expandedDate === day.cycleDate;
                return (
                  <Fragment key={day.cycleDate}>
                    <tr
                      className="is-expandable"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedDate(isExpanded ? null : day.cycleDate)}
                    >
                      <td className="sticky-col">
                        {isExpanded ? '▾ ' : '▸ '}
                        {formatWeekdayShortDate(day.cycleDate)}
                      </td>
                      <td className="num">{day.feedCount}</td>
                      <td className="num"><strong>{formatVol(day.totalDigested, volUnit)}</strong></td>
                      <td className="num">{day.emesis > 0 ? formatVol(day.emesis, volUnit) : '—'}</td>
                      <td className="num">{day.totalDigestedKcal !== null ? Math.round(day.totalDigestedKcal) : '—'}</td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={5} className="expanded-day-cell">
                          <FeedRowList
                            feeds={day.feeds}
                            allFeeds={allFeeds}
                            volUnit={volUnit}
                            timeZone={timeZone}
                            onEdit={onEdit}
                            onDelete={onDelete}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
