// Pure Google Sheets CSV parser extracted from legacy app.js for migration/parity scripts.
// Zero browser globals — safe to run directly in Node.

const DAY_START_HOUR = 7; // 7:00 AM starts each 24-hour feeding cycle
const DAY_START_MINUTES = DAY_START_HOUR * 60;
const DREAM_FEED_START_HOUR = 9;
const DREAM_FEED_END_HOUR = 24;
const DREAM_FEED_START_CYCLE_MIN = (DREAM_FEED_START_HOUR - DAY_START_HOUR) * 60; // 120
const DREAM_FEED_END_CYCLE_MIN = (DREAM_FEED_END_HOUR - DAY_START_HOUR) * 60; // 1020
const DREAM_FEED_ML_PER_OZ = 30;
const DREAM_FEED_TARGET_OZ = 10;
const DREAM_FEED_TARGET_ML = DREAM_FEED_TARGET_OZ * DREAM_FEED_ML_PER_OZ; // 300 mL
const ML_PER_OZ = 29.5735;

const CANONICAL_SLOTS = [
  '3 (8 AM)',
  '4 (11 AM)',
  '5 (2 PM)',
  '6 (5 PM)',
  '7 (8 PM)',
  '8 (11 PM)',
  '1 (12/2 AM)',
  '2 (4/5 AM)',
];

const SLOT_BY_DIGIT = {
  1: '1 (12/2 AM)',
  2: '2 (4/5 AM)',
  3: '3 (8 AM)',
  4: '4 (11 AM)',
  5: '5 (2 PM)',
  6: '6 (5 PM)',
  7: '7 (8 PM)',
  8: '8 (11 PM)',
};

const SLOT_CENTER_MINUTES = [480, 660, 840, 1020, 1200, 1380, 120, 300];
const PRE_CUTOFF_SLOTS = new Set(['1 (12/2 AM)', '2 (4/5 AM)']);
const INFERRED_START_OFFSET_MIN = 45;
const CARRYOVER_WINDOW_MS = 2 * 60 * 60 * 1000;
const CARRYOVER_EXACT_GRACE_MS = 150 * 60 * 1000;

function sanitizeEditUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https:\/\/docs\.google\.com\/forms\//i.test(s)) return s;
  return '';
}

function parseUsedCarryOver(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.startsWith('y') || s === 'true' || s === '1') return 'yes';
  if (s.startsWith('n') || s === 'false' || s === '0') return 'no';
  return '';
}

function getFeedStartMs(f) {
  if (!f) return null;
  if (f.hasStartTime && f.startTime) return f.startTime.getTime();
  if (f.hasTimestampTime && f.timestamp) return f.timestamp.getTime();
  return null;
}

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function buildDateInfo(year, month, day, hour = 0, minute = 0, second = 0, hasTime = false) {
  const serial = Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const shortLabel = `${month}/${day}`;
  const dateObj = new Date(year, month - 1, day, hour, minute, second);
  return { year, month, day, serial, key, shortLabel, dateObj, hasTime };
}

function parseDateParts(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (!s) return null;

  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    const year = Number(m[3]);
    let hour = m[4] !== undefined ? Number(m[4]) : 0;
    const minute = m[5] !== undefined ? Number(m[5]) : 0;
    const second = m[6] !== undefined ? Number(m[6]) : 0;
    const ampm = m[7] ? m[7].toUpperCase() : null;
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    return buildDateInfo(year, month, day, hour, minute, second, m[4] !== undefined);
  }

  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = m[4] !== undefined ? Number(m[4]) : 0;
    const minute = m[5] !== undefined ? Number(m[5]) : 0;
    const second = m[6] !== undefined ? Number(m[6]) : 0;
    return buildDateInfo(year, month, day, hour, minute, second, m[4] !== undefined);
  }

  return null;
}

