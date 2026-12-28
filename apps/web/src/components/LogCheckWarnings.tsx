import '../styles/feeds.css';
import type { ComputedFeed, DailySummary } from '@po/shared';
import { computeQuietWarnings } from '../lib/dashboardMath';
import { useClearDismissedWarnings, useDismissWarning } from '../features/profile/queries';

interface LogCheckWarningsProps {
  feeds: ComputedFeed[];
  daily: DailySummary[];
  dismissedKeys: string[];
}

export function LogCheckWarnings({ feeds, daily, dismissedKeys }: LogCheckWarningsProps) {
  const dismissMut = useDismissWarning();
  const clearMut = useClearDismissedWarnings();

  const dismissedSet = new Set(dismissedKeys);
  const allWarnings = computeQuietWarnings(feeds, daily);
  const active = allWarnings.filter((w) => !dismissedSet.has(w.key));
  const hiddenCount = allWarnings.length - active.length;

  if (active.length === 0) return null;

  return (
    <section className="card warnings-card" aria-label="Log alerts">
      <div className="card-header warnings-header">
        <div className="warnings-title-group">
          <span className="warnings-icon" aria-hidden="true">!</span>
          <div>
            <h2>Log Check</h2>
            <p className="card-sub">
              {active.length} item{active.length === 1 ? '' : 's'} to double-check
            </p>
          </div>
        </div>
        {hiddenCount > 0 && (
          <button
            type="button"
            className="feed-action-btn"
            onClick={() => clearMut.mutate()}
          >
            Restore {hiddenCount} dismissed
          </button>
        )}
      </div>

      <ul className="warnings-list">
        {active.map((w) => (
          <li key={w.key} className="warnings-list-item">
            <div>
              <strong>{w.title}</strong>
              <div className="card-sub">{w.detail}</div>
            </div>
            <button
              type="button"
              className="feed-action-btn"
              onClick={() => dismissMut.mutate(w.key)}
            >
              Dismiss
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
