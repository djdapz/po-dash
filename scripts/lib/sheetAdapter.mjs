import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  localWallClockToUtcDate,
  parseFortificationKcal,
  splitAdditionsAndNote,
} from '../../packages/shared/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const APP_JS_PATH = path.join(REPO_ROOT, 'app.js');

export const LIVE_SHEET_CSV_URL =
  'https://docs.google.com/spreadsheets/d/1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g/gviz/tq?tqx=out:csv&gid=873090269';

function createSheetVm() {
  const appJsSource = fs.readFileSync(APP_JS_PATH, 'utf8');
  const storage = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Array,
    Map,
    Set,
    Object,
    RegExp,
    Error,
    Promise,
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    Chart: { register() {} },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    window: {
      location: { protocol: 'https:' },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
    },
    document: {
      documentElement: { getAttribute: () => 'light', setAttribute() {} },
      getElementById: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
    },
    fetch: globalThis.fetch,
  };

  // Expose rowIndex strictly in the VM copy so legacy_sheet_row tracks the original sheet row.
  const instrumented = appJsSource
    .replace(
      '      feeds.push({\n        timestamp: f.timestamp,',
      '      feeds.push({\n        rowIndex: f.rowIndex,\n        timestamp: f.timestamp,'
    )
    .replace(
      "document.addEventListener('DOMContentLoaded'",
      'globalThis.__sheetApp = { parseCSV, processRows, processCSV }; document.addEventListener(\'DOMContentLoaded\''
    );

  vm.runInNewContext(instrumented, sandbox);
  return sandbox.__sheetApp;
}

export function parseSheetCsvViaAppJs(csvText) {
  const app = createSheetVm();
  return app.processCSV(csvText);
}

function dateObjToLocalParts(d) {
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes(),
    second: d.getSeconds(),
  };
}

