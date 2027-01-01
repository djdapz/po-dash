import { useState } from 'react';
import type { BottleTare, HourlyIntakeBucket } from '@po/shared';
import type { CarryOverExpiry } from '../../lib/dashboardMath';
import {
  formatDurationMs,
  formatVol,
  formatVolUnitLabel,
  logOzToMl,
  roundClean,
  type VolUnit,
} from '../../lib/format';
import {
  computeDynamicBottlePresets,
  formatLogInputVal,
  TOPUP_PRESETS,
  useClearOnTypeInput,
  type TareDiffResult,
} from './logMath';

interface BottleAmountFieldProps {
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
  selectedTare: BottleTare | null;
  bottleScaleMode: boolean;
  bottleScaleWeightG: string;
  bottleScaleResult: TareDiffResult | null;
  usualNowHint: HourlyIntakeBucket | null;
  onToggleBottleScaleMode: () => void;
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
  selectedTare,
  bottleScaleMode,
  bottleScaleWeightG,
  bottleScaleResult,
  usualNowHint,
  onToggleBottleScaleMode,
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

  return (
    <div className="log-field">
      <div className="log-field-head">
        <label className="log-label" htmlFor="input-bottle-ml">
          <span>
            {usingCarryOver
              ? 'Fresh Milk Added'
              : bottleScaleMode
                ? `Amount in Bottle + ${selectedTare?.label ?? 'Bottle'}`
                : 'Amount in Bottle'}
          </span>{' '}
          <span className="log-unit">
            ({bottleScaleMode && !usingCarryOver ? 'g' : formatVolUnitLabel(volUnit)})
          </span>
        </label>
        <div className="log-nf-head-right">
          <span className="log-sticky-badge">
            {usingCarryOver
              ? 'Top-up'
              : initialBottleMl && initialBottleMl > 0
                ? `Suggested ${formatLogInputVal(initialBottleMl, volUnit)} ${formatVolUnitLabel(volUnit)}`
                : `Default ${formatLogInputVal(defaultBottleMl, volUnit)} ${formatVolUnitLabel(volUnit)}`}
          </span>
          {!usingCarryOver && selectedTare && (
            <button
              type="button"
              className={bottleScaleMode ? 'log-scale-toggle active' : 'log-scale-toggle'}
              aria-pressed={bottleScaleMode}
              aria-label="Include bottle weight in Amount in Bottle"
              onClick={() => {
                bottleInput.resetDraft();
                onToggleBottleScaleMode();
              }}
            >
              {bottleScaleMode ? `Incl. ${selectedTare.label} (g) ×` : '+ Bottle (g)'}
            </button>
          )}
        </div>
      </div>

      {hasOfferableCarryOver && pendingCarryOver && !usingCarryOver && (
        <div className={carryOverExpiredForStart ? 'log-carryover-restore is-expired' : 'log-carryover-restore'}>
          <div className="log-carryover-restore-head">
            <strong className="log-carryover-restore-title">
              {carryOverExpiredForStart
                ? `${formatVol(pendingCarryOver.amountMl, volUnit)} carryover expired`
                : `${formatVol(pendingCarryOver.amountMl, volUnit)} leftover available`}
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
                  ✓ Finished {formatVol(pendingCarryOver.amountMl, volUnit)}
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
                  <strong>Polished off all {formatVol(pendingCarryOver.amountMl, volUnit)}?</strong>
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
                      : `Confirm · Log ${formatVol(pendingCarryOver.amountMl, volUnit)}`}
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
                ↳ {formatVol(pendingCarryOver.amountMl, volUnit)} carried over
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
            <span className="log-carryover-total">Total: {formatVol(activeTotalBottleMl, volUnit)}</span>
          </div>
          {!carryOverExpiredForStart &&
            !pendingCarryOver.isExpired &&
            pendingCarryOver.remainingMs <= 15 * 60_000 &&
            addedFreshMl > 0 && (
              <div className="log-carryover-warn" role="alert">
                <span>
                  This carryover expires in {formatDurationMs(pendingCarryOver.remainingMs)}. Mixing fresh milk into it puts the entire bottle on the same 2h limit — consider offering the {formatVol(pendingCarryOver.amountMl, volUnit)} separately first.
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
        <div className="log-scale-bar">
          <div className="log-scale-meta">
            <span className="log-scale-readout">
              {bottleScaleResult?.status === 'ok'
                ? `${bottleScaleWeightG}g − ${selectedTare?.tareGrams}g = ${bottleScaleResult.ml} mL milk`
                : bottleScaleResult?.status === 'below_tare'
                  ? `Weight is below empty ${selectedTare?.label ?? 'bottle'} tare (${selectedTare?.tareGrams}g)`
                  : `Enter gross scale weight (g) incl. ${selectedTare?.label ?? 'bottle'}`}
            </span>
          </div>
        </div>
      ) : (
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
      )}
      {!usingCarryOver && usualNowHint && (
        <p className="log-usual-hint">
          Around {usualNowHint.label} (7d): usually drinks{' '}
          <strong>~{formatVol(usualNowHint.smoothMl, volUnit)}</strong> (suggested{' '}
          {formatVol(usualNowHint.suggestedPourMl, volUnit)})
        </p>
      )}
    </div>
  );
}
