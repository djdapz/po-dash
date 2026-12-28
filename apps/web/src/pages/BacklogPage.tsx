import { useMemo, useRef, useState } from 'react';
import '../styles/feeds.css';
import '../styles/backlog.css';
import type { IssueCategory, IssueStatus } from '@po/shared';
import { Topbar } from '../components/Topbar';
import { useDeleteIssue, useIssues, useReorderIssues, useUpdateIssue } from '../features/backlog/queries';

interface BacklogPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog') => void;
  onReportIssue: () => void;
}

type FilterMode = 'active' | IssueStatus | 'all';

interface DragState {
  id: string;
  pointerId: number;
  startClientY: number;
  initialOrder: string[];
  currentOrder: string[];
}

const CATEGORY_META: Record<IssueCategory, { label: string; chipClass: string }> = {
  bug: { label: 'Bug', chipClass: 'web-chip web-chip-danger' },
  ui: { label: 'UI / Polish', chipClass: 'web-chip web-chip-accent' },
  idea: { label: 'Idea', chipClass: 'web-chip web-chip-good' },
};

const CATEGORY_OPTIONS: IssueCategory[] = ['bug', 'ui', 'idea'];

const STATUS_META: Record<IssueStatus, { label: string }> = {
  new: { label: 'New' },
  in_flight: { label: 'In-Flight' },
  pushed: { label: 'Pushed' },
  verified: { label: 'Verified' },
};

const STATUS_ORDER: IssueStatus[] = ['new', 'in_flight', 'pushed', 'verified'];

