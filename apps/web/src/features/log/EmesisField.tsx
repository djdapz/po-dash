import { formatVolUnitLabel, logOzToMl, type VolUnit } from '../../lib/format';
import { EMESIS_PRESETS, formatLogInputVal } from './logMath';

interface EmesisFieldProps {
  volUnit: VolUnit;
  emesisMl: number;
  onChangeEmesisMl: (ml: number) => void;
}

export function EmesisField({ volUnit, emesisMl, onChangeEmesisMl }: EmesisFieldProps) {
  return (
    <div className="log-field">
      <div className="log-field-head">
        <label className="log-label" htmlFor="input-emesis">
          Emesis / Spit-up <span className="log-unit">({formatVolUnitLabel(volUnit)})</span>
        </label>
        <span className="log-field-hint">Leave 0 if none</span>
      </div>
      <div className="log-inline-num">
        <div className="log-chips log-chips-tight">
          <button
            type="button"
            className={emesisMl === 0 ? 'log-chip active' : 'log-chip'}
            onClick={() => onChangeEmesisMl(0)}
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
                className={active ? 'log-chip active' : 'log-chip'}
                onClick={() => onChangeEmesisMl(ml)}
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
          value={emesisMl === 0 ? '' : formatLogInputVal(emesisMl, volUnit)}
          placeholder="0"
          onChange={(e) => {
            const num = Number(e.target.value);
            onChangeEmesisMl(
              Number.isFinite(num) ? Math.max(0, volUnit === 'oz' ? logOzToMl(num) : num) : 0
            );
          }}
        />
      </div>
    </div>
  );
}
