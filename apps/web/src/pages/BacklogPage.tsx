import { useMemo, useRef, useState } from 'react';
import '../styles/feeds.css';
import '../styles/backlog.css';
import type { AppIssue, IssueCategory, IssueStatus } from '@po/shared';
import { Topbar } from '../components/Topbar';
import { useDeleteIssue, useIssues, useReorderIssues, useUpdateIssue } from '../features/backlog/queries';

interface BacklogPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onReportIssue: () => void;
}

type ActiveStatus = Exclude<IssueStatus, 'verified'>;

interface DragState {
  id: string;
  group: ActiveStatus;
  pointerId: number;
  startClientY: number;
  initialFullOrder: string[];
  groupSnapshots: Record<ActiveStatus, string[]>;
  currentGroupOrder: string[];
}

const CATEGORY_META: Record<IssueCategory, { label: string; chipClass: string }> = {
  bug: { label: 'Bug', chipClass: 'web-chip web-chip-danger' },
  ui: { label: 'UI / Polish', chipClass: 'web-chip web-chip-accent' },
  idea: { label: 'Idea', chipClass: 'web-chip web-chip-good' },
};

const CATEGORY_OPTIONS: IssueCategory[] = ['bug', 'ui', 'idea'];

const ACTIVE_GROUPS: Array<{ status: ActiveStatus; label: string }> = [
  { status: 'pushed', label: 'Pushed · Ready to verify' },
  { status: 'in_flight', label: 'In-Flight' },
  { status: 'new', label: 'Unstarted' },
];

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

function buildFullOrder(
  snapshots: Record<ActiveStatus, string[]>,
  targetGroup: ActiveStatus,
  nextGroupOrder: string[],
): string[] {
  return [
    ...(targetGroup === 'pushed' ? nextGroupOrder : snapshots.pushed),
    ...(targetGroup === 'in_flight' ? nextGroupOrder : snapshots.in_flight),
    ...(targetGroup === 'new' ? nextGroupOrder : snapshots.new),
  ];
}