const EMPTY_STATE_COPY: Record<FilterMode, string> = {
  active: 'No active issues right now.',
  new: 'No new issues.',
  in_flight: 'No in-flight issues.',
  pushed: 'No pushed issues waiting for verification.',
  verified: 'No verified issues yet.',
  all: 'Your backlog is empty.',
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

function ordersEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function BacklogPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
}: BacklogPageProps) {
  const [filter, setFilter] = useState<FilterMode>('active');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [draftActiveOrder, setDraftActiveOrder] = useState<string[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDetails, setEditDetails] = useState('');
  const [editCategory, setEditCategory] = useState<IssueCategory>('bug');
  const [editError, setEditError] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);

  const issuesQuery = useIssues();
  const updateIssueMut = useUpdateIssue();
  const deleteIssueMut = useDeleteIssue();
  const reorderIssueMut = useReorderIssues();

  const issues = issuesQuery.data?.issues ?? [];

  const activeIssues = useMemo(() => {
    const baseActive = issues.filter((i) => i.status !== 'verified');
    if (!draftActiveOrder) return baseActive;
    const byId = new Map(baseActive.map((i) => [i.id, i]));
    const ordered = draftActiveOrder
      .map((id) => byId.get(id))
      .filter((item): item is (typeof baseActive)[number] => Boolean(item));
    for (const item of baseActive) {
      if (!draftActiveOrder.includes(item.id)) ordered.push(item);
    }
    return ordered;
  }, [issues, draftActiveOrder]);

  const verifiedIssues = useMemo(() => issues.filter((i) => i.status === 'verified'), [issues]);

  const counts = useMemo(() => {
    const map: Record<IssueStatus, number> = {
      new: 0,
      in_flight: 0,
      pushed: 0,
      verified: 0,
    };
    for (const issue of issues) {
      if (issue.status in map) map[issue.status] += 1;
    }
    return map;
  }, [issues]);

  const filteredIssues = useMemo(() => {
    if (filter === 'active') return activeIssues;
    if (filter === 'verified') return verifiedIssues;
    if (filter === 'all') return [...activeIssues, ...verifiedIssues];
    return activeIssues.filter((i) => i.status === filter);
  }, [filter, activeIssues, verifiedIssues]);

  const activeCount = activeIssues.length;
  const verifiedCount = verifiedIssues.length;
  const syncStatus = issuesQuery.error ? 'error' : issuesQuery.isFetching ? 'syncing' : 'live';

  const commitOrderIfChanged = (nextOrder: string[], prevOrder: string[]) => {
    if (!ordersEqual(nextOrder, prevOrder)) {
      reorderIssueMut.mutate(nextOrder);
    }
  };

  const nudgeIssue = (issueId: string, delta: -1 | 1) => {
    const currentOrder = activeIssues.map((i) => i.id);
    const idx = currentOrder.indexOf(issueId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= currentOrder.length) return;
    const nextOrder = [...currentOrder];
    const [moved] = nextOrder.splice(idx, 1);
    nextOrder.splice(targetIdx, 0, moved);
    commitOrderIfChanged(nextOrder, currentOrder);
  };

  const openEdit = (issue: (typeof issues)[number]) => {
    setEditingId(issue.id);
    setEditTitle(issue.title);
    setEditDetails(issue.details ?? '');
    setEditCategory(issue.category);
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditError(null);
  };

  const saveEdit = async (issueId: string) => {
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setEditError('Title is required.');
      return;
    }
    setEditError(null);
    try {
      await updateIssueMut.mutateAsync({
        id: issueId,
        patch: {
          title: trimmed,
          details: editDetails.trim() || null,
          category: editCategory,
        },
      });
      setEditingId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to save changes.');
    }
  };

  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>, issueId: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activeIssues.length < 2) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may be unsupported in synthetic environments
    }
    const initialOrder = activeIssues.map((i) => i.id);
    dragStateRef.current = {
      id: issueId,
      pointerId: e.pointerId,
      startClientY: e.clientY,
      initialOrder,
      currentOrder: [...initialOrder],
    };
    setDraggingId(issueId);
    setDragOffsetY(0);
    setDraftActiveOrder([...initialOrder]);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const listEl = listRef.current;
    if (!listEl) return;

    const getEl = (id: string) =>
      listEl.querySelector<HTMLElement>(`[data-open-issue-id="${id}"]`);

    const curIdx = st.currentOrder.indexOf(st.id);
    const curEl = getEl(st.id);
    if (curIdx >= 0 && curEl) {
      const curRect = curEl.getBoundingClientRect();
      const currentOffset = e.clientY - st.startClientY;
      const curLayoutTop = curRect.top - currentOffset;
      const curLayoutBottom = curRect.bottom - currentOffset;

      if (curIdx > 0) {
        const aboveId = st.currentOrder[curIdx - 1];
        const aboveEl = getEl(aboveId);
        if (
          aboveEl &&
          (aboveEl.compareDocumentPosition(curEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const aboveRect = aboveEl.getBoundingClientRect();
          if (e.clientY < aboveRect.top + aboveRect.height / 2) {
            const nextOrder = [...st.currentOrder];
            [nextOrder[curIdx - 1], nextOrder[curIdx]] = [nextOrder[curIdx], nextOrder[curIdx - 1]];
            st.currentOrder = nextOrder;
            st.startClientY -= curLayoutTop - aboveRect.top;
            setDraftActiveOrder(nextOrder);
          }
        }
      }

      if (curIdx < st.currentOrder.length - 1) {
        const belowId = st.currentOrder[curIdx + 1];
        const belowEl = getEl(belowId);
        if (
          belowEl &&
          (curEl.compareDocumentPosition(belowEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const belowRect = belowEl.getBoundingClientRect();
          if (e.clientY > belowRect.top + belowRect.height / 2) {
            const nextOrder = [...st.currentOrder];
            [nextOrder[curIdx], nextOrder[curIdx + 1]] = [nextOrder[curIdx + 1], nextOrder[curIdx]];
            st.currentOrder = nextOrder;
            st.startClientY += belowRect.bottom - curLayoutBottom;
            setDraftActiveOrder(nextOrder);
          }
        }
      }
    }

    setDragOffsetY(e.clientY - st.startClientY);
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }
    const { currentOrder, initialOrder } = st;
    dragStateRef.current = null;
    setDraggingId(null);
    setDragOffsetY(0);
    setDraftActiveOrder(null);
    commitOrderIfChanged(currentOrder, initialOrder);
  };

  const filterTabs: Array<{ value: FilterMode; label: string }> = [
    { value: 'active', label: `Active (${activeCount})` },
    { value: 'new', label: `New (${counts.new})` },
    { value: 'in_flight', label: `In-Flight (${counts.in_flight})` },
    { value: 'pushed', label: `Pushed (${counts.pushed})` },
    { value: 'verified', label: `Verified (${verifiedCount})` },
    { value: 'all', label: `All (${issues.length})` },
  ];

  return (
    <div className="app-shell">
      <Topbar
        mode="backlog"
        title="Issue Backlog"
        subtitle={`${activeCount} active · ${verifiedCount} verified`}
        syncStatus={syncStatus}
        isRefreshing={!issuesQuery.isLoading && issuesQuery.isFetching}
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
          <div className="backlog-filter-bar" role="group" aria-label="Filter backlog issues">
            {filterTabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                className={filter === tab.value ? 'backlog-filter-btn active' : 'backlog-filter-btn'}
                aria-pressed={filter === tab.value}
                onClick={() => setFilter(tab.value)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {filter !== 'verified' && activeCount > 1 && (
            <span className="backlog-hint">Drag ⋮⋮ or use ↑↓ to prioritize</span>
          )}
        </div>

        {issuesQuery.isLoading ? (
          <div className="web-loading-card">Loading backlog…</div>
        ) : filteredIssues.length === 0 ? (
          <div className="web-empty-state">
            <p>{EMPTY_STATE_COPY[filter]}</p>
            <button type="button" className="btn-primary" onClick={onReportIssue}>
              Report an issue
            </button>
          </div>
        ) : (
          <div ref={listRef} className="backlog-list">
            {filteredIssues.map((issue) => {
              const cat = CATEGORY_META[issue.category] ?? CATEGORY_META.bug;
              const statusMeta = STATUS_META[issue.status] ?? STATUS_META.new;
              const isVerified = issue.status === 'verified';
              const activeIdx = isVerified ? -1 : activeIssues.findIndex((i) => i.id === issue.id);
              const isDragging = draggingId === issue.id;
              const isEditing = editingId === issue.id;

              return (
                <article
                  key={issue.id}
                  data-open-issue-id={isVerified ? undefined : issue.id}
                  className={[
                    'backlog-item',
                    isVerified ? 'is-done is-verified-row' : '',
                    isDragging ? 'is-dragging' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={isDragging ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
                >
                  {!isVerified && (
                    <div className="backlog-rail">
                      <button
                        type="button"
                        className="backlog-drag-handle"
                        aria-label={`Drag to reorder ${issue.title}`}
                        title="Drag to reorder"
                        onPointerDown={(e) => handleDragStart(e, issue.id)}
                        onPointerMove={handleDragMove}
                        onPointerUp={handleDragEnd}
                        onPointerCancel={handleDragEnd}
                      >
                        <svg
                          viewBox="0 0 16 16"
                          width="15"
                          height="15"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <circle cx="5.5" cy="3.5" r="1.25" />
                          <circle cx="10.5" cy="3.5" r="1.25" />
                          <circle cx="5.5" cy="8" r="1.25" />
                          <circle cx="10.5" cy="8" r="1.25" />
                          <circle cx="5.5" cy="12.5" r="1.25" />
                          <circle cx="10.5" cy="12.5" r="1.25" />
                        </svg>
                      </button>
                      {activeIdx >= 0 && (
                        <span className="backlog-rank-badge" aria-label={`Priority ${activeIdx + 1}`}>
                          #{activeIdx + 1}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="backlog-body">
                    {isEditing ? (
                      <form
                        className="backlog-edit-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveEdit(issue.id);
                        }}
                      >
                        {editError && (
                          <div className="web-error-text" role="alert">
                            {editError}
                          </div>
                        )}
                        <div className="log-chips" role="group" aria-label="Edit issue category">
                          {CATEGORY_OPTIONS.map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              className={editCategory === opt ? 'log-chip active' : 'log-chip'}
                              aria-pressed={editCategory === opt}
                              onClick={() => setEditCategory(opt)}
                            >
                              {CATEGORY_META[opt].label}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          className="modal-input"
                          maxLength={240}
                          aria-label="Edit issue title"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                        />
                        <textarea
                          rows={2}
                          className="modal-input"
                          maxLength={4000}
                          aria-label="Edit issue details"
                          placeholder="Details (optional)"
                          value={editDetails}
                          onChange={(e) => setEditDetails(e.target.value)}
                        />
                        <div className="backlog-edit-actions">
                          <button type="button" className="btn-secondary" onClick={cancelEdit}>
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="btn-primary"
                            disabled={updateIssueMut.isPending}
                          >
                            {updateIssueMut.isPending ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <h3 className="backlog-item-title">{issue.title}</h3>
                        {issue.details && <p className="backlog-item-details">{issue.details}</p>}

                        <div className="backlog-meta-row">
                          <div className="web-feed-tags">
                            <span className={cat.chipClass}>{cat.label}</span>
                            <span className={`backlog-status-inline is-${issue.status}`}>
                              <span className="backlog-status-dot" aria-hidden="true" />
                              {statusMeta.label}
                            </span>
                          </div>
                          <span className="backlog-time-text">{formatCreatedAt(issue.createdAt)}</span>
                          {issue.pagePath && (
                            <span className="backlog-path-text">{issue.pagePath}</span>
                          )}
                        </div>

                        <div className="backlog-item-actions">
                          {!isVerified && activeCount > 1 && (
                            <div className="backlog-nudge-group" role="group" aria-label={`Reorder ${issue.title}`}>
                              <button
                                type="button"
                                className="backlog-nudge-btn"
                                aria-label={`Move up ${issue.title}`}
                                title="Move up"
                                disabled={activeIdx <= 0 || reorderIssueMut.isPending}
                                onClick={() => nudgeIssue(issue.id, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="backlog-nudge-btn"
                                aria-label={`Move down ${issue.title}`}
                                title="Move down"
                                disabled={activeIdx >= activeCount - 1 || reorderIssueMut.isPending}
                                onClick={() => nudgeIssue(issue.id, 1)}
                              >
                                ↓
                              </button>
                            </div>
                          )}
                          <select
                            className="backlog-status-select"
                            aria-label={`Status for ${issue.title}`}
                            value={issue.status}
                            disabled={updateIssueMut.isPending}
                            onChange={(e) =>
                              updateIssueMut.mutate({
                                id: issue.id,
                                patch: { status: e.target.value as IssueStatus },
                              })
                            }
                          >
                            {STATUS_ORDER.map((st) => (
                              <option key={st} value={st}>
                                {STATUS_META[st].label}
                              </option>
                            ))}
                          </select>
                          {issue.status === 'pushed' && (
                            <button
                              type="button"
                              className="feed-action-btn backlog-verify-btn"
                              disabled={updateIssueMut.isPending}
                              onClick={() =>
                                updateIssueMut.mutate({
                                  id: issue.id,
                                  patch: { status: 'verified' },
                                })
                              }
                            >
                              Verify ✓
                            </button>
                          )}
                          <button
                            type="button"
                            className="feed-action-btn"
                            aria-label={`Edit ${issue.title}`}
                            onClick={() => openEdit(issue)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="feed-action-btn feed-action-danger backlog-delete-btn"
                            disabled={deleteIssueMut.isPending}
                            onClick={() => deleteIssueMut.mutate(issue.id)}
                          >
                            Delete
                          </button>
                        </div>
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
