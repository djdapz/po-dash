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
    leftoverAction: 'entry.282581093', // Radio: Tubed | Discarded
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
    leftoverAction: ['Tubed', 'Discarded'],
    fortification: ['None', '22cal', '24cal'],
    additions: ['Reflux Meds', 'Veg Oil', 'Multivitamin'],
    bottleType: ['Wide', 'Narrow'],
    nipple: ['T', 'P'],
  };

  const DEFAULTS_STORAGE_KEY = 'po-log-defaults';
  const TIMER_STORAGE_KEY = 'po-active-feed-start';
  const WEIGHT_STORAGE_KEY = 'po-weight-g';
  const DEFAULT_WEIGHT_GRAMS = 4624;
  const SIENA_DOB = { year: 2026, month: 10, day: 1 };
  const ML_PER_OZ = 29.5735;
  const INFERRED_START_OFFSET_MIN = 45;
  const MAX_TIMER_AGE_MS = 6 * 60 * 60 * 1000; // ignore stale timers older than 6 hours

  const CANONICAL_SLOTS = [
    '1 (12/2 AM)',
    '2 (4/5 AM)',
    '3 (8 AM)',
    '4 (11 AM)',
    '5 (2 PM)',
    '6 (5 PM)',
    '7 (8 PM)',
    '8 (11 PM)',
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
  const SLOT_CENTER_MINUTES = [120, 300, 480, 660, 840, 1020, 1200, 1380];

  const state = {
    // Baseline carried-forward settings from the live Google Sheet
    sheetDefaults: {
      bottleAmount: null,
      leftoverAction: '',
      fortification: '',
      bottleType: '',
      nipple: '',
    },
    // Active form settings (initialized from cache/sheet; user edits tracked in dirtySettings)
    settings: {
      bottleAmount: null,
      leftoverAction: '',
      fortification: '',
      bottleType: '',
      nipple: '',
    },
    dirtySettings: new Set(),
    sheetRowCount: 0,
    synced: false,
    submitting: false,
    timeMode: 'auto45', // 'timer' | 'auto45' | '30' | '60' | '75' | '90' | 'custom'
    timerStartMs: null,
    selectedAdditions: new Set(),
    settingsOpen: false,
    todayStats: null,
  };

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

  function slotFromMinutes(totalMinutes) {
    const mins = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
    if (mins < 210) return CANONICAL_SLOTS[0];
    if (mins < 390) return CANONICAL_SLOTS[1];
    if (mins < 570) return CANONICAL_SLOTS[2];
    if (mins < 750) return CANONICAL_SLOTS[3];
    if (mins < 930) return CANONICAL_SLOTS[4];
    if (mins < 1110) return CANONICAL_SLOTS[5];
    if (mins < 1290) return CANONICAL_SLOTS[6];
    return CANONICAL_SLOTS[7];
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
        const dateInfo = explicitDateInfo || tsInfo;
        const slot = slotFromMinutes(clock.totalMinutes);
        return {
          dateInfo,
          slotOrder: getSlotOrder(slot),
          sortMinutes: clock.totalMinutes,
        };
      }
      const slot = normalizeSlot(trimmed);
      const slotOrder = getSlotOrder(slot);
      return {
        dateInfo: explicitDateInfo || tsInfo,
        slotOrder,
        sortMinutes: slotOrder < SLOT_CENTER_MINUTES.length ? SLOT_CENTER_MINUTES[slotOrder] : 9999,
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
      return {
        dateInfo: explicitDateInfo || inferredDateInfo,
        slotOrder: getSlotOrder(slotFromMinutes(minutesOfDay)),
        sortMinutes: minutesOfDay,
      };
    }

    return {
      dateInfo: explicitDateInfo || tsInfo,
      slotOrder: 99,
      sortMinutes: 9999,
    };
  }

  // --- Map raw sheet strings onto exact Google Form radio option values ---
  function mapLeftoverToFormOption(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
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
    if (s === 'T' || s === 'P') return s;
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
   * Parses raw Google Sheet rows chronologically to extract:
   *  - latest carried-forward settings (mapped to exact Google Form options)
   *  - today's feed count, digested mL, and digested kcal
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
        },
        rowCount: 0,
        today: { feeds: 0, digestedMl: 0, digestedKcal: 0, totalFedMl: 0, totalPoMl: 0 },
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
      fortification: headers.findIndex((h) => h.includes('fortification')),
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
        slotOrder: resolved.slotOrder,
        sortMinutes: resolved.sortMinutes,
        timestamp: tsInfo ? tsInfo.dateObj : resolved.dateInfo.dateObj,
        rawBottleAmount: idx.bottle >= 0 ? parseNum(r[idx.bottle]) : null,
        rawNotFinished: idx.notFinished >= 0 ? parseNum(r[idx.notFinished]) : null,
        rawEmesis: idx.emesis >= 0 ? parseNum(r[idx.emesis]) : null,
        rawLeftoverAction: idx.leftoverAction >= 0 ? String(r[idx.leftoverAction] || '').trim() : '',
        rawFortification: idx.fortification >= 0 ? String(r[idx.fortification] || '').trim() : '',
        rawBottleType: idx.bottleType >= 0 ? String(r[idx.bottleType] || '').trim() : '',
        rawNipple: idx.nipple >= 0 ? String(r[idx.nipple] || '').trim() : '',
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
    let carryLeftoverAction = '';
    let carryFortification = '';
    let carryBottleType = '';
    let carryNipple = '';

    const todayInfo = buildDateInfo(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const today = { feeds: 0, digestedMl: 0, digestedKcal: 0, totalFedMl: 0, totalPoMl: 0 };

    for (const rf of rawFeeds) {
      if (rf.rawBottleAmount !== null && rf.rawBottleAmount > 0) carryBottleAmount = rf.rawBottleAmount;
      if (rf.rawLeftoverAction) {
        const mapped = mapLeftoverToFormOption(rf.rawLeftoverAction);
        if (mapped) carryLeftoverAction = mapped;
      }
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

      if (rf.dateKey === todayInfo.key && carryBottleAmount !== null && carryBottleAmount > 0) {
        const notFinished = rf.rawNotFinished !== null ? Math.max(0, rf.rawNotFinished) : 0;
        const emesis = rf.rawEmesis !== null ? Math.max(0, rf.rawEmesis) : 0;
        const isDiscarded = carryLeftoverAction === 'Discarded';
        const discarded = isDiscarded ? notFinished : 0;
        const po = Math.max(0, carryBottleAmount - notFinished);
        const digested = Math.max(0, carryBottleAmount - discarded - emesis);
        const kcalPerOz = kcalPerOzFromFortOption(carryFortification || 'None');

        today.feeds += 1;
        today.totalFedMl += carryBottleAmount;
        today.totalPoMl += po;
        today.digestedMl += digested;
        today.digestedKcal += digested * (kcalPerOz / ML_PER_OZ);
      }
    }

    return {
      defaults: {
        bottleAmount: carryBottleAmount,
        leftoverAction: carryLeftoverAction,
        fortification: carryFortification,
        bottleType: carryBottleType,
        nipple: carryNipple,
      },
      rowCount: nonEmptyRows,
      today,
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

  function formatNumberCompact(n) {
    if (!Number.isFinite(n)) return '';
    return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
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
      return {
        timeStartedStr: '',
        feedDateParts: null,
        previewLabel: `~45m ago (auto · ${formatClock12h(new Date(now.getTime() - INFERRED_START_OFFSET_MIN * 60000))})`,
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
        previewLabel: crossedDay
          ? `Timer: ${clockStr} (${startObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`
          : `Timer: ${clockStr} (${formatElapsed(now.getTime() - timerStartMs)} ago)`,
      };
    }

    if (timeMode === 'custom') {
      let timeStartedStr = '';
      if (customTime) {
        const m = String(customTime).match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          const tmp = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]), 0);
          timeStartedStr = formatClock12h(tmp);
        }
      }
      let feedDateParts = null;
      let dateSuffix = '';
      if (customDate && customDate !== todayYmd) {
        const dm = String(customDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (dm) {
          feedDateParts = { year: Number(dm[1]), month: Number(dm[2]), day: Number(dm[3]) };
          const dObj = new Date(feedDateParts.year, feedDateParts.month - 1, feedDateParts.day);
          dateSuffix = ` · ${dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
        }
      }
      return {
        timeStartedStr,
        feedDateParts,
        previewLabel: timeStartedStr ? `${timeStartedStr}${dateSuffix}` : `Custom${dateSuffix}`,
      };
    }

    const offsetMins = Number(timeMode);
    if (Number.isFinite(offsetMins) && offsetMins > 0) {
      const startObj = new Date(now.getTime() - offsetMins * 60000);
      const startYmd = formatDateYmd(startObj);
      const clockStr = formatClock12h(startObj);
      const crossedDay = startYmd !== todayYmd;
      return {
        timeStartedStr: clockStr,
        feedDateParts: crossedDay
          ? { year: startObj.getFullYear(), month: startObj.getMonth() + 1, day: startObj.getDate() }
          : null,
        previewLabel: crossedDay
          ? `${clockStr} (${startObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`
          : clockStr,
      };
    }

    return {
      timeStartedStr: '',
      feedDateParts: null,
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

    const activeBottle = parseNum(input.settings && input.settings.bottleAmount);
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

    // 6. Carry-forward settings — ONLY send when changed from latest sheet baseline!
    const base = input.sheetDefaults || {};
    const cur = input.settings || {};
    const sentSettings = [];

    if (activeBottle !== null && activeBottle > 0 && activeBottle !== base.bottleAmount) {
      params.append(ENTRIES.bottleAmount, formatNumberCompact(activeBottle));
      sentSettings.push(`${formatNumberCompact(activeBottle)} mL bottle`);
    }
    if (cur.leftoverAction && FORM_OPTIONS.leftoverAction.includes(cur.leftoverAction) && cur.leftoverAction !== base.leftoverAction) {
      params.append(ENTRIES.leftoverAction, cur.leftoverAction);
      sentSettings.push(cur.leftoverAction);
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

    return {
      error: null,
      params,
      meta: {
        notFinished: nf,
        emesis: emesis || 0,
        bottleAmount: activeBottle,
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

  function renderTodaySummary() {
    const el = document.getElementById('log-today-summary');
    if (!el) return;
    if (!state.todayStats) {
      el.textContent = 'Syncing today’s totals…';
      return;
    }
    const t = state.todayStats;
    const minKcal = computeMinDailyKcal(new Date());
    const kcalPerOz = kcalPerOzFromFortOption(state.settings.fortification || state.sheetDefaults.fortification || 'None');
    const remainingKcal = Math.max(0, minKcal - t.digestedKcal);
    const remainingMl = Math.ceil(remainingKcal / (kcalPerOz / ML_PER_OZ));

    if (t.feeds === 0) {
      el.textContent = `Today: 0 feeds logged • ~${Math.ceil(minKcal / (kcalPerOz / ML_PER_OZ))} mL min goal`;
      return;
    }
    const feedWord = t.feeds === 1 ? 'feed' : 'feeds';
    const goalPart = remainingMl <= 0
      ? 'Daily min reached ✓'
      : `${remainingMl} mL left to min goal`;
    el.textContent = `Today: ${t.feeds} ${feedWord} • ${Math.round(t.digestedMl)} mL digested • ${goalPart}`;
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

  function renderSettingsUI() {
    const s = state.settings;

    const bottleInput = document.getElementById('input-bottle-ml');
    if (bottleInput && document.activeElement !== bottleInput) {
      bottleInput.value = s.bottleAmount !== null && s.bottleAmount !== undefined ? formatNumberCompact(s.bottleAmount) : '';
    }

    const bottlePill = document.getElementById('bottle-size-pill');
    if (bottlePill) {
      bottlePill.textContent = s.bottleAmount ? `of ${formatNumberCompact(s.bottleAmount)} mL bottle` : 'bottle size —';
    }

    document.querySelectorAll('#bottle-ml-chips .log-chip').forEach((btn) => {
      const val = Number(btn.dataset.bottleMl);
      btn.classList.toggle('active', s.bottleAmount === val);
    });

    document.querySelectorAll('.log-seg-btn[data-setting]').forEach((btn) => {
      const key = btn.dataset.setting;
      const val = btn.dataset.value;
      const active = s[key] === val;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    const bottleChanged = isSettingChanged('bottleAmount');
    const bottleTagEl = document.getElementById('tag-bottle-ml');
    if (bottleTagEl) {
      bottleTagEl.textContent = bottleChanged ? 'Changed · sticky' : 'Sticky';
      bottleTagEl.classList.toggle('is-changed', bottleChanged);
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
    if (!previewEl || !nfInput) return;

    const rawNf = String(nfInput.value ?? '').trim();
    const nf = parseNum(rawNf);
    const bottle = state.settings.bottleAmount;

    // Sync NF quick chips
    document.querySelectorAll('#nf-chips .log-chip').forEach((btn) => {
      const v = btn.dataset.nf;
      btn.classList.toggle('active', rawNf !== '' && Number(v) === nf);
    });

    if (rawNf === '' || nf === null) {
      previewEl.className = 'log-preview';
      previewEl.innerHTML = 'Tap <strong>0 · All Finished</strong> or enter mL left in bottle';
      return;
    }

    if (nf < 0) {
      previewEl.className = 'log-preview is-warn';
      previewEl.textContent = 'Leftover amount must be 0 or greater';
      return;
    }

    if (!bottle || bottle <= 0) {
      previewEl.className = 'log-preview';
      previewEl.textContent = `${formatNumberCompact(nf)} mL not finished`;
      return;
    }

    if (nf > bottle) {
      previewEl.className = 'log-preview is-warn';
      previewEl.textContent = `Exceeds ${formatNumberCompact(bottle)} mL bottle — check leftover or update Amount in Bottle above`;
      return;
    }

    const emesis = Math.max(0, parseNum(emesisInput ? emesisInput.value : '') || 0);
    const po = Math.max(0, bottle - nf);
    const pctPo = Math.round((po / bottle) * 100);
    const isDiscarded = state.settings.leftoverAction === 'Discarded';
    const discarded = isDiscarded ? nf : 0;
    const digested = Math.max(0, bottle - discarded - emesis);
    const kcalPerOz = kcalPerOzFromFortOption(state.settings.fortification || 'None');
    const kcal = Math.round(digested * (kcalPerOz / ML_PER_OZ));

    const tone = pctPo >= 85 && emesis === 0 ? 'is-good' : pctPo < 60 || emesis >= 15 ? 'is-warn' : 'is-active';
    previewEl.className = `log-preview ${tone}`;
    const emesisNote = emesis > 0 ? ` • −${formatNumberCompact(emesis)} mL emesis` : '';
    previewEl.innerHTML =
      `<strong>${formatNumberCompact(po)} / ${formatNumberCompact(bottle)} mL PO (${pctPo}%)</strong>` +
      ` • ${formatNumberCompact(digested)} mL digested (~${kcal} kcal)${emesisNote}`;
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
        startBtn.textContent = '▶ Start Feed';
        startBtn.classList.remove('is-active');
        clearBtn.classList.add('hidden');
      }
    }

    document.querySelectorAll('#time-chips .log-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.timeMode === state.timeMode);
    });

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
  }

  function showBanner(type, title, detail) {
    const ok = document.getElementById('log-success-banner');
    const err = document.getElementById('log-error-banner');
    if (type === 'success') {
      if (err) err.classList.add('hidden');
      if (ok) {
        document.getElementById('log-success-title').textContent = title;
        document.getElementById('log-success-detail').textContent = detail;
        ok.classList.remove('hidden');
      }
    } else if (type === 'error') {
      if (ok) ok.classList.add('hidden');
      if (err) {
        document.getElementById('log-error-title').textContent = title;
        document.getElementById('log-error-detail').textContent = detail;
        err.classList.remove('hidden');
      }
    } else {
      if (ok) ok.classList.add('hidden');
      if (err) err.classList.add('hidden');
    }
  }

  function applySheetResult(res) {
    state.sheetRowCount = res.rowCount;
    state.todayStats = res.today;
    state.sheetDefaults = { ...res.defaults };
    state.synced = true;

    // Populate any setting the user hasn't manually modified yet
    for (const key of Object.keys(state.sheetDefaults)) {
      if (!state.dirtySettings.has(key) && state.sheetDefaults[key] !== null && state.sheetDefaults[key] !== '') {
        state.settings[key] = state.sheetDefaults[key];
      }
    }

    saveCachedDefaults(state.sheetDefaults);
    renderSettingsUI();
    renderTodaySummary();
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

  function resetEventFields() {
    const nfInput = document.getElementById('input-not-finished');
    const emesisInput = document.getElementById('input-emesis');
    const noteInput = document.getElementById('input-note');
    if (nfInput) nfInput.value = '';
    if (emesisInput) emesisInput.value = '';
    if (noteInput) noteInput.value = '';

    document.querySelectorAll('#emesis-chips .log-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.emesis === '');
    });

    state.selectedAdditions.clear();
    document.querySelectorAll('#additions-chips .log-chip').forEach((btn) => {
      btn.classList.remove('active');
      btn.setAttribute('aria-pressed', 'false');
    });

    // Clear active timer & reset time mode to default auto-45m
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

    const built = buildFormPayload(
      {
        notFinished: nfInput ? nfInput.value : '',
        emesis: emesisInput ? emesisInput.value : '',
        note: noteInput ? noteInput.value : '',
        additions: Array.from(state.selectedAdditions),
        timeMode: state.timeMode,
        timerStartMs: state.timerStartMs,
        customTime: customTimeEl ? customTimeEl.value : '',
        customDate: customDateEl ? customDateEl.value : '',
        sheetDefaults: state.sheetDefaults,
        settings: state.settings,
      },
      new Date()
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

      // Optimistically update cached defaults if settings were changed
      const updatedDefaults = { ...state.sheetDefaults };
      for (const key of Object.keys(updatedDefaults)) {
        if (state.settings[key] !== '' && state.settings[key] !== null) {
          updatedDefaults[key] = state.settings[key];
        }
      }
      saveCachedDefaults(updatedDefaults);

      // Re-fetch live sheet to confirm the new row landed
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
      const po = b ? Math.max(0, b - built.meta.notFinished) : null;
      const pct = b ? Math.round((po / b) * 100) : null;
      const headline = b
        ? `Feed logged — ${formatNumberCompact(po)} / ${formatNumberCompact(b)} mL (${pct}% PO)`
        : 'Feed logged!';
      const changedSuffix = built.meta.sentSettings.length
        ? ` • Updated: ${built.meta.sentSettings.join(', ')}`
        : '';
      const confirmMsg = confirmed
        ? `Confirmed in Google Sheet${changedSuffix}`
        : `Submitted to Google Form (sheet updates within a few seconds)${changedSuffix}`;

      resetEventFields();
      // Keep newly submitted settings sticky even if Google Sheets gviz cache hasn't refreshed yet
      state.sheetDefaults = confirmed && refreshed ? { ...refreshed.defaults } : { ...updatedDefaults };
      state.settings = { ...state.sheetDefaults };
      saveCachedDefaults(state.sheetDefaults);
      renderSettingsUI();

      showBanner('success', headline, confirmMsg);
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
    // Load cached defaults immediately for zero-wait mobile UX
    const cached = loadCachedDefaults();
    if (cached) {
      state.sheetDefaults = { ...state.sheetDefaults, ...cached };
      state.settings = { ...state.settings, ...cached };
    }

    // Restore persistent feed timer if active
    const savedTimer = loadSavedTimer();
    if (savedTimer) {
      state.timerStartMs = savedTimer;
      state.timeMode = 'timer';
    }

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
      renderTimerAndTimeUI();
    });

    document.getElementById('log-timer-clear-btn').addEventListener('click', () => {
      state.timerStartMs = null;
      saveTimer(null);
      if (state.timeMode === 'timer') state.timeMode = 'auto45';
      renderTimerAndTimeUI();
    });

    // Amount Not Finished controls
    const nfInput = document.getElementById('input-not-finished');
    nfInput.addEventListener('input', () => renderFeedPreview());

    document.getElementById('nf-minus-btn').addEventListener('click', () => {
      const cur = parseNum(nfInput.value);
      const next = Math.max(0, (cur === null ? 0 : cur) - 5);
      nfInput.value = formatNumberCompact(next);
      renderFeedPreview();
    });

    document.getElementById('nf-plus-btn').addEventListener('click', () => {
      const cur = parseNum(nfInput.value);
      const max = state.settings.bottleAmount || 300;
      const next = Math.min(max, (cur === null ? 0 : cur) + 5);
      nfInput.value = formatNumberCompact(next);
      renderFeedPreview();
    });

    document.querySelectorAll('#nf-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        nfInput.value = btn.dataset.nf;
        renderFeedPreview();
      });
    });

    // Emesis controls
    const emesisInput = document.getElementById('input-emesis');
    const syncEmesisChips = () => {
      const raw = String(emesisInput.value ?? '').trim();
      document.querySelectorAll('#emesis-chips .log-chip').forEach((btn) => {
        const v = btn.dataset.emesis;
        if (v === '') btn.classList.toggle('active', raw === '' || Number(raw) === 0);
        else btn.classList.toggle('active', raw !== '' && Number(raw) === Number(v));
      });
      renderFeedPreview();
    };
    emesisInput.addEventListener('input', syncEmesisChips);

    document.querySelectorAll('#emesis-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        emesisInput.value = btn.dataset.emesis;
        syncEmesisChips();
      });
    });

    // Time Started presets & custom pickers
    const customTimeEl = document.getElementById('input-custom-time');
    const customDateEl = document.getElementById('input-custom-date');

    document.querySelectorAll('#time-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.timeMode;
        state.timeMode = mode;
        if (mode === 'custom' && customTimeEl && customDateEl && !customTimeEl.value) {
          const fallback = new Date(Date.now() - INFERRED_START_OFFSET_MIN * 60000);
          customTimeEl.value = formatTime24h(fallback);
          customDateEl.value = formatDateYmd(fallback);
        }
        renderTimerAndTimeUI();
      });
    });

    if (customTimeEl) customTimeEl.addEventListener('input', renderTimerAndTimeUI);
    if (customDateEl) customDateEl.addEventListener('input', renderTimerAndTimeUI);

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

    // Amount in Bottle (front & center, sticky)
    const bottleInput = document.getElementById('input-bottle-ml');
    const setBottleAmount = (val) => {
      const raw = String(val ?? '').trim();
      if (raw === '') {
        state.settings.bottleAmount = null;
        state.dirtySettings.add('bottleAmount');
        renderSettingsUI();
        return;
      }
      const n = parseNum(raw);
      if (n !== null && n > 0) {
        state.settings.bottleAmount = n;
        state.dirtySettings.add('bottleAmount');
        renderSettingsUI();
      }
    };
    bottleInput.addEventListener('input', () => setBottleAmount(bottleInput.value));
    document.getElementById('bottle-minus-btn').addEventListener('click', () => {
      const cur = state.settings.bottleAmount || state.sheetDefaults.bottleAmount || 95;
      setBottleAmount(Math.max(10, cur - 5));
    });
    document.getElementById('bottle-plus-btn').addEventListener('click', () => {
      const cur = state.settings.bottleAmount || state.sheetDefaults.bottleAmount || 95;
      setBottleAmount(Math.min(300, cur + 5));
    });
    document.querySelectorAll('#bottle-ml-chips .log-chip').forEach((btn) => {
      btn.addEventListener('click', () => setBottleAmount(btn.dataset.bottleMl));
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

    // Keep elapsed time / auto-45m clock preview fresh every 15s
    setInterval(() => {
      renderTimerAndTimeUI();
    }, 15000);

    renderSettingsUI();
    renderTimerAndTimeUI();
    renderFeedPreview();
  }

  document.addEventListener('DOMContentLoaded', () => {
    initControls();
    syncFromSheet(false);
  });
})();
