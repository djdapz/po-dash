import { useEffect, useMemo, useRef, useState } from 'react';
import '../styles/feeds.css';
import '../styles/backlog.css';
import type { AppIssue, IssueCategory, IssuePriority, IssueStatus } from '@po/shared';
import { Topbar } from '../components/Topbar';
import { useDeleteIssue, useIssues, useReorderIssues, useUpdateIssue } from '../features/backlog/queries';
import { compressIssueImageFile } from '../lib/imageUpload';

interface BacklogPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onReportIssue: () => void;
}

type ActiveStatus = Exclude<IssueStatus, 'verified'>;
type PriorityFilter = 'all' | IssuePriority;
type BucketKey = `${ActiveStatus}:${IssuePriority}`;

interface DragState {
  id: string;
  bucket: BucketKey;
  pointerId: number;
  startClientY: number;
  initialFullOrder: string[];
  bucketSnapshots: Record<BucketKey, string[]>;
  currentBucketOrder: string[];
}

const CATEGORY_META: Record<IssueCategory, { label: string; chipClass: string }> = {
  bug: { label: 'Bug', chipClass: 'web-chip web-chip-danger' },
  ui: { label: 'UI / Polish', chipClass: 'web-chip web-chip-accent' },
  idea: { label: 'Idea', chipClass: 'web-chip web-chip-good' },
};

const CATEGORY_OPTIONS: IssueCategory[] = ['bug', 'ui', 'idea'];
const PRIORITY_OPTIONS: IssuePriority[] = ['P0', 'P1', 'P2'];

const PRIORITY_META: Record<IssuePriority, { label: string; subtitle: string }> = {
  P0: { label: 'P0', subtitle: 'Now' },
  P1: { label: 'P1', subtitle: 'Next' },
  P2: { label: 'P2', subtitle: 'Later' },
};

const ACTIVE_GROUPS: Array<{ status: ActiveStatus; label: string }> = [
  { status: 'pushed', label: 'Pushed · Ready to verify' },
  { status: 'in_flight', label: 'In-Flight' },
  { status: 'new', label: 'Unstarted' },
];

const BUCKET_ORDER: BucketKey[] = [
  'pushed:P0',
  'pushed:P1',
  'pushed:P2',
  'in_flight:P0',
  'in_flight:P1',
  'in_flight:P2',
  'new:P0',
  'new:P1',
  'new:P2',
];

function normalizePriority(priority: IssuePriority | undefined | null): IssuePriority {
  return priority === 'P0' || priority === 'P1' || priority === 'P2' ? priority : 'P2';
}

function bucketKeyFor(status: ActiveStatus, priority: IssuePriority): BucketKey {
  return `${status}:${priority}`;
}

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
  snapshots: Record<BucketKey, string[]>,
  targetBucket: BucketKey,
  nextBucketOrder: string[],
): string[] {
  const full: string[] = [];
  for (const key of BUCKET_ORDER) {
    full.push(...(key === targetBucket ? nextBucketOrder : snapshots[key]));
  }
  return full;
}

function createEmptyBuckets(): Record<BucketKey, AppIssue[]> {
  return {
    'pushed:P0': [],
    'pushed:P1': [],
    'pushed:P2': [],
    'in_flight:P0': [],
    'in_flight:P1': [],
    'in_flight:P2': [],
    'new:P0': [],
    'new:P1': [],
    'new:P2': [],
  };
}

