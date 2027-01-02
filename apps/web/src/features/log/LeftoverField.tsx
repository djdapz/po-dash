import { CARRYOVER_WINDOW_MS, type LeftoverAction, type StickyLeftoverAction } from '@po/shared';
import {
  formatClockTime,
  formatLogVol,
  formatTareWeight,
  formatVolUnitLabel,
  gramsToWeightOz,
  logOzToMl,
  type VolUnit,
} from '../../lib/format';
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
    scaleMode
      ? volUnit === 'oz'
        ? `e.g. ${gramsToWeightOz((selectedTare?.tareGrams ?? 160) + 20)}`
        : `e.g. ${Math.round((selectedTare?.tareGrams ?? 160) + 20)}`
      : '0'
  );

  const unitLabel = formatVolUnitLabel(volUnit);
  const weightUnitSuffix = volUnit === 'oz' ? ' oz' : 'g';
  const tareStep = volUnit === 'oz' ? 0.25 : 1;
  const tareStepLabel = volUnit === 'oz' ? '0.25' : '1';
  const altTares =
    scaleMode && scaleResult?.status === 'below_tare'
      ? findAlternateTaresForBelowTare(scaleWeightG, selectedTare?.label ?? null, bottleTares, volUnit)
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
        <div className="log-field-head-inline">
          <label className="log-label" htmlFor="input-not-finished">
            <span>Amount Not Finished</span>{' '}
            <span className="log-unit">({unitLabel})</span>
          </label>
          <span className="log-field-badge">
            of {bottleScalePending ? '—' : formatLogVol(activeTotalBottleMl, volUnit)}
          </span>
        </div>
        {selectedTare && (
          <button
            type="button"
            className={scaleMode ? 'log-tare-toggle active' : 'log-tare-toggle'}
            aria-pressed={scaleMode}
            aria-label="Amount Not Finished includes empty bottle weight"
            onClick={() => {
              nfInput.resetDraft();
              onSetScaleMode(!scaleMode);
            }}
          >
            {scaleMode
              ? `− ${selectedTare.label} (${formatTareWeight(selectedTare.tareGrams, volUnit)}) ×`
              : '+ Includes bottle'}
          </button>
        )}
      </div>

      <div className="log-num-row">
        <button
          type="button"
          className="log-step-btn"
          onClick={() => {
            nfInput.resetDraft();
            if (scaleMode) {
              onStepScaleG(-tareStep);
            } else {
              onStepNotFinishedMl(-nfStepMl);
            }
          }}
        >
          {scaleMode ? `−${tareStepLabel}` : volUnit === 'oz' ? '−0.25' : '−5'}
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
              onStepScaleG(tareStep);
            } else {
              onStepNotFinishedMl(nfStepMl);
            }
          }}
        >
          {scaleMode ? `+${tareStepLabel}` : volUnit === 'oz' ? '+0.25' : '+5'}
        </button>
      </div>

      {!scaleMode ? (
        <>
          {leftoverExceedsBottle && (
            <div className="log-scale-hint-banner is-warn" role="status">
              <span className="log-scale-hint-text">
                {leftoverSuggestions.length > 0
                  ? `${formatLogVol(notFinishedMl, 'ml')} is more than the ${formatLogVol(activeTotalBottleMl, 'ml')} bottle — includes empty bottle?`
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
          <div className="log-chips-nf-row">
            {NF_PRESETS[volUnit]
              .map((preset) => {
                const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
                const exceeds = preset !== 0 && activeTotalBottleMl > 0 && ml > activeTotalBottleMl + 0.5;
                const active = Math.abs(notFinishedMl - ml) < 0.2;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={exceeds}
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
                    {preset === 0 ? 'All finished' : preset}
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
                {scaleWeightG}{weightUnitSuffix} − {formatTareWeight(selectedTare.tareGrams, volUnit)} {selectedTare.label} ={' '}
                <strong>
                  {volUnit === 'oz'
                    ? `${formatLogVol(scaleResult.ml, 'oz')} (${scaleResult.ml} mL)`
                    : `${scaleResult.ml} mL`}{' '}
                  left
                </strong>
                {scaleResult.ml === 0 &&
                (volUnit === 'oz' ? rawNfNum < gramsToWeightOz(selectedTare.tareGrams) : rawNfNum < selectedTare.tareGrams)
                  ? ' (empty bottle)'
                  : ''}
              </>
            ) : scaleResult?.status === 'below_tare' && selectedTare ? (
              <>
                {scaleWeightG}{weightUnitSuffix} is less than an empty {selectedTare.label} bottle (
                {formatTareWeight(selectedTare.tareGrams, volUnit)}).
              </>
            ) : selectedTare ? (
              <>
                Weigh leftover {selectedTare.label} bottle (empty = {formatTareWeight(selectedTare.tareGrams, volUnit)})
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
                  Switch to {alt.tare.label} ({formatTareWeight(alt.tare.tareGrams, volUnit)}) →{' '}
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
            volUnit={volUnit}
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
            Enter bottle weight (&gt; {formatTareWeight(bottleTareGrams ?? 160, volUnit)}) to calculate PO &amp; Digested
          </span>
        ) : scaleMode && scaleResult?.status !== 'ok' ? (
          <span>
            Enter leftover weight (≥ {formatTareWeight(selectedTare?.tareGrams ?? 160, volUnit)}) to calculate PO &amp; Digested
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
