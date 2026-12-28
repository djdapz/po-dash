import { ADDITION_OPTIONS } from './logMath';

interface AdditionsNoteFieldProps {
  extrasOpen: boolean;
  additions: string[];
  note: string;
  onToggleOpen: () => void;
  onToggleAddition: (tag: string) => void;
  onChangeNote: (note: string) => void;
}

export function AdditionsNoteField({
  extrasOpen,
  additions,
  note,
  onToggleOpen,
  onToggleAddition,
  onChangeNote,
}: AdditionsNoteFieldProps) {
  return (
    <div className="log-extras">
      <button
        type="button"
        className="log-extras-toggle"
        aria-expanded={extrasOpen}
        onClick={onToggleOpen}
      >
        <span className="log-extras-label">Additions &amp; note</span>
        <span className="log-extras-right">
          <span className="log-extras-summary">
            {additions.length || note.trim()
              ? `${additions.length} tag${additions.length === 1 ? '' : 's'}${note.trim() ? ' + note' : ''}`
              : 'Optional'}
          </span>
          <span className="log-settings-chevron" aria-hidden="true">
            {extrasOpen ? '▴' : '▾'}
          </span>
        </span>
      </button>

      {extrasOpen && (
        <div className="log-extras-body">
          <div className="log-field">
            <span className="log-label">Additions</span>
            <div className="log-chips">
              {ADDITION_OPTIONS.map((tag) => {
                const active = additions.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    className={active ? 'log-chip log-chip-check active' : 'log-chip log-chip-check'}
                    aria-pressed={active}
                    onClick={() => onToggleAddition(tag)}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="log-field log-field-note">
            <label className="log-label" htmlFor="input-note">Note</label>
            <textarea
              id="input-note"
              className="log-textarea"
              rows={2}
              placeholder="Sleepy, paced well, extra burps…"
              value={note}
              onChange={(e) => onChangeNote(e.target.value)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
