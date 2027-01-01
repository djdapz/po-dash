import { CARRYOVER_WINDOW_MS, type BottleTare, type LeftoverAction, type StickyLeftoverAction } from '@po/shared';
import { formatClockTime, formatVol, formatVolUnitLabel, logOzToMl, type VolUnit } from '../../lib/format';
import { formatLogInputVal, NF_PRESETS, useClearOnTypeInput, type TareDiffResult } from './logMath';

interface LeftoverFieldProps {
  volUnit: VolUnit;
  activeTotalBottleMl: number;
  notFinishedMl: number;
  effectiveLeftoverMl: number;
  nfStepMl: number;
  feedLeftoverAction: LeftoverAction;
  defaultLeftoverAction: StickyLeftoverAction;
  resolvedStartDate: Date;
  timeZone?: string;
  previewPO: number;
  previewDigested: number;
  selectedTare: BottleTare | null;
  bottleScalePending?: boolean;
  bottleTareGrams?: number | null;
  scaleMode: boolean;
  scaleWeightG: string;
  scaleResult: TareDiffResult | null;
  onToggleScaleMode: () => void;
  onStepScaleG: (deltaG: number) => void;
  onChangeScaleWeightG: (raw: string) => void;
  onStepNotFinishedMl: (deltaMl: number) => void;
  onChangeNotFinishedFromInput: (ml: number, raw: string) => void;
  onSelectNotFinishedPreset: (ml: number, preset: number) => void;
  onChangeFeedLeftoverAction: (action: LeftoverAction) => void;
}

