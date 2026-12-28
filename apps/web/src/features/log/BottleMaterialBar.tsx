import type { BottleTare } from '@po/shared';

interface BottleMaterialBarProps {
  bottleTares: BottleTare[];
  selectedTare: BottleTare | null;
  editingTares: boolean;
  draftGlassG: string;
  draftPlasticG: string;
  savingTares: boolean;
  onToggleEditingTares: () => void;
  onSelectTare: (label: string) => void;
  onChangeDraftGlassG: (value: string) => void;
  onChangeDraftPlasticG: (value: string) => void;
  onSaveTares: () => void;
  onResetDefaultTares: () => void;
}

export function BottleMaterialBar({
  bottleTares,
  selectedTare,
  editingTares,
  draftGlassG,
  draftPlasticG,
  savingTares,
  onToggleEditingTares,
  onSelectTare,
  onChangeDraftGlassG,
  onChangeDraftPlasticG,
  onSaveTares,
  onResetDefaultTares,
}: BottleMaterialBarProps) {
  if (bottleTares.length === 0) return null;

  return (
    <>
      <div className="log-field log-bottle-material-bar">
        <div className="log-bottle-material-row">
          <span className="log-label">Bottle</span>
          <div className="log-seg-group log-bottle-material-seg" role="group" aria-label="Bottle material">
            {bottleTares.map((t) => (
              <button
                key={t.id}
                type="button"
                className={selectedTare?.label === t.label ? 'log-seg-btn active' : 'log-seg-btn'}
                aria-pressed={selectedTare?.label === t.label}
                onClick={() => onSelectTare(t.label)}
              >
                {t.label} · {t.tareGrams}g
              </button>
            ))}
          </div>
          <button
            type="button"
            className="log-scale-edit-btn"
            onClick={onToggleEditingTares}
          >
            {editingTares ? 'Done' : 'Edit tares'}
          </button>
        </div>
        {editingTares && (
          <div className="log-scale-editor">
            <div className="log-scale-editor-row">
              <label className="log-scale-editor-field">
                <span>Glass (g)</span>
                <input
                  type="number"
                  className="log-text-input log-scale-num"
                  step="any"
                  value={draftGlassG}
                  onChange={(e) => onChangeDraftGlassG(e.target.value)}
                />
              </label>
              <label className="log-scale-editor-field">
                <span>Plastic (g)</span>
                <input
                  type="number"
                  className="log-text-input log-scale-num"
                  step="any"
                  value={draftPlasticG}
                  onChange={(e) => onChangeDraftPlasticG(e.target.value)}
                />
              </label>
            </div>
            <div className="log-scale-editor-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={savingTares}
                onClick={onSaveTares}
              >
                Save tares
              </button>
              <button
                type="button"
                className="log-scale-reset-btn"
                disabled={savingTares}
                onClick={onResetDefaultTares}
              >
                Reset defaults
              </button>
            </div>
          </div>
        )}
      </div>
      <hr className="log-divider" />
    </>
  );
}
