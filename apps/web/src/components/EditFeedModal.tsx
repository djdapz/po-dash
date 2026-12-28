import { useEffect, useState } from 'react';
import '../styles/modals-toast.css';
import type { ComputedFeed, LeftoverAction } from '@po/shared';
import { toLocalDateTimeInputValue } from '../lib/format';
import { useDeleteFeed, useUpdateFeed } from '../features/feeds/queries';

interface EditFeedModalProps {
  feed: ComputedFeed | null;
  onClose: () => void;
  onDeleted: (feed: ComputedFeed) => void;
}

const ADDITION_OPTIONS = ['Reflux Meds', 'Veg Oil', 'Multivitamin'];

export function EditFeedModal({ feed, onClose, onDeleted }: EditFeedModalProps) {
  const updateMut = useUpdateFeed();
  const deleteMut = useDeleteFeed();

  const [bottleMl, setBottleMl] = useState('');
  const [notFinishedMl, setNotFinishedMl] = useState('');
  const [leftoverAction, setLeftoverAction] = useState<LeftoverAction>('discarded');
  const [emesisMl, setEmesisMl] = useState('');
  const [startedLocal, setStartedLocal] = useState('');
  const [fortKcal, setFortKcal] = useState<string>('');
  const [bottleType, setBottleType] = useState<string>('');
  const [nippleType, setNippleType] = useState<string>('');
  const [additions, setAdditions] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!feed) return;
    setBottleMl(String(feed.bottleMl));
    setNotFinishedMl(String(feed.notFinishedMl));
    setLeftoverAction(feed.leftoverAction ?? 'discarded');
    setEmesisMl(String(feed.emesisMl));
    setStartedLocal(toLocalDateTimeInputValue(feed.startedAt));
    setFortKcal(feed.fortificationKcal !== null ? String(feed.fortificationKcal) : '');
    setBottleType(feed.bottleType ?? '');
    setNippleType(feed.nippleType ?? '');
    setAdditions(feed.additions);
    setNote(feed.note ?? '');
    setError(null);
  }, [feed]);

  useEffect(() => {
    if (!feed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [feed, onClose]);

  if (!feed) return null;

  const toggleAddition = (tag: string) => {
    setAdditions((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedBottle = Number(bottleMl);
    const parsedLeft = Number(notFinishedMl || '0');
    const parsedEmesis = Number(emesisMl || '0');

    if (!Number.isFinite(parsedBottle) || parsedBottle < 0) {
      setError('Enter a valid bottle volume (mL).');
      return;
    }
    if (!Number.isFinite(parsedLeft) || parsedLeft < 0) {
      setError('Enter a valid leftover volume (mL).');
      return;
    }
    if (!Number.isFinite(parsedEmesis) || parsedEmesis < 0) {
      setError('Enter a valid emesis volume (mL).');
      return;
    }

    const parsedDate = startedLocal ? new Date(startedLocal) : null;
    if (startedLocal && (!parsedDate || Number.isNaN(parsedDate.getTime()))) {
      setError('Enter a valid start date/time.');
      return;
    }

    try {
      await updateMut.mutateAsync({
        id: feed.id,
        patch: {
          bottleMl: parsedBottle,
          notFinishedMl: parsedLeft,
          leftoverAction,
          emesisMl: parsedEmesis,
          startedAt: parsedDate ? parsedDate.toISOString() : undefined,
          fortificationKcal: fortKcal ? Number(fortKcal) : null,
          bottleType: bottleType || null,
          nippleType: nippleType || null,
          additions,
          note: note.trim() || null,
        },
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    }
  };

  const handleDelete = async () => {
    try {
      await deleteMut.mutateAsync(feed.id);
      onDeleted(feed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete feed.');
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
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="edit-feed-title">
        <div className="modal-header">
          <h2 id="edit-feed-title">Edit Feed</h2>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)}>
          <div className="modal-body">
            {error && <div className="web-error-text" role="alert">{error}</div>}

            <div className="modal-grid-2">
              <div className="modal-field">
                <label htmlFor="edit-bottle-ml">Bottle (mL)</label>
                <input
                  id="edit-bottle-ml"
                  type="number"
                  step="any"
                  min={0}
                  className="modal-input"
                  value={bottleMl}
                  onChange={(e) => setBottleMl(e.target.value)}
                />
              </div>
              <div className="modal-field">
                <label htmlFor="edit-leftover-ml">Not Finished (mL)</label>
                <input
                  id="edit-leftover-ml"
                  type="number"
                  step="any"
                  min={0}
                  className="modal-input"
                  value={notFinishedMl}
                  onChange={(e) => setNotFinishedMl(e.target.value)}
                />
              </div>
            </div>

            <div className="modal-grid-2">
              <div className="modal-field">
                <label htmlFor="edit-leftover-action">Leftovers</label>
                <select
                  id="edit-leftover-action"
                  className="modal-input"
                  value={leftoverAction}
                  onChange={(e) => setLeftoverAction(e.target.value as LeftoverAction)}
                >
                  <option value="discarded">Discarded</option>
                  <option value="tubed">Tubed</option>
                  <option value="carry_over">Carry Over</option>
                </select>
              </div>
              <div className="modal-field">
                <label htmlFor="edit-emesis-ml">Emesis (mL)</label>
                <input
                  id="edit-emesis-ml"
                  type="number"
                  step="any"
                  min={0}
                  className="modal-input"
                  value={emesisMl}
                  onChange={(e) => setEmesisMl(e.target.value)}
                />
              </div>
            </div>

            <div className="modal-field">
              <label htmlFor="edit-started-at">Time Started</label>
              <input
                id="edit-started-at"
                type="datetime-local"
                className="modal-input"
                value={startedLocal}
                onChange={(e) => setStartedLocal(e.target.value)}
              />
            </div>

            <div className="modal-grid-2">
              <div className="modal-field">
                <label htmlFor="edit-fort">Fortification</label>
                <select
                  id="edit-fort"
                  className="modal-input"
                  value={fortKcal}
                  onChange={(e) => setFortKcal(e.target.value)}
                >
                  <option value="">Unrecorded</option>
                  <option value="20">None (20 kcal)</option>
                  <option value="22">22 kcal/oz</option>
                  <option value="24">24 kcal/oz</option>
                </select>
              </div>
              <div className="modal-field">
                <label htmlFor="edit-bottle-type">Bottle</label>
                <select
                  id="edit-bottle-type"
                  className="modal-input"
                  value={bottleType}
                  onChange={(e) => setBottleType(e.target.value)}
                >
                  <option value="">Unrecorded</option>
                  <option value="Narrow">Narrow</option>
                  <option value="Wide">Wide</option>
                </select>
              </div>
            </div>

            <div className="modal-field">
              <label htmlFor="edit-nipple-type">Nipple</label>
              <select
                id="edit-nipple-type"
                className="modal-input"
                value={nippleType}
                onChange={(e) => setNippleType(e.target.value)}
              >
                <option value="">Unrecorded</option>
                <option value="P">P</option>
                <option value="T">T</option>
                <option value="1">1</option>
              </select>
            </div>

            <div className="modal-field">
              <label>Additions</label>
              <div className="log-chips">
                {ADDITION_OPTIONS.map((tag) => {
                  const active = additions.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={active ? 'log-chip active' : 'log-chip'}
                      aria-pressed={active}
                      onClick={() => toggleAddition(tag)}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="modal-field">
              <label htmlFor="edit-note">Note</label>
              <textarea
                id="edit-note"
                rows={2}
                className="modal-input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-actions">
            <button
              type="button"
              className="btn-danger"
              disabled={deleteMut.isPending}
              onClick={() => void handleDelete()}
            >
              Delete feed
            </button>
            <div className="modal-actions-right">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={updateMut.isPending}>
                {updateMut.isPending ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
