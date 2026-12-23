import { useMemo, useState } from 'react';
import type { IssueCategory } from '@po/shared';
import { Topbar } from '../components/Topbar';
import { useDeleteIssue, useIssues, useUpdateIssue } from '../lib/queries';

interface BacklogPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog') => void;
  onReportIssue: () => void;
}

type FilterMode = 'open' | 'done' | 'all';

const CATEGORY_META: Record<IssueCategory, { label: string; chipClass: string }> = {
  bug: { label: 'Bug', chipClass: 'web-chip web-chip-danger' },
  ui: { label: 'UI / Polish', chipClass: 'web-chip web-chip-accent' },
  idea: { label: 'Idea', chipClass: 'web-chip web-chip-good' },
};

function formatCreatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function BacklogPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
}: BacklogPageProps) {
  const [filter, setFilter] = useState<FilterMode>('open');
  const issuesQuery = useIssues();
  const updateIssueMut = useUpdateIssue();
  const deleteIssueMut = useDeleteIssue();

  const issues = issuesQuery.data?.issues ?? [];
  const openCount = useMemo(() => issues.filter((i) => i.status === 'open').length, [issues]);
  const doneCount = useMemo(() => issues.filter((i) => i.status === 'done').length, [issues]);

  const filteredIssues = useMemo(() => {
    if (filter === 'all') return issues;
    return issues.filter((i) => i.status === filter);
  }, [issues, filter]);

  const syncStatus = issuesQuery.error ? 'error' : issuesQuery.isFetching ? 'syncing' : 'live';

  return (
    <div className="app-shell">
      <Topbar
        mode="backlog"
        title="Issue Backlog"
        subtitle={`${openCount} open · ${doneCount} done`}
        syncStatus={syncStatus}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onNavigate={onNavigate}
        onRefresh={() => void issuesQuery.refetch()}
        onReportIssue={onReportIssue}
      />

      {issuesQuery.error && (
        <section className="card error-card" role="alert">
          <div>
            <strong>Couldn&apos;t load backlog</strong>
            <p>{issuesQuery.error instanceof Error ? issuesQuery.error.message : 'Network error'}</p>
          </div>
          <button type="button" className="btn-secondary" onClick={() => void issuesQuery.refetch()}>
            Retry
          </button>
        </section>
      )}

      <main className="card backlog-card">
        <div className="backlog-toolbar">
          <div className="segmented" role="group" aria-label="Filter backlog issues">
            <button
              type="button"
              className={filter === 'open' ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={filter === 'open'}
              onClick={() => setFilter('open')}
            >
              Open ({openCount})
            </button>
            <button
              type="button"
              className={filter === 'done' ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={filter === 'done'}
              onClick={() => setFilter('done')}
            >
              Done ({doneCount})
            </button>
            <button
              type="button"
              className={filter === 'all' ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All ({issues.length})
            </button>
          </div>
        </div>

        {issuesQuery.isLoading ? (
          <div className="web-loading-card">Loading backlog…</div>
        ) : filteredIssues.length === 0 ? (
          <div className="web-empty-state">
            <p>
              {filter === 'open'
                ? 'No open issues right now.'
                : filter === 'done'
                  ? 'No completed issues yet.'
                  : 'Your backlog is empty.'}
            </p>
            <button type="button" className="btn-primary" onClick={onReportIssue}>
              Report an issue
            </button>
          </div>
        ) : (
          <div className="backlog-list">
            {filteredIssues.map((issue) => {
              const cat = CATEGORY_META[issue.category] ?? CATEGORY_META.bug;
              const isDone = issue.status === 'done';
              return (
                <article
                  key={issue.id}
                  className={isDone ? 'backlog-item is-done' : 'backlog-item'}
                >
                  <div className="backlog-item-head">
                    <div className="web-feed-tags">
                      <span className={cat.chipClass}>{cat.label}</span>
                      {isDone && <span className="web-chip web-chip-good">Done</span>}
                    </div>
                    <div className="backlog-item-actions">
                      <button
                        type="button"
                        className="feed-action-btn"
                        disabled={updateIssueMut.isPending}
                        onClick={() =>
                          updateIssueMut.mutate({
                            id: issue.id,
                            patch: { status: isDone ? 'open' : 'done' },
                          })
                        }
                      >
                        {isDone ? 'Reopen' : 'Mark done'}
                      </button>
                      <button
                        type="button"
                        className="feed-action-btn feed-action-danger"
                        disabled={deleteIssueMut.isPending}
                        onClick={() => deleteIssueMut.mutate(issue.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  <h3 className="backlog-item-title">{issue.title}</h3>
                  {issue.details && <p className="backlog-item-details">{issue.details}</p>}

                  <div className="backlog-item-meta">
                    <span>{formatCreatedAt(issue.createdAt)}</span>
                    {issue.pagePath && (
                      <>
                        <span className="sep">•</span>
                        <span className="web-chip">{issue.pagePath}</span>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <footer className="footer">
        <a
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('dashboard');
          }}
        >
          Dashboard
        </a>
        <span className="sep">•</span>
        <button type="button" className="footer-issue-btn" onClick={onReportIssue}>
          Report an issue
        </button>
      </footer>
    </div>
  );
}
