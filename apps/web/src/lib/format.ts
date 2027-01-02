import { CLINICAL_ML_PER_OZ, getLocalTimeParts, localWallClockToUtcDate, VOLUMETRIC_ML_PER_OZ } from '@po/shared';

export type VolUnit = 'ml' | 'oz';

export function toDashboardVol(ml: number, unit: VolUnit): number {
  return unit === 'oz' ? ml / CLINICAL_ML_PER_OZ : ml;
}

export function formatVolNum(ml: number, unit: VolUnit): string {
  if (unit === 'oz') {
    const oz = ml / CLINICAL_ML_PER_OZ;
    return oz.toFixed(Math.abs(oz) >= 10 ? 1 : 1);
  }
  return String(Math.round(ml));
}

export function formatVolUnitLabel(unit: VolUnit): string {
  return unit === 'ml' ? 'mL' : 'oz';
}

export function formatVol(ml: number, unit: VolUnit): string {
  return `${formatVolNum(ml, unit)} ${formatVolUnitLabel(unit)}`;
}

export function formatVolRange(minMl: number, maxMl: number, unit: VolUnit): string {
  return `${formatVolNum(minMl, unit)}–${formatVolNum(maxMl, unit)} ${formatVolUnitLabel(unit)}`;
}

export const GRAMS_PER_WEIGHT_OZ = 28.3495;

export function mlToLogOz(ml: number): number {
  return Number((ml / VOLUMETRIC_ML_PER_OZ).toFixed(2));
}

export function logOzToMl(oz: number): number {
  return Number((oz * VOLUMETRIC_ML_PER_OZ).toFixed(1));
}

export function gramsToWeightOz(grams: number): number {
  return roundClean(grams / GRAMS_PER_WEIGHT_OZ, 2);
}

export function weightOzToGrams(oz: number): number {
  return roundClean(oz * GRAMS_PER_WEIGHT_OZ, 1);
}

export function formatTareWeight(tareGrams: number, volUnit: VolUnit): string {
  return volUnit === 'oz' ? `${gramsToWeightOz(tareGrams)} oz` : `${tareGrams}g`;
}

export function formatLogVol(ml: number, unit: VolUnit): string {
  if (unit === 'oz') {
    return `${mlToLogOz(ml)} oz`;
  }
  return `${Math.round(ml)} mL`;
}

export function roundClean(val: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function formatClockTime(isoOrDate: string | Date, timeZone = 'America/Chicago'): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

export function formatShortDate(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  if (!y || !m || !d) return dateOnly;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatWeekdayShortDate(dateOnly: string): string {
  const [y, m, d] = dateOnly.split('-').map(Number);
  if (!y || !m || !d) return dateOnly;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatDurationMs(ms: number): string {
  const totalMin = Math.max(0, Math.round(Math.abs(ms) / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function toLocalDateTimeInputValue(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  if (timeZone) {
    const p = getLocalTimeParts(d, timeZone);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseLocalDateTimeInputValue(value: string, timeZone?: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (timeZone) {
    const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    const [, y, mo, d, h, mi, s] = m;
    const dt = localWallClockToUtcDate(
      {
        year: Number(y),
        month: Number(mo),
        day: Number(d),
        hour: Number(h),
        minute: Number(mi),
        second: s ? Number(s) : 0,
      },
      timeZone
    );
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function toLocalTimeInputValue(d: Date, timeZone?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (timeZone) {
    const p = getLocalTimeParts(d, timeZone);
    return `${pad(p.hour)}:${pad(p.minute)}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function toLocalDateInputValue(d: Date, timeZone?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (timeZone) {
    const p = getLocalTimeParts(d, timeZone);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function safeLocalStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeLocalStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}
