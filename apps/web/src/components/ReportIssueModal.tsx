import { useEffect, useRef, useState } from 'react';
import '../styles/modals-toast.css';
import type { AppIssue, IssueCategory, IssuePriority } from '@po/shared';
import { useCreateIssue } from '../features/backlog/queries';
import { compressIssueImageFile } from '../lib/imageUpload';

interface ReportIssueModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (issue: AppIssue) => void;
  onOpenBacklog: () => void;
  hideViewBacklog?: boolean;
}

const CATEGORY_OPTIONS: Array<{ value: IssueCategory; label: string }> = [
  { value: 'bug', label: 'Bug' },
  { value: 'ui', label: 'UI / Polish' },
  { value: 'idea', label: 'Idea' },
];

const PRIORITY_OPTIONS: Array<{ value: IssuePriority; hint: string }> = [
  { value: 'P0', hint: 'Now' },
  { value: 'P1', hint: 'Next' },
  { value: 'P2', hint: 'Later' },
];

export function ReportIssueModal({
  open,
  onClose,
  onCreated,
  onOpenBacklog,
  hideViewBacklog = false,
}: ReportIssueModalProps) {
  const createIssueMut = useCreateIssue();
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTokenRef = useRef(0);

  const [category, setCategory] = useState<IssueCategory>('bug');
  const [priority, setPriority] = useState<IssuePriority>('P2');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      uploadTokenRef.current += 1;
      setIsCompressing(false);
      return;
    }
    setError(null);
    const id = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createIssueMut.isPending || isCompressing) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please describe the issue.');
      titleInputRef.current?.focus();
      return;
    }

    setError(null);
    try {
      const res = await createIssueMut.mutateAsync({
        title: trimmedTitle,
        details: details.trim() || null,
        category,
        priority,
        pagePath: `${window.location.pathname}${window.location.hash || '#/'}`,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 500) : null,
        screenshotDataUrl,
      });
      uploadTokenRef.current += 1;
      setCategory('bug');
      setPriority('P2');
      setTitle('');
      setDetails('');
      setScreenshotDataUrl(null);
      setIsCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onCreated(res.issue);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save issue.');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-issue-title"
      >
        <div className="modal-header">
          <h2 id="report-issue-title">Report an issue</h2>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="modal-body">
            {error && <div className="web-error-text" role="alert">{error}</div>}

            <div className="modal-field">
              <label>Category</label>
              <div className="log-chips" role="group" aria-label="Issue category">
                {CATEGORY_OPTIONS.map((opt) => {
                  const active = category === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      className={active ? 'log-chip active' : 'log-chip'}
                      aria-pressed={active}
                      onClick={() => setCategory(opt.value)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="modal-field">
              <label>Priority</label>
              <div className="priority-seg is-full" role="group" aria-label="Issue priority">
                {PRIORITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`priority-seg-btn is-${opt.value.toLowerCase()}`}
                    aria-pressed={priority === opt.value}
                    onClick={() => setPriority(opt.value)}
                  >
                    <span className="priority-seg-code">{opt.value}</span>
                    <span className="priority-seg-hint">{opt.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="modal-field">
              <label htmlFor="issue-title">What happened?</label>
              <input
                ref={titleInputRef}
                id="issue-title"
                type="text"
                className="modal-input"
                maxLength={240}
                placeholder="e.g. Chart labels overlap on mobile"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="modal-field">
              <label htmlFor="issue-details">Details (optional)</label>
              <textarea
                id="issue-details"
                rows={3}
                className="modal-input"
                maxLength={4000}
                placeholder="Extra context, steps, or what you'd rather see…"
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </div>

            <div className="modal-field">
              <span className="modal-field-label">Photo or screenshot (optional)</span>
              <input
                ref={fileInputRef}
                id="issue-screenshot"
                type="file"
                accept="image/*"
                className="sr-only"
                disabled={isCompressing}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const token = ++uploadTokenRef.current;
                  setError(null);
                  setIsCompressing(true);
                  void compressIssueImageFile(file)
                    .then((dataUrl) => {
                      if (uploadTokenRef.current !== token) return;
                      setScreenshotDataUrl(dataUrl);
                    })
                    .catch((err) => {
                      if (uploadTokenRef.current !== token) return;
                      setError(err instanceof Error ? err.message : 'Could not attach photo.');
                      setScreenshotDataUrl(null);
                    })
                    .finally(() => {
                      if (fileInputRef.current) fileInputRef.current.value = '';
                      if (uploadTokenRef.current === token) {
                        setIsCompressing(false);
                      }
                    });
                }}
              />
              {isCompressing ? (
                <div className="issue-screenshot-status" role="status" aria-live="polite">
                  Compressing photo…
                </div>
              ) : screenshotDataUrl ? (
                <div className="issue-screenshot-preview-row">
                  <img
                    src={screenshotDataUrl}
                    alt="Attached screenshot preview"
                    className="issue-screenshot-thumb"
                  />
                  <div className="issue-screenshot-actions">
                    <label
                      htmlFor="issue-screenshot"
                      className="btn-secondary issue-screenshot-trigger"
                    >
                      Replace
                    </label>
                    <button
                      type="button"
                      className="btn-secondary issue-screenshot-remove"
                      onClick={() => {
                        uploadTokenRef.current += 1;
                        setIsCompressing(false);
                        setScreenshotDataUrl(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <label
                  htmlFor="issue-screenshot"
                  className="btn-secondary issue-screenshot-trigger"
                >
                  Add photo or screenshot
                </label>
              )}
            </div>
          </div>

          <div className="modal-actions">
            {!hideViewBacklog ? (
              <button
                type="button"
                className="footer-restore-btn"
                onClick={() => {
                  onClose();
                  onOpenBacklog();
                }}
              >
                View Backlog
              </button>
            ) : (
              <span />
            )}
            <div className="modal-actions-right">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={createIssueMut.isPending || isCompressing}
              >
                {createIssueMut.isPending ? 'Saving…' : 'Save to Backlog'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
