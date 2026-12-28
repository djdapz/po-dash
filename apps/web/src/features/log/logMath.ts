import {
  formatClockTime,
  formatDurationMs,
  mlToLogOz,
  roundClean,
  toLocalDateInputValue,
  type VolUnit,
} from '../../lib/format';

export const LOG_VOL_UNIT_KEY = 'po-log-vol-unit';
export const LOG_BOTTLE_MATERIAL_KEY = 'po-log-bottle-material';
export const SCALE_EMPTY_TOLERANCE_G = 1;
export const ADDITION_OPTIONS = ['Reflux Meds', 'Veg Oil', 'Multivitamin'] as const;

export const BOTTLE_PRESETS: Record<VolUnit, number[]> = {
  ml: [85, 90, 95, 100, 105, 110],
  oz: [2.5, 3, 3.5, 4, 4.5, 5],
};
export const TOPUP_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 20, 30, 40, 50, 60],
  oz: [0, 0.5, 1, 1.5, 2, 2.5],
};
export const NF_PRESETS: Record<VolUnit, number[]> = {
  ml: [0, 5, 10, 15, 20, 30, 40],
  oz: [0, 0.25, 0.5, 0.75, 1, 1.5, 2],
};
export const EMESIS_PRESETS: Record<VolUnit, number[]> = {
  ml: [2, 5, 10, 15, 25],
  oz: [0.1, 0.25, 0.5, 0.75, 1],
};
export const TIME_PRESETS: ReadonlyArray<{ label: string; min: number; auto?: boolean }> = [
  { label: '15m', min: 15 },
  { label: '20m', min: 20 },
  { label: '30m', min: 30 },
  { label: '40m', min: 40 },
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
  selectedTare: { tareGrams: number } | null
): TareDiffResult | null {
  if (!enabled) return null;
  if (!rawWeight.trim() || !selectedTare) return { status: 'incomplete' };
  const gross = Number(rawWeight);
  if (!Number.isFinite(gross)) return { status: 'invalid' };
  const diff = gross - selectedTare.tareGrams;
  if (diff < -SCALE_EMPTY_TOLERANCE_G) {
    return { status: 'below_tare', diff };
  }
  const clampedMl = diff <= 0 ? 0 : roundClean(diff, 1);
  return { status: 'ok', ml: clampedMl };
}

export function resolveFeedStart(
  timeMode: TimeMode,
  customDate: string,
  customTime: string,
  minutesAgo: number,
  nowMs: number
): { date: Date; inferred: boolean } {
  if (timeMode === 'custom') {
    const dt = new Date(`${customDate}T${customTime || '12:00'}:00`);
    return {
      date: Number.isNaN(dt.getTime()) ? new Date(nowMs) : dt,
      inferred: false,
    };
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

export function formatTimePreviewLabel(
  resolvedDate: Date,
  timezone: string | undefined,
  nowMs: number,
  timeMode: TimeMode,
  minutesAgo: number
): string {
  const clockStr = formatClockTime(resolvedDate, timezone);
  const crossedDay = toLocalDateInputValue(resolvedDate) !== toLocalDateInputValue(new Date(nowMs));
  const dateStr = resolvedDate.toLocaleDateString('en-US', {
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
