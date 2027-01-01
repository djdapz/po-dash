import { CARRYOVER_WINDOW_MS, type LeftoverAction, type StickyLeftoverAction } from '@po/shared';
import { formatClockTime, formatLogVol, formatVolUnitLabel, logOzToMl, type VolUnit } from '../../lib/format';
import {
  findAlternateTaresForBelowTare,
  findLeftoverScaleSuggestions,
  formatLogInputVal,
  NF_PRESETS,
  useClearOnTypeInput,
  type TareDiffResult,
} from './logMath';
import { ScaleTarePanel, type ScaleTarePanelProps } from './BottleMaterialBar';

interface LeftoverFieldProps extends ScaleTarePanelProps {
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
  bottleScalePending?: boolean;
  bottleTareGrams?: number | null;
  scaleMode: boolean;
  scaleWeightG: string;
  scaleResult: TareDiffResult | null;
  onSetScaleMode: (enabled: boolean) => void;
  onApplyScaleSuggestion: (tareLabel: string, grossWeightG: string) => void;
  onUseRawAsVolume: (raw: string) => void;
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
  bottleScalePending = false,
  bottleTareGrams = null,
  scaleMode,
  scaleWeightG,
  scaleResult,
  onSetScaleMode,
  onApplyScaleSuggestion,
  onUseRawAsVolume,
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
    scaleMode ? `e.g. ${Math.round((selectedTare?.tareGrams ?? 160) + 20)}` : '0'
  );

  const unitLabel = formatVolUnitLabel(volUnit);
  const altTares =
    scaleMode && scaleResult?.status === 'below_tare'
      ? findAlternateTaresForBelowTare(scaleWeightG, selectedTare?.label ?? null, bottleTares)
      : [];
  const rawNfNum = Number(scaleWeightG);
  const canUseNfRawAsVol = scaleWeightG.trim() !== '' && Number.isFinite(rawNfNum) && rawNfNum >= 0;
  const leftoverExceedsBottle =
    !scaleMode && volUnit === 'ml' && activeTotalBottleMl > 0 && notFinishedMl > activeTotalBottleMl + 0.5;
  const leftoverSuggestions = leftoverExceedsBottle
    ? findLeftoverScaleSuggestions(notFinishedMl, activeTotalBottleMl, bottleTares, selectedTare?.label)
    : [];

  return (
    <div className="log-field">
      <div className="log-field-head">
        <div className="log-field-head-left">
          <label className="log-label" htmlFor="input-not-finished">
            <span>{scaleMode ? 'Leftover bottle on scale' : 'Amount Not Finished'}</span>{' '}
            <span className="log-unit">({scaleMode ? 'g' : unitLabel})</span>
          </label>
          <span className="log-field-badge">
            of {bottleScalePending ? '—' : formatLogVol(activeTotalBottleMl, volUnit)}
          </span>
        </div>
        {selectedTare && (
          <div className="log-mode-seg" role="group" aria-label="Amount Not Finished input mode">
            <button
              type="button"
              className={!scaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
              aria-pressed={!scaleMode}
              onClick={() => {
                if (!scaleMode) return;
                nfInput.resetDraft();
                onSetScaleMode(false);
              }}
            >
              {unitLabel}
            </button>
            <button
              type="button"
              className={scaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
              aria-pressed={scaleMode}
              onClick={() => {
                if (scaleMode) return;
                nfInput.resetDraft();
                onSetScaleMode(true);
              }}
            >
              Scale (g)
            </button>
          </div>
        )}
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
        <>
          {leftoverExceedsBottle && (
            <div className="log-scale-hint-banner is-warn" role="status">
              <span className="log-scale-hint-text">
                {leftoverSuggestions.length > 0
                  ? `${formatLogVol(notFinishedMl, 'ml')} is more than the ${formatLogVol(activeTotalBottleMl, 'ml')} bottle — weighed on a scale?`
                  : `${formatLogVol(notFinishedMl, 'ml')} is more than the ${formatLogVol(activeTotalBottleMl, 'ml')} bottle.`}
              </span>
              {leftoverSuggestions.length > 0 && (
                <div className="log-scale-recovery">
                  {leftoverSuggestions.map((s) => (
                    <button
                      key={s.tare.id}
                      type="button"
                      className="log-scale-recovery-btn"
                      onClick={() => {
                        nfInput.resetDraft();
                        onApplyScaleSuggestion(s.tare.label, String(notFinishedMl));
                      }}
                    >
                      Subtract {s.tare.label} ({s.tare.tareGrams}g) → {s.resultMl} mL left
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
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
        </>
      ) : (
        <div className="log-scale-panel">
          <div
            className={
              scaleResult?.status === 'ok'
                ? 'log-scale-readout is-ok'
                : scaleResult?.status === 'below_tare'
                  ? 'log-scale-readout is-error'
                  : 'log-scale-readout'
            }
            aria-live="polite"
          >
            {scaleResult?.status === 'ok' && selectedTare ? (
              <>
                {scaleWeightG}g − {selectedTare.tareGrams}g {selectedTare.label} ={' '}
                <strong>
                  {volUnit === 'oz'
                    ? `${formatLogVol(scaleResult.ml, 'oz')} (${scaleResult.ml} mL)`
                    : `${scaleResult.ml} mL`}{' '}
                  left
                </strong>
                {scaleResult.ml === 0 && rawNfNum < selectedTare.tareGrams ? ' (empty bottle)' : ''}
              </>
            ) : scaleResult?.status === 'below_tare' && selectedTare ? (
              <>
                {scaleWeightG}g is less than an empty {selectedTare.label} bottle (
                {selectedTare.tareGrams}g).
              </>
            ) : selectedTare ? (
              <>
                Place leftover {selectedTare.label} bottle on scale (empty = {selectedTare.tareGrams}g)
              </>
            ) : null}
          </div>

          {scaleResult?.status === 'below_tare' && (altTares.length > 0 || canUseNfRawAsVol) && (
            <div className="log-scale-recovery">
              {altTares.map((alt) => (
                <button
                  key={alt.tare.id}
                  type="button"
                  className="log-scale-recovery-btn"
                  onClick={() => onSelectTare(alt.tare.label)}
                >
                  Switch to {alt.tare.label} ({alt.tare.tareGrams}g) →{' '}
                  {volUnit === 'oz' ? formatLogVol(alt.resultMl, 'oz') : `${alt.resultMl} mL`}
                </button>
              ))}
              {canUseNfRawAsVol && (
                <button
                  type="button"
                  className="log-scale-recovery-btn"
                  onClick={() => {
                    nfInput.resetDraft();
                    onUseRawAsVolume(scaleWeightG);
                  }}
                >
                  Use {scaleWeightG} {unitLabel} as milk instead
                </button>
              )}
            </div>
          )}

          <ScaleTarePanel
            bottleTares={bottleTares}
            selectedTare={selectedTare}
            editingTares={editingTares}
            draftGlassG={draftGlassG}
            draftPlasticG={draftPlasticG}
            savingTares={savingTares}
            onToggleEditingTares={onToggleEditingTares}
            onSelectTare={onSelectTare}
            onChangeDraftGlassG={onChangeDraftGlassG}
            onChangeDraftPlasticG={onChangeDraftPlasticG}
            onSaveTares={onSaveTares}
            onResetDefaultTares={onResetDefaultTares}
          />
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
            PO: <strong>{formatLogVol(previewPO, volUnit)}</strong> • Digested:{' '}
            <strong>{formatLogVol(previewDigested, volUnit)}</strong>
          </>
        )}
      </div>
    </div>
  );
}