export function BacklogPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
}: BacklogPageProps) {
  const [showVerified, setShowVerified] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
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

  const { pushedIssues, inFlightIssues, newIssues, verifiedIssues, orderedActiveIssues, rankById } =
    useMemo(() => {
      const baseActive = issues.filter((i) => i.status !== 'verified');
      let sortedActive = baseActive;
      if (draftActiveOrder) {
        const byId = new Map(baseActive.map((i) => [i.id, i]));
        const ordered = draftActiveOrder
          .map((id) => byId.get(id))
          .filter((item): item is AppIssue => Boolean(item));
        for (const item of baseActive) {
          if (!draftActiveOrder.includes(item.id)) ordered.push(item);
        }
        sortedActive = ordered;
      }

      const pushed: AppIssue[] = [];
      const inFlight: AppIssue[] = [];
      const unstarted: AppIssue[] = [];
      const verified: AppIssue[] = [];

      for (const issue of sortedActive) {
        if (issue.status === 'pushed') pushed.push(issue);
        else if (issue.status === 'in_flight') inFlight.push(issue);
        else unstarted.push(issue);
      }
      for (const issue of issues) {
        if (issue.status === 'verified') verified.push(issue);
      }

      const combinedActive = [...pushed, ...inFlight, ...unstarted];
      const ranks = new Map<string, number>();
      combinedActive.forEach((item, idx) => {
        ranks.set(item.id, idx);
      });

      return {
        pushedIssues: pushed,
        inFlightIssues: inFlight,
        newIssues: unstarted,
        verifiedIssues: verified,
        orderedActiveIssues: combinedActive,
        rankById: ranks,
      };
    }, [issues, draftActiveOrder]);

  const groupMap: Record<ActiveStatus, AppIssue[]> = {
    pushed: pushedIssues,
    in_flight: inFlightIssues,
    new: newIssues,
  };

  const activeCount = orderedActiveIssues.length;
  const verifiedCount = verifiedIssues.length;
  const isVerifiedExpanded = showVerified && verifiedCount > 0;
  const hasReorderableGroup =
    pushedIssues.length > 1 || inFlightIssues.length > 1 || newIssues.length > 1;
  const isTransitionPending = updateIssueMut.isPending || reorderIssueMut.isPending;
  const syncStatus = issuesQuery.error ? 'error' : issuesQuery.isFetching ? 'syncing' : 'live';

  const commitOrderIfChanged = (nextOrder: string[], prevOrder: string[]) => {
    if (!ordersEqual(nextOrder, prevOrder)) {
      setActionError(null);
      reorderIssueMut.mutate(nextOrder, {
        onError: (err) => {
          setActionError(err instanceof Error ? err.message : 'Failed to reorder issues.');
        },
      });
    }
  };

  const getGroupSnapshots = (): Record<ActiveStatus, string[]> => ({
    pushed: pushedIssues.map((i) => i.id),
    in_flight: inFlightIssues.map((i) => i.id),
    new: newIssues.map((i) => i.id),
  });

  const nudgeIssue = (issueId: string, group: ActiveStatus, delta: -1 | 1) => {
    const snapshots = getGroupSnapshots();
    const prevFullOrder = [...snapshots.pushed, ...snapshots.in_flight, ...snapshots.new];
    const groupOrder = [...snapshots[group]];
    const idx = groupOrder.indexOf(issueId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= groupOrder.length) return;
    const [moved] = groupOrder.splice(idx, 1);
    groupOrder.splice(targetIdx, 0, moved);
    const nextFullOrder = buildFullOrder(snapshots, group, groupOrder);
    commitOrderIfChanged(nextFullOrder, prevFullOrder);
  };

  const handleStatusChange = async (issue: AppIssue, nextStatus: IssueStatus) => {
    setActionError(null);
    try {
      await updateIssueMut.mutateAsync({ id: issue.id, patch: { status: nextStatus } });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update issue status.');
    }
  };

  const handleReject = async (issue: AppIssue) => {
    setActionError(null);
    let movedToUnstarted = false;
    try {
      await updateIssueMut.mutateAsync({ id: issue.id, patch: { status: 'new' } });
      movedToUnstarted = true;
      if (issue.status === 'verified' && verifiedCount === 1) {
        setShowVerified(false);
      }
      const pushedIds = pushedIssues.filter((i) => i.id !== issue.id).map((i) => i.id);
      const inFlightIds = inFlightIssues.filter((i) => i.id !== issue.id).map((i) => i.id);
      const newIds = newIssues.filter((i) => i.id !== issue.id).map((i) => i.id);
      const nextActiveOrder = [...pushedIds, ...inFlightIds, issue.id, ...newIds];
      await reorderIssueMut.mutateAsync(nextActiveOrder);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Network error';
      setActionError(
        movedToUnstarted
          ? `Moved to Unstarted, but couldn't move to the top: ${detail}`
          : `Failed to reject issue: ${detail}`,
      );
    }
  };

  const handleDelete = (issue: AppIssue) => {
    setActionError(null);
    deleteIssueMut.mutate(issue.id, {
      onSuccess: () => {
        if (issue.status === 'verified' && verifiedCount === 1) {
          setShowVerified(false);
        }
      },
      onError: (err) => {
        setActionError(err instanceof Error ? err.message : 'Failed to delete issue.');
      },
    });
  };

  const openEdit = (issue: AppIssue) => {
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

  const handleDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    issueId: string,
    group: ActiveStatus,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const snapshots = getGroupSnapshots();
    const initialGroupOrder = snapshots[group];
    if (initialGroupOrder.length < 2) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may be unsupported in synthetic environments
    }
    const initialFullOrder = [...snapshots.pushed, ...snapshots.in_flight, ...snapshots.new];
    dragStateRef.current = {
      id: issueId,
      group,
      pointerId: e.pointerId,
      startClientY: e.clientY,
      initialFullOrder,
      groupSnapshots: snapshots,
      currentGroupOrder: [...initialGroupOrder],
    };
    setDraggingId(issueId);
    setDragOffsetY(0);
    setDraftActiveOrder([...initialFullOrder]);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const listEl = listRef.current;
    if (!listEl) return;

    const getEl = (id: string) =>
      listEl.querySelector<HTMLElement>(`[data-open-issue-id="${id}"]`);

    const curIdx = st.currentGroupOrder.indexOf(st.id);
    const curEl = getEl(st.id);
    if (curIdx >= 0 && curEl) {
      const curRect = curEl.getBoundingClientRect();
      const currentOffset = e.clientY - st.startClientY;
      const curLayoutTop = curRect.top - currentOffset;
      const curLayoutBottom = curRect.bottom - currentOffset;

      if (curIdx > 0) {
        const aboveId = st.currentGroupOrder[curIdx - 1];
        const aboveEl = getEl(aboveId);
        if (
          aboveEl &&
          (aboveEl.compareDocumentPosition(curEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const aboveRect = aboveEl.getBoundingClientRect();
          if (e.clientY < aboveRect.top + aboveRect.height / 2) {
            const nextGroupOrder = [...st.currentGroupOrder];
            [nextGroupOrder[curIdx - 1], nextGroupOrder[curIdx]] = [
              nextGroupOrder[curIdx],
              nextGroupOrder[curIdx - 1],
            ];
            st.currentGroupOrder = nextGroupOrder;
            st.startClientY -= curLayoutTop - aboveRect.top;
            setDraftActiveOrder(buildFullOrder(st.groupSnapshots, st.group, nextGroupOrder));
          }
        }
      }

      if (curIdx < st.currentGroupOrder.length - 1) {
        const belowId = st.currentGroupOrder[curIdx + 1];
        const belowEl = getEl(belowId);
        if (
          belowEl &&
          (curEl.compareDocumentPosition(belowEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const belowRect = belowEl.getBoundingClientRect();
          if (e.clientY > belowRect.top + belowRect.height / 2) {
            const nextGroupOrder = [...st.currentGroupOrder];
            [nextGroupOrder[curIdx], nextGroupOrder[curIdx + 1]] = [
              nextGroupOrder[curIdx + 1],
              nextGroupOrder[curIdx],
            ];
            st.currentGroupOrder = nextGroupOrder;
            st.startClientY += belowRect.bottom - curLayoutBottom;
            setDraftActiveOrder(buildFullOrder(st.groupSnapshots, st.group, nextGroupOrder));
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
    const finalFullOrder = buildFullOrder(st.groupSnapshots, st.group, st.currentGroupOrder);
    const { initialFullOrder } = st;
    dragStateRef.current = null;
    setDraggingId(null);
    setDragOffsetY(0);
    setDraftActiveOrder(null);
    commitOrderIfChanged(finalFullOrder, initialFullOrder);
  };

  const renderIssueRow = (issue: AppIssue, groupIdx: number, groupLength: number) => {
    const cat = CATEGORY_META[issue.category] ?? CATEGORY_META.bug;
    const isVerified = issue.status === 'verified';
    const activeGroup = isVerified ? null : (issue.status as ActiveStatus);
    const globalRank = rankById.get(issue.id) ?? -1;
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
        {!isVerified && activeGroup && (
          <div className="backlog-rail">
            <button
              type="button"
              className="backlog-drag-handle"
              aria-label={`Drag to reorder ${issue.title}`}
              title={groupLength > 1 ? 'Drag to reorder' : undefined}
              disabled={groupLength < 2 || reorderIssueMut.isPending}
              onPointerDown={(e) => handleDragStart(e, issue.id, activeGroup)}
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
            {globalRank >= 0 && (
              <span className="backlog-rank-badge" aria-label={`Priority ${globalRank + 1}`}>
                #{globalRank + 1}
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
                  className="btn-primary backlog-edit-save"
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
                </div>
                <span className="backlog-time-text">{formatCreatedAt(issue.createdAt)}</span>
                {issue.pagePath && <span className="backlog-path-text">{issue.pagePath}</span>}
              </div>

              <div className="backlog-item-actions">
                {!isVerified && activeGroup && groupLength > 1 && (
                  <div
                    className="backlog-nudge-group"
                    role="group"
                    aria-label={`Reorder ${issue.title}`}
                  >
                    <button
                      type="button"
                      className="backlog-nudge-btn"
                      aria-label={`Move up ${issue.title}`}
                      title="Move up"
                      disabled={groupIdx <= 0 || reorderIssueMut.isPending}
                      onClick={() => nudgeIssue(issue.id, activeGroup, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="backlog-nudge-btn"
                      aria-label={`Move down ${issue.title}`}
                      title="Move down"
                      disabled={groupIdx >= groupLength - 1 || reorderIssueMut.isPending}
                      onClick={() => nudgeIssue(issue.id, activeGroup, 1)}
                    >
                      ↓
                    </button>
                  </div>
                )}

                {issue.status === 'new' && (
                  <button
                    type="button"
                    className="feed-action-btn backlog-accent-btn"
                    disabled={isTransitionPending}
                    onClick={() => void handleStatusChange(issue, 'in_flight')}
                  >
                    Start
                  </button>
                )}

                {issue.status === 'in_flight' && (
                  <>
                    <button
                      type="button"
                      className="feed-action-btn backlog-accent-btn"
                      disabled={isTransitionPending}
                      onClick={() => void handleStatusChange(issue, 'pushed')}
                    >
                      Mark Pushed
                    </button>
                    <button
                      type="button"
                      className="feed-action-btn"
                      disabled={isTransitionPending}
                      onClick={() => void handleStatusChange(issue, 'new')}
                    >
                      Unstart
                    </button>
                  </>
                )}

                {issue.status === 'pushed' && (
                  <>
                    <button
                      type="button"
                      className="feed-action-btn backlog-accept-btn"
                      disabled={isTransitionPending}
                      onClick={() => void handleStatusChange(issue, 'verified')}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      className="feed-action-btn backlog-reject-btn"
                      disabled={isTransitionPending}
                      onClick={() => void handleReject(issue)}
                    >
                      Reject
                    </button>
                  </>
                )}

                {issue.status === 'verified' && (
                  <button
                    type="button"
                    className="feed-action-btn backlog-reject-btn"
                    disabled={isTransitionPending}
                    onClick={() => void handleReject(issue)}
                  >
                    Reject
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
                  className="feed-action-btn feed-action-danger"
                  disabled={deleteIssueMut.isPending}
                  onClick={() => handleDelete(issue)}
                >
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </article>
    );
  };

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
        {actionError && (
          <div className="backlog-action-error" role="alert">
            <span>{actionError}</span>
            <button
              type="button"
              className="feed-action-btn"
              onClick={() => setActionError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {hasReorderableGroup && (
          <div className="backlog-toolbar">
            <span className="backlog-hint">Drag ⋮⋮ or use ↑↓ to prioritize within each group</span>
          </div>
        )}

        {issuesQuery.isLoading ? (
          <div className="web-loading-card">Loading backlog…</div>
        ) : (
          <>
            {activeCount === 0 ? (
              <div className="web-empty-state">
                <p>No active issues right now.</p>
                <button type="button" className="btn-primary" onClick={onReportIssue}>
                  Report an issue
                </button>
              </div>
            ) : (
              <div ref={listRef} className="backlog-groups">
                {ACTIVE_GROUPS.map(({ status, label }) => {
                  const groupItems = groupMap[status];
                  if (groupItems.length === 0) return null;
                  return (
                    <section
                      key={status}
                      className="backlog-group"
                      aria-label={label}
                    >
                      <header className="backlog-group-header">
                        <span className={`backlog-group-dot is-${status}`} aria-hidden="true" />
                        <h2 className="backlog-group-title">{label}</h2>
                        <span className="backlog-group-count">{groupItems.length}</span>
                      </header>
                      <div className="backlog-list">
                        {groupItems.map((issue, idx) =>
                          renderIssueRow(issue, idx, groupItems.length),
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {verifiedCount > 0 && (
              <section className="backlog-verified-section" aria-label="Verified">
                <button
                  type="button"
                  className="backlog-verified-toggle"
                  aria-expanded={isVerifiedExpanded}
                  onClick={() => setShowVerified((prev) => !prev)}
                >
                  <span className="backlog-group-dot is-verified" aria-hidden="true" />
                  <span>
                    {isVerifiedExpanded
                      ? `Hide verified (${verifiedCount})`
                      : `Show verified (${verifiedCount})`}
                  </span>
                </button>
                {isVerifiedExpanded && (
                  <div className="backlog-list backlog-verified-list">
                    {verifiedIssues.map((issue, idx) =>
                      renderIssueRow(issue, idx, verifiedIssues.length),
                    )}
                  </div>
                )}
              </section>
            )}
          </>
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