export function LeftoverField({
  volUnit,
  activeTotalBottleMl,
  notFinishedMl,
  effectiveLeftoverMl,
  nfStepMl,
  feedLeftoverAction,
  defaultLeftoverAction,
  resolvedStartDate,
  timeZone,
  previewPO,
  previewDigested,
  selectedTare,
  bottleScalePending = false,
  bottleTareGrams = null,
  scaleMode,
  scaleWeightG,
  scaleResult,
  onToggleScaleMode,
  onStepScaleG,
  onChangeScaleWeightG,
  onStepNotFinishedMl,
  onChangeNotFinishedFromInput,
  onSelectNotFinishedPreset,
  onChangeFeedLeftoverAction,
}: LeftoverFieldProps) {
  const showTubedOption = feedLeftoverAction === 'tubed' || defaultLeftoverAction === 'tubed';
  const keepUntilClock = formatClockTime(
    new Date(resolvedStartDate.getTime() + CARRYOVER_WINDOW_MS),
    timeZone
  );
  const leftoverHint =
    feedLeftoverAction === 'carry_over'
      ? `Good until ${keepUntilClock} · auto-expires if unused`
      : feedLeftoverAction === 'tubed'
        ? 'Counts toward digested intake'
        : 'Marked dumped — no carryover timer';
  const leftoverOptions: Array<{ value: LeftoverAction; label: string }> = [
    { value: 'carry_over', label: 'Keep (2h)' },
    { value: 'discarded', label: 'Dumped' },
    ...(showTubedOption ? [{ value: 'tubed' as const, label: 'Tubed' }] : []),
  ];

  const externalValue = scaleMode ? scaleWeightG : formatLogInputVal(notFinishedMl, volUnit);
  const nfInput = useClearOnTypeInput(
    externalValue,
    (raw) => {
      if (scaleMode) {
        onChangeScaleWeightG(raw);
        return;
      }
      if (raw.trim() === '') return;
      const num = Number(raw);
      if (!Number.isFinite(num)) return;
      const ml = Math.max(0, volUnit === 'oz' ? logOzToMl(num) : num);
      onChangeNotFinishedFromInput(ml, raw);
    },
    () => {
      if (scaleMode) {
        onChangeScaleWeightG('');
      } else {
        onChangeNotFinishedFromInput(0, '0');
      }
    },
    '0'
  );

  return (
    <div className="log-field">
      <div className="log-field-head">
        <label className="log-label" htmlFor="input-not-finished">
          <span>
            {scaleMode
              ? `Amount Not Finished + ${selectedTare?.label ?? 'Bottle'}`
              : 'Amount Not Finished'}
          </span>{' '}
          <span className="log-unit">({scaleMode ? 'g' : formatVolUnitLabel(volUnit)})</span>
        </label>
        <div className="log-nf-head-right">
          <span className="log-field-badge">
            of {bottleScalePending ? '—' : formatVol(activeTotalBottleMl, volUnit)}
          </span>
          {selectedTare && (
            <button
              type="button"
              className={scaleMode ? 'log-scale-toggle active' : 'log-scale-toggle'}
              aria-pressed={scaleMode}
              aria-label="Include bottle weight in Amount Not Finished"
              onClick={() => {
                nfInput.resetDraft();
                onToggleScaleMode();
              }}
            >
              {scaleMode ? `Incl. ${selectedTare.label} (g) ×` : '+ Bottle (g)'}
            </button>
          )}
        </div>
      </div>

      <div className="log-num-row">
        <button
          type="button"
          className="log-step-btn"
          onClick={() => {
            nfInput.resetDraft();
            if (scaleMode) {
              onStepScaleG(-1);
            } else {
              onStepNotFinishedMl(-nfStepMl);
            }
          }}
        >
          {scaleMode ? '−1' : volUnit === 'oz' ? '−0.25' : '−5'}
        </button>
        <input
          id="input-not-finished"
          type="number"
          className="log-num-input"
          inputMode="decimal"
          min={0}
          step="any"
          placeholder={nfInput.placeholder}
          value={nfInput.value}
          onFocus={nfInput.onFocus}
          onBlur={nfInput.onBlur}
          onChange={nfInput.onChange}
        />
        <button
          type="button"
          className="log-step-btn"
          onClick={() => {
            nfInput.resetDraft();
            if (scaleMode) {
              onStepScaleG(1);
            } else {
              onStepNotFinishedMl(nfStepMl);
            }
          }}
        >
          {scaleMode ? '+1' : volUnit === 'oz' ? '+0.25' : '+5'}
        </button>
      </div>

      {!scaleMode ? (
        <div className="log-chips">
          {NF_PRESETS[volUnit]
            .filter((preset) => {
              if (preset === 0) return true;
              const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
              return activeTotalBottleMl <= 0 || ml <= activeTotalBottleMl + 0.5;
            })
            .map((preset) => {
            const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
            const active = Math.abs(notFinishedMl - ml) < 0.2;
            return (
              <button
                key={preset}
                type="button"
                className={[
                  'log-chip',
                  preset === 0 ? 'log-chip-good' : '',
                  active ? 'active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  nfInput.resetDraft();
                  onSelectNotFinishedPreset(ml, preset);
                }}
              >
                {preset === 0 ? '0 · All Finished' : preset}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="log-scale-bar">
          <div className="log-scale-meta">
            <span className="log-scale-readout">
              {scaleResult?.status === 'ok'
                ? `${scaleWeightG}g − ${selectedTare?.tareGrams}g = ${scaleResult.ml} mL left`
                : scaleResult?.status === 'below_tare'
                  ? `Weight is below empty ${selectedTare?.label ?? 'bottle'} tare (${selectedTare?.tareGrams}g)`
                  : `Enter gross scale weight (g) incl. ${selectedTare?.label ?? 'bottle'}`}
            </span>
          </div>
        </div>
      )}

      {effectiveLeftoverMl > 0 && (
        <div className="log-leftover-inline">
          <div className="log-field-head">
            <span className="log-leftover-label">Leftover milk</span>
            <span className="log-field-hint">{leftoverHint}</span>
          </div>
          <div className="log-seg-group" role="group" aria-label="Leftover disposition">
            {leftoverOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={feedLeftoverAction === opt.value ? 'log-seg-btn active' : 'log-seg-btn'}
                aria-pressed={feedLeftoverAction === opt.value}
                onClick={() => onChangeFeedLeftoverAction(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="log-preview" aria-live="polite">
        {bottleScalePending ? (
          <span>
            Enter bottle gross weight (&gt; {bottleTareGrams ?? 160}g) to calculate PO &amp; Digested
          </span>
        ) : scaleMode && scaleResult?.status !== 'ok' ? (
          <span>
            Enter gross weight (≥ {selectedTare?.tareGrams ?? 160}g) to calculate PO &amp; Digested
          </span>
        ) : (
          <>
            PO: <strong>{formatVol(previewPO, volUnit)}</strong> • Digested:{' '}
            <strong>{formatVol(previewDigested, volUnit)}</strong>
          </>
        )}
      </div>
    </div>
  );
}
