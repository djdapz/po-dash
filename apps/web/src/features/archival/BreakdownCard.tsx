import { useMemo } from 'react';
import type { DailySummary } from '@po/shared';
import { computeBreakdownGroups } from '../../lib/archivalMath';
import { formatVol, type VolUnit } from '../../lib/format';

interface BreakdownCardProps {
  visibleDays: DailySummary[];
  volUnit: VolUnit;
  rangeLabel: string;
}

export function BreakdownCard({ visibleDays, volUnit, rangeLabel }: BreakdownCardProps) {
  const breakdown = useMemo(() => computeBreakdownGroups(visibleDays), [visibleDays]);

  return (
    <article className="card breakdown-card">
      <div className="card-header">
        <div>
          <h2>Bottle &amp; Nipple Comparison</h2>
          <p className="card-sub">Avg %PO vs. emesis by bottle &amp; nipple flow</p>
        </div>
        <span className="range-tag">{rangeLabel}</span>
      </div>
      <div className="breakdown-list">
        {breakdown.items.length === 0 ? (
          <div className="breakdown-empty">No bottle/nipple types recorded in this range.</div>
        ) : (
          breakdown.items.map((item) => (
            <div key={item.label} className="breakdown-row">
              <div className="breakdown-top">
                <div>
                  <span className="breakdown-label">{item.label}</span>
                  <span className="breakdown-count"> {item.count} feed{item.count === 1 ? '' : 's'}</span>
                </div>
                <span className="breakdown-po">{(item.avgPctPO * 100).toFixed(1)}% PO</span>
              </div>
              <div className="breakdown-bar-track">
                <div
                  className="breakdown-bar-fill"
                  style={{ width: `${Math.max(0, Math.min(100, item.avgPctPO * 100)).toFixed(1)}%` }}
                />
              </div>
              <div className="breakdown-metrics">
                <span>
                  Avg {formatVol(item.avgPOml, volUnit)} PO • {item.pctHeldDown !== null ? `${(item.pctHeldDown * 100).toFixed(1)}%` : '—'} held
                </span>
                <span className={`breakdown-emesis${item.avgEmesis <= 6 ? ' low' : ''}`}>
                  Emesis: {formatVol(item.avgEmesis, volUnit)}/feed ({item.episodes}/{item.count})
                </span>
              </div>
            </div>
          ))
        )}
      </div>
      {breakdown.totalFeeds > 0 && (
        <p className="breakdown-footnote">
          {breakdown.unrecordedCount > 0
            ? `${breakdown.unrecordedCount} of ${breakdown.totalFeeds} feeds in this range did not have nipple recorded.`
            : `Based on ${breakdown.totalFeeds} feeds in selected range.`}
        </p>
      )}
    </article>
  );
}
