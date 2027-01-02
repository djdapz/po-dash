import { formatVolUnitLabel, logOzToMl, type VolUnit } from '../../lib/format';
import { EMESIS_PRESETS, formatLogInputVal, useClearOnTypeInput } from './logMath';

interface EmesisFieldProps {
  volUnit: VolUnit;
  emesisMl: number;
  onChangeEmesisMl: (ml: number) => void;
}

export function EmesisField({ volUnit, emesisMl, onChangeEmesisMl }: EmesisFieldProps) {
  const externalValue = emesisMl === 0 ? '' : formatLogInputVal(emesisMl, volUnit);
  const emesisInput = useClearOnTypeInput(
    externalValue,
    (raw) => {
      if (raw.trim() === '') return;
      const num = Number(raw);
      if (!Number.isFinite(num)) return;
      onChangeEmesisMl(Math.max(0, volUnit === 'oz' ? logOzToMl(num) : num));
    },
    () => onChangeEmesisMl(0),
    '0'
  );

  return (
    <div className="log-field">
      <div className="log-field-head">
        <label className="log-label" htmlFor="input-emesis">
          Spit-up / Emesis <span className="log-unit">({formatVolUnitLabel(volUnit)})</span>
        </label>
      </div>
      <div className="log-emesis-row">
        <div className="log-seg-group log-emesis-seg" role="group" aria-label="Spit-up amount">
          <button
            type="button"
            className={emesisMl === 0 ? 'log-seg-btn active' : 'log-seg-btn'}
            aria-pressed={emesisMl === 0}
            onClick={() => {
              emesisInput.resetDraft();
              onChangeEmesisMl(0);
            }}
          >
            None
          </button>
          {EMESIS_PRESETS[volUnit].map((preset) => {
            const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
            const active = Math.abs(emesisMl - ml) < 0.2;
            return (
              <button
                key={preset}
                type="button"
                className={active ? 'log-seg-btn active' : 'log-seg-btn'}
                aria-pressed={active}
                onClick={() => {
                  emesisInput.resetDraft();
                  onChangeEmesisMl(ml);
                }}
              >
                {preset}
              </button>
            );
          })}
        </div>
        <input
          id="input-emesis"
          type="number"
          className="log-num-input log-num-compact"
          inputMode="decimal"
          min={0}
          step="any"
          placeholder={emesisInput.placeholder}
          value={emesisInput.value}
          onFocus={emesisInput.onFocus}
          onBlur={emesisInput.onBlur}
          onChange={emesisInput.onChange}
        />
      </div>
    </div>
  );
}
