(function () {
  'use strict';

  const SHEET_ID = '1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g';
  const RESPONSES_GID = '873090269';
  const CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${RESPONSES_GID}`;
  const GVIZ_JSONP_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?gid=${RESPONSES_GID}`;

  const FORM_ID = '1FAIpQLSd7hI4-FfxtLaFMZrb_bhxlwq01pvSZ1WyAer2pO9F1rXIaBQ';
  const FORM_ACTION = `https://docs.google.com/forms/d/e/${FORM_ID}/formResponse`;

  const ENTRIES = {
    notFinished: 'entry.1618481668', // required (Short answer)
    timeStarted: 'entry.119176846', // Short answer
    leftoverAction: 'entry.282581093', // Radio: Tubed | Discarded | Carry Over
    usedCarryOver: 'entry.224661610', // Radio: Yes | No (one-off event)
    bottleAmount: 'entry.321561029', // Short answer (mL)
    fortification: 'entry.2072098879', // Radio: None | 22cal | 24cal
    additions: 'entry.2027744043', // Checkboxes: Reflux Meds | Veg Oil | Multivitamin
    note: 'entry.399260580', // Paragraph
    feedDateBase: 'entry.1586879875', // Date (_year, _month, _day)
    emesis: 'entry.514873401', // Short answer (mL)
    bottleType: 'entry.1658844666', // Radio: Wide | Narrow
    nipple: 'entry.129447274', // Radio: T | P
  };

  const FORM_OPTIONS = {
    leftoverAction: ['Tubed', 'Discarded', 'Carry Over'],
    usedCarryOver: ['Yes', 'No'],
    fortification: ['None', '22cal', '24cal'],
    additions: ['Reflux Meds', 'Veg Oil', 'Multivitamin'],
    bottleType: ['Wide', 'Narrow'],
    nipple: ['P', 'T', '1'],
  };

  const DEFAULTS_STORAGE_KEY = 'po-log-defaults';
  const TIMER_STORAGE_KEY = 'po-active-feed-start';
  const WEIGHT_STORAGE_KEY = 'po-weight-g';
  const LOG_VOL_UNIT_STORAGE_KEY = 'po-log-vol-unit';
  const TARES_STORAGE_KEY = 'po-bottle-tares';
  const DEFAULT_BOTTLE_TARES = { glass: 160, plastic: 54.54 };
  const SCALE_EMPTY_TOLERANCE_G = 1; // Within 1 g of empty tare clamps cleanly to 0 mL left
  const DEFAULT_WEIGHT_GRAMS = 4624;
  const SIENA_DOB = { year: 2026, month: 10, day: 1 };
  const ML_PER_OZ = 29.5735; // Volumetric US fl oz
  const DREAM_FEED_CLINICAL_ML_PER_OZ = 30; // Clinical 30 mL/oz strictly for 9A-12A 10 oz = 300 mL check
  const INFERRED_START_OFFSET_MIN = 45;
  const CARRYOVER_WINDOW_MS = 2 * 60 * 60 * 1000;
  const CARRYOVER_EXACT_GRACE_MS = 150 * 60 * 1000; // 2h 30m grace strictly for exact-volume historical continuations
  const CARRYOVER_STALE_MS = 12 * 60 * 60 * 1000;
  const MAX_TIMER_AGE_MS = 6 * 60 * 60 * 1000; // ignore stale timers older than 6 hours

  function parseUsedCarryOver(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s.startsWith('y') || s === 'true' || s === '1') return 'yes';
    if (s.startsWith('n') || s === 'false' || s === '0') return 'no';
    return '';
  }

  const BOTTLE_PRESETS = {
    ml: [85, 90, 95, 100, 105, 110],
    oz: [2.5, 3, 3.5, 4, 4.5, 5],
  };
  const TOPUP_PRESETS = {
    ml: [0, 20, 30, 40, 50, 60],
    oz: [0, 0.5, 1, 1.5, 2, 2.5],
  };
  const NF_PRESETS = {
    ml: [0, 5, 10, 15, 20, 30, 40],
    oz: [0, 0.25, 0.5, 0.75, 1, 1.5, 2],
  };
  const EMESIS_PRESETS = {
    ml: ['', 2, 5, 10, 15, 25],
    oz: ['', 0.1, 0.25, 0.5, 0.75, 1],
  };

  const DAY_START_HOUR = 7; // 7:00 AM starts each 24-hour feeding cycle
  const DAY_START_MINUTES = DAY_START_HOUR * 60;
  const DREAM_FEED_START_HOUR = 9;
  const DREAM_FEED_END_HOUR = 24;
  const DREAM_FEED_START_CYCLE_MIN = (DREAM_FEED_START_HOUR - DAY_START_HOUR) * 60; // 120
  const DREAM_FEED_END_CYCLE_MIN = (DREAM_FEED_END_HOUR - DAY_START_HOUR) * 60; // 1020
  const DREAM_FEED_ML_PER_OZ = DREAM_FEED_CLINICAL_ML_PER_OZ; // Clinical 30 mL/oz
  const DREAM_FEED_TARGET_OZ = 10;
  const DREAM_FEED_TARGET_ML = DREAM_FEED_TARGET_OZ * DREAM_FEED_ML_PER_OZ; // 300 mL
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function sanitizeEditUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^https:\/\/docs\.google\.com\/forms\//i.test(s)) return s;
    return '';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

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

  const state = {
    // Active input unit ('ml' | 'oz'); inputs convert on the fly (volumetric 29.5735 mL/oz) while Google Form always submits mL
    volUnit: 'ml',
    // Canonical mL backing values for event inputs (prevents rounding drift when toggling mL <-> oz)
    notFinishedMl: null,
    emesisMl: null,
    // Optional scale weight mode for Amount Not Finished (NEVER on by default; resets off after submit)
    scaleMode: false,
    scaleBottle: null, // 'glass' | 'plastic' | null
    scaleWeightG: null,
    scaleEditOpen: false,
    bottleTares: { ...DEFAULT_BOTTLE_TARES },
    // Baseline carried-forward settings from the live Google Sheet
    sheetDefaults: {
      bottleAmount: null,
      leftoverAction: '',
      fortification: '',
      bottleType: '',
      nipple: '',
      pendingCarryOverMl: null,
      pendingCarryOverOriginMs: null,
      pendingCarryOverOriginApprox: false,
      pendingCarryOverTimeLabel: '',
      sheetLastBottleAmount: null,
      sheetLastLeftoverAction: '',
    },
    // Active form settings (initialized from cache/sheet; user edits tracked in dirtySettings)
    settings: {
      bottleAmount: null,
      leftoverAction: '',
      fortification: '',
      bottleType: '',
      nipple: '',
    },
    // Per-feed leftover disposition override ('Discarded' | 'Carry Over' | 'Tubed' | null)
    feedLeftoverAction: null,
    // Carry-over chip state (NEVER auto-attaches; parent explicitly opts in when using a leftover)
    carryOverAttached: false,
    carryOverExpiredConfirmed: false,
    addedBottleMl: 0,
    dirtySettings: new Set(),
    sheetRowCount: 0,
    recentFeeds: [],
    synced: false,
    submitting: false,
    timeMode: 'auto45', // 'timer' | 'auto45' | '15' | '20' | '30' | '40' | '60' | 'custom'
    timerStartMs: null,
    selectedAdditions: new Set(),
    settingsOpen: false,
    todayStats: null,
  };

  function loadSavedLogVolUnit() {
    try {
      const saved = localStorage.getItem(LOG_VOL_UNIT_STORAGE_KEY);
      if (saved === 'oz' || saved === 'ml') return saved;
    } catch (_) {
      // ignore
    }
    return 'ml';
  }

  function saveLogVolUnit(unit) {
    try {
      localStorage.setItem(LOG_VOL_UNIT_STORAGE_KEY, unit === 'oz' ? 'oz' : 'ml');
    } catch (_) {
      // ignore
    }
  }

  function loadSavedBottleTares() {
    const out = { ...DEFAULT_BOTTLE_TARES };
    try {
      const raw = localStorage.getItem(TARES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Number.isFinite(parsed.glass) && parsed.glass > 0) {
          out.glass = Math.round(parsed.glass * 100) / 100;
        }
        if (parsed && Number.isFinite(parsed.plastic) && parsed.plastic > 0) {
          out.plastic = Math.round(parsed.plastic * 100) / 100;
        }
      }
    } catch (_) {
      // ignore
    }
    return out;
  }

  function saveBottleTares(tares) {
    try {
      localStorage.setItem(TARES_STORAGE_KEY, JSON.stringify({ glass: tares.glass, plastic: tares.plastic }));
    } catch (_) {
      // ignore
    }
  }

  function isOzMode() {
    return state.volUnit === 'oz';
  }

  function mlToUnitVal(ml, unit = state.volUnit) {
    if (ml === null || ml === undefined || !Number.isFinite(ml)) return null;
    if (unit === 'oz') {
      return Math.round((ml / ML_PER_OZ) * 100) / 100;
    }
    return Math.round(ml * 10) / 10;
  }

  function unitValToMl(val, unit = state.volUnit) {
    if (val === null || val === undefined || !Number.isFinite(val)) return null;
    if (unit === 'oz') {
      return Math.round(val * ML_PER_OZ * 10) / 10;
    }
    return Math.round(val * 10) / 10;
  }

  function formatInputValFromMl(ml, unit = state.volUnit) {
    const v = mlToUnitVal(ml, unit);
    return v === null ? '' : formatNumberCompact(v);
  }

  function formatLogVol(ml, unit = state.volUnit) {
    const v = mlToUnitVal(ml, unit);
    const label = unit === 'oz' ? 'oz' : 'mL';
    if (v === null) return `— ${label}`;
    return `${formatNumberCompact(v)} ${label}`;
  }

  function formatLogVolWithMl(ml, unit = state.volUnit) {
    if (unit === 'oz') {
      return `${formatLogVol(ml, 'oz')} (${formatNumberCompact(Math.round(ml * 10) / 10)} mL)`;
    }
    return formatLogVol(ml, 'ml');
  }

  function syncInputDisplay(inputEl, strVal) {
    if (!inputEl) return;
    inputEl.value = strVal;
    if (inputEl.dataset) inputEl.dataset.syncedVal = strVal;
  }

  function readInputMl(inputEl, cachedMl) {
    if (!inputEl) return cachedMl;
    const raw = String(inputEl.value ?? '').trim();
    if (raw === '') return null;
    if (
      cachedMl !== null &&
      cachedMl !== undefined &&
      inputEl.dataset &&
      inputEl.dataset.syncedVal === raw
    ) {
      return cachedMl;
    }
    const parsed = parseNum(raw);
    if (parsed === null) return null;
    return unitValToMl(parsed, state.volUnit);
  }

  // --- Shared parsing & date utilities (parity with app.js) ---
  function parseCSV(text) {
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
      } else if (ch === '"') {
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
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function gvizCellToString(cell) {
    if (!cell) return '';
    if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
      return String(cell.f);
    }
    if (cell.v === undefined || cell.v === null) return '';
    const v = cell.v;
    if (typeof v === 'string') {
      const dm = v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+),(\d+))?\)$/);
      if (dm) {
        const y = Number(dm[1]);
        const m = Number(dm[2]) + 1;
        const d = Number(dm[3]);
        if (dm[4] !== undefined) {
          return `${m}/${d}/${y} ${dm[4]}:${String(dm[5]).padStart(2, '0')}:${String(dm[6]).padStart(2, '0')}`;
        }
        return `${m}/${d}/${y}`;
      }
      return v;
    }
    return String(v);
  }

  function gvizTableToRows(table) {
    if (!table || !Array.isArray(table.cols) || !Array.isArray(table.rows)) {
      throw new Error('Unexpected response format from Google Sheets.');
    }
    const headers = table.cols.map((c) => (c && c.label ? String(c.label) : ''));
    const dataRows = table.rows.map((r) => {
      const cells = r && Array.isArray(r.c) ? r.c : [];
      return headers.map((_, i) => gvizCellToString(cells[i]));
    });
    return [headers, ...dataRows];
  }

  function parseNum(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val).trim().replace(/,/g, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  function buildDateInfo(y, m, d, hour = 0, min = 0, sec = 0, hasTime = false) {
    const year = y < 100 ? 2000 + y : y;
    const key = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const serial = Math.floor(Date.UTC(year, m - 1, d) / 86400000);
    return {
      year,
      month: m,
      day: d,
      key,
      serial,
      hasTime,
      dateObj: new Date(year, m - 1, d, hour, min, sec),
    };
  }

  function parseDateParts(raw) {
    if (!raw) return null;
    const s = String(raw).trim();
    if (!s) return null;

    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
    if (m) {
      let hour = m[4] ? Number(m[4]) : 0;
      const min = m[5] ? Number(m[5]) : 0;
      const sec = m[6] ? Number(m[6]) : 0;
      const ampm = m[7] ? m[7].toUpperCase() : null;
      if (ampm === 'PM' && hour < 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
      return buildDateInfo(Number(m[3]), Number(m[1]), Number(m[2]), hour, min, sec, Boolean(m[4]));
    }

    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      return buildDateInfo(
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        m[4] ? Number(m[4]) : 0,
        m[5] ? Number(m[5]) : 0,
        m[6] ? Number(m[6]) : 0,
        Boolean(m[4])
      );
    }

    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return buildDateInfo(
        parsed.getFullYear(),
        parsed.getMonth() + 1,
        parsed.getDate(),
        parsed.getHours(),
        parsed.getMinutes(),
        parsed.getSeconds(),
        true
      );
    }
    return null;
  }

  function serialToDateInfo(serial) {
    const d = new Date(Math.floor(serial) * 86400000);
    return buildDateInfo(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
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

  function getCurrentCycleWindow(now = new Date()) {
    const startYear = now.getFullYear();
    const startMonth = now.getMonth();
    const startDay = now.getDate() - (now.getHours() < DAY_START_HOUR ? 1 : 0);
    const cycleStartObj = new Date(startYear, startMonth, startDay, DAY_START_HOUR, 0, 0, 0);
    const cycleEndObj = new Date(
      cycleStartObj.getFullYear(),
      cycleStartObj.getMonth(),
      cycleStartObj.getDate() + 1,
      DAY_START_HOUR,
      0,
      0,
      0
    );
    const cycleDateInfo = buildDateInfo(
      cycleStartObj.getFullYear(),
      cycleStartObj.getMonth() + 1,
      cycleStartObj.getDate(),
      DAY_START_HOUR,
      0,
      0,
      true
    );
    const totalMs = Math.max(1, cycleEndObj.getTime() - cycleStartObj.getTime());
    const elapsedMs = Math.max(0, Math.min(totalMs, now.getTime() - cycleStartObj.getTime()));
    const remainingMs = Math.max(0, totalMs - elapsedMs);
    return {
      cycleDateInfo,
      cycleSerial: cycleDateInfo.serial,
      cycleStartObj,
      cycleEndObj,
      totalMs,
      elapsedMs,
      remainingMs,
      elapsedFraction: elapsedMs / totalMs,
    };
  }

  function formatDurationHoursMins(ms) {
    const totalMins = Math.max(0, Math.round(ms / 60000));
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  function slotFromMinutes(totalMinutes) {
    const mins = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
    if (mins < 210) return '1 (12/2 AM)';
    if (mins < DAY_START_MINUTES) return '2 (4/5 AM)';
    if (mins < 570) return '3 (8 AM)';
    if (mins < 750) return '4 (11 AM)';
    if (mins < 930) return '5 (2 PM)';
    if (mins < 1110) return '6 (5 PM)';
    if (mins < 1290) return '7 (8 PM)';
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
    if (m && SLOT_BY_DIGIT[Number(m[1])]) return SLOT_BY_DIGIT[Number(m[1])];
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
        let startTimeMs = null;
        let clockLabel = '';
        if (rawDateInfo) {
          const startObj = new Date(
            rawDateInfo.year,
            rawDateInfo.month - 1,
            rawDateInfo.day,
            clock.hour,
            clock.minute,
            0,
            0
          );
          startTimeMs = startObj.getTime();
          clockLabel = formatClock12h(startObj);
        }
        return {
          dateInfo,
          slotOrder: getSlotOrder(slot),
          sortMinutes: minutesToCycleMinutes(clock.totalMinutes),
          startTimeMs,
          startTimeApprox: false,
          clockLabel,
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
        slotOrder,
        sortMinutes: centerMin < 1440 ? minutesToCycleMinutes(centerMin) : 9999,
        startTimeMs: tsInfo && tsInfo.hasTime ? tsInfo.dateObj.getTime() : null,
        startTimeApprox: true,
        clockLabel: slot,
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
      return {
        dateInfo,
        slotOrder: getSlotOrder(slotFromMinutes(minutesOfDay)),
        sortMinutes: minutesToCycleMinutes(minutesOfDay),
        startTimeMs: inferredObj.getTime(),
        startTimeApprox: true,
        clockLabel: `~${formatClock12h(inferredObj)}`,
      };
    }

    return {
      dateInfo: explicitDateInfo || tsInfo,
      slotOrder: 99,
      sortMinutes: 9999,
      startTimeMs: null,
      startTimeApprox: false,
      clockLabel: '',
    };
  }

  // --- Map raw sheet strings onto exact Google Form radio option values ---
  function mapLeftoverToFormOption(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s.includes('carry')) return 'Carry Over';
    if (s.includes('discard')) return 'Discarded';
    if (s.includes('tub')) return 'Tubed';
    return '';
  }

  function mapFortificationToFormOption(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s === 'none' || s === 'unfortified' || s === 'no' || s === '0' || s === 'bm' || s === 'breast milk') {
      return 'None';
    }
    const numMatch = s.match(/(\d+(?:\.\d+)?)/);
    if (numMatch) {
      const n = Math.round(Number(numMatch[1]));
      if (n <= 20) return 'None';
      if (n === 22) return '22cal';
      if (n === 24) return '24cal';
    }
    return '';
  }

  function mapBottleTypeToFormOption(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s === 'narrow' || s.includes('narrow')) return 'Narrow';
    if (s === 'wide' || s.includes('wide')) return 'Wide';
    return '';
  }

  function mapNippleToFormOption(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (!s) return '';
    if (s === 'T' || s === 'P' || s === '1') return s;
    return '';
  }

  function kcalPerOzFromFortOption(opt) {
    if (opt === '22cal') return 22;
    if (opt === '24cal') return 24;
    return 20;
  }

  function computeMinDailyKcal(asOfDate = new Date()) {
    let weightGrams = DEFAULT_WEIGHT_GRAMS;
    try {
      const saved = Number(localStorage.getItem(WEIGHT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1000 && saved <= 20000) weightGrams = saved;
    } catch (_) {
      // ignore
    }
    const dobUtc = Date.UTC(SIENA_DOB.year, SIENA_DOB.month - 1, SIENA_DOB.day);
    const refUtc = Date.UTC(asOfDate.getFullYear(), asOfDate.getMonth(), asOfDate.getDate());
    const ageMonths = Math.max(0, (refUtc - dobUtc) / 86400000) / 30.4375;
    let kcalPerKgMin = 100;
    if (ageMonths >= 12) kcalPerKgMin = 75;
    else if (ageMonths >= 6) kcalPerKgMin = 80;
    else if (ageMonths >= 3) kcalPerKgMin = 90;
    return Math.round((weightGrams / 1000) * kcalPerKgMin);
  }

  /**
   * Parses raw Google Sheet rows chronologically (using the 7:00 AM feeding cycle) to extract:
   *  - latest carried-forward settings (mapped to exact Google Form options)
   *  - pending carried-over mL from the chronologically latest feed (without overwriting normal sticky bottle size)
   *  - current 7 AM cycle's feed count, digested mL, and digested kcal
   *  - total non-empty data row count (for post-submit verification)
   */
  function extractLatestDefaults(rawRows, now = new Date()) {
    if (!rawRows || rawRows.length < 2) {
      return {
        defaults: {
          bottleAmount: null,
          leftoverAction: '',
          fortification: '',
          bottleType: '',
          nipple: '',
          pendingCarryOverMl: null,
          pendingCarryOverOriginMs: null,
          pendingCarryOverOriginApprox: false,
          pendingCarryOverTimeLabel: '',
          sheetLastBottleAmount: null,
          sheetLastLeftoverAction: '',
        },
        rowCount: 0,
        today: { feeds: 0, digestedMl: 0, digestedKcal: 0, totalFedMl: 0, totalPoMl: 0, dreamDigestedMl: 0 },
        recentFeeds: [],
      };
    }

    const headers = rawRows[0].map((h) => String(h || '').trim().toLowerCase());
    const idx = {
      timestamp: headers.findIndex((h) => h.includes('timestamp')),
      bottle: headers.findIndex((h) => h.includes('amount in bottle')),
      notFinished: headers.findIndex((h) => h.includes('amount not finished') || h.includes('amount tubed')),
      timeStarted: headers.findIndex((h) => h.includes('time started')),
      feedDate: headers.findIndex((h) => h.includes('date to count')),
      emesis: headers.findIndex((h) => h.includes('emesis')),
      bottleType: headers.findIndex((h) => h === 'bottle'),
      nipple: headers.findIndex((h) => h === 'nipple'),
      leftoverAction: headers.findIndex((h) => h.includes('leftover')),
      usedCarryOver: headers.findIndex((h) => h.includes('used carry')),
      fortification: headers.findIndex((h) => h.includes('fortification')),
      editUrl: headers.findIndex(
        (h) => h.includes('edit url') || h.includes('edit link') || h.includes('edit response') || h === 'edit'
      ),
    };

    const rawFeeds = [];
    let nonEmptyRows = 0;

    for (let i = 1; i < rawRows.length; i++) {
      const r = rawRows[i];
      if (!r || r.every((c) => !String(c || '').trim())) continue;
      nonEmptyRows++;

      const tsInfo = idx.timestamp >= 0 ? parseDateParts(r[idx.timestamp]) : null;
      const explicitDateInfo = idx.feedDate >= 0 ? parseDateParts(r[idx.feedDate]) : null;
      const rawSlot = idx.timeStarted >= 0 ? String(r[idx.timeStarted] || '').trim() : '';
      const resolved = resolveFeedTimeAndSlot(rawSlot, tsInfo, explicitDateInfo);
      if (!resolved.dateInfo) continue;

      rawFeeds.push({
        rowIndex: i,
        serial: resolved.dateInfo.serial,
        dateKey: resolved.dateInfo.key,
        shortDate: `${MONTH_NAMES[resolved.dateInfo.month - 1]} ${resolved.dateInfo.day}`,
        rawSlot,
        slotOrder: resolved.slotOrder,
        sortMinutes: resolved.sortMinutes,
        timestamp: tsInfo ? tsInfo.dateObj : resolved.dateInfo.dateObj,
        hasTimestampTime: tsInfo ? tsInfo.hasTime : false,
        startTimeMs: resolved.startTimeMs,
        startTimeApprox: resolved.startTimeApprox,
        clockLabel: resolved.clockLabel,
        rawBottleAmount: idx.bottle >= 0 ? parseNum(r[idx.bottle]) : null,
        rawNotFinished: idx.notFinished >= 0 ? parseNum(r[idx.notFinished]) : null,
        rawEmesis: idx.emesis >= 0 ? parseNum(r[idx.emesis]) : null,
        rawLeftoverAction: idx.leftoverAction >= 0 ? String(r[idx.leftoverAction] || '').trim() : '',
        usedCarryOver: idx.usedCarryOver >= 0 ? parseUsedCarryOver(r[idx.usedCarryOver]) : '',
        rawFortification: idx.fortification >= 0 ? String(r[idx.fortification] || '').trim() : '',
        rawBottleType: idx.bottleType >= 0 ? String(r[idx.bottleType] || '').trim() : '',
        rawNipple: idx.nipple >= 0 ? String(r[idx.nipple] || '').trim() : '',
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

    let normalBottleAmount = null;
    let sheetLastBottleAmount = null;
    let carryLeftoverAction = '';
    let sheetLastLeftoverAction = '';
    let carryFortification = '';
    let carryBottleType = '';
    let carryNipple = '';
    let prevCarryOverMl = 0;
    let prevCarryOriginMs = null;
    let prevCarryOriginApprox = false;
    let prevCarryFeedTimeLabel = '';
    let prevCarryDateKey = '';

    const cycle = getCurrentCycleWindow(now);
    const today = { feeds: 0, digestedMl: 0, digestedKcal: 0, totalFedMl: 0, totalPoMl: 0, dreamDigestedMl: 0 };
    const processed = [];

    for (const rf of rawFeeds) {
      const candidateBottle = rf.rawBottleAmount !== null && rf.rawBottleAmount > 0
        ? rf.rawBottleAmount
        : sheetLastBottleAmount;

      // Determine strictly whether this row actually used the prior row's carryover
      let usedPrevCarry = false;
      if (prevCarryOverMl > 0) {
        const currStartMs = rf.startTimeMs !== null
          ? rf.startTimeMs
          : rf.hasTimestampTime
            ? rf.timestamp.getTime()
            : null;
        const elapsedMs = prevCarryOriginMs !== null && currStartMs !== null ? currStartMs - prevCarryOriginMs : null;

        if (rf.usedCarryOver === 'yes') {
          usedPrevCarry = true;
        } else if (rf.usedCarryOver === 'no') {
          usedPrevCarry = false;
        } else if (candidateBottle !== null && candidateBottle + 0.01 < prevCarryOverMl) {
          usedPrevCarry = false;
        } else if (elapsedMs !== null) {
          const isExactMatch = candidateBottle !== null && Math.abs(candidateBottle - prevCarryOverMl) < 0.01;
          const maxMs = isExactMatch ? CARRYOVER_EXACT_GRACE_MS : CARRYOVER_WINDOW_MS;
          usedPrevCarry = elapsedMs >= -5 * 60 * 1000 && elapsedMs <= maxMs;
        } else {
          usedPrevCarry = prevCarryDateKey === rf.dateKey;
        }

        // Retroactively reclassify prior row's unused/expired carryover as discarded
        if (!usedPrevCarry && processed.length > 0) {
          const prevProc = processed[processed.length - 1];
          if (prevProc && prevProc.carriedOverMl > 0) {
            const unused = prevProc.carriedOverMl;
            prevProc.carriedOverMl = 0;
            prevProc.effectiveBottleMl = prevProc.bottleMl;
            if (prevProc.isTodayCycle) {
              today.totalFedMl += unused;
            }
          }
        }
      }

      if (rf.rawBottleAmount !== null && rf.rawBottleAmount > 0) {
        sheetLastBottleAmount = rf.rawBottleAmount;
        // Preserve normal sticky bottle size ONLY across confirmed/linked carry-over continuations
        if (!(usedPrevCarry && normalBottleAmount !== null)) {
          normalBottleAmount = rf.rawBottleAmount;
        }
      }

      const mappedLeftover = rf.rawLeftoverAction ? mapLeftoverToFormOption(rf.rawLeftoverAction) : '';
      const isCarryOver = mappedLeftover === 'Carry Over';
      if (mappedLeftover) {
        sheetLastLeftoverAction = mappedLeftover;
        if (!isCarryOver) {
          carryLeftoverAction = mappedLeftover;
        }
      }
      const effectiveLeftoverAction = isCarryOver ? 'Carry Over' : carryLeftoverAction;

      if (rf.rawFortification) {
        const mapped = mapFortificationToFormOption(rf.rawFortification);
        if (mapped) carryFortification = mapped;
      }
      if (rf.rawBottleType) {
        const mapped = mapBottleTypeToFormOption(rf.rawBottleType);
        if (mapped) carryBottleType = mapped;
      }
      if (rf.rawNipple) {
        const mapped = mapNippleToFormOption(rf.rawNipple);
        if (mapped) carryNipple = mapped;
      }

      const effBottle = sheetLastBottleAmount;
      const notFinished = rf.rawNotFinished !== null ? Math.max(0, rf.rawNotFinished) : 0;
      const emesis = rf.rawEmesis !== null ? Math.max(0, rf.rawEmesis) : 0;

      if (effBottle !== null && effBottle > 0) {
        const carriedOver = isCarryOver ? notFinished : 0;
        const isDiscarded = !isCarryOver && effectiveLeftoverAction === 'Discarded';
        const discarded = isDiscarded ? notFinished : 0;
        const effectiveBottle = Math.max(0, effBottle - carriedOver);
        const po = Math.max(0, effBottle - notFinished);
        const digested = Math.max(0, effectiveBottle - discarded - emesis);
        const kcalPerOz = kcalPerOzFromFortOption(carryFortification || 'None');

        if (rf.serial === cycle.cycleSerial) {
          today.feeds += 1;
          today.totalFedMl += effectiveBottle;
          today.totalPoMl += po;
          today.digestedMl += digested;
          today.digestedKcal += digested * (kcalPerOz / ML_PER_OZ);
          if (rf.sortMinutes >= DREAM_FEED_START_CYCLE_MIN && rf.sortMinutes < DREAM_FEED_END_CYCLE_MIN) {
            today.dreamDigestedMl += digested;
          }
        }

        const timeLabel = rf.rawSlot
          ? rf.rawSlot
          : rf.hasTimestampTime
            ? `~${formatClock12h(new Date(rf.timestamp.getTime() - INFERRED_START_OFFSET_MIN * 60000))}`
            : '';

        processed.push({
          rowIndex: rf.rowIndex,
          dateKey: rf.dateKey,
          shortDate: rf.shortDate,
          isTodayCycle: rf.serial === cycle.cycleSerial,
          timeLabel,
          bottleMl: effBottle,
          effectiveBottleMl: effectiveBottle,
          notFinishedMl: notFinished,
          carriedOverMl: carriedOver,
          amountPO: po,
          digestedMl: digested,
          emesisMl: emesis,
          isCarryOver,
          leftoverAction: effectiveLeftoverAction,
          editUrl: rf.editUrl,
        });
      }

      if (isCarryOver && notFinished > 0) {
        const thisStartMs = rf.startTimeMs !== null
          ? rf.startTimeMs
          : rf.hasTimestampTime
            ? rf.timestamp.getTime()
            : null;
        if (usedPrevCarry && prevCarryOriginMs !== null) {
          // Chained carry-over keeps the original bottle start clock
          prevCarryOriginMs = prevCarryOriginMs;
        } else {
          prevCarryOriginMs = thisStartMs;
          prevCarryOriginApprox = Boolean(rf.startTimeApprox);
          prevCarryFeedTimeLabel = rf.clockLabel || '';
        }
        prevCarryOverMl = notFinished;
        prevCarryDateKey = rf.dateKey;
      } else {
        prevCarryOverMl = 0;
        prevCarryOriginMs = null;
        prevCarryOriginApprox = false;
        prevCarryFeedTimeLabel = '';
        prevCarryDateKey = '';
      }
    }

    const recentFeeds = processed.slice(-5).reverse();

    return {
      defaults: {
        bottleAmount: normalBottleAmount !== null ? normalBottleAmount : sheetLastBottleAmount,
        leftoverAction: carryLeftoverAction,
        fortification: carryFortification,
        bottleType: carryBottleType,
        nipple: carryNipple,
        pendingCarryOverMl: prevCarryOverMl > 0 ? prevCarryOverMl : null,
        pendingCarryOverOriginMs: prevCarryOverMl > 0 ? prevCarryOriginMs : null,
        pendingCarryOverOriginApprox: Boolean(prevCarryOverMl > 0 && prevCarryOriginApprox),
        pendingCarryOverTimeLabel: prevCarryOverMl > 0 ? prevCarryFeedTimeLabel : '',
        sheetLastBottleAmount,
        sheetLastLeftoverAction,
      },
      rowCount: nonEmptyRows,
      today,
      recentFeeds,
    };
  }

  // --- Formatting helpers ---
  function formatClock12h(dateObj) {
    let h = dateObj.getHours();
    const m = dateObj.getMinutes();
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function formatDateYmd(dateObj) {
    return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
  }

  function formatTime24h(dateObj) {
    return `${String(dateObj.getHours()).padStart(2, '0')}:${String(dateObj.getMinutes()).padStart(2, '0')}`;
  }

  function formatNumberCompact(n, maxDecimals = 2) {
    if (!Number.isFinite(n)) return '';
    return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(maxDecimals)));
  }

  function formatElapsed(ms) {
    const mins = Math.max(0, Math.round(ms / 60000));
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
  }

  /**
   * Resolves the Time Started and Date to count feed for values to submit.
   * - 'auto45': omits both Time Started & Date (sheet + app.js auto-infer Timestamp - 45 min incl. midnight rollover)
   * - 'timer' or numeric minute offset ('30', '60', '75', '90'): computes exact clock time; if local date != today, includes explicit Date
   * - 'custom': uses explicit customTime ("HH:MM") + customDate ("YYYY-MM-DD"); omits Date if equal to today
   */
  function resolveSubmissionTime({ timeMode, timerStartMs, customTime, customDate, now = new Date() }) {
    const todayYmd = formatDateYmd(now);

    if (timeMode === 'auto45') {
      const startDateMs = now.getTime() - INFERRED_START_OFFSET_MIN * 60000;
      return {
        timeStartedStr: '',
        feedDateParts: null,
        startDateMs,
        previewLabel: `~45m ago (auto · ${formatClock12h(new Date(startDateMs))})`,
      };
    }

    if (timeMode === 'timer' && Number.isFinite(timerStartMs)) {
      const startObj = new Date(timerStartMs);
      const startYmd = formatDateYmd(startObj);
      const clockStr = formatClock12h(startObj);
      const crossedDay = startYmd !== todayYmd;
      return {
        timeStartedStr: clockStr,
        feedDateParts: crossedDay
          ? { year: startObj.getFullYear(), month: startObj.getMonth() + 1, day: startObj.getDate() }
          : null,
        startDateMs: startObj.getTime(),
        previewLabel: crossedDay
          ? `Timer: ${clockStr} (${startObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`
          : `Timer: ${clockStr} (${formatElapsed(now.getTime() - timerStartMs)} ago)`,
      };
    }

    if (timeMode === 'custom') {
      let timeStartedStr = '';
      let parsedTime = null;
      if (customTime) {
        const m = String(customTime).match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          parsedTime = { hour: Number(m[1]), minute: Number(m[2]) };
          const tmp = new Date(now.getFullYear(), now.getMonth(), now.getDate(), parsedTime.hour, parsedTime.minute, 0);
          timeStartedStr = formatClock12h(tmp);
        }
      }
      let feedDateParts = null;
      let dateSuffix = '';
      let dateYear = now.getFullYear();
      let dateMonth = now.getMonth() + 1;
      let dateDay = now.getDate();
      if (customDate) {
        const dm = String(customDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (dm) {
          dateYear = Number(dm[1]);
          dateMonth = Number(dm[2]);
          dateDay = Number(dm[3]);
          if (customDate !== todayYmd) {
            feedDateParts = { year: dateYear, month: dateMonth, day: dateDay };
            const dObj = new Date(dateYear, dateMonth - 1, dateDay);
            dateSuffix = ` · ${dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
          }
        }
      }
      const startDateMs = parsedTime
        ? new Date(dateYear, dateMonth - 1, dateDay, parsedTime.hour, parsedTime.minute, 0, 0).getTime()
        : null;
      return {
        timeStartedStr,
        feedDateParts,
        startDateMs,
        previewLabel: timeStartedStr ? `${timeStartedStr}${dateSuffix}` : `Custom${dateSuffix}`,
      };
    }

    const offsetMins = Number(timeMode);
    if (Number.isFinite(offsetMins) && offsetMins > 0) {
      const startObj = new Date(now.getTime() - offsetMins * 60000);
      const startYmd = formatDateYmd(startObj);
      const clockStr = formatClock12h(startObj);
      const crossedDay = startYmd !== todayYmd;
      const relStr = `${formatElapsed(offsetMins * 60000)} ago`;
      return {
        timeStartedStr: clockStr,
        feedDateParts: crossedDay
          ? { year: startObj.getFullYear(), month: startObj.getMonth() + 1, day: startObj.getDate() }
          : null,
        startDateMs: startObj.getTime(),
        previewLabel: crossedDay
          ? `${clockStr} (${relStr} · ${startObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`
          : `${clockStr} (${relStr})`,
      };
    }

    return {
      timeStartedStr: '',
      feedDateParts: null,
      startDateMs: now.getTime() - INFERRED_START_OFFSET_MIN * 60000,
      previewLabel: '~45m ago (auto)',
    };
  }

  /**
   * Builds the exact URLSearchParams payload for Google Forms formResponse POST.
   * Enforces:
   *  - Required entry.1618481668 (Amount Not Finished) is ALWAYS included
   *  - Unchanged carry-forward settings are OMITTED (keeps carry-forward sheet spotless)
   *  - Changed carry-forward settings (or baseline missing in sheet) are INCLUDED with exact Google Form option values
   */
  function buildFormPayload(input, now = new Date()) {
    const params = new URLSearchParams();
    const nf = parseNum(input.notFinished);
    if (nf === null || nf < 0) {
      return { error: 'Enter how many mL were not finished (tap "0 · All Finished" if she finished the bottle).' };
    }

    const carryBase = parseNum(input.carryOverBaseMl);
    const hasCarryOverAdd = carryBase !== null && carryBase > 0;
    let addedFresh = 0;
    if (hasCarryOverAdd) {
      const rawAdded = input.addedBottleMl;
      if (rawAdded !== '' && rawAdded !== null && rawAdded !== undefined) {
        const parsedAdded = parseNum(rawAdded);
        if (parsedAdded === null || parsedAdded < 0) {
          return { error: 'Fresh milk added on top must be 0 or greater.' };
        }
        addedFresh = parsedAdded;
      }
    }

    const activeBottle = hasCarryOverAdd
      ? Math.round((carryBase + addedFresh) * 100) / 100
      : parseNum(input.settings && input.settings.bottleAmount);
    if (activeBottle === null || activeBottle <= 0) {
      return { error: 'Enter the Amount in Bottle (mL) before logging.' };
    }
    if (nf > activeBottle) {
      return { error: `Amount Not Finished (${formatNumberCompact(nf)} mL) cannot exceed Bottle Amount (${formatNumberCompact(activeBottle)} mL).` };
    }

    const emesis = parseNum(input.emesis);
    if (input.emesis !== '' && input.emesis !== null && input.emesis !== undefined && (emesis === null || emesis < 0)) {
      return { error: 'Emesis must be 0 or a positive number.' };
    }

    // 1. Required: Amount Not Finished
    params.append(ENTRIES.notFinished, formatNumberCompact(nf));

    // 2. Time Started & Date to count feed for
    const timeInfo = resolveSubmissionTime({
      timeMode: input.timeMode || 'auto45',
      timerStartMs: input.timerStartMs,
      customTime: input.customTime,
      customDate: input.customDate,
      now,
    });
    if (timeInfo.timeStartedStr) {
      params.append(ENTRIES.timeStarted, timeInfo.timeStartedStr);
    }
    if (timeInfo.feedDateParts) {
      params.append(`${ENTRIES.feedDateBase}_year`, String(timeInfo.feedDateParts.year));
      params.append(`${ENTRIES.feedDateBase}_month`, String(timeInfo.feedDateParts.month));
      params.append(`${ENTRIES.feedDateBase}_day`, String(timeInfo.feedDateParts.day));
    }

    // 3. Emesis (omit if 0 / blank)
    if (emesis !== null && emesis > 0) {
      params.append(ENTRIES.emesis, formatNumberCompact(emesis));
    }

    // 4. Additions (checkboxes — repeated key per selection)
    const additions = Array.isArray(input.additions) ? input.additions : [];
    for (const add of additions) {
      if (FORM_OPTIONS.additions.includes(add)) {
        params.append(ENTRIES.additions, add);
      }
    }

    // 5. Note
    const note = String(input.note || '').trim();
    if (note) {
      params.append(ENTRIES.note, note);
    }

    // 6. Carry-forward settings & per-feed leftover action
    const base = input.sheetDefaults || {};
    const cur = input.settings || {};
    const sentSettings = [];

    const sheetBottleRef = base.sheetLastBottleAmount !== null && base.sheetLastBottleAmount !== undefined
      ? base.sheetLastBottleAmount
      : base.bottleAmount;
    if (activeBottle !== null && activeBottle > 0 && activeBottle !== sheetBottleRef) {
      params.append(ENTRIES.bottleAmount, formatNumberCompact(activeBottle));
      if (!hasCarryOverAdd) {
        sentSettings.push(`${formatNumberCompact(activeBottle)} mL bottle`);
      }
    }

    const rawFeedLeftover = nf > 0 && input.feedLeftoverAction ? input.feedLeftoverAction : '';
    const effectiveLeftover = rawFeedLeftover || cur.leftoverAction || base.leftoverAction || '';
    const isCarryOver = nf > 0 && effectiveLeftover === 'Carry Over';
    const carriedOverMl = isCarryOver ? nf : 0;

    if (isCarryOver) {
      params.append(ENTRIES.leftoverAction, 'Carry Over');
      sentSettings.push('Carry Over');
    } else if (
      effectiveLeftover &&
      FORM_OPTIONS.leftoverAction.includes(effectiveLeftover) &&
      (effectiveLeftover !== base.leftoverAction || (nf > 0 && base.sheetLastLeftoverAction === 'Carry Over'))
    ) {
      params.append(ENTRIES.leftoverAction, effectiveLeftover);
      sentSettings.push(effectiveLeftover);
    }

    if (cur.fortification && FORM_OPTIONS.fortification.includes(cur.fortification) && cur.fortification !== base.fortification) {
      params.append(ENTRIES.fortification, cur.fortification);
      sentSettings.push(cur.fortification);
    }
    if (cur.bottleType && FORM_OPTIONS.bottleType.includes(cur.bottleType) && cur.bottleType !== base.bottleType) {
      params.append(ENTRIES.bottleType, cur.bottleType);
      sentSettings.push(cur.bottleType);
    }
    if (cur.nipple && FORM_OPTIONS.nipple.includes(cur.nipple) && cur.nipple !== base.nipple) {
      params.append(ENTRIES.nipple, cur.nipple);
      sentSettings.push(`${cur.nipple} nipple`);
    }

    // 7. Record explicit "Used Carryover" (Yes/No) whenever the prior feed had pending carryover
    if (Number.isFinite(Number(base.pendingCarryOverMl)) && Number(base.pendingCarryOverMl) > 0) {
      params.append(ENTRIES.usedCarryOver, hasCarryOverAdd ? 'Yes' : 'No');
    }

    return {
      error: null,
      params,
      meta: {
        notFinished: nf,
        emesis: emesis || 0,
        bottleAmount: activeBottle,
        usedCarryOver: hasCarryOverAdd,
        carryOverBaseMl: hasCarryOverAdd ? carryBase : 0,
        addedFreshMl: addedFresh,
        isCarryOver,
        carriedOverMl,
        effectiveLeftoverAction: effectiveLeftover,
        timeStartedStr: timeInfo.timeStartedStr,
        feedDateParts: timeInfo.feedDateParts,
        sentSettings,
      },
    };
  }

  // --- Live Google Sheets fetch (CSV + JSONP fallback for file://) ---
  async function fetchViaCSV(bustCache) {
    const url = bustCache ? `${CSV_URL}&_=${Date.now()}` : CSV_URL;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text || text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
      throw new Error('Sheet returned HTML instead of CSV.');
    }
    return parseCSV(text);
  }

  function fetchViaJSONP(bustCache) {
    return new Promise((resolve, reject) => {
      const cbName = `__poLogGviz_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
      const script = document.createElement('script');
      let settled = false;

      const cleanup = () => {
        if (script.parentNode) script.parentNode.removeChild(script);
        try {
          delete window[cbName];
        } catch (_) {
          window[cbName] = undefined;
        }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Timed out loading sheet.'));
      }, 15000);

      window[cbName] = (resp) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        try {
          if (!resp || resp.status === 'error') {
            reject(new Error('Google Sheets returned an error.'));
            return;
          }
          resolve(gvizTableToRows(resp.table));
        } catch (err) {
          reject(err);
        }
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('Network error loading sheet.'));
      };

      const tqx = encodeURIComponent(`out:json;responseHandler:${cbName}`);
      const bust = bustCache ? `&_=${Date.now()}` : '';
      script.src = `${GVIZ_JSONP_URL}&tqx=${tqx}${bust}`;
      document.head.appendChild(script);
    });
  }

  async function fetchSheetRows(bustCache = false) {
    const isFileProtocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
    if (isFileProtocol) {
      return fetchViaJSONP(bustCache);
    }
    try {
      return await fetchViaCSV(bustCache);
    } catch (_) {
      return fetchViaJSONP(bustCache);
    }
  }

  // --- Persistence helpers ---
  function loadCachedDefaults() {
    try {
      const raw = localStorage.getItem(DEFAULTS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (_) {
      // ignore
    }
    return null;
  }

  function saveCachedDefaults(defaults) {
    try {
      localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
    } catch (_) {
      // ignore
    }
  }

  function loadSavedTimer() {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      if (!raw) return null;
      const ms = Number(raw);
      if (!Number.isFinite(ms)) return null;
      const age = Date.now() - ms;
      if (age < 0 || age > MAX_TIMER_AGE_MS) {
        localStorage.removeItem(TIMER_STORAGE_KEY);
        return null;
      }
      return ms;
    } catch (_) {
      return null;
    }
  }

  function saveTimer(ms) {
    try {
      if (ms === null) localStorage.removeItem(TIMER_STORAGE_KEY);
      else localStorage.setItem(TIMER_STORAGE_KEY, String(ms));
    } catch (_) {
      // ignore
    }
  }

  // --- UI rendering ---
  function isDarkMode() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return true;
    if (attr === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function setSyncStatus(mode, text) {
    const dot = document.getElementById('log-sync-dot');
    const txt = document.getElementById('log-sync-text');
    if (!dot || !txt) return;
    dot.classList.remove('is-live', 'is-error');
    if (mode === 'live') dot.classList.add('is-live');
    else if (mode === 'error') dot.classList.add('is-error');
    txt.textContent = text;
  }

  function computeScaleLeftover() {
    const nfInput = document.getElementById('input-not-finished');
    const raw = nfInput ? String(nfInput.value ?? '').trim() : '';
    const weightG = state.scaleMode
      ? (raw === '' ? null : parseNum(raw))
      : state.scaleWeightG;
    const bottleKey = state.scaleBottle;
    const tareG = bottleKey ? state.bottleTares[bottleKey] : null;
    const bottleLabel = bottleKey === 'glass' ? 'Glass' : bottleKey === 'plastic' ? 'Plastic' : '';

    if (weightG === null && tareG === null) {
      return { status: 'need-both', weightG: null, tareG: null, bottleLabel: '', leftoverMl: null, clampedEmpty: false };
    }
    if (weightG !== null && tareG === null) {
      return { status: 'need-tare', weightG, tareG: null, bottleLabel: '', leftoverMl: null, clampedEmpty: false };
    }
    if (weightG === null && tareG !== null) {
      return { status: 'need-weight', weightG: null, tareG, bottleLabel, leftoverMl: null, clampedEmpty: false };
    }
    const diff = weightG - tareG;
    if (diff < -SCALE_EMPTY_TOLERANCE_G) {
      return { status: 'below-tare', weightG, tareG, bottleLabel, leftoverMl: null, clampedEmpty: false };
    }
    if (diff <= 0) {
      return { status: 'ok', weightG, tareG, bottleLabel, leftoverMl: 0, clampedEmpty: diff < 0 };
    }
    return {
      status: 'ok',
      weightG,
      tareG,
      bottleLabel,
      leftoverMl: Math.round(diff * 10) / 10,
      clampedEmpty: false,
    };
  }

  function renderScaleUI() {
    const scaleOn = state.scaleMode;
    const oz = isOzMode();
    const tares = state.bottleTares;

    const toggleBtn = document.getElementById('nf-scale-toggle');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', scaleOn);
      toggleBtn.setAttribute('aria-pressed', scaleOn ? 'true' : 'false');
      toggleBtn.textContent = scaleOn ? 'Scale (g) ×' : 'Scale (g)';
    }

    const nfTitleEl = document.getElementById('nf-field-title');
    if (nfTitleEl) nfTitleEl.textContent = scaleOn ? 'Scale Weight' : 'Amount Not Finished';

    const nfUnitEl = document.getElementById('nf-field-unit');
    if (nfUnitEl) nfUnitEl.textContent = scaleOn ? '(g)' : oz ? '(oz)' : '(mL)';

    const nfMinusBtn = document.getElementById('nf-minus-btn');
    const nfPlusBtn = document.getElementById('nf-plus-btn');
    if (nfMinusBtn) {
      nfMinusBtn.textContent = scaleOn ? '−1' : oz ? '−0.25' : '−5';
      nfMinusBtn.setAttribute(
        'aria-label',
        scaleOn ? 'Decrease scale weight by 1 g' : oz ? 'Decrease leftover by 0.25 oz' : 'Decrease leftover by 5 mL'
      );
    }
    if (nfPlusBtn) {
      nfPlusBtn.textContent = scaleOn ? '+1' : oz ? '+0.25' : '+5';
      nfPlusBtn.setAttribute(
        'aria-label',
        scaleOn ? 'Increase scale weight by 1 g' : oz ? 'Increase leftover by 0.25 oz' : 'Increase leftover by 5 mL'
      );
    }

    const nfInput = document.getElementById('input-not-finished');
    if (nfInput) {
      nfInput.placeholder = scaleOn ? 'e.g. 178' : '0';
    }

    const nfChipsEl = document.getElementById('nf-chips');
    const scaleBar = document.getElementById('scale-tare-bar');
    if (nfChipsEl) nfChipsEl.classList.toggle('hidden', scaleOn);
    if (scaleBar) scaleBar.classList.toggle('hidden', !scaleOn);

    const glassBtn = document.getElementById('tare-glass-btn');
    const plasticBtn = document.getElementById('tare-plastic-btn');
    if (glassBtn) {
      const active = scaleOn && state.scaleBottle === 'glass';
      glassBtn.textContent = `Glass · ${formatNumberCompact(tares.glass)}g`;
      glassBtn.classList.toggle('active', active);
      glassBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (plasticBtn) {
      const active = scaleOn && state.scaleBottle === 'plastic';
      plasticBtn.textContent = `Plastic · ${formatNumberCompact(tares.plastic)}g`;
      plasticBtn.classList.toggle('active', active);
      plasticBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    const editBtn = document.getElementById('scale-edit-tares-btn');
    const editorEl = document.getElementById('scale-tare-editor');
    const resetBtn = document.getElementById('scale-reset-tares-btn');
    const glassInput = document.getElementById('input-tare-glass');
    const plasticInput = document.getElementById('input-tare-plastic');
    if (editBtn) {
      editBtn.textContent = state.scaleEditOpen ? 'Done' : 'Edit tares';
      editBtn.setAttribute('aria-expanded', state.scaleEditOpen ? 'true' : 'false');
    }
    if (editorEl) editorEl.classList.toggle('hidden', !state.scaleEditOpen);
    if (glassInput && document.activeElement !== glassInput) {
      glassInput.value = formatNumberCompact(tares.glass);
    }
    if (plasticInput && document.activeElement !== plasticInput) {
      plasticInput.value = formatNumberCompact(tares.plastic);
    }
    const isCustomTares =
      Math.abs(tares.glass - DEFAULT_BOTTLE_TARES.glass) > 0.001 ||
      Math.abs(tares.plastic - DEFAULT_BOTTLE_TARES.plastic) > 0.001;
    if (resetBtn) resetBtn.classList.toggle('hidden', !isCustomTares);

    if (!scaleOn) return null;

    const calc = computeScaleLeftover();
    const readoutEl = document.getElementById('scale-calc-readout');
    if (scaleBar) scaleBar.classList.toggle('is-warn', calc.status === 'below-tare');
    if (readoutEl) {
      if (calc.status === 'need-both') {
        readoutEl.textContent = 'Enter scale weight (g) & tap Glass or Plastic';
      } else if (calc.status === 'need-tare') {
        readoutEl.innerHTML =
          `<strong>${formatNumberCompact(calc.weightG)} g</strong> on scale — tap Glass (${formatNumberCompact(tares.glass)}g) or Plastic (${formatNumberCompact(tares.plastic)}g)`;
      } else if (calc.status === 'need-weight') {
        readoutEl.textContent = `${calc.bottleLabel} tare: ${formatNumberCompact(calc.tareG)} g — enter scale weight above`;
      } else if (calc.status === 'below-tare') {
        readoutEl.textContent = `${formatNumberCompact(calc.weightG)} g is below ${calc.bottleLabel} tare (${formatNumberCompact(calc.tareG)} g) — check bottle`;
      } else if (calc.clampedEmpty) {
        readoutEl.innerHTML =
          `${formatNumberCompact(calc.weightG)} g − ${formatNumberCompact(calc.tareG)} g ${calc.bottleLabel.toLowerCase()} ≈ <strong>0 ${oz ? 'oz' : 'mL'} left</strong> (empty bottle)`;
      } else {
        readoutEl.innerHTML =
          `${formatNumberCompact(calc.weightG)} g − ${formatNumberCompact(calc.tareG)} g ${calc.bottleLabel.toLowerCase()} = <strong>${formatLogVolWithMl(calc.leftoverMl)} left</strong>`;
      }
    }
    return calc;
  }

  function setScaleMode(enabled) {
    const next = Boolean(enabled);
    const nfInput = document.getElementById('input-not-finished');
    if (next === state.scaleMode) return;

    if (next) {
      // If parent already typed a positive weight (e.g. 178) before tapping Scale (g), adopt it smoothly
      const raw = nfInput ? String(nfInput.value ?? '').trim() : '';
      const existing = parseNum(raw);
      state.scaleMode = true;
      state.scaleEditOpen = false;
      if (existing !== null && existing > 0) {
        state.scaleWeightG = existing;
      } else {
        state.scaleWeightG = null;
        if (nfInput) syncInputDisplay(nfInput, '');
      }
      renderScaleUI();
      renderFeedPreview();
      return;
    }

    // Exiting scale mode: if a valid leftover was calculated, carry it into normal leftover mode cleanly
    const calc = computeScaleLeftover();
    state.scaleMode = false;
    state.scaleBottle = null;
    state.scaleWeightG = null;
    state.scaleEditOpen = false;

    if (calc.status === 'ok' && calc.leftoverMl !== null) {
      state.notFinishedMl = calc.leftoverMl;
      syncInputDisplay(nfInput, formatInputValFromMl(calc.leftoverMl));
    } else {
      state.notFinishedMl = null;
      syncInputDisplay(nfInput, '');
    }

    renderUnitChrome();
    renderScaleUI();
    renderFeedPreview();
  }

  function renderUnitChrome() {
    const unit = state.volUnit;
    const oz = unit === 'oz';

    document.querySelectorAll('#log-vol-unit-toggle .seg-btn').forEach((btn) => {
      const active = btn.dataset.volUnit === unit;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const emesisUnitEl = document.getElementById('emesis-field-unit');
    if (emesisUnitEl) emesisUnitEl.textContent = oz ? '(oz)' : '(mL)';

    const emesisInput = document.getElementById('input-emesis');
    if (emesisInput) {
      emesisInput.setAttribute('aria-label', oz ? 'Custom emesis in oz' : 'Custom emesis in mL');
    }

    const bottleMinusBtn = document.getElementById('bottle-minus-btn');
    const bottlePlusBtn = document.getElementById('bottle-plus-btn');
    if (bottleMinusBtn) {
      bottleMinusBtn.textContent = oz ? '−0.5' : '−5';
      bottleMinusBtn.setAttribute('aria-label', oz ? 'Decrease bottle volume by 0.5 oz' : 'Decrease bottle volume by 5 mL');
    }
    if (bottlePlusBtn) {
      bottlePlusBtn.textContent = oz ? '+0.5' : '+5';
      bottlePlusBtn.setAttribute('aria-label', oz ? 'Increase bottle volume by 0.5 oz' : 'Increase bottle volume by 5 mL');
    }

    const bottlePresets = BOTTLE_PRESETS[unit];
    document.querySelectorAll('#bottle-ml-chips .log-chip').forEach((btn, idx) => {
      if (idx >= bottlePresets.length) return;
      const presetVal = bottlePresets[idx];
      btn.dataset.bottleMl = formatNumberCompact(unitValToMl(presetVal, unit));
      btn.textContent = formatNumberCompact(presetVal);
    });

    const topupPresets = TOPUP_PRESETS[unit];
    let topupIdx = 0;
    document.querySelectorAll('#topup-ml-chips .log-chip').forEach((btn) => {
      if (btn.id === 'topup-to-normal-btn') return;
      if (topupIdx >= topupPresets.length) return;
      const presetVal = topupPresets[topupIdx++];
      btn.dataset.topupMl = formatNumberCompact(unitValToMl(presetVal, unit));
      btn.textContent = presetVal === 0 ? '0 · Leftover only' : `+${formatNumberCompact(presetVal)}`;
    });

    const nfPresets = NF_PRESETS[unit];
    document.querySelectorAll('#nf-chips .log-chip').forEach((btn, idx) => {
      if (idx >= nfPresets.length) return;
      const presetVal = nfPresets[idx];
      btn.dataset.nf = formatNumberCompact(unitValToMl(presetVal, unit));
      btn.textContent = presetVal === 0 ? '0 · All Finished' : formatNumberCompact(presetVal);
    });

    const emesisPresets = EMESIS_PRESETS[unit];
    document.querySelectorAll('#emesis-chips .log-chip').forEach((btn, idx) => {
      if (idx >= emesisPresets.length) return;
      const presetVal = emesisPresets[idx];
      if (presetVal === '') {
        btn.dataset.emesis = '';
        btn.textContent = 'None';
      } else {
        btn.dataset.emesis = formatNumberCompact(unitValToMl(presetVal, unit));
        btn.textContent = formatNumberCompact(presetVal);
      }
    });

    // Keep Amount Not Finished / Scale Weight label & steppers synced cleanly
    renderScaleUI();
  }

  function renderEmesisChips() {
    const emesisInput = document.getElementById('input-emesis');
    const raw = String(emesisInput ? emesisInput.value ?? '' : '').trim();
    const emesisMl = raw === '' ? null : readInputMl(emesisInput, state.emesisMl);
    document.querySelectorAll('#emesis-chips .log-chip').forEach((btn) => {
      const v = btn.dataset.emesis;
      if (v === '') {
        btn.classList.toggle('active', raw === '' || emesisMl === 0);
      } else {
        btn.classList.toggle('active', raw !== '' && emesisMl !== null && Math.abs(emesisMl - Number(v)) < 0.01);
      }
    });
  }

  function setVolUnit(nextUnit) {
    const unit = nextUnit === 'oz' ? 'oz' : 'ml';
    const bottleInput = document.getElementById('input-bottle-ml');
    const nfInput = document.getElementById('input-not-finished');
    const emesisInput = document.getElementById('input-emesis');

    // Snapshot any un-synced typed values into canonical mL BEFORE switching units
    if (bottleInput) {
      const rawBottle = String(bottleInput.value ?? '').trim();
      if (isCarryOverActive()) {
        if (rawBottle === '') {
          state.addedBottleMl = 0;
        } else {
          const ml = readInputMl(bottleInput, state.addedBottleMl);
          if (ml !== null && ml >= 0) state.addedBottleMl = ml;
        }
        state.settings.bottleAmount = getEffectiveBottleAmount();
      } else {
        if (rawBottle === '') {
          state.settings.bottleAmount = null;
        } else {
          const ml = readInputMl(bottleInput, state.settings.bottleAmount);
          if (ml !== null && ml > 0) state.settings.bottleAmount = ml;
        }
      }
    }
    if (nfInput && !state.scaleMode) {
      const rawNf = String(nfInput.value ?? '').trim();
      state.notFinishedMl = rawNf === '' ? null : readInputMl(nfInput, state.notFinishedMl);
    }
    if (emesisInput) {
      const rawEmesis = String(emesisInput.value ?? '').trim();
      state.emesisMl = rawEmesis === '' ? null : readInputMl(emesisInput, state.emesisMl);
    }

    state.volUnit = unit;
    saveLogVolUnit(unit);

    // Immediately convert displayed input values on the fly (leaving scale weight in grams untouched)
    if (bottleInput) {
      if (isCarryOverActive()) {
        syncInputDisplay(bottleInput, state.addedBottleMl > 0 ? formatInputValFromMl(state.addedBottleMl, unit) : '');
      } else {
        const b = state.settings.bottleAmount;
        syncInputDisplay(bottleInput, b !== null && b !== undefined ? formatInputValFromMl(b, unit) : '');
      }
    }
    if (nfInput && !state.scaleMode) {
      syncInputDisplay(nfInput, state.notFinishedMl !== null ? formatInputValFromMl(state.notFinishedMl, unit) : '');
    }
    if (emesisInput) {
      syncInputDisplay(emesisInput, state.emesisMl !== null ? formatInputValFromMl(state.emesisMl, unit) : '');
    }

    renderUnitChrome();
    renderSettingsUI();
    renderEmesisChips();
    renderTodaySummary();
    renderRecentFeeds();
  }

  function computeMinDailyMl(asOfDate = new Date()) {
    let weightGrams = DEFAULT_WEIGHT_GRAMS;
    try {
      const saved = Number(localStorage.getItem(WEIGHT_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1000 && saved <= 20000) weightGrams = saved;
    } catch (_) {
      // ignore
    }
    const dobUtc = Date.UTC(SIENA_DOB.year, SIENA_DOB.month - 1, SIENA_DOB.day);
    const refUtc = Date.UTC(asOfDate.getFullYear(), asOfDate.getMonth(), asOfDate.getDate());
    const ageMonths = Math.max(0, (refUtc - dobUtc) / 86400000) / 30.4375;
    let mlPerKgMin = 140;
    if (ageMonths >= 12) mlPerKgMin = 90;
    else if (ageMonths >= 9) mlPerKgMin = 100;
    else if (ageMonths >= 6) mlPerKgMin = 110;
    else if (ageMonths >= 3) mlPerKgMin = 130;
    return Math.round((weightGrams / 1000) * mlPerKgMin);
  }

  function renderTodaySummary() {
    const el = document.getElementById('log-today-summary');
    if (!el) return;
    if (!state.todayStats) {
      el.textContent = 'Syncing today’s 7 AM cycle…';
      return;
    }
    const now = new Date();
    const cycle = getCurrentCycleWindow(now);
    const timeLeft = formatDurationHoursMins(cycle.remainingMs);
    const t = state.todayStats;
    const minMl = computeMinDailyMl(cycle.cycleDateInfo.dateObj);
    const digestedMl = Number(t.digestedMl) || 0;
    const remainingMl = Math.max(0, Math.ceil(minMl - digestedMl));
    const oz = isOzMode();
    const digLabel = oz ? formatLogVol(digestedMl, 'oz') : `${Math.round(digestedMl)} mL`;
    const remLabel = oz ? formatLogVol(remainingMl, 'oz') : `${remainingMl} mL`;

    let overnightFeeds = 2;
    try {
      const savedPlan = localStorage.getItem('po-overnight-plan');
      if (savedPlan === '0' || savedPlan === '1' || savedPlan === '2') {
        overnightFeeds = Number(savedPlan);
      }
    } catch (_) {
      // ignore
    }

    let dreamPart = '';
    if (overnightFeeds === 0) {
      const dreamMl = t.dreamDigestedMl || 0;
      const dreamOz = dreamMl / DREAM_FEED_ML_PER_OZ;
      const startDate = cycle.cycleStartObj;
      const windowStartMs = new Date(
        startDate.getFullYear(),
        startDate.getMonth(),
        startDate.getDate(),
        DREAM_FEED_START_HOUR,
        0,
        0,
        0
      ).getTime();
      dreamPart =
        now.getTime() < windowStartMs
          ? ''
          : dreamMl >= DREAM_FEED_TARGET_ML
            ? ` · 9A–12A: ${dreamOz.toFixed(1)} oz ✓`
            : ` · 9A–12A: ${dreamOz.toFixed(1)}/${DREAM_FEED_TARGET_OZ} oz`;
    }

    if (t.feeds === 0) {
      el.textContent = `Today: 0 ${oz ? 'oz' : 'mL'} · ${remLabel} to goal (${timeLeft} left)${dreamPart}`;
      return;
    }
    const goalPart = remainingMl <= 0
      ? `Daily min ✓ (${timeLeft} left)`
      : `${remLabel} to goal (${timeLeft} left)`;
    el.textContent = `Today: ${digLabel} · ${goalPart}${dreamPart}`;
  }

  function renderRecentFeeds() {
    const card = document.getElementById('recent-feeds-card');
    const list = document.getElementById('recent-feeds-list');
    const hint = document.getElementById('recent-feeds-hint');
    if (!card || !list) return;

    const items = state.recentFeeds || [];
    if (!items.length) {
      card.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    const anyEditLinks = items.some((f) => Boolean(f.editUrl));
    if (hint) {
      hint.textContent = anyEditLinks
        ? 'Tap Edit to update a previous entry'
        : 'Latest 5 feeds';
    }

    const oz = isOzMode();
    list.innerHTML = items
      .map((f) => {
        const when = `${f.isTodayCycle ? 'Today' : f.shortDate}${f.timeLabel ? ` · ${f.timeLabel}` : ''}`;
        const pct = f.effectiveBottleMl > 0 ? Math.round((f.amountPO / f.effectiveBottleMl) * 100) : null;
        const summary = f.isCarryOver
          ? `${formatLogVol(f.amountPO)} PO (${formatLogVol(f.carriedOverMl)} carried over)`
          : oz
            ? `${formatInputValFromMl(f.amountPO)}/${formatLogVol(f.bottleMl)}${pct !== null ? ` (${pct}% PO)` : ''}`
            : `${formatNumberCompact(f.amountPO)}/${formatNumberCompact(f.bottleMl)} mL${pct !== null ? ` (${pct}% PO)` : ''}`;
        const emesisTxt = f.emesisMl > 0 ? ` · ${formatLogVol(f.emesisMl)} emesis` : '';
        const editBtn = f.editUrl
          ? `<a class="log-recent-edit" href="${escapeHtml(f.editUrl)}" target="_blank" rel="noopener noreferrer">Edit ↗</a>`
          : '';
        return `
          <div class="log-recent-row">
            <div class="log-recent-info">
              <span class="log-recent-when">${escapeHtml(when)}</span>
              <span class="log-recent-vol">${escapeHtml(summary + emesisTxt)}</span>
            </div>
            ${editBtn}
          </div>
        `;
      })
      .join('');

    card.classList.remove('hidden');
  }

  function formatFortLabel(opt) {
    if (opt === 'None') return 'None (20 cal)';
    if (opt === '22cal') return '22 cal';
    if (opt === '24cal') return '24 cal';
    return '—';
  }

  function isSettingChanged(key) {
    return state.settings[key] !== state.sheetDefaults[key] && state.settings[key] !== '' && state.settings[key] !== null;
  }

  function hasPendingCarryOver() {
    const pending = state.sheetDefaults.pendingCarryOverMl;
    return Number.isFinite(pending) && pending > 0;
  }

  function isCarryOverActive() {
    return hasPendingCarryOver() && state.carryOverAttached;
  }

  function evaluatePendingCarryOverTiming(now = new Date()) {
    const originMs = state.sheetDefaults.pendingCarryOverOriginMs;
    if (!Number.isFinite(originMs)) {
      return { hasOrigin: false, isExpired: false, expiredByMs: 0, isBeforeOrigin: false, isStale: false, expiresAtMs: null, selectedStartMs: null, originMs: null };
    }
    const customTimeEl = document.getElementById('input-custom-time');
    const customDateEl = document.getElementById('input-custom-date');
    const resolved = resolveSubmissionTime({
      timeMode: state.timeMode,
      timerStartMs: state.timerStartMs,
      customTime: customTimeEl ? customTimeEl.value : '',
      customDate: customDateEl ? customDateEl.value : '',
      now,
    });
    const selectedStartMs = Number.isFinite(resolved.startDateMs) ? resolved.startDateMs : now.getTime();
    const expiresAtMs = originMs + CARRYOVER_WINDOW_MS;
    const isExpired = selectedStartMs > expiresAtMs;
    const expiredByMs = isExpired ? selectedStartMs - expiresAtMs : 0;
    const isBeforeOrigin = selectedStartMs < originMs - 5 * 60 * 1000;
    const isStale = isExpired && now.getTime() - expiresAtMs > CARRYOVER_STALE_MS;
    return { hasOrigin: true, originMs, expiresAtMs, selectedStartMs, isExpired, expiredByMs, isBeforeOrigin, isStale };
  }

  function renderCarryOverOfferAndGuard(now = new Date()) {
    const hasPending = hasPendingCarryOver();
    const carryActive = isCarryOverActive();
    const carryMl = hasPending ? state.sheetDefaults.pendingCarryOverMl : 0;
    const approxPrefix = state.sheetDefaults.pendingCarryOverOriginApprox ? '~' : '';
    const timing = hasPending ? evaluatePendingCarryOverTiming(now) : null;

    const restoreBar = document.getElementById('carryover-restore-bar');
    const restoreText = document.getElementById('carryover-restore-text');
    const restoreBtn = document.getElementById('restore-carryover-btn');
    const chipRow = document.getElementById('carryover-chip-row');
    const warnBox = document.getElementById('carryover-expired-warn');
    const warnText = document.getElementById('carryover-expired-warn-text');
    const confirmBtn = document.getElementById('carryover-expired-confirm-btn');

    // Offer (when NOT attached): offer valid leftovers for opt-in, NEVER offer expired/earlier leftovers
    if (restoreBar) {
      if (!hasPending || carryActive) {
        restoreBar.classList.add('hidden');
        restoreBar.classList.remove('is-expired');
      } else if (timing && timing.hasOrigin && timing.isExpired) {
        if (timing.isStale) {
          restoreBar.classList.add('hidden');
          restoreBar.classList.remove('is-expired');
        } else {
          const expClock = `${approxPrefix}${formatClock12h(new Date(timing.expiresAtMs))}`;
          restoreBar.classList.remove('hidden');
          restoreBar.classList.add('is-expired');
          if (restoreText) {
            restoreText.textContent = `${formatLogVol(carryMl)} leftover expired at ${expClock} for this start time`;
          }
          if (restoreBtn) restoreBtn.classList.add('hidden');
        }
      } else if (timing && timing.hasOrigin && timing.isBeforeOrigin) {
        restoreBar.classList.remove('hidden');
        restoreBar.classList.add('is-expired');
        if (restoreText) {
          restoreText.textContent = 'Leftover is from a later feed — using fresh bottle';
        }
        if (restoreBtn) restoreBtn.classList.add('hidden');
      } else {
        restoreBar.classList.remove('hidden');
        restoreBar.classList.remove('is-expired');
        if (restoreText) {
          restoreText.textContent =
            timing && timing.hasOrigin
              ? `${formatLogVol(carryMl)} leftover available (good until ${approxPrefix}${formatClock12h(new Date(timing.expiresAtMs))})`
              : `${formatLogVol(carryMl)} leftover available from last feed`;
        }
        if (restoreBtn) {
          restoreBtn.classList.remove('hidden');
          restoreBtn.textContent = `+ Use ${formatLogVol(carryMl)} carryover`;
        }
      }
    }

    // Expiration / ordering guard (when ALREADY attached)
    const showWarn = Boolean(carryActive && timing && timing.hasOrigin && (timing.isExpired || timing.isBeforeOrigin));
    if (chipRow) chipRow.classList.toggle('is-expired-warn', showWarn);
    if (warnBox) {
      warnBox.classList.toggle('hidden', !showWarn);
      if (showWarn && warnText) {
        if (timing.isExpired) {
          const expClock = `${approxPrefix}${formatClock12h(new Date(timing.expiresAtMs))}`;
          warnText.textContent = `Expired at ${expClock} (${formatElapsed(timing.expiredByMs)} past 2h limit for selected time) — are you sure you used it?`;
        } else {
          const originLabel = state.sheetDefaults.pendingCarryOverTimeLabel || `${approxPrefix}${formatClock12h(new Date(timing.originMs))}`;
          warnText.textContent = `Selected time is before the ${originLabel} carryover — are you sure you used it?`;
        }
      }
      if (confirmBtn) {
        confirmBtn.classList.toggle('is-confirmed', state.carryOverExpiredConfirmed);
        confirmBtn.textContent = state.carryOverExpiredConfirmed ? 'Confirmed · Using anyway ✓' : 'Yes, I used it';
      }
    }
  }

  function getEffectiveBottleAmount() {
    if (isCarryOverActive()) {
      const base = state.sheetDefaults.pendingCarryOverMl;
      const added = Math.max(0, state.addedBottleMl || 0);
      return Math.round((base + added) * 100) / 100;
    }
    return state.settings.bottleAmount;
  }

  function renderSettingsUI() {
    const s = state.settings;
    const oz = isOzMode();
    const hasPending = hasPendingCarryOver();
    const carryActive = isCarryOverActive();
    const carryMl = hasPending ? state.sheetDefaults.pendingCarryOverMl : 0;
    const addedMl = carryActive ? Math.max(0, state.addedBottleMl || 0) : 0;
    const totalBottle = getEffectiveBottleAmount();
    if (carryActive) {
      s.bottleAmount = totalBottle;
    }
    const normalBottle = state.sheetDefaults.bottleAmount;

    const bottleTitleEl = document.getElementById('bottle-field-title');
    if (bottleTitleEl) {
      bottleTitleEl.textContent = carryActive ? 'Fresh Milk Added' : 'Amount in Bottle';
    }

    const bottleUnitEl = document.getElementById('bottle-field-unit');
    if (bottleUnitEl) {
      bottleUnitEl.textContent = oz
        ? carryActive ? '(carryover + fresh oz)' : '(oz)'
        : carryActive ? '(carryover + fresh mL)' : '(mL)';
    }

    const chipRow = document.getElementById('carryover-chip-row');
    const chipText = document.getElementById('carryover-chip-text');
    const totalPill = document.getElementById('carryover-total-pill');
    const inputHint = document.getElementById('carryover-input-hint');
    const inputPrefix = document.getElementById('bottle-input-prefix');
    if (chipRow) chipRow.classList.toggle('hidden', !carryActive);
    if (inputHint) inputHint.classList.toggle('hidden', !carryActive);
    if (inputPrefix) inputPrefix.classList.toggle('hidden', !carryActive);
    if (carryActive) {
      if (chipText) {
        chipText.textContent = `↳ ${formatLogVol(carryMl)} carried over`;
      }
      if (totalPill) {
        if (addedMl > 0) {
          totalPill.textContent = oz
            ? `${formatInputValFromMl(carryMl)} + ${formatInputValFromMl(addedMl)} = ${formatLogVolWithMl(totalBottle)}`
            : `${formatNumberCompact(carryMl)} + ${formatNumberCompact(addedMl)} = ${formatNumberCompact(totalBottle)} mL`;
        } else {
          totalPill.textContent = `Total: ${formatLogVolWithMl(totalBottle)}`;
        }
        totalPill.classList.toggle('has-topup', addedMl > 0);
      }
    }

    const bottleInput = document.getElementById('input-bottle-ml');
    if (bottleInput) {
      bottleInput.min = carryActive ? '0' : oz ? '0.1' : '1';
      bottleInput.placeholder = carryActive
        ? '0'
        : normalBottle
          ? formatInputValFromMl(normalBottle)
          : oz ? '3' : '95';
      bottleInput.classList.toggle('has-prefix', carryActive);
      if (document.activeElement !== bottleInput) {
        if (carryActive) {
          syncInputDisplay(bottleInput, addedMl > 0 ? formatInputValFromMl(addedMl) : '');
        } else {
          syncInputDisplay(
            bottleInput,
            s.bottleAmount !== null && s.bottleAmount !== undefined ? formatInputValFromMl(s.bottleAmount) : ''
          );
        }
      }
    }

    const bottlePill = document.getElementById('bottle-size-pill');
    if (bottlePill) {
      if (carryActive && addedMl > 0) {
        bottlePill.textContent = `of ${formatLogVolWithMl(totalBottle)} total`;
      } else if (totalBottle) {
        bottlePill.textContent = `of ${formatLogVolWithMl(totalBottle)} bottle`;
      } else {
        bottlePill.textContent = 'bottle size —';
      }
    }

    const normalChipsEl = document.getElementById('bottle-ml-chips');
    const topupChipsEl = document.getElementById('topup-ml-chips');
    if (normalChipsEl) normalChipsEl.classList.toggle('hidden', carryActive);
    if (topupChipsEl) topupChipsEl.classList.toggle('hidden', !carryActive);

    if (!carryActive) {
      document.querySelectorAll('#bottle-ml-chips .log-chip').forEach((btn) => {
        const val = Number(btn.dataset.bottleMl);
        btn.classList.toggle('active', s.bottleAmount !== null && Math.abs(s.bottleAmount - val) < 0.01);
      });
    } else {
      const diffToNormal =
        normalBottle && normalBottle > carryMl
          ? Math.round((normalBottle - carryMl) * 10) / 10
          : 0;
      const topToNormalBtn = document.getElementById('topup-to-normal-btn');
      if (topToNormalBtn) {
        const showTopNormal = diffToNormal > 0;
        topToNormalBtn.classList.toggle('hidden', !showTopNormal);
        if (showTopNormal) {
          topToNormalBtn.dataset.topupMl = formatNumberCompact(diffToNormal);
          topToNormalBtn.textContent = oz
            ? `Top to ${formatLogVol(normalBottle)} (+${formatInputValFromMl(diffToNormal)})`
            : `Top to ${formatNumberCompact(normalBottle)} (+${formatNumberCompact(diffToNormal)})`;
          topToNormalBtn.classList.toggle('active', Math.abs(addedMl - diffToNormal) < 0.01);
        } else {
          topToNormalBtn.classList.remove('active');
        }
      }
      document.querySelectorAll('#topup-ml-chips .log-chip').forEach((btn) => {
        if (btn.id === 'topup-to-normal-btn') return;
        const val = Number(btn.dataset.topupMl);
        const dupOfNormal = val > 0 && diffToNormal > 0 && Math.abs(val - diffToNormal) < 0.01;
        btn.classList.toggle('hidden', dupOfNormal);
        btn.classList.toggle('active', !dupOfNormal && Math.abs(addedMl - val) < 0.01);
      });
    }

    renderCarryOverOfferAndGuard();

    document.querySelectorAll('.log-seg-btn[data-setting]').forEach((btn) => {
      const key = btn.dataset.setting;
      const val = btn.dataset.value;
      const active = s[key] === val;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const bottleChanged = !carryActive && isSettingChanged('bottleAmount');
    const bottleTagEl = document.getElementById('tag-bottle-ml');
    if (bottleTagEl) {
      if (carryActive) {
        bottleTagEl.textContent = addedMl > 0
          ? `Carry over +${formatInputValFromMl(addedMl)}${oz ? ' oz' : ''}`
          : 'Carry over';
        bottleTagEl.classList.add('is-changed');
      } else {
        bottleTagEl.textContent = bottleChanged ? 'Changed · default' : 'Default';
        bottleTagEl.classList.toggle('is-changed', bottleChanged);
      }
    }

    const drawerChangedKeys = [];
    const drawerTagMap = {
      leftoverAction: 'tag-leftovers',
      fortification: 'tag-fortification',
      bottleType: 'tag-bottle-type',
      nipple: 'tag-nipple',
    };
    for (const [key, tagId] of Object.entries(drawerTagMap)) {
      const changed = isSettingChanged(key);
      if (changed) drawerChangedKeys.push(key);
      const tagEl = document.getElementById(tagId);
      if (tagEl) tagEl.classList.toggle('hidden', !changed);
    }

    const changedBadge = document.getElementById('settings-changed-badge');
    if (changedBadge) {
      changedBadge.classList.toggle('hidden', drawerChangedKeys.length === 0);
      changedBadge.textContent = drawerChangedKeys.length === 1 ? '1 changed' : `${drawerChangedKeys.length} changed`;
    }

    const resetBtn = document.getElementById('reset-settings-btn');
    if (resetBtn) {
      resetBtn.classList.toggle('hidden', drawerChangedKeys.length === 0);
    }

    const summaryEl = document.getElementById('settings-summary-text');
    if (summaryEl) {
      const parts = [];
      if (s.leftoverAction) parts.push(s.leftoverAction);
      if (s.fortification) parts.push(formatFortLabel(s.fortification));
      if (s.bottleType) parts.push(s.bottleType);
      if (s.nipple) parts.push(`${s.nipple} nipple`);
      summaryEl.textContent = parts.length ? parts.join(' · ') : 'Tap Edit to configure defaults';
    }

    renderFeedPreview();
  }

  function renderFeedPreview() {
    const previewEl = document.getElementById('log-feed-preview');
    const nfInput = document.getElementById('input-not-finished');
    const emesisInput = document.getElementById('input-emesis');
    const inlineRow = document.getElementById('leftover-inline-row');
    const inlineHint = document.getElementById('leftover-inline-hint');
    if (!previewEl || !nfInput) return;

    const oz = isOzMode();
    const bottle = state.settings.bottleAmount;
    const rawNf = String(nfInput.value ?? '').trim();

    let scaleCalc = null;
    let nf = null;
    if (state.scaleMode) {
      scaleCalc = renderScaleUI();
      nf = scaleCalc && scaleCalc.status === 'ok' ? scaleCalc.leftoverMl : null;
    } else {
      nf = rawNf === '' ? null : readInputMl(nfInput, state.notFinishedMl);
      // Sync NF quick chips (comparing canonical mL)
      document.querySelectorAll('#nf-chips .log-chip').forEach((btn) => {
        const v = Number(btn.dataset.nf);
        btn.classList.toggle('active', rawNf !== '' && nf !== null && Math.abs(v - nf) < 0.01);
      });
    }

    const hasValidLeftover = nf !== null && nf > 0 && (!bottle || nf <= bottle);
    if (!hasValidLeftover && nf === 0) {
      state.feedLeftoverAction = null;
    }

    const activeLeftover = state.feedLeftoverAction || state.settings.leftoverAction || 'Discarded';
    if (inlineRow) {
      inlineRow.classList.toggle('hidden', !hasValidLeftover);
      if (hasValidLeftover) {
        document.querySelectorAll('#inline-leftover-seg .log-seg-btn').forEach((btn) => {
          const isActive = btn.dataset.feedLeftover === activeLeftover;
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
        if (inlineHint) {
          if (activeLeftover === 'Carry Over') {
            inlineHint.textContent = `Next feed starts with ${formatLogVol(nf)} carryover · won't count against Siena`;
          } else if (activeLeftover === 'Tubed') {
            inlineHint.textContent = `${formatLogVol(nf)} tubed counts toward digested intake`;
          } else {
            inlineHint.textContent = `Tap Carry Over if saving this ${formatLogVol(nf)} for later`;
          }
        }
      }
    }

    if (state.scaleMode && scaleCalc && scaleCalc.status !== 'ok') {
      if (scaleCalc.status === 'below-tare') {
        previewEl.className = 'log-preview is-warn';
        previewEl.textContent = `Scale weight (${formatNumberCompact(scaleCalc.weightG)} g) is below ${scaleCalc.bottleLabel} tare (${formatNumberCompact(scaleCalc.tareG)} g)`;
      } else if (scaleCalc.status === 'need-tare') {
        previewEl.className = 'log-preview';
        previewEl.innerHTML =
          `Tap <strong>Glass (${formatNumberCompact(state.bottleTares.glass)}g)</strong> or <strong>Plastic (${formatNumberCompact(state.bottleTares.plastic)}g)</strong> above to calculate leftover`;
      } else {
        previewEl.className = 'log-preview';
        previewEl.textContent = 'Enter bottle weight on scale (g) above';
      }
      return;
    }

    if (rawNf === '' || nf === null) {
      previewEl.className = 'log-preview';
      previewEl.innerHTML = `Tap <strong>0 · All Finished</strong> or enter ${oz ? 'oz' : 'mL'} left in bottle`;
      return;
    }

    if (nf < 0) {
      previewEl.className = 'log-preview is-warn';
      previewEl.textContent = 'Leftover amount must be 0 or greater';
      return;
    }

    if (!bottle || bottle <= 0) {
      previewEl.className = 'log-preview';
      previewEl.textContent = `${formatLogVolWithMl(nf)} not finished`;
      return;
    }

    if (nf > bottle) {
      previewEl.className = 'log-preview is-warn';
      previewEl.textContent = `Exceeds ${formatLogVol(bottle)} bottle — check leftover or update Amount in Bottle above`;
      return;
    }

    const rawEmesis = String(emesisInput ? emesisInput.value ?? '' : '').trim();
    const emesis = rawEmesis === '' ? 0 : Math.max(0, readInputMl(emesisInput, state.emesisMl) || 0);
    const po = Math.max(0, Math.round((bottle - nf) * 100) / 100);
    const isCarryOver = nf > 0 && activeLeftover === 'Carry Over';
    const isDiscarded = nf > 0 && activeLeftover === 'Discarded';
    const effectiveBottle = isCarryOver ? Math.max(0, Math.round((bottle - nf) * 100) / 100) : bottle;
    const discarded = isDiscarded ? nf : 0;
    const digested = Math.max(0, Math.round((effectiveBottle - discarded - emesis) * 100) / 100);
    const kcalPerOz = kcalPerOzFromFortOption(state.settings.fortification || 'None');
    const kcal = Math.round(digested * (kcalPerOz / ML_PER_OZ));
    const emesisNote = emesis > 0 ? ` • −${formatLogVol(emesis)} emesis` : '';

    if (isCarryOver) {
      const tone = emesis >= 15 ? 'is-warn' : po > 0 && emesis === 0 ? 'is-good' : 'is-active';
      previewEl.className = `log-preview ${tone}`;
      previewEl.innerHTML =
        `<strong>${formatLogVol(po)} PO • ${formatLogVol(nf)} carried over</strong>` +
        ` • ${formatLogVolWithMl(digested)} digested (~${kcal} kcal)${emesisNote}`;
      return;
    }

    const pctPo = Math.round((po / bottle) * 100);
    const tone = pctPo >= 85 && emesis === 0 ? 'is-good' : pctPo < 60 || emesis >= 15 ? 'is-warn' : 'is-active';
    previewEl.className = `log-preview ${tone}`;
    const poHeadline = oz
      ? `${formatInputValFromMl(po)} / ${formatLogVol(bottle)} PO (${pctPo}%)`
      : `${formatNumberCompact(po)} / ${formatNumberCompact(bottle)} mL PO (${pctPo}%)`;
    previewEl.innerHTML =
      `<strong>${poHeadline}</strong>` +
      ` • ${formatLogVolWithMl(digested)} digested (~${kcal} kcal)${emesisNote}`;
  }

  function renderTimerAndTimeUI() {
    const bar = document.getElementById('log-timer-bar');
    const title = document.getElementById('log-timer-title');
    const sub = document.getElementById('log-timer-sub');
    const startBtn = document.getElementById('log-timer-start-btn');
    const clearBtn = document.getElementById('log-timer-clear-btn');
    const preview = document.getElementById('time-started-preview');
    const customPanel = document.getElementById('custom-time-panel');
    const customTimeEl = document.getElementById('input-custom-time');
    const customDateEl = document.getElementById('input-custom-date');

    const now = new Date();
    const hasTimer = Number.isFinite(state.timerStartMs);

    if (bar && title && sub && startBtn && clearBtn) {
      bar.classList.toggle('is-running', hasTimer);
      if (hasTimer) {
        const startObj = new Date(state.timerStartMs);
        title.textContent = `Feed started ${formatClock12h(startObj)}`;
        sub.textContent = `${formatElapsed(now.getTime() - state.timerStartMs)} elapsed — start time locked in`;
        startBtn.textContent = state.timeMode === 'timer' ? 'Using timer ✓' : 'Use timer';
        startBtn.classList.toggle('is-active', state.timeMode === 'timer');
        clearBtn.classList.remove('hidden');
      } else {
        title.textContent = 'Starting a feed?';
        sub.textContent = 'Optional — tap when you pick up the bottle';
        startBtn.textContent = 'Start timer';
        startBtn.classList.remove('is-active');
        clearBtn.classList.add('hidden');
      }
    }

    document.querySelectorAll('#time-chips .log-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.timeMode === state.timeMode);
    });

    const sliderWrap = document.getElementById('time-slider-wrap');
    const timeSlider = document.getElementById('input-time-slider');
    if (sliderWrap) {
      sliderWrap.classList.toggle('hidden', state.timeMode === 'custom');
    }
    if (timeSlider && document.activeElement !== timeSlider) {
      let sliderVal = INFERRED_START_OFFSET_MIN;
      if (state.timeMode === 'auto45') {
        sliderVal = INFERRED_START_OFFSET_MIN;
      } else if (state.timeMode === 'timer' && hasTimer) {
        const elapsedMins = Math.round((now.getTime() - state.timerStartMs) / 60000 / 5) * 5;
        sliderVal = Math.max(5, Math.min(120, elapsedMins || 5));
      } else {
        const parsedOffset = Number(state.timeMode);
        if (Number.isFinite(parsedOffset) && parsedOffset > 0) {
          sliderVal = Math.max(5, Math.min(120, parsedOffset));
        }
      }
      timeSlider.value = String(sliderVal);
    }

    if (customPanel) {
      customPanel.classList.toggle('hidden', state.timeMode !== 'custom');
    }

    const resolved = resolveSubmissionTime({
      timeMode: state.timeMode,
      timerStartMs: state.timerStartMs,
      customTime: customTimeEl ? customTimeEl.value : '',
      customDate: customDateEl ? customDateEl.value : '',
      now,
    });
    if (preview) {
      preview.textContent = resolved.previewLabel;
    }
    renderCarryOverOfferAndGuard(now);
  }

  function showBanner(type, title, detail, editUrl = '') {
    const ok = document.getElementById('log-success-banner');
    const err = document.getElementById('log-error-banner');
    const editLink = document.getElementById('log-success-edit-link');
    if (type === 'success') {
      if (err) err.classList.add('hidden');
      if (ok) {
        document.getElementById('log-success-title').textContent = title;
        document.getElementById('log-success-detail').textContent = detail;
        if (editLink) {
          const safeUrl = sanitizeEditUrl(editUrl);
          if (safeUrl) {
            editLink.href = safeUrl;
            editLink.classList.remove('hidden');
          } else {
            editLink.href = '#';
            editLink.classList.add('hidden');
          }
        }
        ok.classList.remove('hidden');
      }
    } else if (type === 'error') {
      if (ok) ok.classList.add('hidden');
      if (err) {
        document.getElementById('log-error-title').textContent = title;
        document.getElementById('log-error-detail').textContent = detail;
        err.classList.remove('hidden');
      }
      if (typeof window !== 'undefined' && window.scrollTo) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else {
      if (ok) ok.classList.add('hidden');
      if (err) err.classList.add('hidden');
      if (editLink) editLink.classList.add('hidden');
    }
  }

  function applySheetResult(res) {
    const prevPending = state.sheetDefaults.pendingCarryOverMl || 0;
    state.sheetRowCount = res.rowCount;
    state.todayStats = res.today;
    state.recentFeeds = Array.isArray(res.recentFeeds) ? res.recentFeeds : [];
    state.sheetDefaults = { ...state.sheetDefaults, ...res.defaults };
    state.synced = true;

    // Populate any setting the user hasn't manually modified yet
    for (const key of ['leftoverAction', 'fortification', 'bottleType', 'nipple']) {
      if (!state.dirtySettings.has(key) && state.sheetDefaults[key] !== null && state.sheetDefaults[key] !== '') {
        state.settings[key] = state.sheetDefaults[key];
      }
    }
    const nextPending = state.sheetDefaults.pendingCarryOverMl || 0;
    if (!state.dirtySettings.has('bottleAmount')) {
      state.carryOverAttached = false;
      state.carryOverExpiredConfirmed = false;
      state.addedBottleMl = 0;
      if (state.sheetDefaults.bottleAmount !== null && state.sheetDefaults.bottleAmount !== '') {
        state.settings.bottleAmount = state.sheetDefaults.bottleAmount;
      }
    } else if (isCarryOverActive()) {
      state.settings.bottleAmount = getEffectiveBottleAmount();
    } else if (prevPending > 0 && nextPending === 0 && state.carryOverAttached) {
      // Stale cached carry-over was already consumed on another device; reset to live normal bottle
      state.carryOverAttached = false;
      state.carryOverExpiredConfirmed = false;
      state.addedBottleMl = 0;
      state.dirtySettings.delete('bottleAmount');
      if (state.sheetDefaults.bottleAmount !== null && state.sheetDefaults.bottleAmount !== '') {
        state.settings.bottleAmount = state.sheetDefaults.bottleAmount;
      }
    }

    saveCachedDefaults(state.sheetDefaults);
    renderSettingsUI();
    renderTodaySummary();
    renderRecentFeeds();
    setSyncStatus('live', 'Live');
  }

  async function syncFromSheet(bustCache = false) {
    setSyncStatus('loading', 'Syncing…');
    try {
      const rows = await fetchSheetRows(bustCache);
      const res = extractLatestDefaults(rows, new Date());
      applySheetResult(res);
      return res;
    } catch (_) {
      setSyncStatus('error', 'Offline');
      if (!state.todayStats) {
        const el = document.getElementById('log-today-summary');
        if (el) el.textContent = 'Using cached defaults (offline)';
      }
      return null;
    }
  }

  function updateExtrasSummary() {
    const summaryEl = document.getElementById('extras-summary');
    const noteEl = document.getElementById('input-note');
    if (!summaryEl) return;
    const parts = [];
    if (state.selectedAdditions.size > 0) {
      parts.push(Array.from(state.selectedAdditions).join(', '));
    }
    if (noteEl && String(noteEl.value || '').trim()) {
      parts.push('Note');
    }
    summaryEl.textContent = parts.length ? parts.join(' · ') : 'Optional';
    summaryEl.classList.toggle('has-value', parts.length > 0);
  }

  function resetEventFields() {
    const nfInput = document.getElementById('input-not-finished');
    const emesisInput = document.getElementById('input-emesis');
    const noteInput = document.getElementById('input-note');
    const extrasBody = document.getElementById('extras-body');
    const extrasToggle = document.getElementById('extras-toggle-btn');
    const extrasChevron = document.getElementById('extras-chevron');
    state.notFinishedMl = null;
    state.emesisMl = null;
    state.scaleMode = false;
    state.scaleBottle = null;
    state.scaleWeightG = null;
    state.scaleEditOpen = false;
    syncInputDisplay(nfInput, '');
    syncInputDisplay(emesisInput, '');
    if (noteInput) noteInput.value = '';

    renderUnitChrome();
    renderEmesisChips();

    state.selectedAdditions.clear();
    document.querySelectorAll('#additions-chips .log-chip').forEach((btn) => {
      btn.classList.remove('active');
      btn.setAttribute('aria-pressed', 'false');
    });
    if (extrasBody) extrasBody.classList.add('hidden');
    if (extrasToggle) extrasToggle.setAttribute('aria-expanded', 'false');
    if (extrasChevron) extrasChevron.textContent = '▾';
    updateExtrasSummary();

    // Clear per-feed leftover override, carry-over edits, active timer & reset time mode to default auto-45m
    state.feedLeftoverAction = null;
    state.carryOverAttached = false;
    state.carryOverExpiredConfirmed = false;
    state.addedBottleMl = 0;
    state.timerStartMs = null;
    saveTimer(null);
    state.timeMode = 'auto45';
    state.dirtySettings.clear();

    renderTimerAndTimeUI();
    renderFeedPreview();
  }

  async function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (state.submitting) return;
    showBanner('none');

    const nfInput = document.getElementById('input-not-finished');
    const emesisInput = document.getElementById('input-emesis');
    const noteInput = document.getElementById('input-note');
    const customTimeEl = document.getElementById('input-custom-time');
    const customDateEl = document.getElementById('input-custom-date');
    const submitBtn = document.getElementById('log-submit-btn');
    const submitLabel = document.getElementById('log-submit-label');

    // Always submit canonical mL to Google Forms, whether entered in mL, volumetric oz, or scale weight (g)
    let notFinishedForPayload = '';
    if (state.scaleMode) {
      const calc = computeScaleLeftover();
      if (calc.status === 'need-tare') {
        showBanner('error', 'Select bottle type', 'Tap Glass or Plastic to subtract the empty bottle weight.');
        return;
      }
      if (calc.status === 'below-tare') {
        showBanner(
          'error',
          'Check scale weight',
          `Scale weight (${formatNumberCompact(calc.weightG)} g) is below ${calc.bottleLabel} bottle tare (${formatNumberCompact(calc.tareG)} g).`
        );
        return;
      }
      if (calc.status !== 'ok') {
        showBanner('error', 'Check entry', 'Enter the bottle weight in grams (g) on the scale.');
        if (nfInput) nfInput.focus();
        return;
      }
      notFinishedForPayload = calc.leftoverMl;
    } else {
      const rawNf = nfInput ? String(nfInput.value ?? '').trim() : '';
      const nfMl = rawNf === '' ? '' : readInputMl(nfInput, state.notFinishedMl);
      notFinishedForPayload = rawNf === '' ? '' : nfMl !== null ? nfMl : rawNf;
    }

    const rawEmesis = emesisInput ? String(emesisInput.value ?? '').trim() : '';
    const emesisMl = rawEmesis === '' ? '' : readInputMl(emesisInput, state.emesisMl);
    const emesisForPayload = rawEmesis === '' ? '' : emesisMl !== null ? emesisMl : rawEmesis;

    const carryActive = isCarryOverActive();
    const submitNow = new Date();
    if (carryActive) {
      const timing = evaluatePendingCarryOverTiming(submitNow);
      if (timing.hasOrigin && (timing.isExpired || timing.isBeforeOrigin) && !state.carryOverExpiredConfirmed) {
        renderCarryOverOfferAndGuard(submitNow);
        const detail = timing.isExpired
          ? `That carryover expired ${formatElapsed(timing.expiredByMs)} before your selected start time. Tap "Yes, I used it" to confirm or switch to a fresh bottle.`
          : 'Your selected start time is before that carryover was logged. Tap "Yes, I used it" to confirm or switch to a fresh bottle.';
        showBanner('error', 'Are you sure you used this carryover?', detail);
        return;
      }
    }
    const built = buildFormPayload(
      {
        notFinished: notFinishedForPayload,
        emesis: emesisForPayload,
        note: noteInput ? noteInput.value : '',
        additions: Array.from(state.selectedAdditions),
        timeMode: state.timeMode,
        timerStartMs: state.timerStartMs,
        customTime: customTimeEl ? customTimeEl.value : '',
        customDate: customDateEl ? customDateEl.value : '',
        feedLeftoverAction: state.feedLeftoverAction,
        carryOverBaseMl: carryActive ? state.sheetDefaults.pendingCarryOverMl : null,
        addedBottleMl: carryActive ? state.addedBottleMl : 0,
        sheetDefaults: state.sheetDefaults,
        settings: state.settings,
      },
      submitNow
    );

    if (built.error) {
      showBanner('error', 'Check entry', built.error);
      if (nfInput && String(nfInput.value || '').trim() === '') {
        nfInput.focus();
      }
      return;
    }

    state.submitting = true;
    const prevRowCount = state.sheetRowCount;
    if (submitBtn) submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = 'Saving feed…';

    try {
      await fetch(FORM_ACTION, {
        method: 'POST',
        mode: 'no-cors',
        body: built.params,
      });

      // Optimistically compute next defaults (handling Carry Over prefill, top-ups & normal-bottle snap-back)
      const submittedBottle = built.meta.bottleAmount;
      const usedCarriedBottle = built.meta.usedCarryOver;
      const nextNormalBottle = usedCarriedBottle
        ? (state.sheetDefaults.bottleAmount || submittedBottle)
        : submittedBottle;
      const nextPendingCarryOver = built.meta.isCarryOver && built.meta.carriedOverMl > 0
        ? built.meta.carriedOverMl
        : null;

      const updatedDefaults = {
        ...state.sheetDefaults,
        bottleAmount: nextNormalBottle,
        leftoverAction: state.settings.leftoverAction || state.sheetDefaults.leftoverAction,
        fortification: state.settings.fortification || state.sheetDefaults.fortification,
        bottleType: state.settings.bottleType || state.sheetDefaults.bottleType,
        nipple: state.settings.nipple || state.sheetDefaults.nipple,
        pendingCarryOverMl: nextPendingCarryOver,
        pendingCarryOverOriginMs: nextPendingCarryOver
          ? (built.meta.usedCarryOver && Number.isFinite(state.sheetDefaults.pendingCarryOverOriginMs)
              ? state.sheetDefaults.pendingCarryOverOriginMs
              : resolveSubmissionTime({
                  timeMode: state.timeMode,
                  timerStartMs: state.timerStartMs,
                  customTime: customTimeEl ? customTimeEl.value : '',
                  customDate: customDateEl ? customDateEl.value : '',
                  now: submitNow,
                }).startDateMs)
          : null,
        pendingCarryOverOriginApprox: nextPendingCarryOver
          ? (built.meta.usedCarryOver ? Boolean(state.sheetDefaults.pendingCarryOverOriginApprox) : state.timeMode === 'auto45')
          : false,
        pendingCarryOverTimeLabel: nextPendingCarryOver
          ? (built.meta.usedCarryOver ? state.sheetDefaults.pendingCarryOverTimeLabel : (built.meta.timeStartedStr || ''))
          : '',
        sheetLastBottleAmount: submittedBottle,
        sheetLastLeftoverAction: built.meta.effectiveLeftoverAction || state.sheetDefaults.sheetLastLeftoverAction,
      };
      saveCachedDefaults(updatedDefaults);

      // Re-fetch live sheet to confirm the new row landed (and pick up Apps Script Edit URL)
      if (submitLabel) submitLabel.textContent = 'Confirming in sheet…';
      let confirmed = false;
      await waitMs(1400);
      let refreshed = await syncFromSheet(true);
      if (refreshed && prevRowCount > 0 && refreshed.rowCount > prevRowCount) {
        confirmed = true;
      } else {
        await waitMs(2200);
        refreshed = await syncFromSheet(true);
        if (refreshed && prevRowCount > 0 && refreshed.rowCount > prevRowCount) {
          confirmed = true;
        }
      }

      const b = built.meta.bottleAmount;
      const po = b ? Math.max(0, Math.round((b - built.meta.notFinished) * 100) / 100) : null;
      const pct = b ? Math.round((po / b) * 100) : null;
      const oz = isOzMode();
      const headline = built.meta.isCarryOver
        ? `Feed logged — ${formatLogVol(po)} PO (${formatLogVol(built.meta.carriedOverMl)} carried over)`
        : b
          ? oz
            ? `Feed logged — ${formatInputValFromMl(po)} / ${formatLogVol(b)} (${pct}% PO)`
            : `Feed logged — ${formatNumberCompact(po)} / ${formatNumberCompact(b)} mL (${pct}% PO)`
          : 'Feed logged!';
      const topupSuffix = built.meta.usedCarryOver && built.meta.addedFreshMl > 0
        ? ` • ${formatLogVol(built.meta.carryOverBaseMl)} carryover + ${formatLogVol(built.meta.addedFreshMl)} fresh`
        : '';
      const carrySuffix = built.meta.isCarryOver
        ? ` • Next feed starts with ${formatLogVol(built.meta.carriedOverMl)} carryover`
        : '';
      const changedSuffix = !built.meta.isCarryOver && built.meta.sentSettings.length
        ? ` • Updated: ${built.meta.sentSettings.join(', ')}`
        : '';
      const confirmMsg = confirmed
        ? `Confirmed in Google Sheet${topupSuffix}${carrySuffix}${changedSuffix}`
        : `Submitted to Google Form (sheet updates within a few seconds)${topupSuffix}${carrySuffix}${changedSuffix}`;

      resetEventFields();
      // Keep newly submitted settings & carry-over state sticky even if gviz cache lags
      state.sheetDefaults = confirmed && refreshed ? { ...state.sheetDefaults, ...refreshed.defaults } : { ...updatedDefaults };
      state.settings = {
        bottleAmount: state.sheetDefaults.bottleAmount,
        leftoverAction: state.sheetDefaults.leftoverAction,
        fortification: state.sheetDefaults.fortification,
        bottleType: state.sheetDefaults.bottleType,
        nipple: state.sheetDefaults.nipple,
      };
      saveCachedDefaults(state.sheetDefaults);
      renderSettingsUI();

      const latestEditUrl =
        confirmed && refreshed && refreshed.recentFeeds && refreshed.recentFeeds.length
          ? refreshed.recentFeeds[0].editUrl || ''
          : '';
      showBanner('success', headline, confirmMsg, latestEditUrl);
      if (typeof window !== 'undefined' && window.scrollTo) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      showBanner('error', 'Could not submit feed', err && err.message ? err.message : 'Network error — please try again.');
    } finally {
      state.submitting = false;
      if (submitBtn) submitBtn.disabled = false;
      if (submitLabel) submitLabel.textContent = 'Log Feed';
    }
  }

  function initControls() {
    state.volUnit = loadSavedLogVolUnit();
    state.bottleTares = loadSavedBottleTares();
    // Scale mode is NEVER enabled by default
    state.scaleMode = false;
    state.scaleBottle = null;
    state.scaleWeightG = null;
    state.scaleEditOpen = false;

    // Load cached defaults immediately for zero-wait mobile UX
    const cached = loadCachedDefaults();
    if (cached) {
      state.sheetDefaults = { ...state.sheetDefaults, ...cached };
      state.carryOverAttached = false;
      state.carryOverExpiredConfirmed = false;
      state.addedBottleMl = 0;
      state.settings = {
        bottleAmount:
          cached.bottleAmount !== undefined
            ? cached.bottleAmount
            : state.settings.bottleAmount,
        leftoverAction: cached.leftoverAction || state.settings.leftoverAction,
        fortification: cached.fortification || state.settings.fortification,
        bottleType: cached.bottleType || state.settings.bottleType,
        nipple: cached.nipple || state.settings.nipple,
      };
    }

    // Restore persistent feed timer if active
    const savedTimer = loadSavedTimer();
    if (savedTimer) {
      state.timerStartMs = savedTimer;
      state.timeMode = 'timer';
    }

    // On-the-fly mL | oz input converter toggle
    document.querySelectorAll('#log-vol-unit-toggle .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setVolUnit(btn.dataset.volUnit);
      });
    });

    // Theme toggle (shared po-theme localStorage key with index.html)
    document.getElementById('log-theme-btn').addEventListener('click', () => {
      const next = isDarkMode() ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem('po-theme', next);
      } catch (_) {
        // ignore
      }
    });

    // Banner dismiss buttons
    document.getElementById('log-success-dismiss').addEventListener('click', () => showBanner('none'));
    document.getElementById('log-error-dismiss').addEventListener('click', () => showBanner('none'));

    // Feed timer bar
    document.getElementById('log-timer-start-btn').addEventListener('click', () => {
      if (!Number.isFinite(state.timerStartMs)) {
        state.timerStartMs = Date.now();
        saveTimer(state.timerStartMs);
      }
      state.timeMode = 'timer';
      state.carryOverExpiredConfirmed = false;
      renderTimerAndTimeUI();
    });

    document.getElementById('log-timer-clear-btn').addEventListener('click', () => {
      state.timerStartMs = null;
      saveTimer(null);
      if (state.timeMode === 'timer') state.timeMode = 'auto45';
      state.carryOverExpiredConfirmed = false;
      renderTimerAndTimeUI();
    });

    // Amount Not Finished / optional Scale Weight controls
    const nfInput = document.getElementById('input-not-finished');
    nfInput.addEventListener('input', () => {
      const raw = String(nfInput.value ?? '').trim();
      if (state.scaleMode) {
        state.scaleWeightG = raw === '' ? null : parseNum(raw);
        renderFeedPreview();
        return;
      }
      if (raw === '') {
        state.notFinishedMl = null;
        if (nfInput.dataset) nfInput.dataset.syncedVal = '';
      } else {
        const parsed = parseNum(raw);
        state.notFinishedMl = parsed !== null ? unitValToMl(parsed, state.volUnit) : null;
        if (nfInput.dataset) nfInput.dataset.syncedVal = raw;
      }
      renderFeedPreview();
    });

    document.getElementById('nf-scale-toggle').addEventListener('click', () => {
      setScaleMode(!state.scaleMode);
    });

    const selectTareBottle = (bottleKey) => {
      state.scaleBottle = bottleKey;
      renderFeedPreview();
    };
    document.getElementById('tare-glass-btn').addEventListener('click', () => selectTareBottle('glass'));
    document.getElementById('tare-plastic-btn').addEventListener('click', () => selectTareBottle('plastic'));

    document.getElementById('scale-edit-tares-btn').addEventListener('click', () => {
      state.scaleEditOpen = !state.scaleEditOpen;
      renderScaleUI();
    });

    const tareGlassInput = document.getElementById('input-tare-glass');
    const tarePlasticInput = document.getElementById('input-tare-plastic');
    tareGlassInput.addEventListener('input', () => {
      const n = parseNum(tareGlassInput.value);
      if (n !== null && n > 0) {
        state.bottleTares.glass = Math.round(n * 100) / 100;
        saveBottleTares(state.bottleTares);
        renderFeedPreview();
      }
    });
    tarePlasticInput.addEventListener('input', () => {
      const n = parseNum(tarePlasticInput.value);
      if (n !== null && n > 0) {
        state.bottleTares.plastic = Math.round(n * 100) / 100;
        saveBottleTares(state.bottleTares);
        renderFeedPreview();
      }
    });
    document.getElementById('scale-reset-tares-btn').addEventListener('click', () => {
      state.bottleTares = { ...DEFAULT_BOTTLE_TARES };
      saveBottleTares(state.bottleTares);
      if (tareGlassInput) tareGlassInput.value = formatNumberCompact(state.bottleTares.glass);
      if (tarePlasticInput) tarePlasticInput.value = formatNumberCompact(state.bottleTares.plastic);
      renderFeedPreview();
    });

    document.getElementById('nf-minus-btn').addEventListener('click', () => {
      if (state.scaleMode) {
        const curG = parseNum(nfInput.value);
        const baseG = curG !== null ? curG : state.scaleBottle ? state.bottleTares[state.scaleBottle] : 0;
        const nextG = Math.max(0, Math.round((baseG - 1) * 100) / 100);
        state.scaleWeightG = nextG;
        syncInputDisplay(nfInput, formatNumberCompact(nextG));
        renderFeedPreview();
        return;
      }
      const curMl = readInputMl(nfInput, state.notFinishedMl);
      let nextMl;
      if (isOzMode()) {
        const curOz = curMl === null ? 0 : mlToUnitVal(curMl, 'oz');
        const nextOz = Math.max(0, Math.round((curOz - 0.25) * 100) / 100);
        nextMl = unitValToMl(nextOz, 'oz');
      } else {
        nextMl = Math.max(0, Math.round(((curMl === null ? 0 : curMl) - 5) * 10) / 10);
      }
      state.notFinishedMl = nextMl;
      syncInputDisplay(nfInput, formatInputValFromMl(nextMl));
      renderFeedPreview();
    });

    document.getElementById('nf-plus-btn').addEventListener('click', () => {
      if (state.scaleMode) {
        const curG = parseNum(nfInput.value);
        const baseG = curG !== null ? curG : state.scaleBottle ? state.bottleTares[state.scaleBottle] : 0;
        const nextG = Math.min(1000, Math.round((baseG + 1) * 100) / 100);
        state.scaleWeightG = nextG;
        syncInputDisplay(nfInput, formatNumberCompact(nextG));
        renderFeedPreview();
        return;
      }
      const curMl = readInputMl(nfInput, state.notFinishedMl);
      const maxMl = getEffectiveBottleAmount() || 300;
      let nextMl;
      if (isOzMode()) {
        const curOz = curMl === null ? 0 : mlToUnitVal(curMl, 'oz');
        const nextOz = Math.round((curOz + 0.25) * 100) / 100;
        nextMl = Math.min(maxMl, unitValToMl(nextOz, 'oz'));
      } else {
        nextMl = Math.min(maxMl, Math.round(((curMl === null ? 0 : curMl) + 5) * 10) / 10);
      }
      state.notFinishedMl = nextMl;
      syncInputDisplay(nfInput, formatInputValFromMl(nextMl));
      renderFeedPreview();
    });

    document.querySelectorAll('#nf-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ml = parseNum(btn.dataset.nf);
        state.notFinishedMl = ml !== null ? ml : 0;
        syncInputDisplay(nfInput, formatInputValFromMl(state.notFinishedMl));
        renderFeedPreview();
      });
    });

    // Inline per-feed leftover disposition (Discarded | Carry Over | Tubed)
    document.querySelectorAll('#inline-leftover-seg .log-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.feedLeftoverAction = btn.dataset.feedLeftover;
        renderFeedPreview();
      });
    });

    // Emesis controls (stored in canonical mL; displayed in state.volUnit)
    const emesisInput = document.getElementById('input-emesis');
    emesisInput.addEventListener('input', () => {
      const raw = String(emesisInput.value ?? '').trim();
      if (raw === '') {
        state.emesisMl = null;
        if (emesisInput.dataset) emesisInput.dataset.syncedVal = '';
      } else {
        const parsed = parseNum(raw);
        state.emesisMl = parsed !== null ? unitValToMl(parsed, state.volUnit) : null;
        if (emesisInput.dataset) emesisInput.dataset.syncedVal = raw;
      }
      renderEmesisChips();
      renderFeedPreview();
    });

    document.querySelectorAll('#emesis-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.emesis;
        if (raw === '') {
          state.emesisMl = null;
          syncInputDisplay(emesisInput, '');
        } else {
          const ml = parseNum(raw);
          state.emesisMl = ml !== null ? ml : null;
          syncInputDisplay(emesisInput, ml !== null ? formatInputValFromMl(ml) : '');
        }
        renderEmesisChips();
        renderFeedPreview();
      });
    });

    // Time Started presets, slider & custom pickers
    const customTimeEl = document.getElementById('input-custom-time');
    const customDateEl = document.getElementById('input-custom-date');
    const timeSliderEl = document.getElementById('input-time-slider');

    document.querySelectorAll('#time-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prevOffset = Number(state.timeMode);
        const mode = btn.dataset.timeMode;
        state.timeMode = mode;
        state.carryOverExpiredConfirmed = false;
        if (mode === 'custom' && customTimeEl && customDateEl && !customTimeEl.value) {
          const offsetMins = Number.isFinite(prevOffset) && prevOffset > 0 ? prevOffset : INFERRED_START_OFFSET_MIN;
          const fallback = new Date(Date.now() - offsetMins * 60000);
          customTimeEl.value = formatTime24h(fallback);
          customDateEl.value = formatDateYmd(fallback);
        }
        renderTimerAndTimeUI();
      });
    });

    if (timeSliderEl) {
      timeSliderEl.addEventListener('input', () => {
        const mins = Number(timeSliderEl.value);
        if (Number.isFinite(mins) && mins > 0) {
          state.timeMode = String(mins);
          state.carryOverExpiredConfirmed = false;
          renderTimerAndTimeUI();
        }
      });
    }

    if (customTimeEl) {
      customTimeEl.addEventListener('input', () => {
        state.carryOverExpiredConfirmed = false;
        renderTimerAndTimeUI();
      });
    }
    if (customDateEl) {
      customDateEl.addEventListener('input', () => {
        state.carryOverExpiredConfirmed = false;
        renderTimerAndTimeUI();
      });
    }

    // Collapsible Additions & Note drawer
    const extrasToggle = document.getElementById('extras-toggle-btn');
    const extrasBody = document.getElementById('extras-body');
    const extrasChevron = document.getElementById('extras-chevron');
    const noteInputEl = document.getElementById('input-note');
    if (extrasToggle && extrasBody) {
      extrasToggle.addEventListener('click', () => {
        const nextOpen = extrasBody.classList.contains('hidden');
        extrasBody.classList.toggle('hidden', !nextOpen);
        extrasToggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        if (extrasChevron) extrasChevron.textContent = nextOpen ? '▴' : '▾';
      });
    }
    if (noteInputEl) {
      noteInputEl.addEventListener('input', updateExtrasSummary);
    }

    // Additions checkboxes
    document.querySelectorAll('#additions-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.addition;
        if (state.selectedAdditions.has(val)) {
          state.selectedAdditions.delete(val);
          btn.classList.remove('active');
          btn.setAttribute('aria-pressed', 'false');
        } else {
          state.selectedAdditions.add(val);
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');
        }
        updateExtrasSummary();
      });
    });

    // Collapsible Current Settings drawer
    const settingsToggle = document.getElementById('settings-toggle-btn');
    const settingsBody = document.getElementById('settings-body');
    const settingsChevron = document.getElementById('settings-chevron');

    settingsToggle.addEventListener('click', () => {
      state.settingsOpen = !state.settingsOpen;
      settingsBody.classList.toggle('hidden', !state.settingsOpen);
      settingsToggle.setAttribute('aria-expanded', state.settingsOpen ? 'true' : 'false');
      if (settingsChevron) settingsChevron.textContent = state.settingsOpen ? '▴' : '▾';
    });

    // Amount in Bottle (fresh bottle mode OR additive fresh top-up when carry-over chip is active; canonical mL)
    const bottleInput = document.getElementById('input-bottle-ml');
    const setFreshBottleMl = (mlVal, syncInput = false) => {
      if (mlVal === null || mlVal === undefined || mlVal === '') {
        state.settings.bottleAmount = null;
        state.dirtySettings.add('bottleAmount');
        if (syncInput && bottleInput) syncInputDisplay(bottleInput, '');
        renderSettingsUI();
        return;
      }
      const n = typeof mlVal === 'number' ? mlVal : parseNum(mlVal);
      if (n !== null && n > 0) {
        state.settings.bottleAmount = n;
        state.dirtySettings.add('bottleAmount');
        if (syncInput && bottleInput) syncInputDisplay(bottleInput, formatInputValFromMl(n));
        renderSettingsUI();
      }
    };
    const setAddedFreshMl = (mlVal, syncInput = false) => {
      if (mlVal === null || mlVal === undefined || mlVal === '') {
        state.addedBottleMl = 0;
        state.settings.bottleAmount = getEffectiveBottleAmount();
        state.dirtySettings.add('bottleAmount');
        if (syncInput && bottleInput) syncInputDisplay(bottleInput, '');
        renderSettingsUI();
        return;
      }
      const n = typeof mlVal === 'number' ? mlVal : parseNum(mlVal);
      if (n !== null && n >= 0) {
        state.addedBottleMl = n;
        state.settings.bottleAmount = getEffectiveBottleAmount();
        state.dirtySettings.add('bottleAmount');
        if (syncInput && bottleInput) syncInputDisplay(bottleInput, n > 0 ? formatInputValFromMl(n) : '');
        renderSettingsUI();
      }
    };

    bottleInput.addEventListener('input', () => {
      const raw = String(bottleInput.value ?? '').trim();
      if (raw === '') {
        if (bottleInput.dataset) bottleInput.dataset.syncedVal = '';
        if (isCarryOverActive()) setAddedFreshMl(null, false);
        else setFreshBottleMl(null, false);
        return;
      }
      const parsed = parseNum(raw);
      if (parsed === null) return;
      const ml = unitValToMl(parsed, state.volUnit);
      if (bottleInput.dataset) bottleInput.dataset.syncedVal = raw;
      if (isCarryOverActive()) {
        setAddedFreshMl(ml, false);
      } else {
        setFreshBottleMl(ml, false);
      }
    });
    const stepBottleMl = (curMl, dir, minMl, maxMl) => {
      if (isOzMode()) {
        const curOz = mlToUnitVal(curMl, 'oz') || 0;
        const nextOz = Math.max(0, Math.round((curOz + dir * 0.5) * 100) / 100);
        return Math.max(minMl, Math.min(maxMl, unitValToMl(nextOz, 'oz')));
      }
      return Math.max(minMl, Math.min(maxMl, Math.round((curMl + dir * 5) * 10) / 10));
    };
    document.getElementById('bottle-minus-btn').addEventListener('click', () => {
      if (isCarryOverActive()) {
        const cur = state.addedBottleMl || 0;
        setAddedFreshMl(stepBottleMl(cur, -1, 0, 300), true);
      } else {
        const cur = state.settings.bottleAmount || state.sheetDefaults.bottleAmount || 95;
        setFreshBottleMl(stepBottleMl(cur, -1, 10, 300), true);
      }
    });
    document.getElementById('bottle-plus-btn').addEventListener('click', () => {
      if (isCarryOverActive()) {
        const cur = state.addedBottleMl || 0;
        setAddedFreshMl(stepBottleMl(cur, 1, 0, 300), true);
      } else {
        const cur = state.settings.bottleAmount || state.sheetDefaults.bottleAmount || 95;
        setFreshBottleMl(stepBottleMl(cur, 1, 10, 300), true);
      }
    });
    document.querySelectorAll('#bottle-ml-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => setFreshBottleMl(parseNum(btn.dataset.bottleMl), true));
    });
    document.querySelectorAll('#topup-ml-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => setAddedFreshMl(parseNum(btn.dataset.topupMl), true));
    });
    const detachCarryOver = () => {
      state.carryOverAttached = false;
      state.carryOverExpiredConfirmed = false;
      state.addedBottleMl = 0;
      state.settings.bottleAmount = state.sheetDefaults.bottleAmount;
      state.dirtySettings.add('bottleAmount');
      syncInputDisplay(bottleInput, state.settings.bottleAmount ? formatInputValFromMl(state.settings.bottleAmount) : '');
      renderSettingsUI();
    };
    document.getElementById('dismiss-carryover-btn').addEventListener('click', detachCarryOver);
    document.getElementById('carryover-expired-switch-btn').addEventListener('click', detachCarryOver);
    document.getElementById('carryover-expired-confirm-btn').addEventListener('click', () => {
      state.carryOverExpiredConfirmed = true;
      renderCarryOverOfferAndGuard();
      showBanner('none');
    });
    document.getElementById('restore-carryover-btn').addEventListener('click', () => {
      state.carryOverAttached = true;
      state.carryOverExpiredConfirmed = false;
      state.addedBottleMl = 0;
      state.settings.bottleAmount = state.sheetDefaults.pendingCarryOverMl;
      state.dirtySettings.delete('bottleAmount');
      syncInputDisplay(bottleInput, '');
      renderSettingsUI();
    });

    // Settings: Segmented radio toggles
    document.querySelectorAll('.log-seg-btn[data-setting]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.setting;
        const val = btn.dataset.value;
        state.settings[key] = val;
        state.dirtySettings.add(key);
        renderSettingsUI();
      });
    });

    // Reset drawer settings back to live sheet defaults (keeps front-and-center Amount in Bottle intact)
    document.getElementById('reset-settings-btn').addEventListener('click', () => {
      for (const key of ['leftoverAction', 'fortification', 'bottleType', 'nipple']) {
        state.dirtySettings.delete(key);
        state.settings[key] = state.sheetDefaults[key];
      }
      renderSettingsUI();
    });

    // Form submit
    document.getElementById('feed-log-form').addEventListener('submit', handleSubmit);

    // Keep elapsed time, auto-45m preview & 7 AM cycle countdown fresh every 15s
    setInterval(() => {
      renderTimerAndTimeUI();
      renderTodaySummary();
    }, 15000);

    renderUnitChrome();
    renderSettingsUI();
    renderEmesisChips();
    renderTimerAndTimeUI();
    renderFeedPreview();
  }

  document.addEventListener('DOMContentLoaded', () => {
    initControls();
    syncFromSheet(false);
  });
})();
