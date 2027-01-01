import { useEffect, useMemo, useRef, useState } from 'react';
import '../styles/modals-toast.css';
import type { ComputedFeed, LeftoverAction } from '@po/shared';
import {
  formatVol,
  roundClean,
  safeLocalStorageGet,
  safeLocalStorageSet,
  toLocalDateTimeInputValue,
} from '../lib/format';
import { useDeleteFeed, useUpdateFeed } from '../features/feeds/queries';
import { ScaleTarePanel } from '../features/log/BottleMaterialBar';
import {
  computeTareDiff,
  findAlternateTaresForBelowTare,
  findBottleScaleSuggestions,
  findLeftoverScaleSuggestions,
  LOG_BOTTLE_MATERIAL_KEY,
  useClearOnTypeInput,
} from '../features/log/logMath';
import { useBootstrap, useReplaceBottleTares } from '../features/profile/queries';

interface EditFeedModalProps {
  feed: ComputedFeed | null;
  onClose: () => void;
  onDeleted: (feed: ComputedFeed) => void;
}

const ADDITION_OPTIONS = ['Reflux Meds', 'Veg Oil', 'Multivitamin'];

export function EditFeedModal({ feed, onClose, onDeleted }: EditFeedModalProps) {
  const bootQuery = useBootstrap();
  const replaceTaresMut = useReplaceBottleTares();
  const updateMut = useUpdateFeed();
  const deleteMut = useDeleteFeed();

  const bottleTares = bootQuery.data?.bottleTares ?? [];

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

  // Bottle material tare + optional gross-weight mode on Bottle & Not Finished
  const [selectedTareLabel, setSelectedTareLabel] = useState<string | null>(() =>
    safeLocalStorageGet(LOG_BOTTLE_MATERIAL_KEY) || null
  );
  const [editingTaresField, setEditingTaresField] = useState<'bottle' | 'leftover' | null>(null);
  const [draftGlassG, setDraftGlassG] = useState('160');
  const [draftPlasticG, setDraftPlasticG] = useState('54.54');

  const [bottleScaleMode, setBottleScaleMode] = useState(false);
  const [bottleScaleWeightG, setBottleScaleWeightG] = useState('');
  const lastBottleRawRef = useRef('');
  const bottleEditedWhileOffRef = useRef(false);

  const [nfScaleMode, setNfScaleMode] = useState(false);
  const [nfScaleWeightG, setNfScaleWeightG] = useState('');
  const lastNfRawRef = useRef('');
  const nfEditedWhileOffRef = useRef(false);

  const selectedTare = bottleTares.find((t) => t.label === selectedTareLabel) ?? bottleTares[0] ?? null;

  const bottleScaleResult = useMemo(
    () => computeTareDiff(bottleScaleMode, bottleScaleWeightG, selectedTare),
    [bottleScaleMode, bottleScaleWeightG, selectedTare]
  );

  const nfScaleResult = useMemo(
    () => computeTareDiff(nfScaleMode, nfScaleWeightG, selectedTare),
    [nfScaleMode, nfScaleWeightG, selectedTare]
  );

  const bottleInput = useClearOnTypeInput(
    bottleScaleMode ? bottleScaleWeightG : bottleMl,
    (raw) => {
      if (bottleScaleMode) {
        setBottleScaleWeightG(raw);
        return;
      }
      if (raw.trim() === '') return;
      lastBottleRawRef.current = raw;
      bottleEditedWhileOffRef.current = true;
      setBottleMl(raw);
    },
    () => {
      if (bottleScaleMode) {
        setBottleScaleWeightG('');
      }
    },
    bottleScaleMode
      ? String(Math.round((selectedTare?.tareGrams ?? 160) + (Number(bottleMl) || 0)))
      : undefined
  );

  const nfInput = useClearOnTypeInput(
    nfScaleMode ? nfScaleWeightG : notFinishedMl,
    (raw) => {
      if (nfScaleMode) {
        setNfScaleWeightG(raw);
        return;
      }
      if (raw.trim() === '') return;
      lastNfRawRef.current = raw;
      nfEditedWhileOffRef.current = true;
      setNotFinishedMl(raw);
    },
    () => {
      if (nfScaleMode) {
        setNfScaleWeightG('');
      } else {
        lastNfRawRef.current = '0';
        nfEditedWhileOffRef.current = true;
        setNotFinishedMl('0');
      }
    },
    nfScaleMode ? `e.g. ${Math.round((selectedTare?.tareGrams ?? 160) + 20)}` : '0'
  );

  const emesisInput = useClearOnTypeInput(
    emesisMl,
    (raw) => {
      if (raw.trim() === '') return;
      setEmesisMl(raw);
    },
    () => setEmesisMl('0'),
    nfScaleMode ? `e.g. ${Math.round((selectedTare?.tareGrams ?? 160) + 20)}` : '0'
  );

  const { resetDraft: resetBottleDraft } = bottleInput;
  const { resetDraft: resetNfDraft } = nfInput;
  const { resetDraft: resetEmesisDraft } = emesisInput;

  useEffect(() => {
    const glass = bottleTares.find((t) => t.label.toLowerCase() === 'glass');
    const plastic = bottleTares.find((t) => t.label.toLowerCase() === 'plastic');
    if (glass) setDraftGlassG(String(glass.tareGrams));
    if (plastic) setDraftPlasticG(String(plastic.tareGrams));
    if (
      bottleTares.length > 0 &&
      (!selectedTareLabel || !bottleTares.some((t) => t.label === selectedTareLabel))
    ) {
      setSelectedTareLabel(bottleTares[0].label);
    }
  }, [bottleTares, selectedTareLabel]);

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
    setBottleScaleMode(false);
    setBottleScaleWeightG('');
    lastBottleRawRef.current = String(feed.bottleMl);
    bottleEditedWhileOffRef.current = false;
    setNfScaleMode(false);
    setNfScaleWeightG('');
    lastNfRawRef.current = String(feed.notFinishedMl);
    nfEditedWhileOffRef.current = false;
    setEditingTaresField(null);
    setSelectedTareLabel(safeLocalStorageGet(LOG_BOTTLE_MATERIAL_KEY) || null);
    resetBottleDraft();
    resetNfDraft();
    resetEmesisDraft();
  }, [feed, resetBottleDraft, resetNfDraft, resetEmesisDraft]);

  useEffect(() => {
    if (!feed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [feed, onClose]);

  if (!feed) return null;

  const handleSelectTare = (label: string) => {
    setSelectedTareLabel(label);
    safeLocalStorageSet(LOG_BOTTLE_MATERIAL_KEY, label);
  };

  const handleResetDefaultTares = () => {
    setDraftGlassG('160');
    setDraftPlasticG('54.54');
    void replaceTaresMut.mutateAsync([
      { label: 'Glass', tareGrams: 160, sortOrder: 1 },
      { label: 'Plastic', tareGrams: 54.54, sortOrder: 2 },
    ]);
  };

  const handleSaveTares = async () => {
    const g = Number(draftGlassG);
    const p = Number(draftPlasticG);
    if (!Number.isFinite(g) || g <= 0 || !Number.isFinite(p) || p <= 0) {
      setError('Enter positive tare weights (g) for Glass and Plastic.');
      return;
    }
    setError(null);
    await replaceTaresMut.mutateAsync([
      { label: 'Glass', tareGrams: g, sortOrder: 1 },
      { label: 'Plastic', tareGrams: p, sortOrder: 2 },
    ]);
    setEditingTaresField(null);
  };

  const handleSetBottleScaleMode = (next: boolean) => {
    if (next === bottleScaleMode) return;
    bottleInput.resetDraft();
    if (next) {
      const raw = lastBottleRawRef.current.trim();
      const parsed = Number(raw);
      if (
        bottleEditedWhileOffRef.current &&
        raw &&
        Number.isFinite(parsed) &&
        parsed > (selectedTare?.tareGrams ?? 0)
      ) {
        setBottleScaleWeightG(raw);
      } else if (selectedTare) {
        const curMl = Number(bottleMl) || 0;
        if (curMl > 0) {
          setBottleScaleWeightG(String(roundClean(curMl + selectedTare.tareGrams, 1)));
        }
      }
      setBottleScaleMode(true);
      return;
    }
    bottleEditedWhileOffRef.current = false;
    if (bottleScaleResult?.status === 'ok') {
      setBottleMl(String(bottleScaleResult.ml));
      lastBottleRawRef.current = String(bottleScaleResult.ml);
    }
    setEditingTaresField((cur) => (cur === 'bottle' ? null : cur));
    setBottleScaleMode(false);
  };

  const handleSetNfScaleMode = (next: boolean) => {
    if (next === nfScaleMode) return;
    nfInput.resetDraft();
    if (next) {
      const raw = lastNfRawRef.current.trim();
      const parsed = Number(raw);
      if (nfEditedWhileOffRef.current && raw && Number.isFinite(parsed) && parsed > 0) {
        setNfScaleWeightG(raw);
      }
      setNfScaleMode(true);
      return;
    }
    nfEditedWhileOffRef.current = false;
    if (nfScaleResult?.status === 'ok') {
      setNotFinishedMl(String(nfScaleResult.ml));
      lastNfRawRef.current = String(nfScaleResult.ml);
    }
    setEditingTaresField((cur) => (cur === 'leftover' ? null : cur));
    setNfScaleMode(false);
  };

  const effectiveBottleMlNum = bottleScaleMode
    ? bottleScaleResult?.status === 'ok'
      ? bottleScaleResult.ml
      : 0
    : Number(bottleMl) || 0;
  const nfNum = Number(notFinishedMl) || 0;
  const defaultBottleMl = bootQuery.data?.child?.defaultBottleMl ?? 100;

  const bottleAltTares =
    bottleScaleMode && bottleScaleResult?.status === 'below_tare'
      ? findAlternateTaresForBelowTare(bottleScaleWeightG, selectedTare?.label ?? null, bottleTares)
      : [];
  const bottleSuggestions = !bottleScaleMode
    ? findBottleScaleSuggestions(effectiveBottleMlNum, defaultBottleMl, bottleTares, selectedTare?.label)
    : [];
  const rawBottleNum = Number(bottleScaleWeightG);
  const canUseBottleRawAsVol =
    bottleScaleWeightG.trim() !== '' && Number.isFinite(rawBottleNum) && rawBottleNum > 0;

  const nfAltTares =
    nfScaleMode && nfScaleResult?.status === 'below_tare'
      ? findAlternateTaresForBelowTare(nfScaleWeightG, selectedTare?.label ?? null, bottleTares)
      : [];
  const nfExceedsBottle = !nfScaleMode && effectiveBottleMlNum > 0 && nfNum > effectiveBottleMlNum + 0.5;
  const nfSuggestions = nfExceedsBottle
    ? findLeftoverScaleSuggestions(nfNum, effectiveBottleMlNum, bottleTares, selectedTare?.label)
    : [];
  const rawNfNum = Number(nfScaleWeightG);
  const canUseNfRawAsVol = nfScaleWeightG.trim() !== '' && Number.isFinite(rawNfNum) && rawNfNum >= 0;

  const toggleAddition = (tag: string) => {
    setAdditions((cur) => (cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let parsedBottle: number;
    if (bottleScaleMode) {
      if (!selectedTare || bottleScaleResult?.status !== 'ok') {
        setError('Enter a valid starting bottle scale weight ≥ empty bottle tare.');
        return;
      }
      parsedBottle = bottleScaleResult.ml;
    } else {
      parsedBottle = Number(bottleMl);
      if (!Number.isFinite(parsedBottle) || parsedBottle < 0) {
        setError('Enter a valid bottle volume (mL).');
        return;
      }
    }

    let parsedLeft: number;
    if (nfScaleMode) {
      if (!selectedTare || nfScaleResult?.status !== 'ok') {
        setError('Enter a valid leftover scale weight ≥ empty bottle tare.');
        return;
      }
      parsedLeft = nfScaleResult.ml;
    } else {
      parsedLeft = Number(notFinishedMl || '0');
      if (!Number.isFinite(parsedLeft) || parsedLeft < 0) {
        setError('Enter a valid leftover volume (mL).');
        return;
      }
    }

    const parsedEmesis = Number(emesisMl || '0');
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

            <div className="modal-field">
              <div className="modal-field-head">
                <label htmlFor="edit-bottle-ml">
                  {bottleScaleMode ? 'Bottle on scale (g)' : 'Bottle (mL)'}
                </label>
                {selectedTare && (
                  <div className="log-mode-seg" role="group" aria-label="Bottle input mode">
                    <button
                      type="button"
                      className={!bottleScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
                      aria-pressed={!bottleScaleMode}
                      onClick={() => handleSetBottleScaleMode(false)}
                    >
                      mL
                    </button>
                    <button
                      type="button"
                      className={bottleScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
                      aria-pressed={bottleScaleMode}
                      onClick={() => handleSetBottleScaleMode(true)}
                    >
                      Scale (g)
                    </button>
                  </div>
                )}
              </div>
              <input
                id="edit-bottle-ml"
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                className="modal-input"
                placeholder={bottleInput.placeholder}
                value={bottleInput.value}
                onFocus={bottleInput.onFocus}
                onBlur={bottleInput.onBlur}
                onChange={bottleInput.onChange}
              />
              {bottleScaleMode ? (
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
                        <strong>{bottleScaleResult.ml} mL milk</strong>
                      </>
                    ) : bottleScaleResult?.status === 'below_tare' && selectedTare ? (
                      <>
                        {bottleScaleWeightG}g is less than an empty {selectedTare.label} bottle (
                        {selectedTare.tareGrams}g).
                      </>
                    ) : selectedTare ? (
                      <>
                        Place full {selectedTare.label} bottle on scale (empty ={' '}
                        {selectedTare.tareGrams}g)
                      </>
                    ) : null}
                  </div>
                  {bottleScaleResult?.status === 'below_tare' &&
                    (bottleAltTares.length > 0 || canUseBottleRawAsVol) && (
                      <div className="log-scale-recovery">
                        {bottleAltTares.map((alt) => (
                          <button
                            key={alt.tare.id}
                            type="button"
                            className="log-scale-recovery-btn"
                            onClick={() => handleSelectTare(alt.tare.label)}
                          >
                            Switch to {alt.tare.label} ({alt.tare.tareGrams}g) → {alt.resultMl} mL
                          </button>
                        ))}
                        {canUseBottleRawAsVol && (
                          <button
                            type="button"
                            className="log-scale-recovery-btn"
                            onClick={() => {
                              bottleInput.resetDraft();
                              setBottleMl(bottleScaleWeightG);
                              lastBottleRawRef.current = bottleScaleWeightG;
                              bottleEditedWhileOffRef.current = false;
                              setEditingTaresField((cur) => (cur === 'bottle' ? null : cur));
                              setBottleScaleMode(false);
                            }}
                          >
                            Use {bottleScaleWeightG} mL as milk instead
                          </button>
                        )}
                      </div>
                    )}
                  <ScaleTarePanel
                    bottleTares={bottleTares}
                    selectedTare={selectedTare}
                    editingTares={editingTaresField === 'bottle'}
                    draftGlassG={draftGlassG}
                    draftPlasticG={draftPlasticG}
                    savingTares={replaceTaresMut.isPending}
                    onToggleEditingTares={() =>
                      setEditingTaresField((cur) => (cur === 'bottle' ? null : 'bottle'))
                    }
                    onSelectTare={handleSelectTare}
                    onChangeDraftGlassG={setDraftGlassG}
                    onChangeDraftPlasticG={setDraftPlasticG}
                    onSaveTares={() => void handleSaveTares()}
                    onResetDefaultTares={handleResetDefaultTares}
                  />
                </div>
              ) : (
                bottleSuggestions.length > 0 && (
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
                            handleSelectTare(s.tare.label);
                            setBottleScaleWeightG(bottleMl);
                            setBottleScaleMode(true);
                          }}
                        >
                          Subtract {s.tare.label} ({s.tare.tareGrams}g) → {s.resultMl} mL milk
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}
            </div>

            <div className="modal-field">
              <div className="modal-field-head">
                <label htmlFor="edit-leftover-ml">
                  {nfScaleMode ? 'Leftover bottle on scale (g)' : 'Not Finished (mL)'}
                </label>
                {selectedTare && (
                  <div className="log-mode-seg" role="group" aria-label="Not Finished input mode">
                    <button
                      type="button"
                      className={!nfScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
                      aria-pressed={!nfScaleMode}
                      onClick={() => handleSetNfScaleMode(false)}
                    >
                      mL
                    </button>
                    <button
                      type="button"
                      className={nfScaleMode ? 'log-mode-seg-btn active' : 'log-mode-seg-btn'}
                      aria-pressed={nfScaleMode}
                      onClick={() => handleSetNfScaleMode(true)}
                    >
                      Scale (g)
                    </button>
                  </div>
                )}
              </div>
              <input
                id="edit-leftover-ml"
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                className="modal-input"
                placeholder={nfInput.placeholder}
                value={nfInput.value}
                onFocus={nfInput.onFocus}
                onBlur={nfInput.onBlur}
                onChange={nfInput.onChange}
              />
              {nfScaleMode ? (
                <div className="log-scale-panel">
                  <div
                    className={
                      nfScaleResult?.status === 'ok'
                        ? 'log-scale-readout is-ok'
                        : nfScaleResult?.status === 'below_tare'
                          ? 'log-scale-readout is-error'
                          : 'log-scale-readout'
                    }
                    aria-live="polite"
                  >
                    {nfScaleResult?.status === 'ok' && selectedTare ? (
                      <>
                        {nfScaleWeightG}g − {selectedTare.tareGrams}g {selectedTare.label} ={' '}
                        <strong>{nfScaleResult.ml} mL left</strong>
                        {nfScaleResult.ml === 0 && rawNfNum < selectedTare.tareGrams
                          ? ' (empty bottle)'
                          : ''}
                      </>
                    ) : nfScaleResult?.status === 'below_tare' && selectedTare ? (
                      <>
                        {nfScaleWeightG}g is less than an empty {selectedTare.label} bottle (
                        {selectedTare.tareGrams}g).
                      </>
                    ) : selectedTare ? (
                      <>
                        Place leftover {selectedTare.label} bottle on scale (empty ={' '}
                        {selectedTare.tareGrams}g)
                      </>
                    ) : null}
                  </div>
                  {nfScaleResult?.status === 'below_tare' &&
                    (nfAltTares.length > 0 || canUseNfRawAsVol) && (
                      <div className="log-scale-recovery">
                        {nfAltTares.map((alt) => (
                          <button
                            key={alt.tare.id}
                            type="button"
                            className="log-scale-recovery-btn"
                            onClick={() => handleSelectTare(alt.tare.label)}
                          >
                            Switch to {alt.tare.label} ({alt.tare.tareGrams}g) → {alt.resultMl} mL
                          </button>
                        ))}
                        {canUseNfRawAsVol && (
                          <button
                            type="button"
                            className="log-scale-recovery-btn"
                            onClick={() => {
                              nfInput.resetDraft();
                              setNotFinishedMl(nfScaleWeightG);
                              lastNfRawRef.current = nfScaleWeightG;
                              nfEditedWhileOffRef.current = false;
                              setEditingTaresField((cur) => (cur === 'leftover' ? null : cur));
                              setNfScaleMode(false);
                            }}
                          >
                            Use {nfScaleWeightG} mL as milk instead
                          </button>
                        )}
                      </div>
                    )}
                  <ScaleTarePanel
                    bottleTares={bottleTares}
                    selectedTare={selectedTare}
                    editingTares={editingTaresField === 'leftover'}
                    draftGlassG={draftGlassG}
                    draftPlasticG={draftPlasticG}
                    savingTares={replaceTaresMut.isPending}
                    onToggleEditingTares={() =>
                      setEditingTaresField((cur) => (cur === 'leftover' ? null : 'leftover'))
                    }
                    onSelectTare={handleSelectTare}
                    onChangeDraftGlassG={setDraftGlassG}
                    onChangeDraftPlasticG={setDraftPlasticG}
                    onSaveTares={() => void handleSaveTares()}
                    onResetDefaultTares={handleResetDefaultTares}
                  />
                </div>
              ) : (
                nfExceedsBottle && (
                  <div className="log-scale-hint-banner is-warn" role="status">
                    <span className="log-scale-hint-text">
                      {nfSuggestions.length > 0
                        ? `${formatVol(nfNum, 'ml')} is more than the ${formatVol(effectiveBottleMlNum, 'ml')} bottle — weighed on a scale?`
                        : `${formatVol(nfNum, 'ml')} is more than the ${formatVol(effectiveBottleMlNum, 'ml')} bottle.`}
                    </span>
                    {nfSuggestions.length > 0 && (
                      <div className="log-scale-recovery">
                        {nfSuggestions.map((s) => (
                          <button
                            key={s.tare.id}
                            type="button"
                            className="log-scale-recovery-btn"
                            onClick={() => {
                              nfInput.resetDraft();
                              handleSelectTare(s.tare.label);
                              setNfScaleWeightG(notFinishedMl);
                              setNfScaleMode(true);
                            }}
                          >
                            Subtract {s.tare.label} ({s.tare.tareGrams}g) → {s.resultMl} mL left
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}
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
                  inputMode="decimal"
                  step="any"
                  min={0}
                  className="modal-input"
                  placeholder={emesisInput.placeholder}
                  value={emesisInput.value}
                  onFocus={emesisInput.onFocus}
                  onBlur={emesisInput.onBlur}
                  onChange={emesisInput.onChange}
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
