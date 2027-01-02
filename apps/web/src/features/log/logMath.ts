import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import { localWallClockToUtcDate, type BottleTare } from '@po/shared';
import {
  formatClockTime,
  formatDurationMs,
  GRAMS_PER_WEIGHT_OZ,
  mlToLogOz,
  roundClean,
  toLocalDateInputValue,
  type VolUnit,
} from '../../lib/format';

export const LOG_VOL_UNIT_KEY = 'po-log-vol-unit';
export const LOG_BOTTLE_MATERIAL_KEY = 'po-log-bottle-material';
export const SCALE_EMPTY_TOLERANCE_G = 1;
export const ADDITION_OPTIONS = ['Reflux Meds', 'Veg Oil', 'Multivitamin'] as const;

export function computeDynamicBottlePresets(
  defaultBottleMl: number,
  suggestedBottleMl: number | null,
  volUnit: VolUnit
): number[] {
  if (volUnit === 'oz') {
    const centerOz = Math.max(1.5, Math.round(mlToLogOz(defaultBottleMl) * 2) / 2);
    const set = new Set<number>();
    for (const delta of [-1, -0.5, 0, 0.5, 1]) {
      const val = Math.round((centerOz + delta) * 2) / 2;
      if (val >= 1) set.add(val);
    }
    const list = Array.from(set).sort((a, b) => a - b);
    while (list.length < 5) {
      list.push(list[list.length - 1] + 0.5);
    }
    const trimmed = list.slice(0, 5);
    if (suggestedBottleMl && suggestedBottleMl > 0) {
      const sugOz = Math.max(1, Math.round(mlToLogOz(suggestedBottleMl) * 2) / 2);
      if (!trimmed.some((v) => Math.abs(v - sugOz) < 0.01)) {
        trimmed[sugOz > trimmed[trimmed.length - 1] ? trimmed.length - 1 : 0] = sugOz;
        trimmed.sort((a, b) => a - b);
      }
    }
    return trimmed;
  }

  const anchorMl =
    suggestedBottleMl && suggestedBottleMl > 0
      ? Math.max(30, Math.round(suggestedBottleMl / 5) * 5)
      : Math.max(30, Math.round(defaultBottleMl / 5) * 5);
  const set = new Set<number>();
  for (const delta of [-15, -10, -5, 0, 10]) {
    const val = anchorMl + delta;
    if (val >= 30) set.add(val);
  }
  const list = Array.from(set).sort((a, b) => a - b);
  while (list.length < 5) {
    list.push(list[list.length - 1] + 5);
  }
  return list.slice(0, 5);
}
export const TOPUP_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 20, 30, 40, 60],
  oz: [0, 0.5, 1, 1.5, 2],
};
export const NF_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 10, 20, 30, 40],
  oz: [0, 0.25, 0.5, 1, 1.5],
};
export const EMESIS_PRESETS: Record<VolUnit, number[]> = {
  ml: [5, 10, 15],
  oz: [0.25, 0.5, 1],
};
export const TIME_PRESETS: ReadonlyArray<{ label: string; min: number; auto?: boolean }> = [
  { label: 'Now', min: 0 },
  { label: '15m', min: 15 },
  { label: '30m', min: 30 },
  { label: '~45m', min: 45, auto: true },
  { label: '1h', min: 60 },
];

export type TimeMode = 'auto45' | 'custom' | 'slider';

export type TareDiffResult =
  | { status: 'incomplete' }
  | { status: 'invalid' }
  | { status: 'below_tare'; diff: number }
  | { status: 'ok'; ml: number };

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function formatLogInputVal(ml: number, volUnit: VolUnit): string {
  return volUnit === 'oz' ? String(mlToLogOz(ml)) : String(roundClean(ml, 1));
}