export function BacklogPage({
  theme,
  onToggleTheme,
  onNavigate,
  onReportIssue,
}: BacklogPageProps) {
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [showVerified, setShowVerified] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [draftActiveOrder, setDraftActiveOrder] = useState<string[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDetails, setEditDetails] = useState('');
  const [editCategory, setEditCategory] = useState<IssueCategory>('bug');
  const [editPriority, setEditPriority] = useState<IssuePriority>('P2');
  const [editScreenshotDataUrl, setEditScreenshotDataUrl] = useState<string | null>(null);
  const [editScreenshotChanged, setEditScreenshotChanged] = useState(false);
  const [isCompressingEditPhoto, setIsCompressingEditPhoto] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [lightboxIssue, setLightboxIssue] = useState<{ title: string; url: string } | null>(null);

  useEffect(() => {
    if (!lightboxIssue) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIssue(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIssue]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);
  const editUploadTokenRef = useRef(0);

  const issuesQuery = useIssues();
  const updateIssueMut = useUpdateIssue();
  const deleteIssueMut = useDeleteIssue();
  const reorderIssueMut = useReorderIssues();

  const issues = issuesQuery.data?.issues ?? [];

  // Roving tabindex fallback for toolbar arrow navigation when native focusgroup is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const items = getItems();
    if (items.length === 0) return;

    const hasActiveTabStop = items.some((b) => b.tabIndex === 0);
    if (!hasActiveTabStop) {
      items.forEach((b, idx) => {
        b.tabIndex = idx === 0 ? 0 : -1;
      });
    }

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLButtonElement | null;
      const current = getItems();
      if (target && current.includes(target)) {
        current.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const current = getItems();
      const idx = current.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') {
        nextIdx = (idx + (rtl ? -1 : 1) + current.length) % current.length;
      } else if (e.key === 'ArrowLeft') {
        nextIdx = (idx + (rtl ? 1 : -1) + current.length) % current.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = current.length - 1;
      }
      if (nextIdx !== null) {
        e.preventDefault();
        current.forEach((b, i) => {
          b.tabIndex = i === nextIdx ? 0 : -1;
        });
        current[nextIdx]?.focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [issues.length]);

  const {
    buckets,
    pushedIssues,
    inFlightIssues,
    newIssues,
    verifiedIssues,
    orderedActiveIssues,
    rankById,
    priorityCounts,
  } = useMemo(() => {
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

    const nextBuckets = createEmptyBuckets();
    const counts: Record<IssuePriority, number> = { P0: 0, P1: 0, P2: 0 };

    for (const issue of sortedActive) {
      const status = issue.status as ActiveStatus;
      const priority = normalizePriority(issue.priority);
      nextBuckets[bucketKeyFor(status, priority)].push(issue);
      counts[priority] += 1;
    }

    const pushed = [
      ...nextBuckets['pushed:P0'],
      ...nextBuckets['pushed:P1'],
      ...nextBuckets['pushed:P2'],
    ];
    const inFlight = [
      ...nextBuckets['in_flight:P0'],
      ...nextBuckets['in_flight:P1'],
      ...nextBuckets['in_flight:P2'],
    ];
    const unstarted = [
      ...nextBuckets['new:P0'],
      ...nextBuckets['new:P1'],
      ...nextBuckets['new:P2'],
    ];

    const verifiedByPriority: Record<IssuePriority, AppIssue[]> = { P0: [], P1: [], P2: [] };
    for (const issue of issues) {
      if (issue.status === 'verified') {
        verifiedByPriority[normalizePriority(issue.priority)].push(issue);
      }
    }
    const verified = [
      ...verifiedByPriority.P0,
      ...verifiedByPriority.P1,
      ...verifiedByPriority.P2,
    ];

    const combinedActive = [...pushed, ...inFlight, ...unstarted];
    const ranks = new Map<string, number>();
    combinedActive.forEach((item, idx) => {
      ranks.set(item.id, idx);
    });

    return {
      buckets: nextBuckets,
      pushedIssues: pushed,
      inFlightIssues: inFlight,
      newIssues: unstarted,
      verifiedIssues: verified,
      orderedActiveIssues: combinedActive,
      rankById: ranks,
      priorityCounts: counts,
    };
  }, [issues, draftActiveOrder]);

  const matchesFilter = (issue: AppIssue): boolean =>
    priorityFilter === 'all' || normalizePriority(issue.priority) === priorityFilter;

  const visiblePushed = useMemo(
    () => pushedIssues.filter(matchesFilter),
    [pushedIssues, priorityFilter],
  );
  const visibleInFlight = useMemo(
    () => inFlightIssues.filter(matchesFilter),
    [inFlightIssues, priorityFilter],
  );
  const visibleNew = useMemo(() => newIssues.filter(matchesFilter), [newIssues, priorityFilter]);
  const visibleVerified = useMemo(
    () => verifiedIssues.filter(matchesFilter),
    [verifiedIssues, priorityFilter],
  );

  const visibleGroupMap: Record<ActiveStatus, AppIssue[]> = {
    pushed: visiblePushed,
    in_flight: visibleInFlight,
    new: visibleNew,
  };

  const activeCount = orderedActiveIssues.length;
  const visibleActiveCount = visiblePushed.length + visibleInFlight.length + visibleNew.length;
  const verifiedCount = verifiedIssues.length;
  const visibleVerifiedCount = visibleVerified.length;
  const isVerifiedExpanded = showVerified && visibleVerifiedCount > 0;
  const hasReorderableBucket = BUCKET_ORDER.some((key) => {
    const [, prio] = key.split(':') as [ActiveStatus, IssuePriority];
    if (priorityFilter !== 'all' && prio !== priorityFilter) return false;
    return buckets[key].length > 1;
  });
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

  const getBucketSnapshots = (): Record<BucketKey, string[]> => ({
    'pushed:P0': buckets['pushed:P0'].map((i) => i.id),
    'pushed:P1': buckets['pushed:P1'].map((i) => i.id),
    'pushed:P2': buckets['pushed:P2'].map((i) => i.id),
    'in_flight:P0': buckets['in_flight:P0'].map((i) => i.id),
    'in_flight:P1': buckets['in_flight:P1'].map((i) => i.id),
    'in_flight:P2': buckets['in_flight:P2'].map((i) => i.id),
    'new:P0': buckets['new:P0'].map((i) => i.id),
    'new:P1': buckets['new:P1'].map((i) => i.id),
    'new:P2': buckets['new:P2'].map((i) => i.id),
  });

  const nudgeIssue = (issueId: string, bucket: BucketKey, delta: -1 | 1) => {
    const snapshots = getBucketSnapshots();
    const prevFullOrder = buildFullOrder(snapshots, bucket, snapshots[bucket]);
    const bucketOrder = [...snapshots[bucket]];
    const idx = bucketOrder.indexOf(issueId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= bucketOrder.length) return;
    const [moved] = bucketOrder.splice(idx, 1);
    bucketOrder.splice(targetIdx, 0, moved);
    const nextFullOrder = buildFullOrder(snapshots, bucket, bucketOrder);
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

  const handlePriorityChange = async (issue: AppIssue, nextPriority: IssuePriority) => {
    if (normalizePriority(issue.priority) === nextPriority) return;
    setActionError(null);
    try {
      await updateIssueMut.mutateAsync({ id: issue.id, patch: { priority: nextPriority } });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update issue priority.');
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
      const snapshots = getBucketSnapshots();
      const targetBucket = bucketKeyFor('new', normalizePriority(issue.priority));
      const nextActiveOrder: string[] = [];
      for (const key of BUCKET_ORDER) {
        const filtered = snapshots[key].filter((id) => id !== issue.id);
        if (key === targetBucket) {
          nextActiveOrder.push(issue.id, ...filtered);
        } else {
          nextActiveOrder.push(...filtered);
        }
      }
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
    editUploadTokenRef.current += 1;
    setEditingId(issue.id);
    setEditTitle(issue.title);
    setEditDetails(issue.details ?? '');
    setEditCategory(issue.category);
    setEditPriority(normalizePriority(issue.priority));
    setEditScreenshotDataUrl(issue.screenshotDataUrl ?? null);
    setEditScreenshotChanged(false);
    setIsCompressingEditPhoto(false);
    setEditError(null);
    if (editFileInputRef.current) editFileInputRef.current.value = '';
  };

  const cancelEdit = () => {
    editUploadTokenRef.current += 1;
    setEditingId(null);
    setEditScreenshotChanged(false);
    setIsCompressingEditPhoto(false);
    setEditError(null);
    if (editFileInputRef.current) editFileInputRef.current.value = '';
  };

  const saveEdit = async (issueId: string) => {
    if (isCompressingEditPhoto) return;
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
          priority: editPriority,
          ...(editScreenshotChanged ? { screenshotDataUrl: editScreenshotDataUrl } : {}),
        },
      });
      editUploadTokenRef.current += 1;
      setEditingId(null);
      setEditScreenshotChanged(false);
      setIsCompressingEditPhoto(false);
      if (editFileInputRef.current) editFileInputRef.current.value = '';
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to save changes.');
    }
  };

  const handleDragStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    issueId: string,
    bucket: BucketKey,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const snapshots = getBucketSnapshots();
    const initialBucketOrder = snapshots[bucket];
    if (initialBucketOrder.length < 2) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may be unsupported in synthetic environments
    }
    const initialFullOrder = buildFullOrder(snapshots, bucket, initialBucketOrder);
    dragStateRef.current = {
      id: issueId,
      bucket,
      pointerId: e.pointerId,
      startClientY: e.clientY,
      initialFullOrder,
      bucketSnapshots: snapshots,
      currentBucketOrder: [...initialBucketOrder],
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

    const curIdx = st.currentBucketOrder.indexOf(st.id);
    const curEl = getEl(st.id);
    if (curIdx >= 0 && curEl) {
      const curRect = curEl.getBoundingClientRect();
      const currentOffset = e.clientY - st.startClientY;
      const curLayoutTop = curRect.top - currentOffset;
      const curLayoutBottom = curRect.bottom - currentOffset;

      if (curIdx > 0) {
        const aboveId = st.currentBucketOrder[curIdx - 1];
        const aboveEl = getEl(aboveId);
        if (
          aboveEl &&
          (aboveEl.compareDocumentPosition(curEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const aboveRect = aboveEl.getBoundingClientRect();
          if (e.clientY < aboveRect.top + aboveRect.height / 2) {
            const nextBucketOrder = [...st.currentBucketOrder];
            [nextBucketOrder[curIdx - 1], nextBucketOrder[curIdx]] = [
              nextBucketOrder[curIdx],
              nextBucketOrder[curIdx - 1],
            ];
            st.currentBucketOrder = nextBucketOrder;
            st.startClientY -= curLayoutTop - aboveRect.top;
            setDraftActiveOrder(buildFullOrder(st.bucketSnapshots, st.bucket, nextBucketOrder));
          }
        }
      }

      if (curIdx < st.currentBucketOrder.length - 1) {
        const belowId = st.currentBucketOrder[curIdx + 1];
        const belowEl = getEl(belowId);
        if (
          belowEl &&
          (curEl.compareDocumentPosition(belowEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
        ) {
          const belowRect = belowEl.getBoundingClientRect();
          if (e.clientY > belowRect.top + belowRect.height / 2) {
            const nextBucketOrder = [...st.currentBucketOrder];
            [nextBucketOrder[curIdx], nextBucketOrder[curIdx + 1]] = [
              nextBucketOrder[curIdx + 1],
              nextBucketOrder[curIdx],
            ];
            st.currentBucketOrder = nextBucketOrder;
            st.startClientY += belowRect.bottom - curLayoutBottom;
            setDraftActiveOrder(buildFullOrder(st.bucketSnapshots, st.bucket, nextBucketOrder));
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
    const finalFullOrder = buildFullOrder(st.bucketSnapshots, st.bucket, st.currentBucketOrder);
    const { initialFullOrder } = st;
    dragStateRef.current = null;
    setDraggingId(null);
    setDragOffsetY(0);
    setDraftActiveOrder(null);
    commitOrderIfChanged(finalFullOrder, initialFullOrder);
  };

  const renderIssueRow = (issue: AppIssue) => {
    const cat = CATEGORY_META[issue.category] ?? CATEGORY_META.bug;
    const priority = normalizePriority(issue.priority);
    const isVerified = issue.status === 'verified';
    const activeGroup = isVerified ? null : (issue.status as ActiveStatus);
    const bucketKey = activeGroup ? bucketKeyFor(activeGroup, priority) : null;
    const bucketItems = bucketKey ? buckets[bucketKey] : [];
    const bucketIdx = bucketKey ? bucketItems.findIndex((i) => i.id === issue.id) : -1;
    const bucketLength = bucketItems.length;
    const globalRank = rankById.get(issue.id) ?? -1;
    const isDragging = draggingId === issue.id;
    const isEditing = editingId === issue.id;

    return (
      <article
        key={issue.id}
        data-open-issue-id={isVerified ? undefined : issue.id}
        data-priority={priority}
        className={[
          'backlog-item',
          isVerified ? 'is-done is-verified-row' : '',
          isDragging ? 'is-dragging' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={isDragging ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
      >
        {!isVerified && bucketKey && (
          <div className="backlog-rail">
            <button
              type="button"
              className="backlog-drag-handle"
              aria-label={`Drag to reorder ${issue.title}`}
              title={bucketLength > 1 ? 'Drag to reorder' : undefined}
              disabled={bucketLength < 2 || reorderIssueMut.isPending}
              onPointerDown={(e) => handleDragStart(e, issue.id, bucketKey)}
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
              <span className="backlog-rank-badge" aria-label={`Rank ${globalRank + 1}`}>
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
              <div className="backlog-edit-field">
                <span className="backlog-edit-label">Category</span>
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
              </div>
              <div className="backlog-edit-field">
                <span className="backlog-edit-label">Priority</span>
                <div className="priority-seg is-full" role="group" aria-label="Edit issue priority">
                  {PRIORITY_OPTIONS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`priority-seg-btn is-${p.toLowerCase()}`}
                      aria-pressed={editPriority === p}
                      onClick={() => setEditPriority(p)}
                    >
                      <span className="priority-seg-code">{p}</span>
                      <span className="priority-seg-hint">{PRIORITY_META[p].subtitle}</span>
                    </button>
                  ))}
                </div>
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
              <div className="backlog-edit-field">
                <span className="backlog-edit-label">Photo or screenshot (optional)</span>
                <input
                  ref={editFileInputRef}
                  id={`edit-issue-screenshot-${issue.id}`}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  disabled={isCompressingEditPhoto}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const token = ++editUploadTokenRef.current;
                    setEditError(null);
                    setIsCompressingEditPhoto(true);
                    void compressIssueImageFile(file)
                      .then((dataUrl) => {
                        if (editUploadTokenRef.current !== token) return;
                        setEditScreenshotDataUrl(dataUrl);
                        setEditScreenshotChanged(true);
                      })
                      .catch((err) => {
                        if (editUploadTokenRef.current !== token) return;
                        setEditError(err instanceof Error ? err.message : 'Could not attach photo.');
                      })
                      .finally(() => {
                        if (editFileInputRef.current) editFileInputRef.current.value = '';
                        if (editUploadTokenRef.current === token) {
                          setIsCompressingEditPhoto(false);
                        }
                      });
                  }}
                />
                {isCompressingEditPhoto ? (
                  <div className="issue-screenshot-status" role="status" aria-live="polite">
                    Compressing photo…
                  </div>
                ) : editScreenshotDataUrl ? (
                  <div className="issue-screenshot-preview-row">
                    <img
                      src={editScreenshotDataUrl}
                      alt="Attached screenshot preview"
                      className="issue-screenshot-thumb"
                    />
                    <div className="issue-screenshot-actions">
                      <label
                        htmlFor={`edit-issue-screenshot-${issue.id}`}
                        className="btn-secondary issue-screenshot-trigger"
                      >
                        Replace
                      </label>
                      <button
                        type="button"
                        className="btn-secondary issue-screenshot-remove"
                        onClick={() => {
                          editUploadTokenRef.current += 1;
                          setIsCompressingEditPhoto(false);
                          setEditScreenshotDataUrl(null);
                          setEditScreenshotChanged(true);
                          if (editFileInputRef.current) editFileInputRef.current.value = '';
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    htmlFor={`edit-issue-screenshot-${issue.id}`}
                    className="btn-secondary issue-screenshot-trigger"
                  >
                    Add photo or screenshot
                  </label>
                )}
              </div>
              <div className="backlog-edit-actions">
                <button type="button" className="btn-secondary" onClick={cancelEdit}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary backlog-edit-save"
                  disabled={updateIssueMut.isPending || isCompressingEditPhoto}
                >
                  {updateIssueMut.isPending ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          ) : (
            <>
              <h3 className="backlog-item-title">{issue.title}</h3>
              {issue.details && <p className="backlog-item-details">{issue.details}</p>}
              {issue.screenshotDataUrl && (
                <button
                  type="button"
                  className="backlog-screenshot-btn"
                  aria-label={`View screenshot for ${issue.title}`}
                  onClick={() =>
                    setLightboxIssue({ title: issue.title, url: issue.screenshotDataUrl! })
                  }
                >
                  <img
                    src={issue.screenshotDataUrl}
                    alt={`Screenshot for ${issue.title}`}
                    className="backlog-screenshot-thumb"
                  />
                </button>
              )}

              <div className="backlog-meta-row">
                <div className="web-feed-tags">
                  <span className={cat.chipClass}>{cat.label}</span>
                </div>
                {isVerified && (
                  <span className="backlog-verified-priority">{priority}</span>
                )}
                <span className="backlog-time-text">{formatCreatedAt(issue.createdAt)}</span>
                {issue.pagePath && <span className="backlog-path-text">{issue.pagePath}</span>}
              </div>

              <div className="backlog-item-actions">
                {!isVerified && bucketKey && bucketLength > 1 && (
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
                      disabled={bucketIdx <= 0 || reorderIssueMut.isPending}
                      onClick={() => nudgeIssue(issue.id, bucketKey, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="backlog-nudge-btn"
                      aria-label={`Move down ${issue.title}`}
                      title="Move down"
                      disabled={bucketIdx >= bucketLength - 1 || reorderIssueMut.isPending}
                      onClick={() => nudgeIssue(issue.id, bucketKey, 1)}
                    >
                      ↓
                    </button>
                  </div>
                )}

                {!isVerified && (
                  <div
                    className="priority-seg backlog-priority-picker"
                    role="group"
                    aria-label={`Priority for ${issue.title}`}
                  >
                    {PRIORITY_OPTIONS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`priority-seg-btn is-${p.toLowerCase()}`}
                        aria-pressed={priority === p}
                        disabled={isTransitionPending}
                        onClick={() => void handlePriorityChange(issue, p)}
                      >
                        {p}
                      </button>
                    ))}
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

        {(activeCount > 0 || verifiedCount > 0) && (
          <div className="backlog-toolbar">
            <div
              ref={toolbarRef}
              className="backlog-filter-toolbar"
              role="toolbar"
              aria-label="Filter backlog by priority"
              {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
            >
              <div className="backlog-filter-group" role="group" aria-label="Priority buckets">
                <button
                  type="button"
                  className="backlog-filter-btn"
                  aria-pressed={priorityFilter === 'all'}
                  onClick={() => setPriorityFilter('all')}
                >
                  <span>All</span>
                  <span className="backlog-filter-count">{activeCount}</span>
                </button>
                {PRIORITY_OPTIONS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`backlog-filter-btn is-${p.toLowerCase()}`}
                    aria-pressed={priorityFilter === p}
                    onClick={() => setPriorityFilter(p)}
                  >
                    <span>{p}</span>
                    <span className="backlog-filter-count">{priorityCounts[p]}</span>
                  </button>
                ))}
              </div>
            </div>
            {hasReorderableBucket && (
              <span className="backlog-hint">Drag ⋮⋮ or use ↑↓ within each bucket</span>
            )}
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
            ) : visibleActiveCount === 0 ? (
              <div className="web-empty-state">
                <p>No active {priorityFilter} stories right now.</p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setPriorityFilter('all')}
                >
                  Show all priorities
                </button>
              </div>
            ) : (
              <div ref={listRef} className="backlog-groups">
                {ACTIVE_GROUPS.map(({ status, label }) => {
                  const groupItems = visibleGroupMap[status];
                  if (groupItems.length === 0) return null;

                  if (status === 'new') {
                    const prioritiesToRender =
                      priorityFilter === 'all' ? PRIORITY_OPTIONS : [priorityFilter];
                    return (
                      <section key={status} className="backlog-group" aria-label={label}>
                        <header className="backlog-group-header">
                          <span className={`backlog-group-dot is-${status}`} aria-hidden="true" />
                          <h2 className="backlog-group-title">{label}</h2>
                          <span className="backlog-group-count">{groupItems.length}</span>
                        </header>
                        <div className="backlog-priority-buckets">
                          {prioritiesToRender.map((prio) => {
                            const bucketItems = buckets[bucketKeyFor('new', prio)];
                            if (bucketItems.length === 0) return null;
                            return (
                              <div
                                key={prio}
                                className="backlog-priority-bucket"
                                data-priority-bucket={prio}
                                role="group"
                                aria-label={`Unstarted ${prio}`}
                              >
                                <div className="backlog-priority-header">
                                  <span
                                    className={`backlog-priority-tag is-${prio.toLowerCase()}`}
                                  >
                                    {prio}
                                  </span>
                                  <span className="backlog-priority-desc">
                                    {PRIORITY_META[prio].subtitle}
                                  </span>
                                  <span className="backlog-group-count">{bucketItems.length}</span>
                                </div>
                                <div className="backlog-list">
                                  {bucketItems.map((issue) => renderIssueRow(issue))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  }

                  return (
                    <section key={status} className="backlog-group" aria-label={label}>
                      <header className="backlog-group-header">
                        <span className={`backlog-group-dot is-${status}`} aria-hidden="true" />
                        <h2 className="backlog-group-title">{label}</h2>
                        <span className="backlog-group-count">{groupItems.length}</span>
                      </header>
                      <div className="backlog-list">
                        {groupItems.map((issue) => renderIssueRow(issue))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {visibleVerifiedCount > 0 && (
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
                      ? `Hide verified (${visibleVerifiedCount})`
                      : `Show verified (${visibleVerifiedCount})`}
                  </span>
                </button>
                {isVerifiedExpanded && (
                  <div className="backlog-list backlog-verified-list">
                    {visibleVerified.map((issue) => renderIssueRow(issue))}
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

      {lightboxIssue && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxIssue(null);
          }}
        >
          <div
            className="modal-card backlog-lightbox-card"
            role="dialog"
            aria-modal="true"
            aria-label={`Screenshot for ${lightboxIssue.title}`}
          >
            <div className="modal-header">
              <h2>Screenshot</h2>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Close screenshot"
                onClick={() => setLightboxIssue(null)}
              >
                ×
              </button>
            </div>
            <div className="backlog-lightbox-body">
              <img
                src={lightboxIssue.url}
                alt={`Full screenshot for ${lightboxIssue.title}`}
                className="backlog-lightbox-img"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
