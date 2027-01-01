import { useState } from 'react';
import type { BottleTare, HourlyIntakeBucket } from '@po/shared';
import type { CarryOverExpiry } from '../../lib/dashboardMath';
import {
  formatDurationMs,
  formatLogVol,
  formatVolUnitLabel,
  logOzToMl,
  roundClean,
  type VolUnit,
} from '../../lib/format';
import {
  computeDynamicBottlePresets,
  findAlternateTaresForBelowTare,
  findBottleScaleSuggestions,
  formatLogInputVal,
  TOPUP_PRESETS,
  useClearOnTypeInput,
  type TareDiffResult,
} from './logMath';
import { ScaleTarePanel, type ScaleTarePanelProps } from './BottleMaterialBar';

interface BottleAmountFieldProps extends ScaleTarePanelProps {
  volUnit: VolUnit;
  bottleMl: number;
  addedFreshMl: number;
  activeTotalBottleMl: number;
  defaultBottleMl: number;
  initialBottleMl: number | null;
  bottleStepMl: number;
  usingCarryOver: boolean;
  hasOfferableCarryOver: boolean;
  pendingCarryOver: CarryOverExpiry | null;
  carryOverExpiredForStart: boolean;
  expiredConfirmed: boolean;
  quickFinishPending?: boolean;
  bottleScaleMode: boolean;
  bottleScaleWeightG: string;
  bottleScaleResult: TareDiffResult | null;
  usualNowHint: HourlyIntakeBucket | null;
  onSetBottleScaleMode: (enabled: boolean) => void;
  onApplyScaleSuggestion: (tareLabel: string, grossWeightG: string) => void;
  onUseRawAsVolume: (raw: string) => void;
  onOptInCarryOver: () => void;
  onQuickFinishCarryOver: (offsetMin: number) => void;
  onDismissCarryOver: () => void;
  onConfirmExpiredCarryOver: () => void;
  onStepBottleScaleG: (deltaG: number) => void;
  onChangeBottleScaleWeightG: (raw: string) => void;
  onStepAddedFreshMl: (deltaMl: number) => void;
  onChangeAddedFreshMl: (ml: number) => void;
  onStepBottleMl: (deltaMl: number) => void;
  onChangeBottleMlFromInput: (ml: number, raw: string) => void;
  onSelectBottlePreset: (ml: number, preset: number) => void;
}