export function computeTareDiff(
  enabled: boolean,
  rawWeight: string,
  selectedTare: { tareGrams: number } | null,
  volUnit: VolUnit = 'ml'
): TareDiffResult | null {
  if (!enabled) return null;
  if (!rawWeight.trim() || !selectedTare) return { status: 'incomplete' };
  const parsed = Number(rawWeight);
  if (!Number.isFinite(parsed)) return { status: 'invalid' };
  const gross = volUnit === 'oz' ? parsed * GRAMS_PER_WEIGHT_OZ : parsed;
  const diff = gross - selectedTare.tareGrams;
  if (diff < -SCALE_EMPTY_TOLERANCE_G) {
    return { status: 'below_tare', diff };
  }
  const clampedMl = diff <= 0 ? 0 : roundClean(diff, 1);
  return { status: 'ok', ml: clampedMl };
}

export interface ScaleWeightSuggestion {
  tare: BottleTare;
  resultMl: number;
}

export function findLeftoverScaleSuggestions(
  enteredMl: number,
  totalBottleMl: number,
  tares: BottleTare[],
  preferredLabel?: string | null
): ScaleWeightSuggestion[] {
  if (!Number.isFinite(enteredMl) || totalBottleMl <= 0 || enteredMl <= totalBottleMl + 0.5) {
    return [];
  }
  const matches: ScaleWeightSuggestion[] = [];
  for (const tare of tares) {
    if (enteredMl < tare.tareGrams - SCALE_EMPTY_TOLERANCE_G) continue;
    const resultMl = enteredMl <= tare.tareGrams ? 0 : roundClean(enteredMl - tare.tareGrams, 1);
    if (resultMl <= totalBottleMl + 0.5) {
      matches.push({ tare, resultMl });
    }
  }
  matches.sort((a, b) => {
    const aPref = a.tare.label === preferredLabel ? 0 : 1;
    const bPref = b.tare.label === preferredLabel ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.resultMl - b.resultMl;
  });
  return matches;
}

export function findBottleScaleSuggestions(
  enteredMl: number,
  defaultBottleMl: number,
  tares: BottleTare[],
  preferredLabel?: string | null
): ScaleWeightSuggestion[] {
  if (!Number.isFinite(enteredMl) || enteredMl < Math.max(defaultBottleMl * 1.6, 185)) {
    return [];
  }
  const matches: ScaleWeightSuggestion[] = [];
  for (const tare of tares) {
    if (tare.tareGrams < 100) continue;
    if (enteredMl < tare.tareGrams + 30) continue;
    const resultMl = roundClean(enteredMl - tare.tareGrams, 1);
    if (resultMl >= 20 && resultMl <= 240) {
      matches.push({ tare, resultMl });
    }
  }
  matches.sort((a, b) => {
    const aPref = a.tare.label === preferredLabel ? 0 : 1;
    const bPref = b.tare.label === preferredLabel ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.resultMl - b.resultMl;
  });
  return matches;
}

export function findAlternateTaresForBelowTare(
  rawWeight: string,
  currentTareLabel: string | null,
  tares: BottleTare[],
  volUnit: VolUnit = 'ml'
): ScaleWeightSuggestion[] {
  if (!rawWeight.trim()) return [];
  const parsed = Number(rawWeight);
  if (!Number.isFinite(parsed)) return [];
  const gross = volUnit === 'oz' ? parsed * GRAMS_PER_WEIGHT_OZ : parsed;
  const matches: ScaleWeightSuggestion[] = [];
  for (const tare of tares) {
    if (tare.label === currentTareLabel) continue;
    if (gross < tare.tareGrams - SCALE_EMPTY_TOLERANCE_G) continue;
    const resultMl = gross <= tare.tareGrams ? 0 : roundClean(gross - tare.tareGrams, 1);
    matches.push({ tare, resultMl });
  }
  matches.sort((a, b) => a.resultMl - b.resultMl);
  return matches;
}

