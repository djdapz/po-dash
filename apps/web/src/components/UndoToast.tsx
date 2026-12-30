import { useEffect, useRef } from 'react';
import '../styles/modals-toast.css';

interface UndoToastProps {
  message: string | null;
  actionLabel?: string | null;
  durationMs?: number;
  onUndo: () => void;
  onDismiss: () => void;
}

export function UndoToast({
  message,
  actionLabel = 'Undo',
  durationMs = 8000,
  onUndo,
  onDismiss,
}: UndoToastProps) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => onDismissRef.current(), durationMs);
    return () => window.clearTimeout(id);
  }, [message, durationMs]);

  if (!message) return null;

  return (
    <div className="undo-toast" role="status" aria-live="polite">
      <span className="undo-toast-msg">{message}</span>
      {actionLabel && (
        <button type="button" className="undo-toast-btn" onClick={onUndo}>
          {actionLabel}
        </button>
      )}
      <button
        type="button"
        className="undo-toast-dismiss"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}
