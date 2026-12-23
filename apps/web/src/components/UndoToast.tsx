import { useEffect } from 'react';

interface UndoToastProps {
  message: string | null;
  actionLabel?: string;
  onUndo: () => void;
  onDismiss: () => void;
}

export function UndoToast({ message, actionLabel = 'Undo', onUndo, onDismiss }: UndoToastProps) {
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(onDismiss, 8000);
    return () => window.clearTimeout(id);
  }, [message, onDismiss]);

  if (!message) return null;

  return (
    <div className="undo-toast" role="status" aria-live="polite">
      <span>{message}</span>
      <button type="button" className="undo-toast-btn" onClick={onUndo}>
        {actionLabel}
      </button>
    </div>
  );
}