export function resolveFeedStart(
  timeMode: TimeMode,
  customDate: string,
  customTime: string,
  minutesAgo: number,
  nowMs: number,
  timeZone = 'America/Chicago'
): { date: Date; inferred: boolean } {
  if (timeMode === 'custom') {
    const dateMatch = customDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const timeMatch = (customTime || '12:00').trim().match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (dateMatch && timeMatch) {
      const dt = localWallClockToUtcDate(
        {
          year: Number(dateMatch[1]),
          month: Number(dateMatch[2]),
          day: Number(dateMatch[3]),
          hour: Number(timeMatch[1]),
          minute: Number(timeMatch[2]),
          second: timeMatch[3] ? Number(timeMatch[3]) : 0,
        },
        timeZone
      );
      return {
        date: Number.isNaN(dt.getTime()) ? new Date(nowMs) : dt,
        inferred: false,
      };
    }
    return { date: new Date(nowMs), inferred: false };
  }
  if (timeMode === 'auto45') {
    return {
      date: new Date(nowMs - 45 * 60 * 1000),
      inferred: true,
    };
  }
  return {
    date: new Date(nowMs - minutesAgo * 60 * 1000),
    inferred: false,
  };
}

export interface ClearOnTypeInputResult {
  value: string;
  placeholder: string | undefined;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  resetDraft: () => void;
}

/**
 * Clears a prefilled numeric input on focus (showing the previous value as
 * placeholder) so the first keystroke replaces rather than appends on iOS
 * Safari and desktop browsers. Blurring without typing preserves the value.
 */
export function useClearOnTypeInput(
  externalValue: string,
  onValueChange: (raw: string) => void,
  onEmptyCommit?: () => void,
  fallbackPlaceholder?: string
): ClearOnTypeInputResult {
  const [isFocused, setIsFocused] = useState(false);
  const [draftText, setDraftText] = useState<string | null>(null);
  const didEditRef = useRef(false);
  const draftTextRef = useRef<string | null>(null);

  const onFocus = useCallback(() => {
    didEditRef.current = false;
    draftTextRef.current = '';
    setIsFocused(true);
    setDraftText('');
  }, []);

  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      didEditRef.current = true;
      draftTextRef.current = next;
      setIsFocused(true);
      setDraftText(next);
      onValueChange(next);
    },
    [onValueChange]
  );

  const onBlur = useCallback(() => {
    const didEdit = didEditRef.current;
    const draft = draftTextRef.current;
    didEditRef.current = false;
    draftTextRef.current = null;
    setIsFocused(false);
    setDraftText(null);
    if (didEdit && (draft ?? '').trim() === '') {
      onEmptyCommit?.();
    }
  }, [onEmptyCommit]);

  const resetDraft = useCallback(() => {
    didEditRef.current = false;
    draftTextRef.current = null;
    setIsFocused(false);
    setDraftText(null);
  }, []);

  return {
    value: isFocused && draftText !== null ? draftText : externalValue,
    placeholder: isFocused ? (externalValue || fallbackPlaceholder) : fallbackPlaceholder,
    onFocus,
    onBlur,
    onChange,
    resetDraft,
  };
}

export function formatTimePreviewLabel(
  resolvedDate: Date,
  timezone: string | undefined,
  nowMs: number,
  timeMode: TimeMode,
  minutesAgo: number
): string {
  const clockStr = formatClockTime(resolvedDate, timezone);
  const dateKey = (d: Date) =>
    timezone
      ? new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(d)
      : toLocalDateInputValue(d);
  const crossedDay = dateKey(resolvedDate) !== dateKey(new Date(nowMs));
  const dateStr = resolvedDate.toLocaleDateString('en-US', {
    ...(timezone ? { timeZone: timezone } : {}),
    month: 'short',
    day: 'numeric',
  });
  if (timeMode === 'auto45') {
    return crossedDay
      ? `~45m ago (auto · ${clockStr} · ${dateStr})`
      : `~45m ago (auto · ${clockStr})`;
  }
  if (timeMode === 'custom') {
    return crossedDay ? `${clockStr} · ${dateStr}` : clockStr;
  }
  const relStr = `${formatDurationMs(minutesAgo * 60_000)} ago`;
  return crossedDay ? `${clockStr} (${relStr} · ${dateStr})` : `${clockStr} (${relStr})`;
}