function formatCycleDateFromDateInfo(dateInfo) {
  const y = String(dateInfo.year).padStart(4, '0');
  const m = String(dateInfo.month).padStart(2, '0');
  const d = String(dateInfo.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLegacySlotCode(slotLabel) {
  const m = String(slotLabel ?? '').match(/^([1-8])\b/);
  return m ? Number(m[1]) : null;
}

function normalizeLeftoverAction(raw) {
  const low = String(raw ?? '').trim().toLowerCase();
  if (!low) return null;
  if (low.includes('carry')) return 'carry_over';
  if (low.includes('discard')) return 'discarded';
  return 'tubed';
}

/**
 * Converts parsed app.js feeds into Postgres/FeedRecord-shaped objects with
 * exact UTC timestamps (in `timeZone`) and explicit `parentFeedId` carry-over links.
 */
export function transformSheetFeedsToDbRecords(
  sheetFeeds,
  { childId, timeZone = 'America/Chicago' }
) {
  const records = [];
  let prevRecord = null;
  let lastStickyBottleMl = null;
  let lastStickyLeftoverAction = null;
  let lastFortificationKcal = null;
  let lastBottleType = null;
  let lastNippleType = null;
  let linkedCarryOvers = 0;

  // Track monotonic timestamps per cycle day so ties preserve exact sheet order
  for (let i = 0; i < sheetFeeds.length; i++) {
    const sf = sheetFeeds[i];
    const id = crypto.randomUUID();
    const cycleDate = formatCycleDateFromDateInfo(sf.dateInfo);

    const wallClockSource =
      sf.hasStartTime && sf.startTime
        ? sf.startTime
        : sf.timestamp
          ? sf.timestamp
          : new Date(sf.dateInfo.year, sf.dateInfo.month - 1, sf.dateInfo.day, 12, 0, 0);

    const startedAtDate = localWallClockToUtcDate(dateObjToLocalParts(wallClockSource), timeZone);
    const loggedAtDate = sf.timestamp
      ? localWallClockToUtcDate(dateObjToLocalParts(sf.timestamp), timeZone)
      : startedAtDate;

    const leftoverAction = normalizeLeftoverAction(sf.leftoverAction);
    const usedCarryover =
      sf.usedCarryOver === 'yes' ? true : sf.usedCarryOver === 'no' ? false : null;
    const { additions, note } = splitAdditionsAndNote(sf.additions, sf.note);
    const fortificationKcal = parseFortificationKcal(sf.fortification);
    const bottleType = sf.bottleType ? String(sf.bottleType).trim() : null;
    const nippleType = sf.nipple ? String(sf.nipple).trim() : null;

    let parentFeedId = null;
    let carryoverUsedMl = 0;
    if (sf.carriedInAmount > 0 && prevRecord) {
      parentFeedId = prevRecord.id;
      carryoverUsedMl = Math.min(sf.amountBottle, sf.carriedInAmount);
      linkedCarryOvers += 1;
    }

    const legacySheetRow = Number.isInteger(sf.rowIndex) && sf.rowIndex > 0 ? sf.rowIndex : i + 1;
    const startedAtIso = startedAtDate.toISOString();
    const loggedAtIso = loggedAtDate.toISOString();

    const record = {
      id,
      childId,
      startedAt: startedAtIso,
      startedAtInferred: sf.timeSource === 'inferred',
      cycleDate,
      legacySlotCode: parseLegacySlotCode(sf.slot),
      bottleMl: Number(sf.amountBottle),
      notFinishedMl: Number(sf.amountNotFinished),
      leftoverAction,
      emesisMl: Number(sf.emesis),
      parentFeedId,
      usedCarryover,
      carryoverUsedMl: Number(carryoverUsedMl),
      carryoverExpiredOverride: false,
      fortificationKcal,
      bottleType,
      nippleType,
      additions,
      note,
      loggedAt: loggedAtIso,
      updatedAt: loggedAtIso,
      deletedAt: null,
      legacySheetRow,
      createdBy: null,
      updatedBy: null,
    };

    records.push(record);

    if (usedCarryover !== true && record.bottleMl > 0) {
      lastStickyBottleMl = record.bottleMl;
    }
    if (leftoverAction === 'tubed' || leftoverAction === 'discarded') {
      lastStickyLeftoverAction = leftoverAction;
    }
    if (fortificationKcal !== null) lastFortificationKcal = fortificationKcal;
    if (bottleType) lastBottleType = bottleType;
    if (nippleType) lastNippleType = nippleType;

    prevRecord = record;
  }

  return {
    records,
    linkedCarryOvers,
    defaults: {
      defaultBottleMl: lastStickyBottleMl,
      defaultLeftoverAction: lastStickyLeftoverAction,
      defaultFortificationKcal: lastFortificationKcal,
      defaultBottleType: lastBottleType,
      defaultNippleType: lastNippleType,
    },
  };
}

function approxEqual(a, b, tolerance) {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return Math.abs(Number(a) - Number(b)) <= tolerance;
}

/**
 * Compares app.js processRows() daily aggregates against @po/shared computeFeedAndDailyMetrics().
 */
export function compareDailyParity(sheetDaily, dbDaily, { tolerance = 0.05 } = {}) {
  const sheetByDate = new Map(
    sheetDaily.map((d) => [formatCycleDateFromDateInfo(d.dateInfo), d])
  );
  const dbByDate = new Map(dbDaily.map((d) => [d.cycleDate, d]));

  const allDates = Array.from(new Set([...sheetByDate.keys(), ...dbByDate.keys()])).sort();
  const discrepancies = [];

  const fields = [
    'feedCount',
    'totalFed',
    'totalNotFinished',
    'totalCarriedOver',
    'totalTubed',
    'totalDiscarded',
    'totalPO',
    'emesis',
    'totalDigested',
    'totalDigestedPO',
    'totalDigestedTubed',
    'totalDigestedKcal',
  ];

  for (const date of allDates) {
    const s = sheetByDate.get(date);
    const d = dbByDate.get(date);
    if (!s || !d) {
      discrepancies.push({
        cycleDate: date,
        field: 'day_presence',
        sheet: Boolean(s),
        db: Boolean(d),
      });
      continue;
    }

    for (const field of fields) {
      const sv = s[field] ?? null;
      const dv = d[field] ?? null;
      if (!approxEqual(sv, dv, tolerance)) {
        discrepancies.push({
          cycleDate: date,
          field,
          sheet: sv,
          db: dv,
          delta: sv !== null && dv !== null ? Number((dv - sv).toFixed(4)) : null,
        });
      }
    }
  }

  return {
    ok: discrepancies.length === 0,
    daysCompared: allDates.length,
    discrepancies,
  };
}