function serialToDateInfo(serial) {
  const d = new Date(Math.floor(serial) * 86400000);
  return buildDateInfo(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function parseNum(val) {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/,/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function minutesToCycleMinutes(minutesOfDay) {
  return (((Math.floor(minutesOfDay) - DAY_START_MINUTES) % 1440) + 1440) % 1440;
}

function applyMorningCycleDay(dateInfo, minutesOfDay) {
  if (!dateInfo) return null;
  if (minutesOfDay < DAY_START_MINUTES) {
    return serialToDateInfo(dateInfo.serial - 1);
  }
  return dateInfo;
}

function slotFromMinutes(totalMinutes) {
  const wrapped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  if (wrapped < 210) return '1 (12/2 AM)';
  if (wrapped < DAY_START_MINUTES) return '2 (4/5 AM)';
  if (wrapped < 570) return '3 (8 AM)';
  if (wrapped < 750) return '4 (11 AM)';
  if (wrapped < 930) return '5 (2 PM)';
  if (wrapped < 1110) return '6 (5 PM)';
  if (wrapped < 1290) return '7 (8 PM)';
  return '8 (11 PM)';
}

function parseClockTime(raw) {
  const s = (raw || '').trim();
  if (!s) return null;

  let m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (m) {
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    const ampm = m[4] ? m[4].toUpperCase() : null;
    if (minute < 0 || minute > 59) return null;
    if (ampm) {
      if (hour < 1 || hour > 12) return null;
      if (ampm === 'PM' && hour < 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    return { hour, minute, totalMinutes: hour * 60 + minute };
  }

  m = s.match(/^(\d{1,2})\s*(AM|PM)$/i);
  if (m) {
    let hour = Number(m[1]);
    const ampm = m[2].toUpperCase();
    if (hour < 1 || hour > 12) return null;
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    return { hour, minute: 0, totalMinutes: hour * 60 };
  }

  const dt = parseDateParts(s);
  if (dt && dt.hasTime) {
    const hour = dt.dateObj.getHours();
    const minute = dt.dateObj.getMinutes();
    return { hour, minute, totalMinutes: hour * 60 + minute };
  }

  return null;
}

function normalizeSlot(raw) {
  const s = (raw || '').trim();
  if (!s) return 'Other';
  const clock = parseClockTime(s);
  if (clock) return slotFromMinutes(clock.totalMinutes);
  const m = s.match(/^(\d)/);
  if (m) {
    const digit = Number(m[1]);
    if (SLOT_BY_DIGIT[digit]) return SLOT_BY_DIGIT[digit];
  }
  return s;
}

function getSlotOrder(slot) {
  const idx = CANONICAL_SLOTS.indexOf(slot);
  return idx === -1 ? 99 : idx;
}

function resolveFeedTimeAndSlot(rawSlot, tsInfo, explicitDateInfo) {
  const trimmed = (rawSlot || '').trim();

  if (trimmed) {
    const clock = parseClockTime(trimmed);
    if (clock) {
      const rawDateInfo = explicitDateInfo || tsInfo;
      const dateInfo = applyMorningCycleDay(rawDateInfo, clock.totalMinutes);
      const slot = slotFromMinutes(clock.totalMinutes);
      const startTime = rawDateInfo
        ? new Date(rawDateInfo.year, rawDateInfo.month - 1, rawDateInfo.day, clock.hour, clock.minute, 0)
        : null;
      return {
        dateInfo,
        slot,
        slotOrder: getSlotOrder(slot),
        timeSource: 'clock',
        startTime,
        hasStartTime: Boolean(startTime),
        sortMinutes: minutesToCycleMinutes(clock.totalMinutes),
      };
    }

    const slot = normalizeSlot(trimmed);
    const slotOrder = getSlotOrder(slot);
    const rawDateInfo = explicitDateInfo || tsInfo;
    const dateInfo = PRE_CUTOFF_SLOTS.has(slot) && rawDateInfo
      ? serialToDateInfo(rawDateInfo.serial - 1)
      : rawDateInfo;
    const centerMin = slotOrder < SLOT_CENTER_MINUTES.length ? SLOT_CENTER_MINUTES[slotOrder] : 9999;
    return {
      dateInfo,
      slot,
      slotOrder,
      timeSource: 'slot',
      startTime: tsInfo ? tsInfo.dateObj : explicitDateInfo ? explicitDateInfo.dateObj : null,
      hasStartTime: tsInfo ? tsInfo.hasTime : false,
      sortMinutes: centerMin < 1440 ? minutesToCycleMinutes(centerMin) : 9999,
    };
  }

  if (tsInfo && tsInfo.hasTime) {
    const inferredObj = new Date(tsInfo.dateObj.getTime() - INFERRED_START_OFFSET_MIN * 60 * 1000);
    const inferredDateInfo = buildDateInfo(
      inferredObj.getFullYear(),
      inferredObj.getMonth() + 1,
      inferredObj.getDate(),
      inferredObj.getHours(),
      inferredObj.getMinutes(),
      inferredObj.getSeconds(),
      true
    );
    const minutesOfDay = inferredObj.getHours() * 60 + inferredObj.getMinutes();
    const baseDateInfo = explicitDateInfo || inferredDateInfo;
    const dateInfo = applyMorningCycleDay(baseDateInfo, minutesOfDay);
    const slot = slotFromMinutes(minutesOfDay);
    return {
      dateInfo,
      slot,
      slotOrder: getSlotOrder(slot),
      timeSource: 'inferred',
      startTime: inferredObj,
      hasStartTime: true,
      sortMinutes: minutesToCycleMinutes(minutesOfDay),
    };
  }

  return {
    dateInfo: explicitDateInfo || tsInfo,
    slot: 'Other',
    slotOrder: 99,
    timeSource: 'none',
    startTime: null,
    hasStartTime: false,
    sortMinutes: 9999,
  };
}

function parseFortification(raw) {
  const s = (raw || '').trim();
  if (!s) {
    return {
      key: 'unrecorded',
      label: 'Unrecorded',
      shortLabel: 'Unrecorded',
      kcalPerOz: null,
      isUnfortified: false,
      isRecorded: false,
      sortOrder: 99,
    };
  }

  const low = s.toLowerCase();
  const numMatch = low.match(/(\d+(?:\.\d+)?)/);

  if (
    low === 'none' ||
    low === 'unfortified' ||
    low === 'no' ||
    low === 'plain' ||
    low.includes('unfort') ||
    (numMatch && Number(numMatch[1]) === 0)
  ) {
    return {
      key: 'unfortified-20',
      label: 'Unfortified (20 kcal)',
      shortLabel: 'Unfortified',
      kcalPerOz: 20,
      isUnfortified: true,
      isRecorded: true,
      sortOrder: 20,
    };
  }

  if (numMatch) {
    const kcal = Number(numMatch[1]);
    if (kcal >= 15 && kcal <= 35) {
      const isUnfort = Math.abs(kcal - 20) < 0.01;
      return {
        key: isUnfort ? 'unfortified-20' : `kcal-${kcal}`,
        label: isUnfort ? 'Unfortified (20 kcal)' : `${kcal} kcal/oz`,
        shortLabel: isUnfort ? 'Unfortified' : `${kcal} kcal`,
        kcalPerOz: kcal,
        isUnfortified: isUnfort,
        isRecorded: true,
        sortOrder: kcal,
      };
    }
  }

  return {
    key: `custom-${low}`,
    label: s,
    shortLabel: s,
    kcalPerOz: null,
    isUnfortified: false,
    isRecorded: true,
    sortOrder: 50,
  };
}

export function processCSV(csvText) {
  return processRows(parseCSV(csvText));
}

export function processRows(rawRows) {
  if (rawRows.length < 2) {
    throw new Error('Spreadsheet returned no feed rows.');
  }

  const headers = rawRows[0].map((h) => h.trim().toLowerCase());
  const idx = {
    timestamp: headers.findIndex((h) => h.includes('timestamp')),
    bottle: headers.findIndex((h) => h.includes('amount in bottle')),
    notFinished: headers.findIndex((h) => h.includes('amount not finished') || h.includes('amount tubed')),
    timeStarted: headers.findIndex((h) => h.includes('time started')),
    feedDate: headers.findIndex((h) => h.includes('date to count')),
    emesis: headers.findIndex((h) => h.includes('emesis')),
    additions: headers.findIndex((h) => h.includes('additions')),
    bottleType: headers.findIndex((h) => h === 'bottle'),
    nipple: headers.findIndex((h) => h === 'nipple'),
    note: headers.findIndex((h) => h === 'note'),
    leftoverAction: headers.findIndex((h) => h.includes('leftover')),
    usedCarryOver: headers.findIndex((h) => h.includes('used carry')),
    fortification: headers.findIndex((h) => h.includes('fortification')),
    editUrl: headers.findIndex(
      (h) => h.includes('edit url') || h.includes('edit link') || h.includes('edit response') || h === 'edit'
    ),
  };

  if (idx.bottle === -1 || idx.notFinished === -1) {
    throw new Error('Expected columns ("Amount in Bottle", "Amount Not Finished") were not found.');
  }

  const rawFeeds = [];
  for (let i = 1; i < rawRows.length; i++) {
    const r = rawRows[i];
    if (!r || r.every((c) => !String(c || '').trim())) continue;

    const tsRaw = idx.timestamp >= 0 ? r[idx.timestamp] : '';
    const tsInfo = parseDateParts(tsRaw);
    const explicitDateInfo = idx.feedDate >= 0 ? parseDateParts(r[idx.feedDate]) : null;
    const rawSlot = idx.timeStarted >= 0 ? (r[idx.timeStarted] || '').trim() : '';

    const resolved = resolveFeedTimeAndSlot(rawSlot, tsInfo, explicitDateInfo);
    const dateInfo = resolved.dateInfo;
    if (!dateInfo) continue;

    rawFeeds.push({
      rowIndex: i,
      timestamp: tsInfo ? tsInfo.dateObj : dateInfo.dateObj,
      hasTimestampTime: tsInfo ? tsInfo.hasTime : false,
      dateInfo,
      dateKey: dateInfo.key,
      serial: dateInfo.serial,
      rawSlot,
      slot: resolved.slot,
      slotOrder: resolved.slotOrder,
      timeSource: resolved.timeSource,
      startTime: resolved.startTime,
      hasStartTime: resolved.hasStartTime,
      sortMinutes: resolved.sortMinutes,
      rawBottleAmount: parseNum(r[idx.bottle]),
      rawNotFinished: parseNum(r[idx.notFinished]),
      rawEmesis: idx.emesis >= 0 ? parseNum(r[idx.emesis]) : null,
      additions: idx.additions >= 0 ? (r[idx.additions] || '').trim() : '',
      rawBottleType: idx.bottleType >= 0 ? (r[idx.bottleType] || '').trim() : '',
      rawNipple: idx.nipple >= 0 ? (r[idx.nipple] || '').trim() : '',
      note: idx.note >= 0 ? (r[idx.note] || '').trim() : '',
      rawLeftoverAction: idx.leftoverAction >= 0 ? (r[idx.leftoverAction] || '').trim() : '',
      usedCarryOver: idx.usedCarryOver >= 0 ? parseUsedCarryOver(r[idx.usedCarryOver]) : '',
      rawFortification: idx.fortification >= 0 ? (r[idx.fortification] || '').trim() : '',
      editUrl: idx.editUrl >= 0 ? sanitizeEditUrl(r[idx.editUrl]) : '',
    });
  }

  rawFeeds.sort(
    (a, b) =>
      a.serial - b.serial ||
      a.slotOrder - b.slotOrder ||
      a.sortMinutes - b.sortMinutes ||
      a.timestamp - b.timestamp ||
      a.rowIndex - b.rowIndex
  );

  let carryBottleAmount = null;
  let carryBottleType = '';
  let carryNipple = '';
  let carryLeftoverAction = '';
  let carryFortification = '';

  const feeds = [];
  for (const f of rawFeeds) {
    if (f.rawBottleAmount !== null && f.rawBottleAmount > 0) {
      carryBottleAmount = f.rawBottleAmount;
    }
    const amountBottle =
      f.rawBottleAmount !== null && f.rawBottleAmount > 0 ? f.rawBottleAmount : carryBottleAmount;
    if (amountBottle === null || amountBottle <= 0) continue;

    if (f.rawBottleType) carryBottleType = f.rawBottleType;
    if (f.rawNipple) carryNipple = f.rawNipple;
    const isCarryOverRaw = f.rawLeftoverAction.toLowerCase().includes('carry');
    if (f.rawLeftoverAction && !isCarryOverRaw) {
      carryLeftoverAction = f.rawLeftoverAction;
    }
    if (f.rawFortification) carryFortification = f.rawFortification;

    const bottleType = carryBottleType;
    const nipple = carryNipple;
    const leftoverAction = isCarryOverRaw ? f.rawLeftoverAction : carryLeftoverAction;
    const fortification = carryFortification;

    const amountNotFinished = f.rawNotFinished !== null ? f.rawNotFinished : 0;
    const emesis = f.rawEmesis !== null ? f.rawEmesis : 0;

    const isCarryOver = leftoverAction.toLowerCase().includes('carry');
    const isDiscarded = !isCarryOver && leftoverAction.toLowerCase().includes('discard');
    const amountCarriedOver = isCarryOver ? amountNotFinished : 0;
    const amountDiscarded = isDiscarded ? amountNotFinished : 0;
    const amountTubed = !isCarryOver && !isDiscarded ? amountNotFinished : 0;

    const amountEffectiveBottle = Math.max(0, amountBottle - amountCarriedOver);
    const amountPO = amountBottle - amountNotFinished;
    const pctPO = amountEffectiveBottle > 0 ? amountPO / amountEffectiveBottle : null;

    const amountEntered = Math.max(0, amountEffectiveBottle - amountDiscarded);
    const amountDigested = Math.max(0, amountEffectiveBottle - amountDiscarded - emesis);
    const pctTargetDigested = amountEffectiveBottle > 0 ? amountDigested / amountEffectiveBottle : null;
    const pctHeldDown = amountEntered > 0 ? Math.max(0, amountEntered - emesis) / amountEntered : 1;

    let digestedPO = 0;
    let digestedTubed = 0;
    if (amountEntered > 0) {
      digestedPO = amountDigested * (Math.max(0, amountPO) / amountEntered);
      digestedTubed = amountDigested - digestedPO;
    }

    const fortInfo = parseFortification(fortification);
    const digestedKcal =
      fortInfo.kcalPerOz !== null ? amountDigested * (fortInfo.kcalPerOz / ML_PER_OZ) : null;

    feeds.push({
      rowIndex: f.rowIndex,
      timestamp: f.timestamp,
      hasTimestampTime: f.hasTimestampTime,
      dateInfo: f.dateInfo,
      dateKey: f.dateKey,
      serial: f.serial,
      amountBottle,
      amountEffectiveBottle,
      amountNotFinished,
      amountCarriedOver,
      amountTubed,
      amountDiscarded,
      amountPO,
      pctPO,
      emesis,
      amountEntered,
      amountDigested,
      digestedPO,
      digestedTubed,
      pctTargetDigested,
      amountHeldDown: amountDigested,
      pctHeldDown,
      rawSlot: f.rawSlot,
      slot: f.slot,
      timeSource: f.timeSource,
      startTime: f.startTime,
      hasStartTime: f.hasStartTime,
      sortMinutes: f.sortMinutes,
      additions: f.additions,
      bottleType,
      nipple,
      leftoverAction,
      isCarryOver,
      isDiscarded,
      usedCarryOver: f.usedCarryOver,
      fortification,
      fortInfo,
      digestedKcal,
      note: f.note,
      editUrl: f.editUrl,
      carriedInAmount: 0,
      carriedInFromPriorDay: false,
      carryOverUnused: false,
      carryOverExpired: false,
      amountCarryOverUnused: 0,
      carryOriginStartMs: getFeedStartMs(f),
    });
  }

  if (feeds.length === 0) {
    throw new Error('No valid feeding records found in the sheet.');
  }

  for (let i = 1; i < feeds.length; i++) {
    const prev = feeds[i - 1];
    const curr = feeds[i];
    if (!(prev.amountCarriedOver > 0)) continue;

    const originMs = prev.carryOriginStartMs !== null ? prev.carryOriginStartMs : getFeedStartMs(prev);
    const currMs = getFeedStartMs(curr);
    const elapsedMs = originMs !== null && currMs !== null ? currMs - originMs : null;

    let usedPrevCarry;
    if (curr.usedCarryOver === 'yes') {
      usedPrevCarry = true;
    } else if (curr.usedCarryOver === 'no') {
      usedPrevCarry = false;
    } else if (curr.amountBottle + 0.01 < prev.amountCarriedOver) {
      usedPrevCarry = false;
    } else if (elapsedMs !== null) {
      const isExactMatch = Math.abs(curr.amountBottle - prev.amountCarriedOver) < 0.01;
      const maxMs = isExactMatch ? CARRYOVER_EXACT_GRACE_MS : CARRYOVER_WINDOW_MS;
      usedPrevCarry = elapsedMs >= -5 * 60 * 1000 && elapsedMs <= maxMs;
    } else {
      usedPrevCarry = prev.dateKey === curr.dateKey;
    }

    if (usedPrevCarry) {
      curr.carriedInAmount = prev.amountCarriedOver;
      curr.carriedInFromPriorDay = prev.dateKey !== curr.dateKey;
      curr.carryOriginStartMs = originMs;
    } else {
      prev.carryOverUnused = true;
      prev.carryOverExpired = Boolean(elapsedMs !== null && elapsedMs > CARRYOVER_WINDOW_MS);
      prev.amountCarryOverUnused = prev.amountCarriedOver;
      prev.amountCarriedOver = 0;
      prev.amountDiscarded += prev.amountCarryOverUnused;
      prev.amountEffectiveBottle = prev.amountBottle;
      prev.pctPO = prev.amountEffectiveBottle > 0 ? prev.amountPO / prev.amountEffectiveBottle : null;
      prev.amountEntered = Math.max(0, prev.amountEffectiveBottle - prev.amountDiscarded);
      prev.amountDigested = Math.max(0, prev.amountEffectiveBottle - prev.amountDiscarded - prev.emesis);
      prev.pctTargetDigested =
        prev.amountEffectiveBottle > 0 ? prev.amountDigested / prev.amountEffectiveBottle : null;
      prev.pctHeldDown =
        prev.amountEntered > 0 ? Math.max(0, prev.amountEntered - prev.emesis) / prev.amountEntered : 1;
      let digestedPO = 0;
      let digestedTubed = 0;
      if (prev.amountEntered > 0) {
        digestedPO = prev.amountDigested * (Math.max(0, prev.amountPO) / prev.amountEntered);
        digestedTubed = prev.amountDigested - digestedPO;
      }
      prev.digestedPO = digestedPO;
      prev.digestedTubed = digestedTubed;
      prev.amountHeldDown = prev.amountDigested;
      prev.digestedKcal =
        prev.fortInfo && prev.fortInfo.kcalPerOz !== null
          ? prev.amountDigested * (prev.fortInfo.kcalPerOz / ML_PER_OZ)
          : null;
    }
  }

  const byDay = new Map();
  for (const f of feeds) {
    if (!byDay.has(f.dateKey)) {
      byDay.set(f.dateKey, {
        dateInfo: f.dateInfo,
        dateKey: f.dateKey,
        serial: f.serial,
        feeds: [],
      });
    }
    byDay.get(f.dateKey).feeds.push(f);
  }

  const daily = Array.from(byDay.values())
    .sort((a, b) => a.serial - b.serial)
    .map((d) => {
      const totalFed = d.feeds.reduce((s, f) => s + f.amountEffectiveBottle, 0);
      const totalNotFinished = d.feeds.reduce((s, f) => s + f.amountNotFinished, 0);
      const totalCarriedOver = d.feeds.reduce((s, f) => s + f.amountCarriedOver, 0);
      const totalTubed = d.feeds.reduce((s, f) => s + f.amountTubed, 0);
      const totalDiscarded = d.feeds.reduce((s, f) => s + f.amountDiscarded, 0);
      const totalPO = d.feeds.reduce((s, f) => s + f.amountPO, 0);
      const pctPO = totalFed > 0 ? totalPO / totalFed : null;
      const emesis = d.feeds.reduce((s, f) => s + f.emesis, 0);
      const totalEntered = Math.max(0, totalFed - totalDiscarded);
      const totalDigested = d.feeds.reduce((s, f) => s + f.amountDigested, 0);
      const totalDigestedPO = d.feeds.reduce((s, f) => s + f.digestedPO, 0);
      const totalDigestedTubed = d.feeds.reduce((s, f) => s + f.digestedTubed, 0);
      const pctTargetDigested = totalFed > 0 ? totalDigested / totalFed : null;
      const pctHeldDown = totalEntered > 0 ? Math.max(0, totalEntered - emesis) / totalEntered : null;

      const kcalFeeds = d.feeds.filter((f) => f.digestedKcal !== null);
      const hasKcal = kcalFeeds.length > 0;
      const totalDigestedKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.digestedKcal, 0)
        : null;
      const totalDigestedPOKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.digestedPO * (f.fortInfo.kcalPerOz / ML_PER_OZ), 0)
        : null;
      const totalDigestedTubedKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.digestedTubed * (f.fortInfo.kcalPerOz / ML_PER_OZ), 0)
        : null;
      const totalEmesisKcal = hasKcal
        ? kcalFeeds.reduce((s, f) => s + f.emesis * (f.fortInfo.kcalPerOz / ML_PER_OZ), 0)
        : null;

      const dreamFeeds = d.feeds.filter(
        (f) => f.sortMinutes >= DREAM_FEED_START_CYCLE_MIN && f.sortMinutes < DREAM_FEED_END_CYCLE_MIN
      );
      const dreamDigestedMl = dreamFeeds.reduce((s, f) => s + f.amountDigested, 0);
      const dreamDigestedOz = dreamDigestedMl / DREAM_FEED_ML_PER_OZ;
      const dreamCleared = dreamDigestedMl >= DREAM_FEED_TARGET_ML;

      const pcts = d.feeds.map((f) => f.pctPO).filter((v) => v !== null);
      const bestPct = pcts.length ? Math.max(...pcts) : 0;
      const worstPct = pcts.length ? Math.min(...pcts) : 0;
      const avgPct = pcts.length ? pcts.reduce((s, v) => s + v, 0) / pcts.length : 0;

      const mls = d.feeds.map((f) => f.amountPO);
      const bestMl = Math.max(...mls);
      const worstMl = Math.min(...mls);

      const bySlot = new Map();
      for (const f of d.feeds) {
        if (!bySlot.has(f.slot)) bySlot.set(f.slot, []);
        bySlot.get(f.slot).push(f);
      }

      return {
        ...d,
        totalFed,
        totalNotFinished,
        totalCarriedOver,
        totalTubed,
        totalDiscarded,
        totalPO,
        pctPO,
        avgPct,
        bestPct,
        worstPct,
        bestMl,
        worstMl,
        emesis,
        totalEntered,
        totalDigested,
        totalDigestedPO,
        totalDigestedTubed,
        hasKcal,
        totalDigestedKcal,
        totalDigestedPOKcal,
        totalDigestedTubedKcal,
        totalEmesisKcal,
        dreamDigestedMl,
        dreamDigestedOz,
        dreamCleared,
        pctTargetDigested,
        pctHeldDown,
        feedCount: d.feeds.length,
        bySlot,
        weight: 1,
      };
    });

  if (daily.length > 1) {
    const priorDays = daily.slice(0, -1);
    const avgPriorFed = priorDays.reduce((s, d) => s + d.totalFed, 0) / priorDays.length;
    const latest = daily[daily.length - 1];
    latest.weight = avgPriorFed > 0 ? Math.min(1, latest.totalFed / avgPriorFed) : 1;
  }

  let regression = { slope: 0, intercept: 0, projectedSerial: null, projectedDate: null, daysRemaining: null };
  if (daily.length >= 2) {
    const sumW = daily.reduce((s, d) => s + d.weight, 0);
    const xBar = daily.reduce((s, d) => s + d.weight * d.serial, 0) / sumW;
    const yBar = daily.reduce((s, d) => s + d.weight * d.avgPct, 0) / sumW;

    let num = 0;
    let den = 0;
    for (const d of daily) {
      const dx = d.serial - xBar;
      num += d.weight * dx * (d.avgPct - yBar);
      den += d.weight * dx * dx;
    }

    const slope = den > 0 ? num / den : 0;
    const intercept = yBar - slope * xBar;
    const latestSerial = daily[daily.length - 1].serial;

    let projectedSerial = null;
    let projectedDate = null;
    let daysRemaining = null;

    if (slope > 0) {
      projectedSerial = (1 - intercept) / slope;
      projectedDate = serialToDateInfo(Math.floor(projectedSerial));
      daysRemaining = Math.max(0, Math.floor(projectedSerial) - latestSerial);
    }

    regression = { slope, intercept, projectedSerial, projectedDate, daysRemaining };
  }

  return { feeds, daily, regression };
}