export function BottleAmountField({
  volUnit,
  bottleMl,
  addedFreshMl,
  activeTotalBottleMl,
  defaultBottleMl,
  initialBottleMl,
  bottleStepMl,
  usingCarryOver,
  hasOfferableCarryOver,
  pendingCarryOver,
  carryOverExpiredForStart,
  expiredConfirmed,
  quickFinishPending = false,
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
  bottleScaleMode,
  bottleScaleWeightG,
  bottleScaleResult,
  usualNowHint,
  onSetBottleScaleMode,
  onApplyScaleSuggestion,
  onUseRawAsVolume,
  onOptInCarryOver,
  onQuickFinishCarryOver,
  onDismissCarryOver,
  onConfirmExpiredCarryOver,
  onStepBottleScaleG,
  onChangeBottleScaleWeightG,
  onStepAddedFreshMl,
  onChangeAddedFreshMl,
  onStepBottleMl,
  onChangeBottleMlFromInput,
  onSelectBottlePreset,
}: BottleAmountFieldProps) {
  const [quickFinishOpen, setQuickFinishOpen] = useState(false);
  const [quickFinishOffset, setQuickFinishOffset] = useState<number>(10);

  const externalValue = usingCarryOver
    ? formatLogInputVal(addedFreshMl, volUnit)
    : bottleScaleMode
      ? bottleScaleWeightG
      : formatLogInputVal(bottleMl, volUnit);

  const fallbackPlaceholder =
    bottleScaleMode && !usingCarryOver
      ? String(Math.round((selectedTare?.tareGrams ?? 160) + bottleMl))
      : undefined;

  const bottleInput = useClearOnTypeInput(
    externalValue,
    (raw) => {
      if (bottleScaleMode && !usingCarryOver) {
        onChangeBottleScaleWeightG(raw);
        return;
      }
      if (raw.trim() === '') return;
      const num = Number(raw);
      if (!Number.isFinite(num)) return;
      const ml = volUnit === 'oz' ? logOzToMl(num) : num;
      if (usingCarryOver) {
        onChangeAddedFreshMl(Math.max(0, ml));
      } else {
        onChangeBottleMlFromInput(Math.max(0, ml), raw);
      }
    },
    () => {
      if (bottleScaleMode && !usingCarryOver) {
        onChangeBottleScaleWeightG('');
      } else if (usingCarryOver) {
        onChangeAddedFreshMl(0);
      }
    },
    fallbackPlaceholder
  );

  const unitLabel = formatVolUnitLabel(volUnit);
  const altTares =
    bottleScaleMode && !usingCarryOver && bottleScaleResult?.status === 'below_tare'
      ? findAlternateTaresForBelowTare(bottleScaleWeightG, selectedTare?.label ?? null, bottleTares)
      : [];
  const bottleSuggestions =
    !bottleScaleMode && !usingCarryOver && volUnit === 'ml'
      ? findBottleScaleSuggestions(bottleMl, defaultBottleMl, bottleTares, selectedTare?.label)
      : [];
  const rawBottleNum = Number(bottleScaleWeightG);
  const canUseBottleRawAsVol = bottleScaleWeightG.trim() !== '' && Number.isFinite(rawBottleNum) && rawBottleNum > 0;

  return (
    <div className="log-field">
      <div className="log-field-head">
        <div className="log-field-head-left">
          <label className="log-label" htmlFor="input-bottle-ml">
            <span>
              {usingCarryOver
                ? 'Fresh Milk Added'
                : bottleScaleMode
                  ? 'Bottle on scale'
                  : 'Amount in Bottle'}
            </span>{' '}
            <span className="log-unit">
              ({bottleScaleMode && !usingCarryOver ? 'g' : unitLabel})
            </span>
          </label>
          <span className="log-sticky-badge">
            {usingCarryOver
              ? 'Top-up'
              : initialBottleMl && initialBottleMl > 0
                ? `Suggested ${formatLogInputVal(initialBottleMl, volUnit)} ${unitLabel}`
                : `Default ${formatLogInputVal(defaultBottleMl, volUnit)} ${unitLabel}`}
          </span>
        </div>
        {!usingCarryOver && selectedTare && (
          <div className="log-mode-seg" role="group" aria-label="Amount in Bottle input mode">
            <button
              type="button"
              className={!bottleScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
              aria-pressed={!bottleScaleMode}
              onClick={() => {
                if (!bottleScaleMode) return;
                bottleInput.resetDraft();
                onSetBottleScaleMode(false);
              }}
            >
              {unitLabel}
            </button>
            <button
              type="button"
              className={bottleScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
              aria-pressed={bottleScaleMode}
              onClick={() => {
                if (bottleScaleMode) return;
                bottleInput.resetDraft();
                onSetBottleScaleMode(true);
              }}
            >
              Scale (g)
            </button>
          </div>
        )}
      </div>

      {hasOfferableCarryOver && pendingCarryOver && !usingCarryOver && (
        <div className={carryOverExpiredForStart ? 'log-carryover-restore is-expired' : 'log-carryover-restore'}>
          <div className="log-carryover-restore-head">
            <strong className="log-carryover-restore-title">
              {carryOverExpiredForStart
                ? `${formatLogVol(pendingCarryOver.amountMl, volUnit)} carryover expired`
                : `${formatLogVol(pendingCarryOver.amountMl, volUnit)} leftover available`}
            </strong>
            <span className="log-carryover-restore-time">
              {carryOverExpiredForStart
                ? pendingCarryOver.isExpired && pendingCarryOver.expiredAgoMs >= 60_000
                  ? `Expired ${formatDurationMs(pendingCarryOver.expiredAgoMs)} ago`
                  : 'Expired past 2h'
                : pendingCarryOver.isExpired
                  ? 'Valid for selected time'
                  : `${formatDurationMs(pendingCarryOver.remainingMs)} left`}
            </span>
          </div>

          {!quickFinishOpen ? (
            <div className="log-carryover-restore-actions">
              {!carryOverExpiredForStart && (
                <button
                  type="button"
                  className="carryover-action-btn is-primary"
                  onClick={() => {
                    setQuickFinishOffset(10);
                    setQuickFinishOpen(true);
                  }}
                >
                  ✓ Finished {formatLogVol(pendingCarryOver.amountMl, volUnit)}
                </button>
              )}
              <button
                type="button"
                className="carryover-action-btn"
                onClick={() => {
                  bottleInput.resetDraft();
                  setQuickFinishOpen(false);
                  onOptInCarryOver();
                }}
              >
                {carryOverExpiredForStart
                  ? 'Use anyway / log earlier'
                  : `+ Use ${Math.round(pendingCarryOver.amountMl)} mL carryover`}
              </button>
            </div>
          ) : (
            !carryOverExpiredForStart && (
              <div className="log-carryover-quick-confirm" role="region" aria-label="Confirm finished carryover">
                <div className="carryover-confirm-head">
                  <strong>Polished off all {formatLogVol(pendingCarryOver.amountMl, volUnit)}?</strong>
                </div>
                <div className="carryover-seg-row">
                  <span className="carryover-seg-label">Started</span>
                  <div className="carryover-seg-group" role="group" aria-label="When she started">
                    {([0, 10, 20] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={quickFinishOffset === m ? 'carryover-seg-btn active' : 'carryover-seg-btn'}
                        aria-pressed={quickFinishOffset === m}
                        onClick={() => setQuickFinishOffset(m)}
                      >
                        {m === 0 ? 'Now' : `${m}m ago`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="carryover-confirm-buttons">
                  <button
                    type="button"
                    className="carryover-action-btn"
                    disabled={quickFinishPending}
                    onClick={() => setQuickFinishOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="carryover-action-btn is-primary is-flex-fill"
                    disabled={quickFinishPending}
                    onClick={() => {
                      setQuickFinishOpen(false);
                      onQuickFinishCarryOver(quickFinishOffset);
                    }}
                  >
                    {quickFinishPending
                      ? 'Saving…'
                      : `Confirm · Log ${formatLogVol(pendingCarryOver.amountMl, volUnit)}`}
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {usingCarryOver && pendingCarryOver && (
        <>
          <div className="log-carryover-bar">
            <span className="log-carryover-chip">
              <span>
                ↳ {formatLogVol(pendingCarryOver.amountMl, volUnit)} carried over
                {!carryOverExpiredForStart && !pendingCarryOver.isExpired && (
                  <> · {formatDurationMs(pendingCarryOver.remainingMs)} left</>
                )}
              </span>
              <button
                type="button"
                className="log-carryover-dismiss"
                aria-label="Remove carried-over milk and use a fresh bottle"
                onClick={() => {
                  bottleInput.resetDraft();
                  onDismissCarryOver();
                }}
              >
                ×
              </button>
            </span>
            <span className="log-carryover-total">Total: {formatLogVol(activeTotalBottleMl, volUnit)}</span>
          </div>
          {!carryOverExpiredForStart &&
            !pendingCarryOver.isExpired &&
            pendingCarryOver.remainingMs <= 15 * 60_000 &&
            addedFreshMl > 0 && (
              <div className="log-carryover-warn" role="alert">
                <span>
                  This carryover expires in {formatDurationMs(pendingCarryOver.remainingMs)}. Mixing fresh milk into it puts the entire bottle on the same 2h limit — consider offering the {formatLogVol(pendingCarryOver.amountMl, volUnit)} separately first.
                </span>
              </div>
            )}
        </>
      )}

      {usingCarryOver && pendingCarryOver && carryOverExpiredForStart && !expiredConfirmed && (
        <div className="log-carryover-warn" role="alert">
          <span>Carry-over is past the 2-hour window for this start time.</span>
          <div className="log-carryover-warn-actions">
            <button
              type="button"
              className="log-carryover-warn-btn"
              onClick={() => {
                bottleInput.resetDraft();
                onDismissCarryOver();
              }}
            >
              Use fresh bottle
            </button>
            <button
              type="button"
              className="log-carryover-warn-btn is-confirm"
              onClick={onConfirmExpiredCarryOver}
            >
              Yes, I used it
            </button>
          </div>
        </div>
      )}

      <div className="log-num-row">
        <button
          type="button"
          className="log-step-btn"
          onClick={() => {
            bottleInput.resetDraft();
            if (bottleScaleMode && !usingCarryOver) {
              onStepBottleScaleG(-1);
            } else if (usingCarryOver) {
              onStepAddedFreshMl(-bottleStepMl);
            } else {
              onStepBottleMl(-bottleStepMl);
            }
          }}
        >
          {bottleScaleMode && !usingCarryOver ? '−1' : volUnit === 'oz' ? '−0.5' : '−5'}
        </button>
        <input
          id="input-bottle-ml"
          type="number"
          className="log-num-input"
          inputMode="decimal"
          min={usingCarryOver ? 0 : 1}
          step="any"
          placeholder={bottleInput.placeholder}
          value={bottleInput.value}
          onFocus={bottleInput.onFocus}
          onBlur={bottleInput.onBlur}
          onChange={bottleInput.onChange}
        />
        <button
          type="button"
          className="log-step-btn"
          onClick={() => {
            bottleInput.resetDraft();
            if (bottleScaleMode && !usingCarryOver) {
              onStepBottleScaleG(1);
            } else if (usingCarryOver) {
              onStepAddedFreshMl(bottleStepMl);
            } else {
              onStepBottleMl(bottleStepMl);
            }
          }}
        >
          {bottleScaleMode && !usingCarryOver ? '+1' : volUnit === 'oz' ? '+0.5' : '+5'}
        </button>
      </div>

      {bottleScaleMode && !usingCarryOver ? (
        <div className="log-scale-panel">
          <div
            className={
              bottleScaleResult?.status === 'ok'
                ? 'log-scale-readout is-ok'
                : bottleScaleResult?.status === 'below_tare'
                  ? 'log-scale-readout is-error'
                  : 'log-scale-readout'
            }
            aria-live="polite"
          >
            {bottleScaleResult?.status === 'ok' && selectedTare ? (
              <>
                {bottleScaleWeightG}g − {selectedTare.tareGrams}g {selectedTare.label} ={' '}
                <strong>
                  {volUnit === 'oz'
                    ? `${formatLogVol(bottleScaleResult.ml, 'oz')} (${bottleScaleResult.ml} mL)`
                    : `${bottleScaleResult.ml} mL`}{' '}
                  milk
                </strong>
              </>
            ) : bottleScaleResult?.status === 'below_tare' && selectedTare ? (
              <>
                {bottleScaleWeightG}g is less than an empty {selectedTare.label} bottle (
                {selectedTare.tareGrams}g).
              </>
            ) : selectedTare ? (
              <>
                Place full {selectedTare.label} bottle on scale (empty = {selectedTare.tareGrams}g)
              </>
            ) : null}
          </div>

          {bottleScaleResult?.status === 'below_tare' && (altTares.length > 0 || canUseBottleRawAsVol) && (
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
              {canUseBottleRawAsVol && (
                <button
                  type="button"
                  className="log-scale-recovery-btn"
                  onClick={() => {
                    bottleInput.resetDraft();
                    onUseRawAsVolume(bottleScaleWeightG);
                  }}
                >
                  Use {bottleScaleWeightG} {unitLabel} as milk instead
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
      ) : (
        <>
          {bottleSuggestions.length > 0 && (
            <div className="log-scale-hint-banner" role="status">
              <span className="log-scale-hint-text">Weighed in a bottle?</span>
              <div className="log-scale-recovery">
                {bottleSuggestions.map((s) => (
                  <button
                    key={s.tare.id}
                    type="button"
                    className="log-scale-recovery-btn"
                    onClick={() => {
                      bottleInput.resetDraft();
                      onApplyScaleSuggestion(s.tare.label, String(bottleMl));
                    }}
                  >
                    Subtract {s.tare.label} ({s.tare.tareGrams}g) → {s.resultMl} mL milk
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="log-chips log-chips-tight">
          {(usingCarryOver
            ? TOPUP_PRESETS[volUnit]
            : computeDynamicBottlePresets(
                defaultBottleMl,
                initialBottleMl ?? usualNowHint?.suggestedPourMl ?? null,
                volUnit
              )
          ).map((preset) => {
            const ml = volUnit === 'oz' ? logOzToMl(preset) : preset;
            const active = usingCarryOver
              ? Math.abs(addedFreshMl - ml) < 0.2
              : Math.abs(bottleMl - ml) < 0.2;
            return (
              <button
                key={preset}
                type="button"
                className={active ? 'log-chip active' : 'log-chip'}
                onClick={() => {
                  bottleInput.resetDraft();
                  if (usingCarryOver) {
                    onChangeAddedFreshMl(ml);
                  } else {
                    onSelectBottlePreset(ml, preset);
                  }
                }}
              >
                {usingCarryOver && preset === 0 ? '0 · Leftover only' : usingCarryOver ? `+${preset}` : preset}
              </button>
            );
          })}
          {usingCarryOver &&
            pendingCarryOver &&
            defaultBottleMl > pendingCarryOver.amountMl + 0.5 && (
              <button
                type="button"
                className="log-chip log-chip-accent"
                onClick={() => {
                  bottleInput.resetDraft();
                  onChangeAddedFreshMl(roundClean(defaultBottleMl - pendingCarryOver.amountMl, 1));
                }}
              >
                Top to {formatLogInputVal(defaultBottleMl, volUnit)}
              </button>
            )}
          </div>
        </>
      )}
      {!usingCarryOver && usualNowHint && (
        <p className="log-usual-hint">
          Around {usualNowHint.label} (7d): usually drinks{' '}
          <strong>~{formatLogVol(usualNowHint.smoothMl, volUnit)}</strong>
          {!(initialBottleMl && initialBottleMl > 0) && (
            <> (suggested {formatLogVol(usualNowHint.suggestedPourMl, volUnit)})</>
          )}
        </p>
      )}
    </div>
  );
}
