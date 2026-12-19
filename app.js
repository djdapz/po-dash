(() => {
  'use strict';

  const SHEET_ID = '1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g';
  const RESPONSES_GID = '873090269';
  const CSV_BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${RESPONSES_GID}`;
  const GVIZ_JSONP_BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?gid=${RESPONSES_GID}`;

  const DAY_START_HOUR = 7; // 7:00 AM starts each 24-hour feeding cycle
  const DAY_START_MINUTES = DAY_START_HOUR * 60;
  const DREAM_FEED_START_HOUR = 9; // 9:00 AM -> 12:00 AM (Midnight) window (15 hours)
  const DREAM_FEED_END_HOUR = 24;
  const DREAM_FEED_WINDOW_HOURS = DREAM_FEED_END_HOUR - DREAM_FEED_START_HOUR;
  const DREAM_FEED_START_CYCLE_MIN = (DREAM_FEED_START_HOUR - DAY_START_HOUR) * 60; // 120
  const DREAM_FEED_END_CYCLE_MIN = (DREAM_FEED_END_HOUR - DAY_START_HOUR) * 60; // 1020
  const DREAM_FEED_ML_PER_OZ = 30; // Clinical 30 mL/oz
  const DREAM_FEED_TARGET_OZ = 10;
  const DREAM_FEED_TARGET_ML = DREAM_FEED_TARGET_OZ * DREAM_FEED_ML_PER_OZ; // 300 mL

  function sanitizeEditUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^https:\/\/docs\.google\.com\/forms\//i.test(s)) return s;
    return '';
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
  const INFERRED_START_OFFSET_MIN = 45;
  const TARGET_FEEDS_PER_DAY = 8;
  const LURIE_DAILY_TARGET_ML = 800; // NICU / Lurie Children's 800 mL/day target
  const DOUBLE_SUBMIT_WINDOW_MS = 5 * 60 * 1000;
  const CARRYOVER_WINDOW_MS = 2 * 60 * 60 * 1000;
  const CARRYOVER_EXACT_GRACE_MS = 150 * 60 * 1000; // 2h 30m grace strictly for exact-volume historical continuations
  const CARRYOVER_SOON_MS = 30 * 60 * 1000;
  const CARRYOVER_STALE_EXPIRED_MS = 12 * 60 * 60 * 1000;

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

  const OVERNIGHT_SLOTS = new Set(['1 (12/2 AM)', '2 (4/5 AM)', '8 (11 PM)']);
  const TRIAL_START_SERIAL = Math.floor(Date.UTC(2026, 11, 12) / 86400000); // Dec 12, 2026
  const TRIAL_START_SLOT_ORDER = CANONICAL_SLOTS.indexOf('3 (8 AM)'); // 8 AM feed (index 0 in 7 AM cycle)
  const DEFAULT_EXTRA_EMESIS = { unfort: 7, fort: 40 };
  const EXTRA_EMESIS_STORAGE_KEY = 'po-extra-emesis';
  const EXTRA_EMESIS_MAX = 300;
  const EXTRA_EMESIS_SLIDER_MAX = 120;

  function sanitizeExtraEmesisValue(val, fallback = 0) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(EXTRA_EMESIS_MAX, Math.max(0, Math.round(n)));
  }

  function loadSavedExtraEmesis() {
    try {
      const raw = localStorage.getItem(EXTRA_EMESIS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            unfort: sanitizeExtraEmesisValue(parsed.unfort, DEFAULT_EXTRA_EMESIS.unfort),
            fort: sanitizeExtraEmesisValue(parsed.fort, DEFAULT_EXTRA_EMESIS.fort),
          };
        }
      }
    } catch (_) {
      // Ignore storage errors and fall back to defaults
    }
    return { ...DEFAULT_EXTRA_EMESIS };
  }

  function saveExtraEmesis(extra) {
    try {
      localStorage.setItem(
        EXTRA_EMESIS_STORAGE_KEY,
        JSON.stringify({
          unfort: sanitizeExtraEmesisValue(extra.unfort, DEFAULT_EXTRA_EMESIS.unfort),
          fort: sanitizeExtraEmesisValue(extra.fort, DEFAULT_EXTRA_EMESIS.fort),
        })
      );
    } catch (_) {
      // Ignore storage errors
    }
  }

  const SIENA_DOB_SERIAL = Math.floor(Date.UTC(2026, 9, 1) / 86400000); // Oct 1, 2026
  const OZ_PER_LB = 16;
  const GRAMS_PER_OZ = 28.349523125;
  const DEFAULT_WEIGHT_G = Math.round((10 * OZ_PER_LB + 3.1) * GRAMS_PER_OZ); // 4624 g (10 lb 3.1 oz)
  const WEIGHT_MIN_G = 1000; // 1.0 kg
  const WEIGHT_MAX_G = 20000; // 20.0 kg
  const WEIGHT_STEP_G = 10;
  const WEIGHT_STORAGE_KEY = 'po-weight-g';
  const LEGACY_WEIGHT_OZ_STORAGE_KEY = 'po-weight-oz';

  function sanitizeWeightGrams(val, fallback = DEFAULT_WEIGHT_G) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.min(WEIGHT_MAX_G, Math.max(WEIGHT_MIN_G, n)));
  }

  function loadSavedWeightGrams() {
    try {
      const rawG = localStorage.getItem(WEIGHT_STORAGE_KEY);
      if (rawG !== null && rawG !== '') {
        return sanitizeWeightGrams(rawG, DEFAULT_WEIGHT_G);
      }
      // Migrate any previously saved oz value seamlessly to grams
      const rawOz = localStorage.getItem(LEGACY_WEIGHT_OZ_STORAGE_KEY);
      if (rawOz !== null && rawOz !== '') {
        const ozNum = Number(rawOz);
        if (Number.isFinite(ozNum) && ozNum > 0) {
          return sanitizeWeightGrams(ozNum * GRAMS_PER_OZ, DEFAULT_WEIGHT_G);
        }
      }
    } catch (_) {
      // Ignore storage errors
    }
    return DEFAULT_WEIGHT_G;
  }

  function saveWeightGrams(grams) {
    try {
      localStorage.setItem(WEIGHT_STORAGE_KEY, String(sanitizeWeightGrams(grams, DEFAULT_WEIGHT_G)));
    } catch (_) {
      // Ignore storage errors
    }
  }

  function gramsToLbsOz(grams) {
    const safeGrams = sanitizeWeightGrams(grams, DEFAULT_WEIGHT_G);
    const totalOz = +(safeGrams / GRAMS_PER_OZ).toFixed(1);
    let lbs = Math.floor(totalOz / OZ_PER_LB);
    let oz = +(totalOz - lbs * OZ_PER_LB).toFixed(1);
    if (oz >= OZ_PER_LB) {
      lbs += 1;
      oz = 0;
    }
    return { grams: safeGrams, lbs, oz, totalOz };
  }

  function computeIntakeGuideline(weightGrams = state.weightGrams, refSerial = null) {
    const { grams, lbs, oz, totalOz } = gramsToLbsOz(weightGrams);
    const weightKg = grams / 1000;
    const weightLbs = totalOz / OZ_PER_LB;

    const now = new Date();
    const todaySerial = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const effectiveSerial =
      refSerial !== null && refSerial !== undefined
        ? refSerial
        : state.daily && state.daily.length
          ? state.daily[state.daily.length - 1].serial
          : todaySerial;

    const ageDays = Math.max(0, effectiveSerial - SIENA_DOB_SERIAL);
    const ageMonths = ageDays / 30.4375;

    // AAP / pediatric daily energy & milk volume guidelines by age
    let bracket;
    if (ageMonths < 3) {
      bracket = { ageBand: '0–3 mo', kcalPerKgMin: 100, kcalPerKgMax: 120, mlPerKgMin: 140, mlPerKgMax: 160 };
    } else if (ageMonths < 6) {
      bracket = { ageBand: '3–6 mo', kcalPerKgMin: 90, kcalPerKgMax: 110, mlPerKgMin: 130, mlPerKgMax: 150 };
    } else if (ageMonths < 9) {
      bracket = { ageBand: '6–9 mo', kcalPerKgMin: 80, kcalPerKgMax: 100, mlPerKgMin: 110, mlPerKgMax: 140 };
    } else if (ageMonths < 12) {
      bracket = { ageBand: '9–12 mo', kcalPerKgMin: 80, kcalPerKgMax: 95, mlPerKgMin: 100, mlPerKgMax: 125 };
    } else {
      bracket = { ageBand: '12+ mo', kcalPerKgMin: 75, kcalPerKgMax: 95, mlPerKgMin: 90, mlPerKgMax: 115 };
    }

    const ageLabel = ageDays < 60 ? `${Math.floor(ageDays / 7)} wk` : `${ageMonths.toFixed(1)} mo`;

    return {
      grams,
      lbs,
      oz,
      totalOz,
      weightLbs,
      weightKg,
      ageDays,
      ageMonths,
      ageLabel,
      ...bracket,
      kcalMin: Math.round(weightKg * bracket.kcalPerKgMin),
      kcalMax: Math.round(weightKg * bracket.kcalPerKgMax),
      mlMin: Math.round(weightKg * bracket.mlPerKgMin),
      mlMax: Math.round(weightKg * bracket.mlPerKgMax),
    };
  }

  const VOL_UNIT_STORAGE_KEY = 'po-vol-unit';
  const OVERNIGHT_PLAN_STORAGE_KEY = 'po-overnight-plan';
  const DEFAULT_OVERNIGHT_FEEDS = 2; // 11/12 AM + ~4 AM

  function loadSavedVolUnit() {
    try {
      const saved = localStorage.getItem(VOL_UNIT_STORAGE_KEY);
      if (saved === 'oz' || saved === 'ml') return saved;
    } catch (_) {
      // Ignore storage errors
    }
    return 'ml';
  }

  function saveVolUnit(unit) {
    try {
      localStorage.setItem(VOL_UNIT_STORAGE_KEY, unit === 'oz' ? 'oz' : 'ml');
    } catch (_) {
      // Ignore storage errors
    }
  }

  function sanitizeOvernightFeeds(val) {
    const n = Number(val);
    if (n === 0 || n === 1 || n === 2) return n;
    return DEFAULT_OVERNIGHT_FEEDS;
  }

  function loadSavedOvernightFeeds() {
    try {
      const raw = localStorage.getItem(OVERNIGHT_PLAN_STORAGE_KEY);
      if (raw !== null) return sanitizeOvernightFeeds(raw);
    } catch (_) {
      // Ignore storage errors
    }
    return DEFAULT_OVERNIGHT_FEEDS;
  }

  function saveOvernightFeeds(count) {
    try {
      localStorage.setItem(OVERNIGHT_PLAN_STORAGE_KEY, String(sanitizeOvernightFeeds(count)));
    } catch (_) {
      // Ignore storage errors
    }
  }

  const DISMISSED_WARNINGS_STORAGE_KEY = 'po-dismissed-warnings';

  function loadDismissedWarnings() {
    try {
      const raw = localStorage.getItem(DISMISSED_WARNINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.filter((id) => typeof id === 'string' && id.trim()));
        }
      }
    } catch (_) {
      // Ignore storage errors
    }
    return new Set();
  }

  function saveDismissedWarnings(set) {
    try {
      localStorage.setItem(DISMISSED_WARNINGS_STORAGE_KEY, JSON.stringify(Array.from(set)));
    } catch (_) {
      // Ignore storage errors
    }
  }

  const state = {
    feeds: [],
    daily: [],
    regression: null,
    range: '7', // '7' | '14' | 'all'
    volUnit: loadSavedVolUnit(), // 'ml' | 'oz' (clinical 30 mL/oz)
    overnightFeeds: loadSavedOvernightFeeds(), // 2 (11/12 AM + ~4 AM) | 1 | 0 (daytime only)
    intakeUnit: 'vol', // 'vol' | 'kcal'
    fortUnit: 'kcal', // 'kcal' | 'pct'
    trialScope: 'trial', // 'trial' | 'unfort'
    extraEmesis: loadSavedExtraEmesis(),
    weightGrams: loadSavedWeightGrams(),
    dismissedWarnings: loadDismissedWarnings(),
    expandedDays: new Set(),
    tableDesc: true,
    archiveDirty: true,
    charts: {},
    lastFetchedAt: null,
  };

  function isOzMode() {
    return state.volUnit === 'oz';
  }

  function volUnitLabel() {
    return isOzMode() ? 'oz' : 'mL';
  }

  function toVol(ml, decimals = 1) {
    const n = Number(ml) || 0;
    if (isOzMode()) {
      const factor = Math.pow(10, decimals);
      const v = Math.round((n / DREAM_FEED_ML_PER_OZ) * factor) / factor;
      return Math.abs(v) < 1e-9 ? 0 : v;
    }
    const v = Math.round(n);
    return Math.abs(v) < 1e-9 ? 0 : v;
  }

  function formatVolNum(ml, { decimals = 1, signed = false, ceilMl = false } = {}) {
    const n = Number(ml) || 0;
    if (isOzMode()) {
      const raw = n / DREAM_FEED_ML_PER_OZ;
      const factor = Math.pow(10, decimals);
      const rounded = ceilMl ? Math.ceil(raw * factor) / factor : Math.round(raw * factor) / factor;
      const clean = Math.abs(rounded) < 1e-9 ? 0 : rounded;
      const sign = signed && clean > 0 ? '+' : '';
      return `${sign}${clean.toFixed(decimals)}`;
    }
    const rounded = ceilMl ? Math.ceil(n) : Math.round(n);
    const clean = Math.abs(rounded) < 1e-9 ? 0 : rounded;
    const sign = signed && clean > 0 ? '+' : '';
    return `${sign}${clean}`;
  }

  function formatVol(ml, { decimals = 1, signed = false, suffix = '', ceilMl = false } = {}) {
    return `${formatVolNum(ml, { decimals, signed, ceilMl })} ${volUnitLabel()}${suffix}`;
  }

  function formatVolRange(minMl, maxMl, suffix = '') {
    return `${formatVolNum(minMl)}–${formatVolNum(maxMl)} ${volUnitLabel()}${suffix}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- Theme helpers ---
  function isDarkMode() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return true;
    if (attr === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  const CHART_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif';

  function getPalette() {
    const dark = isDarkMode();
    return {
      muted: dark ? '#9ba4ae' : '#56606b',
      grid: dark ? 'rgba(232, 235, 239, 0.07)' : 'rgba(22, 25, 29, 0.06)',
      crosshair: dark ? 'rgba(155, 164, 174, 0.35)' : 'rgba(86, 96, 107, 0.25)',
      tooltipBg: dark ? '#21252a' : '#ffffff',
      tooltipBorder: dark ? '#3c434b' : '#c8ced6',
      tooltipTitle: dark ? '#e8ebef' : '#16191d',
      tooltipBody: dark ? '#9ba4ae' : '#56606b',
      tooltipFooter: dark ? '#6e7782' : '#7c8691',
      primary: dark ? '#6db2d1' : '#1e5c78',
      onPrimary: dark ? '#111315' : '#ffffff',
      best: dark ? '#56be8c' : '#227a52',
      worst: dark ? '#e2786d' : '#c2463a',
      rangeFill: dark ? 'rgba(109, 178, 209, 0.12)' : 'rgba(30, 92, 120, 0.08)',
      targetBandFill: dark ? 'rgba(86, 190, 140, 0.12)' : 'rgba(34, 122, 82, 0.08)',
      targetBandBorder: dark ? 'rgba(86, 190, 140, 0.44)' : 'rgba(34, 122, 82, 0.40)',
      trend: dark ? '#9aa4d6' : '#5c6696',
      emesisBar: dark ? 'rgba(226, 120, 109, 0.62)' : 'rgba(194, 70, 58, 0.62)',
      emesisBarHover: dark ? 'rgba(226, 120, 109, 0.85)' : 'rgba(194, 70, 58, 0.85)',
      emesisBarBorder: dark ? '#e2786d' : '#c2463a',
      digestedPoBar: dark ? 'rgba(109, 178, 209, 0.88)' : 'rgba(30, 92, 120, 0.88)',
      digestedPoHover: dark ? '#6db2d1' : '#1e5c78',
      digestedTubeBar: dark ? 'rgba(154, 164, 214, 0.56)' : 'rgba(92, 102, 150, 0.48)',
      digestedTubeHover: dark ? 'rgba(154, 164, 214, 0.80)' : 'rgba(92, 102, 150, 0.72)',
      digestedEmesisBar: dark ? 'rgba(226, 120, 109, 0.68)' : 'rgba(194, 70, 58, 0.68)',
      digestedEmesisHover: dark ? '#e2786d' : '#c2463a',
      betweenFeedEmesisBar: dark ? 'rgba(226, 120, 109, 0.36)' : 'rgba(194, 70, 58, 0.34)',
      betweenFeedEmesisHover: dark ? 'rgba(226, 120, 109, 0.56)' : 'rgba(194, 70, 58, 0.52)',
      discardedBar: dark ? 'rgba(155, 164, 174, 0.28)' : 'rgba(140, 149, 159, 0.34)',
      discardedHover: dark ? 'rgba(155, 164, 174, 0.46)' : 'rgba(140, 149, 159, 0.52)',
      pillBg: dark ? 'rgba(24, 27, 31, 0.92)' : 'rgba(255, 255, 255, 0.92)',
    };
  }

  // --- RFC-4180 CSV parser (handles quoted commas & embedded newlines) ---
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

  // --- Date utilities (UTC day-serial based to avoid DST/timezone drift) ---
  function parseDateParts(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (!s) return null;

    // Match M/D/YYYY [H:MM:SS [AM|PM]]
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

    // Match YYYY-MM-DD [HH:MM:SS]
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

  function buildDateInfo(year, month, day, hour = 0, minute = 0, second = 0, hasTime = false) {
    const serial = Math.floor(Date.UTC(year, month - 1, day) / 86400000);
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const shortLabel = `${month}/${day}`;
    const dateObj = new Date(year, month - 1, day, hour, minute, second);
    return { year, month, day, serial, key, shortLabel, dateObj, hasTime };
  }

  function serialToDateInfo(serial) {
    const d = new Date(Math.floor(serial) * 86400000);
    return buildDateInfo(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function formatMonthDayYear(info) {
    return `${MONTH_NAMES[info.month - 1]} ${info.day}, ${info.year}`;
  }

  function formatMonthDay(info) {
    return `${MONTH_NAMES[info.month - 1]} ${info.day}`;
  }

  function formatTime(dateObj) {
    return dateObj.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function formatPct(val, digits = 1) {
    if (val === null || val === undefined || Number.isNaN(val)) return '—';
    return `${(val * 100).toFixed(digits)}%`;
  }

  function parseNum(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val).replace(/,/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  const ML_PER_OZ = 29.5735;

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
    const wrapped = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
    // Aligned to 7:00 AM (420 min) cycle boundary:
    // 00:00–03:29 -> 1 (12/2 AM), 03:30–06:59 -> 2 (4/5 AM) [prior cycle day]
    // 07:00–09:29 -> 3 (8 AM), 09:30–12:29 -> 4 (11 AM), ..., 21:30–23:59 -> 8 (11 PM)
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

    // Match H:MM[:SS] [AM|PM]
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

    // Match H AM|PM (e.g., "8 PM", "11am")
    m = s.match(/^(\d{1,2})\s*(AM|PM)$/i);
    if (m) {
      let hour = Number(m[1]);
      const ampm = m[2].toUpperCase();
      if (hour < 1 || hour > 12) return null;
      if (ampm === 'PM' && hour < 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
      return { hour, minute: 0, totalMinutes: hour * 60 };
    }

    // Match full Google Sheets/Forms time-only serial formatted as date+time (e.g. 12/30/1899 14:15:00)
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

  /**
   * Resolves effective 7:00 AM cycle date, start time, and canonical 3-hour window:
   *  1. Explicit clock time in Time Started (e.g. "2:15 PM") -> exact clock time; times < 7:00 AM roll onto prior cycle day
   *  2. Explicit legacy numbered slot (e.g. "3 (8 AM)") -> slots 1 (12/2 AM) & 2 (4/5 AM) roll onto prior cycle day
   *  3. Blank Time Started -> infers Timestamp - 45 min, then rolls times < 7:00 AM onto prior cycle day
   */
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

    // Blank Time Started: assume feed started 45 minutes before submission Timestamp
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

  // Normalize Milk Fortification values strictly from sheet text (no hardcoded baseline defaults).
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

  // --- Data processing (exact parity with spreadsheet formulas + chronological carry-forward) ---
  function gvizCellToString(cell) {
    if (!cell) return '';
    if (cell.f !== undefined && cell.f !== null && String(cell.f).trim() !== '') {
      return String(cell.f);
    }
    if (cell.v === undefined || cell.v === null) return '';
    const v = cell.v;
    if (typeof v === 'string') {
      // Handle gviz Date(year, zeroBasedMonth, day[, hour, min, sec]) when formatted string is absent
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
      const cells = (r && Array.isArray(r.c)) ? r.c : [];
      return headers.map((_, i) => gvizCellToString(cells[i]));
    });
    return [headers, ...dataRows];
  }

  function processCSV(csvText) {
    return processRows(parseCSV(csvText));
  }

  function processRows(rawRows) {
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

    // Pass 1: parse raw rows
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

      const rawBottleAmount = parseNum(r[idx.bottle]);
      const rawNotFinished = parseNum(r[idx.notFinished]);
      const rawEmesis = idx.emesis >= 0 ? parseNum(r[idx.emesis]) : null;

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
        rawBottleAmount,
        rawNotFinished,
        rawEmesis,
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

    // Sort in chronological feed order (date -> feed window -> time of day -> timestamp)
    // so backfills and cue-based entries inherit prior state accurately and never overwrite later days.
    rawFeeds.sort(
      (a, b) =>
        a.serial - b.serial ||
        a.slotOrder - b.slotOrder ||
        a.sortMinutes - b.sortMinutes ||
        a.timestamp - b.timestamp ||
        a.rowIndex - b.rowIndex
    );

    // Pass 2: propagate Change columns chronologically (starts empty — NO hardcoded baselines!)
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
      // Carry Over is a one-off event for a single feed — never carries forward onto subsequent rows
      const leftoverAction = isCarryOverRaw ? f.rawLeftoverAction : carryLeftoverAction;
      const fortification = carryFortification;

      // Event columns: blank always means 0 (never carried forward)
      const amountNotFinished = f.rawNotFinished !== null ? f.rawNotFinished : 0;
      const emesis = f.rawEmesis !== null ? f.rawEmesis : 0;

      const isCarryOver = leftoverAction.toLowerCase().includes('carry');
      const isDiscarded = !isCarryOver && leftoverAction.toLowerCase().includes('discard');
      const amountCarriedOver = isCarryOver ? amountNotFinished : 0;
      const amountDiscarded = isDiscarded ? amountNotFinished : 0;
      const amountTubed = !isCarryOver && !isDiscarded ? amountNotFinished : 0;

      // Exclude carried-over milk from effective offered volume so it is neither penalized nor double-counted on the next feed
      const amountEffectiveBottle = Math.max(0, amountBottle - amountCarriedOver);
      const amountPO = amountBottle - amountNotFinished;
      const pctPO = amountEffectiveBottle > 0 ? amountPO / amountEffectiveBottle : null;

      // Confirmed formula: Amount Digested = Effective Offered - Amount Discarded - Emesis
      // (Tubed leftovers enter the stomach and are NOT subtracted; carried-over milk stayed in the bottle.)
      const amountEntered = Math.max(0, amountEffectiveBottle - amountDiscarded);
      const amountDigested = Math.max(0, amountEffectiveBottle - amountDiscarded - emesis);
      const pctTargetDigested = amountEffectiveBottle > 0 ? amountDigested / amountEffectiveBottle : null;
      const pctHeldDown = amountEntered > 0 ? Math.max(0, amountEntered - emesis) / amountEntered : 1;

      // Proportional PO vs. Tube split of digested volume (sums strictly to amountDigested)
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

    // Link carry-over chains strictly: trust explicit "Used Carryover" (Yes/No) first;
    // for blank historical rows, require bottle >= carryover AND elapsed time from origin <= 2h
    // (2h 30m grace strictly for exact-volume leftover-only continuations).
    // If the leftover was NOT used, retroactively reclassify it as expired/unused discarded volume.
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

    // Group by feed date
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

        // Slot breakdown for pivot charts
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

    // Weighted linear regression on daily avgPct (exact parity with Aggs!N & Dashboard_Data)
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

  function getVisibleDays() {
    if (state.range === 'all') return state.daily;
    const n = Number(state.range);
    if (!Number.isFinite(n) || n <= 0) return state.daily;
    return state.daily.slice(-n);
  }

  function getActiveSlots(days) {
    const present = new Set();
    for (const d of days) {
      for (const slot of d.bySlot.keys()) present.add(slot);
    }
    const ordered = CANONICAL_SLOTS.filter((s) => present.has(s));
    for (const s of present) {
      if (!ordered.includes(s)) ordered.push(s);
    }
    return ordered;
  }

  // --- Tooltip dismissal helpers (only one inspection box open at a time) ---
  function dismissChartTooltip(chart) {
    if (!chart) return;
    const active = chart.tooltip?.getActiveElements?.() || [];
    const activeEls = chart.getActiveElements?.() || [];
    if (!active.length && !activeEls.length) return;
    chart.setActiveElements([]);
    if (chart.tooltip && typeof chart.tooltip.setActiveElements === 'function') {
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
    }
    chart.update('none');
  }

  function dismissAllTooltips(exceptChart = null) {
    for (const key of Object.keys(state.charts)) {
      const ch = state.charts[key];
      if (ch && ch !== exceptChart) {
        dismissChartTooltip(ch);
      }
    }
  }

  // Ensures at most one chart tooltip is active across the whole dashboard
  const singleTooltipPlugin = {
    id: 'singleTooltip',
    afterEvent(chart, args) {
      const evType = args?.event?.type;
      if (evType === 'mousemove' || evType === 'click' || evType === 'touchstart' || evType === 'touchmove') {
        const active = chart.tooltip?.getActiveElements?.() || [];
        if (active.length) {
          dismissAllTooltips(chart);
        }
      }
    },
  };

  // --- Stock-graph vertical crosshair plugin ---
  const crosshairPlugin = {
    id: 'stockCrosshair',
    afterDatasetsDraw(chart) {
      if (!chart.options.plugins?.stockCrosshair?.enabled) return;
      const active = chart.tooltip?.getActiveElements?.() || [];
      if (!active.length) return;

      const x = active[0].element?.x;
      if (typeof x !== 'number' || Number.isNaN(x)) return;

      const { ctx, chartArea } = chart;
      const palette = getPalette();

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = palette.crosshair;
      ctx.moveTo(x, chartArea.top);
      ctx.lineTo(x, chartArea.bottom);
      ctx.stroke();
      ctx.restore();
    },
  };

  // --- Horizontal milestone / goal reference line plugin (e.g., 80% PO) ---
  const goalLinesPlugin = {
    id: 'goalLines',
    afterDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.goalLines;
      if (!cfg || !cfg.enabled) return;
      const yScale = chart.scales.y;
      if (!yScale) return;

      const { ctx, chartArea } = chart;
      const palette = getPalette();
      const y = yScale.getPixelForValue(cfg.value ?? 80);
      if (y < chartArea.top || y > chartArea.bottom) return;

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = palette.best;
      ctx.globalAlpha = 0.65;
      ctx.moveTo(chartArea.left, y);
      ctx.lineTo(chartArea.right, y);
      ctx.stroke();

      if (cfg.label) {
        ctx.globalAlpha = 0.95;
        ctx.font = `600 10px ${CHART_FONT}`;
        const textW = ctx.measureText(cfg.label).width;
        const padX = 6;
        const boxW = textW + padX * 2;
        const boxH = 16;
        const boxX = chartArea.right - boxW - 4;
        const boxY = y - boxH - 3;

        ctx.fillStyle = palette.pillBg;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(boxX, boxY, boxW, boxH, 4);
        } else {
          ctx.rect(boxX, boxY, boxW, boxH);
        }
        ctx.fill();
        ctx.fillStyle = palette.best;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.label, chartArea.right - 4 - padX, boxY + boxH / 2 + 0.5);
      }
      ctx.restore();
    },
  };

  // --- Episode-count pill labels above Emesis by Feed Window bars ---
  const emesisEpisodeLabelsPlugin = {
    id: 'emesisEpisodeLabels',
    afterDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.emesisEpisodeLabels;
      if (!cfg || !cfg.enabled || !Array.isArray(cfg.labels)) return;
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data) return;

      const { ctx, chartArea } = chart;
      const palette = getPalette();

      ctx.save();
      ctx.font = `600 10px ${CHART_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';

      meta.data.forEach((bar, i) => {
        const text = cfg.labels[i];
        if (!text || !bar) return;
        const y = Math.max(chartArea.top + 12, bar.y - 4);
        ctx.fillStyle = palette.muted;
        ctx.fillText(text, bar.x, y);
      });
      ctx.restore();
    },
  };

  // --- Direct value callouts on single-axis Fortification stacked bars ---
  const fortBarLabelsPlugin = {
    id: 'fortBarLabels',
    afterDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.fortBarLabels;
      if (!cfg || !cfg.enabled || !Array.isArray(cfg.items)) return;

      const digMeta = chart.getDatasetMeta(0);
      if (!digMeta || !digMeta.data) return;

      const { ctx, chartArea } = chart;
      const palette = getPalette();

      ctx.save();
      ctx.textAlign = 'center';

      digMeta.data.forEach((digBar, i) => {
        const item = cfg.items[i];
        if (!item || !digBar) return;

        // 1. Inside Digested bar: bold digested amount + % held
        const barH = Math.abs(digBar.base - digBar.y);
        if (barH >= 28) {
          const midY = (digBar.y + digBar.base) / 2;
          ctx.fillStyle = palette.onPrimary;
          ctx.textBaseline = 'middle';
          ctx.font = `700 12px ${CHART_FONT}`;
          if (barH >= 48 && item.subLabel) {
            ctx.globalAlpha = 1;
            ctx.fillText(item.digLabel, digBar.x, midY - 7);
            ctx.font = `600 10px ${CHART_FONT}`;
            ctx.globalAlpha = 0.8;
            ctx.fillText(item.subLabel, digBar.x, midY + 8);
            ctx.globalAlpha = 1;
          } else {
            ctx.fillText(item.digLabel, digBar.x, midY);
          }
        }

        // 2. Above the topmost stacked segment: total offered
        let topY = digBar.y;
        for (let dsIdx = 1; dsIdx < chart.data.datasets.length; dsIdx++) {
          const m = chart.getDatasetMeta(dsIdx);
          if (m && !m.hidden && m.data[i] && chart.data.datasets[dsIdx].data[i] > 0) {
            if (m.data[i].y < topY) topY = m.data[i].y;
          }
        }
        if (item.topLabel) {
          const y = Math.max(chartArea.top + 12, topY - 6);
          ctx.font = `600 10.5px ${CHART_FONT}`;
          ctx.fillStyle = palette.muted;
          ctx.textBaseline = 'bottom';
          ctx.fillText(item.topLabel, digBar.x, y);
        }
      });

      ctx.restore();
    },
  };

  // --- Shaded pediatric intake goal band drawn behind bars (Fortification Impact) ---
  const targetRangeBandPlugin = {
    id: 'targetRangeBand',
    beforeDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.targetRangeBand;
      if (!cfg || !cfg.enabled) return;
      const yScale = chart.scales.y;
      if (!yScale) return;

      const { ctx, chartArea } = chart;
      const lowVal = cfg.min;
      const highVal = cfg.max;
      if (!Number.isFinite(lowVal) || !Number.isFinite(highVal) || highVal <= lowVal) return;

      const yTop = Math.max(chartArea.top, yScale.getPixelForValue(highVal));
      const yBot = Math.min(chartArea.bottom, yScale.getPixelForValue(lowVal));
      if (yBot <= yTop) return;

      const palette = getPalette();

      ctx.save();
      ctx.fillStyle = palette.targetBandFill;
      ctx.fillRect(chartArea.left, yTop, chartArea.right - chartArea.left, yBot - yTop);

      ctx.strokeStyle = palette.targetBandBorder;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 4]);
      for (const yLine of [yTop, yBot]) {
        if (yLine > chartArea.top + 1 && yLine < chartArea.bottom - 1) {
          ctx.beginPath();
          ctx.moveTo(chartArea.left, yLine);
          ctx.lineTo(chartArea.right, yLine);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.restore();
    },
    afterDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.targetRangeBand;
      if (!cfg || !cfg.enabled || !cfg.label) return;
      const yScale = chart.scales.y;
      if (!yScale) return;

      const { ctx, chartArea } = chart;
      const yTop = Math.max(chartArea.top, yScale.getPixelForValue(cfg.max));
      const palette = getPalette();

      ctx.save();
      ctx.font = `600 10px ${CHART_FONT}`;
      const textW = ctx.measureText(cfg.label).width;
      const padX = 6;
      const boxW = textW + padX * 2;
      const boxH = 16;
      const boxX = chartArea.right - boxW - 4;
      const boxY = Math.max(chartArea.top + 2, yTop - boxH - 3);

      ctx.fillStyle = palette.pillBg;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(boxX, boxY, boxW, boxH, 4);
      } else {
        ctx.rect(boxX, boxY, boxW, boxH);
      }
      ctx.fill();

      ctx.fillStyle = palette.best;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.label, chartArea.right - 4 - padX, boxY + boxH / 2 + 0.5);
      ctx.restore();
    },
  };

  Chart.register(
    singleTooltipPlugin,
    crosshairPlugin,
    goalLinesPlugin,
    emesisEpisodeLabelsPlugin,
    fortBarLabelsPlugin,
    targetRangeBandPlugin
  );

  // --- KPI rendering ---
  function computeRollingStats(daily, windowDays) {
    const slice = daily.slice(-windowDays);
    if (!slice.length) return null;
    const sumFed = slice.reduce((s, d) => s + d.totalFed, 0);
    const sumPO = slice.reduce((s, d) => s + d.totalPO, 0);

    // For daily volume & calorie averages, exclude an in-progress partial latest day
    // so morning feeds don't artificially drag down full-day intake totals.
    const latest = daily[daily.length - 1];
    const isLatestPartial = daily.length > 1 && latest.weight < 0.9;
    const completedDays = isLatestPartial ? daily.slice(0, -1) : daily;
    const volSlice = completedDays.slice(-windowDays);
    const sumDigested = volSlice.reduce((s, d) => s + d.totalDigested, 0);
    const sumVolFed = volSlice.reduce((s, d) => s + d.totalFed, 0);
    const sumEmesis = volSlice.reduce((s, d) => s + d.emesis, 0);
    const sumFeeds = volSlice.reduce((s, d) => s + d.feedCount, 0);
    const kcalDays = volSlice.filter((d) => d.totalDigestedKcal !== null && d.totalDigestedKcal !== undefined);
    const sumKcal = kcalDays.reduce((s, d) => s + d.totalDigestedKcal, 0);

    return {
      count: slice.length,
      pctPO: sumFed > 0 ? sumPO / sumFed : null,
      volCount: volSlice.length,
      isFullDaysOnly: isLatestPartial,
      avgDigestedMl: volSlice.length ? sumDigested / volSlice.length : 0,
      avgDigestedKcal: kcalDays.length ? sumKcal / kcalDays.length : null,
      kcalCount: kcalDays.length,
      avgFeedsPerDay: volSlice.length ? sumFeeds / volSlice.length : 0,
      avgPctTargetDigested: sumVolFed > 0 ? sumDigested / sumVolFed : null,
      avgEmesisMl: volSlice.length ? sumEmesis / volSlice.length : 0,
    };
  }

  // Schedule-weighted 7:00 AM -> 7:00 AM pace constants (cycle minutes from 7:00 AM)
  const DAYTIME_END_CYCLE_MIN = 16 * 60; // 11:00 PM (960 min)
  const LATE_NIGHT_WINDOW_START_MIN = 15.5 * 60; // 10:30 PM (930 min) — detects 11/12 AM feed
  const LATE_NIGHT_PACE_END_MIN = 18 * 60; // 1:00 AM (1080 min)
  const LATE_NIGHT_WINDOW_END_MIN = 19 * 60; // 2:00 AM (1140 min) — boundary between 11/12 AM & ~4 AM feeds
  const EARLY_AM_PACE_START_MIN = 20.5 * 60; // 3:30 AM (1230 min)
  const EARLY_AM_PACE_END_MIN = 23 * 60; // 6:00 AM (1380 min)
  const NIGHT_FEED_SHARE = 0.125; // 1/8 of daily goal per planned overnight feed (2 feeds = 25% overnight, 75% by 11 PM)

  /**
   * Computes a schedule-weighted cumulative pace fraction [0, 1] across the 7 AM -> 7 AM cycle.
   * - 2 overnight feeds (default: 11/12 AM + ~4 AM): 75% daytime (7 AM–11 PM), +12.5% (11 PM–1 AM),
   *   sleep plateau (1 AM–3:30 AM), +12.5% (3:30 AM–6 AM).
   * - 1 overnight feed: 87.5% daytime (7 AM–11 PM), +12.5% overnight (11 PM–6 AM).
   * - 0 overnight feeds (daytime only): 100% daytime (7 AM–11 PM).
   */
  function computeWeightedCycleFraction(elapsedMinutes, overnightFeeds = state.overnightFeeds) {
    const plan = sanitizeOvernightFeeds(overnightFeeds);
    const m = Math.max(0, Math.min(24 * 60, Number(elapsedMinutes) || 0));
    const nightShare = plan * NIGHT_FEED_SHARE;
    const daytimeShare = 1 - nightShare;

    let fraction = 0;
    let phase = 'daytime';
    if (plan === 2) {
      if (m <= DAYTIME_END_CYCLE_MIN) {
        fraction = (m / DAYTIME_END_CYCLE_MIN) * daytimeShare;
        phase = 'daytime';
      } else if (m <= LATE_NIGHT_PACE_END_MIN) {
        const t = (m - DAYTIME_END_CYCLE_MIN) / (LATE_NIGHT_PACE_END_MIN - DAYTIME_END_CYCLE_MIN);
        fraction = daytimeShare + t * NIGHT_FEED_SHARE;
        phase = 'late_night';
      } else if (m <= EARLY_AM_PACE_START_MIN) {
        fraction = daytimeShare + NIGHT_FEED_SHARE;
        phase = 'sleep';
      } else if (m <= EARLY_AM_PACE_END_MIN) {
        const t = (m - EARLY_AM_PACE_START_MIN) / (EARLY_AM_PACE_END_MIN - EARLY_AM_PACE_START_MIN);
        fraction = daytimeShare + NIGHT_FEED_SHARE + t * NIGHT_FEED_SHARE;
        phase = 'early_am';
      } else {
        fraction = 1;
        phase = 'pre_reset';
      }
    } else if (plan === 1) {
      if (m <= DAYTIME_END_CYCLE_MIN) {
        fraction = (m / DAYTIME_END_CYCLE_MIN) * daytimeShare;
        phase = 'daytime';
      } else if (m <= EARLY_AM_PACE_END_MIN) {
        const t = (m - DAYTIME_END_CYCLE_MIN) / (EARLY_AM_PACE_END_MIN - DAYTIME_END_CYCLE_MIN);
        fraction = daytimeShare + t * nightShare;
        phase = 'overnight';
      } else {
        fraction = 1;
        phase = 'pre_reset';
      }
    } else {
      if (m <= DAYTIME_END_CYCLE_MIN) {
        fraction = m / DAYTIME_END_CYCLE_MIN;
        phase = 'daytime';
      } else {
        fraction = 1;
        phase = 'overnight';
      }
    }

    return {
      overnightFeeds: plan,
      fraction: Math.max(0, Math.min(1, fraction)),
      daytimeShare,
      nightShare,
      phase,
    };
  }

  function formatFeedShortTime(f) {
    if (!f) return '';
    if (f.timeSource === 'inferred' && f.hasStartTime && f.startTime) {
      return `~${formatTime(f.startTime)}`;
    }
    if (f.timeSource === 'clock' && f.hasStartTime && f.startTime) {
      return formatTime(f.startTime);
    }
    if (f.hasTimestampTime) return formatTime(f.timestamp);
    return f.slot || '';
  }

  function computeOvernightPlanStatus(
    activeFeeds,
    elapsedMinutes,
    overnightFeeds = state.overnightFeeds,
    isActiveCycle = true
  ) {
    const plan = sanitizeOvernightFeeds(overnightFeeds);
    const feeds = activeFeeds || [];
    const m = Math.max(0, Number(elapsedMinutes) || 0);

    const buildSlot = (id, label, matchingFeeds, windowEndMin) => {
      const digestedMl = matchingFeeds.reduce((s, f) => s + f.amountDigested, 0);
      const done = matchingFeeds.length > 0;
      const missed = !done && (!isActiveCycle || m >= windowEndMin);
      const firstFeed = matchingFeeds[0] || null;
      return {
        id,
        label,
        done,
        missed,
        digestedMl,
        timeLabel: firstFeed ? formatFeedShortTime(firstFeed) : '',
      };
    };

    let slots = [];
    let summaryLabel = 'Daytime only';
    let pillText = '0 night feeds';
    let daytimePctLabel = '100%';

    if (plan === 2) {
      const lateNight = feeds.filter(
        (f) => f.sortMinutes >= LATE_NIGHT_WINDOW_START_MIN && f.sortMinutes < LATE_NIGHT_WINDOW_END_MIN
      );
      const earlyAm = feeds.filter((f) => f.sortMinutes >= LATE_NIGHT_WINDOW_END_MIN);
      slots = [
        buildSlot('late_night', '11/12 AM', lateNight, LATE_NIGHT_WINDOW_END_MIN),
        buildSlot('early_am', '~4 AM', earlyAm, EARLY_AM_PACE_END_MIN),
      ];
      summaryLabel = '11/12 AM + ~4 AM';
      pillText = '2 night feeds';
      daytimePctLabel = '75%';
    } else if (plan === 1) {
      const nightFeeds = feeds.filter((f) => f.sortMinutes >= LATE_NIGHT_WINDOW_START_MIN);
      slots = [buildSlot('overnight', '1 overnight', nightFeeds, EARLY_AM_PACE_END_MIN)];
      summaryLabel = '1 overnight feed';
      pillText = '1 night feed';
      daytimePctLabel = '87.5%';
    }

    const doneCount = slots.filter((s) => s.done).length;
    const remainingSlots = isActiveCycle ? slots.filter((s) => !s.done && !s.missed) : [];

    return {
      overnightFeeds: plan,
      slots,
      doneCount,
      remainingCount: remainingSlots.length,
      remainingSlots,
      summaryLabel,
      pillText,
      daytimePctLabel,
    };
  }

  function computeDailyCaloriePace(
    daily,
    weightGrams = state.weightGrams,
    now = new Date(),
    overnightFeeds = state.overnightFeeds
  ) {
    if (!daily || !daily.length) return null;
    const latest = daily[daily.length - 1];
    const cycle = getCurrentCycleWindow(now);
    const isCurrentCycle = latest.serial === cycle.cycleSerial;
    const isFreshCycleEmpty = latest.serial === cycle.cycleSerial - 1;
    const isActiveCycle = isCurrentCycle || isFreshCycleEmpty;
    const isComplete = !isActiveCycle;

    const activeSerial = isActiveCycle ? cycle.cycleSerial : latest.serial;
    const activeDateInfo = isActiveCycle ? cycle.cycleDateInfo : latest.dateInfo;
    const guideline = computeIntakeGuideline(weightGrams, activeSerial);

    const activeFeeds = isFreshCycleEmpty ? [] : latest.feeds;
    const actualMl = isFreshCycleEmpty ? 0 : latest.totalDigested;
    const totalFed = isFreshCycleEmpty ? 0 : latest.totalFed;
    const feedCount = isFreshCycleEmpty ? 0 : latest.feedCount;

    const elapsedMs = isActiveCycle ? cycle.elapsedMs : cycle.totalMs;
    const remainingMs = isActiveCycle ? cycle.remainingMs : 0;
    const elapsedFraction = isActiveCycle ? cycle.elapsedFraction : 1;
    const elapsedMinutes = elapsedMs / 60000;
    const remainingHours = remainingMs / 3600000;

    // Schedule-weighted pace across 7:00 AM -> 7:00 AM based on planned overnight feeds (default: 11/12 AM + ~4 AM)
    const weightedPace = computeWeightedCycleFraction(elapsedMinutes, overnightFeeds);
    const paceFraction = isActiveCycle ? weightedPace.fraction : 1;
    const overnightPlan = computeOvernightPlanStatus(
      activeFeeds,
      elapsedMinutes,
      weightedPace.overnightFeeds,
      isActiveCycle
    );
    const daytimeTargetMl = guideline.mlMin * weightedPace.daytimeShare;
    const perNightFeedMl =
      weightedPace.overnightFeeds > 0
        ? (guideline.mlMin * weightedPace.nightShare) / weightedPace.overnightFeeds
        : 0;

    const expectedByNowMl = guideline.mlMin * paceFraction;
    const paceDeltaMl = actualMl - expectedByNowMl;
    const mlToMin = Math.max(0, guideline.mlMin - actualMl);
    const mlToMax = Math.max(0, guideline.mlMax - actualMl);
    const mlPerHourForVolMin = remainingHours > 0 && mlToMin > 0 ? mlToMin / remainingHours : 0;
    const mlPerRemainingNightFeed =
      overnightPlan.remainingCount > 0 && mlToMin > 0 ? mlToMin / overnightPlan.remainingCount : 0;

    // Lurie NICU 800 mL/day pace (schedule-weighted on the same 7 AM cycle curve)
    const lurieDailyTargetMl = LURIE_DAILY_TARGET_ML;
    const lurieExpectedByNowMl = lurieDailyTargetMl * paceFraction;
    const luriePaceDeltaMl = actualMl - lurieExpectedByNowMl;
    const lurieToTargetMl = Math.max(0, lurieDailyTargetMl - actualMl);

    // Yesterday's pace: actual cumulative digested on the immediately prior 7 AM cycle by this exact clock time
    const yesterdayDay = daily.find((d) => d.serial === activeSerial - 1) || null;
    const hasYesterdayPace = Boolean(yesterdayDay);
    let yesterdayByNowMl = null;
    let yesterdayByNowFeeds = 0;
    let yesterdayTotalMl = null;
    let yesterdayPaceDeltaMl = null;
    if (yesterdayDay) {
      yesterdayTotalMl = yesterdayDay.totalDigested;
      if (isActiveCycle) {
        const yFeeds = yesterdayDay.feeds.filter((f) => f.sortMinutes <= elapsedMinutes);
        yesterdayByNowMl = yFeeds.reduce((s, f) => s + f.amountDigested, 0);
        yesterdayByNowFeeds = yFeeds.length;
      } else {
        yesterdayByNowMl = yesterdayDay.totalDigested;
        yesterdayByNowFeeds = yesterdayDay.feedCount;
      }
      yesterdayPaceDeltaMl = actualMl - yesterdayByNowMl;
    }

    let volStatus;
    let volStatusLabel;
    if (isComplete) {
      if (actualMl >= guideline.mlMin && actualMl <= guideline.mlMax) {
        volStatus = 'good';
        volStatusLabel = '✓ In Daily Goal';
      } else if (actualMl > guideline.mlMax) {
        volStatus = 'good';
        volStatusLabel = '✓ Above Daily Goal';
      } else if (actualMl >= guideline.mlMin * 0.9) {
        volStatus = 'mid';
        volStatusLabel = 'Just Under Goal';
      } else {
        volStatus = 'warn';
        volStatusLabel = 'Below Daily Goal';
      }
    } else if (mlToMin <= 0) {
      volStatus = 'good';
      volStatusLabel = actualMl > guideline.mlMax ? '✓ Above Daily Goal' : '✓ Daily Goal Hit';
    } else if (paceDeltaMl >= -guideline.mlMin * 0.04) {
      volStatus = 'good';
      volStatusLabel = 'On Track · Daily Goal';
    } else if (paceDeltaMl >= -guideline.mlMin * 0.15) {
      volStatus = 'mid';
      volStatusLabel = 'Close · Daily Goal';
    } else {
      volStatus = 'warn';
      volStatusLabel = 'Behind · Daily Goal';
    }

    // Find latest recorded fortification density across active day (or recent feeds if fresh empty morning cycle)
    const activeKcalFeeds = activeFeeds.filter((f) => f.digestedKcal !== null);
    let refKcalFeed = activeKcalFeeds.length ? activeKcalFeeds[activeKcalFeeds.length - 1] : null;
    if (!refKcalFeed) {
      for (let i = daily.length - 1; i >= 0 && !refKcalFeed; i--) {
        const kf = daily[i].feeds.filter((f) => f.digestedKcal !== null);
        if (kf.length) refKcalFeed = kf[kf.length - 1];
      }
    }

    if (!refKcalFeed) {
      const mlNeededForMin = Math.max(0, Math.ceil(mlToMin));
      return {
        hasKcal: false,
        latest,
        activeDateInfo,
        isActiveCycle,
        isFreshCycleEmpty,
        isComplete,
        cycle,
        now,
        guideline,
        actualMl,
        totalFed,
        feedCount,
        elapsedMs,
        remainingMs,
        elapsedFraction,
        elapsedMinutes,
        paceFraction,
        weightedPace,
        overnightPlan,
        daytimeTargetMl,
        perNightFeedMl,
        mlPerRemainingNightFeed,
        remainingHours,
        expectedByNowMl,
        paceDeltaMl,
        lurieDailyTargetMl,
        lurieExpectedByNowMl,
        luriePaceDeltaMl,
        lurieToTargetMl,
        hasYesterdayPace,
        yesterdayByNowMl,
        yesterdayByNowFeeds,
        yesterdayTotalMl,
        yesterdayPaceDeltaMl,
        mlToMin,
        mlToMax,
        mlPerHourForVolMin,
        volStatus,
        volStatusLabel,
        mlNeededForMin,
        totalMlForMin: guideline.mlMin,
      };
    }

    const actualKcal = activeKcalFeeds.reduce((s, f) => s + f.digestedKcal, 0);
    const currentKcalPerOz = refKcalFeed.fortInfo.kcalPerOz;
    const kcalPerMl = currentKcalPerOz / ML_PER_OZ;

    // Schedule-weighted caloric target matching the weighted volume pace across the 7 AM -> 7 AM cycle
    const expectedByNowKcal = guideline.kcalMin * paceFraction;
    const paceDeltaKcal = actualKcal - expectedByNowKcal;

    const kcalToMin = Math.max(0, guideline.kcalMin - actualKcal);
    const kcalToMax = Math.max(0, guideline.kcalMax - actualKcal);
    const mlNeededForMin = kcalToMin > 0 ? Math.ceil(kcalToMin / kcalPerMl) : 0;
    const mlNeededForMax = kcalToMax > 0 ? Math.ceil(kcalToMax / kcalPerMl) : 0;
    const totalMlForMin = Math.round(actualMl + mlNeededForMin);
    const kcalPerHourNeeded = remainingHours > 0 && kcalToMin > 0 ? kcalToMin / remainingHours : 0;
    const mlPerHourNeeded = remainingHours > 0 && mlNeededForMin > 0 ? mlNeededForMin / remainingHours : 0;

    let status;
    let statusLabel;
    if (isComplete) {
      if (actualKcal >= guideline.kcalMin && actualKcal <= guideline.kcalMax) {
        status = 'good';
        statusLabel = '✓ In Caloric Range';
      } else if (actualKcal > guideline.kcalMax) {
        status = 'good';
        statusLabel = '✓ Above Caloric Range';
      } else if (actualKcal >= guideline.kcalMin * 0.9) {
        status = 'mid';
        statusLabel = 'Just Under Caloric Range';
      } else {
        status = 'warn';
        statusLabel = 'Below Caloric Range';
      }
    } else if (kcalToMin <= 0) {
      status = 'good';
      statusLabel = actualKcal > guideline.kcalMax ? '✓ Above Caloric Range' : '✓ Caloric Range Hit';
    } else if (paceDeltaKcal >= -guideline.kcalMin * 0.04) {
      status = 'good';
      statusLabel = 'On Track · Caloric Range';
    } else if (paceDeltaKcal >= -guideline.kcalMin * 0.15) {
      status = 'mid';
      statusLabel = 'Close · Caloric Range';
    } else {
      status = 'warn';
      statusLabel = 'Behind · Caloric Range';
    }

    return {
      hasKcal: true,
      latest,
      activeDateInfo,
      isActiveCycle,
      isFreshCycleEmpty,
      isComplete,
      cycle,
      now,
      guideline,
      actualMl,
      totalFed,
      feedCount,
      expectedByNowMl,
      paceDeltaMl,
      lurieDailyTargetMl,
      lurieExpectedByNowMl,
      luriePaceDeltaMl,
      lurieToTargetMl,
      hasYesterdayPace,
      yesterdayByNowMl,
      yesterdayByNowFeeds,
      yesterdayTotalMl,
      yesterdayPaceDeltaMl,
      mlToMin,
      mlToMax,
      mlPerHourForVolMin,
      volStatus,
      volStatusLabel,
      actualKcal,
      expectedByNowKcal,
      paceDeltaKcal,
      elapsedMs,
      remainingMs,
      elapsedFraction,
      elapsedMinutes,
      paceFraction,
      weightedPace,
      overnightPlan,
      daytimeTargetMl,
      perNightFeedMl,
      mlPerRemainingNightFeed,
      remainingHours,
      currentKcalPerOz,
      kcalPerMl,
      kcalToMin,
      kcalToMax,
      mlNeededForMin,
      mlNeededForMax,
      totalMlForMin,
      kcalPerHourNeeded,
      mlPerHourNeeded,
      status,
      statusLabel,
    };
  }

  /**
   * Tracks Siena's 9:00 AM -> 12:00 AM (Midnight) "No Dream Feed" threshold:
   * 10 oz (300 mL at clinical 30 mL/oz) of net digested milk during the 15-hour daytime/evening window.
   */
  function computeDreamFeedStatus(daily, now = new Date()) {
    if (!daily || !daily.length) return null;
    const latest = daily[daily.length - 1];
    const cycle = getCurrentCycleWindow(now);
    const isLatestToday = latest.serial === cycle.cycleSerial;
    const isFreshCycleEmpty = latest.serial === cycle.cycleSerial - 1;
    const isActiveCycle = isLatestToday || isFreshCycleEmpty;

    const activeFeeds = isFreshCycleEmpty ? [] : latest.feeds;
    const windowFeeds = activeFeeds.filter(
      (f) => f.sortMinutes >= DREAM_FEED_START_CYCLE_MIN && f.sortMinutes < DREAM_FEED_END_CYCLE_MIN
    );

    const digestedMl = windowFeeds.reduce((s, f) => s + f.amountDigested, 0);
    const digestedOz = digestedMl / DREAM_FEED_ML_PER_OZ;
    const mlRemaining = Math.max(0, DREAM_FEED_TARGET_ML - digestedMl);
    const ozRemaining = mlRemaining / DREAM_FEED_ML_PER_OZ;
    const excessMl = Math.max(0, digestedMl - DREAM_FEED_TARGET_ML);
    const excessOz = excessMl / DREAM_FEED_ML_PER_OZ;
    const cleared = digestedMl >= DREAM_FEED_TARGET_ML;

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
    const windowEndMs = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();
    const windowDurationMs = Math.max(1, windowEndMs - windowStartMs);
    const nowMs = now.getTime();

    let phase;
    if (!isActiveCycle) {
      phase = 'historical';
    } else if (nowMs < windowStartMs) {
      phase = 'pre_window';
    } else if (nowMs < windowEndMs) {
      phase = 'active';
    } else {
      phase = 'after_midnight';
    }

    const msUntilStart = phase === 'pre_window' ? Math.max(0, windowStartMs - nowMs) : 0;
    const elapsedMs = phase === 'active' ? Math.max(0, nowMs - windowStartMs) : phase === 'after_midnight' || phase === 'historical' ? windowDurationMs : 0;
    const remainingMs = phase === 'active' ? Math.max(0, windowEndMs - nowMs) : 0;
    const elapsedFraction = windowDurationMs > 0 ? Math.min(1, elapsedMs / windowDurationMs) : 0;
    const expectedByNowMl = phase === 'active' ? DREAM_FEED_TARGET_ML * elapsedFraction : phase === 'pre_window' ? 0 : DREAM_FEED_TARGET_ML;
    const expectedByNowOz = expectedByNowMl / DREAM_FEED_ML_PER_OZ;
    const paceDeltaMl = digestedMl - expectedByNowMl;
    const paceDeltaOz = paceDeltaMl / DREAM_FEED_ML_PER_OZ;

    let status;
    let pillLabel;
    if (cleared) {
      status = 'good';
      pillLabel = '✓ 10 oz Cleared · No Dream Feed';
    } else if (phase === 'pre_window') {
      status = '';
      pillLabel = 'Dream Feed Window · 9 AM';
    } else if (phase === 'active') {
      if (paceDeltaMl >= -DREAM_FEED_TARGET_ML * 0.04) {
        status = 'good';
        pillLabel = 'On Track · No Dream Feed';
      } else if (paceDeltaMl >= -DREAM_FEED_TARGET_ML * 0.15) {
        status = 'mid';
        pillLabel = 'Close · Watch Dream Feed';
      } else {
        status = 'warn';
        pillLabel = 'Behind · Dream Feed Likely';
      }
    } else {
      status = 'warn';
      pillLabel = phase === 'after_midnight' ? 'Under 10 oz · Dream Feed' : 'Under 10 oz (9A–12A)';
    }

    return {
      isActiveCycle,
      phase,
      cleared,
      feedCount: windowFeeds.length,
      targetOz: DREAM_FEED_TARGET_OZ,
      targetMl: DREAM_FEED_TARGET_ML,
      mlPerOz: DREAM_FEED_ML_PER_OZ,
      digestedMl,
      digestedOz,
      mlRemaining,
      ozRemaining,
      excessMl,
      excessOz,
      msUntilStart,
      elapsedMs,
      remainingMs,
      elapsedFraction,
      expectedByNowMl,
      expectedByNowOz,
      paceDeltaMl,
      paceDeltaOz,
      status,
      pillLabel,
      now,
      latest,
    };
  }

  function renderKPIs() {
    const daily = state.daily;
    if (!daily.length) return;

    const latest = daily[daily.length - 1];
    const prev = daily.length >= 2 ? daily[daily.length - 2] : null;
    const roll3 = computeRollingStats(daily, 3);
    const roll7 = daily.length >= 7 ? computeRollingStats(daily, 7) : null;

    // 1. Hero KPI: Volume-First Daily Intake Tracker (7:00 AM -> 7:00 AM cycle) + 9 AM-Midnight Dream Feed Tracker
    const now = new Date();
    const calPace = computeDailyCaloriePace(daily, state.weightGrams, now);
    const dream = computeDreamFeedStatus(daily, now);
    const digValEl = document.getElementById('kpi-dig-val'); // Secondary stat: Calories

    const digDeltaHtml = prev && !(calPace && calPace.isFreshCycleEmpty)
      ? formatDeltaBadge((latest.pctTargetDigested - prev.pctTargetDigested) * 100, '%', true)
      : '';

    const calLabelEl = document.getElementById('kpi-cal-label');
    const calStatusEl = document.getElementById('kpi-cal-status');
    const dreamStatusEl = document.getElementById('kpi-dream-status');
    const dreamSectionEl = document.getElementById('kpi-dream-section');
    const calValLabelEl = document.getElementById('kpi-cal-val-label');
    const calValEl = document.getElementById('kpi-cal-val'); // Primary stat: Digested Volume (mL or oz)
    const calMetaEl = document.getElementById('kpi-cal-meta');
    const heroNeedEl = document.getElementById('kpi-hero-need');
    const calBarEl = document.getElementById('kpi-cal-bar');
    const calSubEl = document.getElementById('kpi-cal-sub');
    const heroPlanLabelEl = document.getElementById('hero-plan-label');
    const heroPlanMetaEl = document.getElementById('hero-plan-meta');

    if (calPace) {
      const {
        guideline,
        hasKcal,
        isActiveCycle,
        isFreshCycleEmpty,
        isComplete,
        actualMl,
        expectedByNowMl,
        paceDeltaMl,
        lurieDailyTargetMl,
        lurieExpectedByNowMl,
        luriePaceDeltaMl,
        hasYesterdayPace,
        yesterdayByNowMl,
        yesterdayByNowFeeds,
        yesterdayTotalMl,
        yesterdayPaceDeltaMl,
        mlToMin,
        mlToMax,
        mlPerHourForVolMin,
        mlPerRemainingNightFeed,
        daytimeTargetMl,
        perNightFeedMl,
        weightedPace,
        overnightPlan,
        elapsedMinutes,
        volStatus,
        volStatusLabel,
        actualKcal,
        currentKcalPerOz,
        kcalPerMl,
        remainingMs,
        feedCount,
        totalFed,
      } = calPace;

      const timeLeftStr = formatDurationHoursMins(remainingMs);
      const nowTimeLabel = formatTime(calPace.now);
      const nightPct = Math.round(weightedPace.nightShare * 100);
      const dayPct = 100 - nightPct;

      if (heroPlanLabelEl) {
        heroPlanLabelEl.textContent = overnightPlan.pillText;
      }
      if (heroPlanMetaEl) {
        heroPlanMetaEl.textContent =
          overnightPlan.overnightFeeds > 0
            ? `Weighted pace: ${overnightPlan.daytimePctLabel} daytime (7 AM–11 PM) + ${nightPct}% overnight (${overnightPlan.summaryLabel})`
            : 'Weighted pace: 100% daytime (7 AM–11 PM) • No planned overnight feeds';
      }

      if (calLabelEl) {
        calLabelEl.textContent = isActiveCycle
          ? "Today's Intake (7 AM Cycle)"
          : `${formatMonthDay(latest.dateInfo)} Intake Summary`;
      }
      if (calStatusEl) {
        calStatusEl.textContent = volStatusLabel;
        calStatusEl.className = `kpi-badge ${volStatus}`;
      }
      if (calValLabelEl) {
        calValLabelEl.textContent = isActiveCycle ? 'Digested Today' : 'Final Digested';
      }
      if (calValEl) {
        calValEl.textContent = formatVol(actualMl);
      }
      if (digValEl) {
        digValEl.textContent = hasKcal ? `${Math.round(actualKcal)} kcal` : '—';
      }
      if (calMetaEl) {
        if (isActiveCycle) {
          const paceWord = paceDeltaMl >= 0 ? 'ahead' : 'behind';
          const paceText = isFreshCycleEmpty
            ? `New 7 AM cycle started • Yesterday: ${formatVol(latest.totalDigested)}`
            : `${feedCount} feed${feedCount === 1 ? '' : 's'} • ${formatVol(paceDeltaMl, { signed: true })} ${paceWord} of ${nowTimeLabel} pace (~${formatVol(expectedByNowMl)})`;
          calMetaEl.innerHTML = `<span>${paceText}</span>`;
        } else {
          calMetaEl.innerHTML = `<span>${formatMonthDay(latest.dateInfo)} final • of ${formatVol(totalFed)} offered • ${feedCount} feeds</span>${digDeltaHtml}`;
        }
      }
      if (heroNeedEl) {
        if (mlToMin <= 0) {
          heroNeedEl.className = 'kpi-hero-need is-met';
          const kcalRangeTxt = ` (${guideline.kcalMin}–${guideline.kcalMax} kcal)`;
          const metSub = isActiveCycle
            ? (mlToMax > 0
                ? `${timeLeftStr} to 7 AM reset • +${formatVol(mlToMax)} to max${kcalRangeTxt}`
                : `${timeLeftStr} to 7 AM reset • ${Math.round(actualMl / guideline.weightKg)} mL/kg${hasKcal ? ` • ${Math.round(actualKcal)} kcal` : ''}`)
            : (mlToMax > 0
                ? `+${formatVol(mlToMax)} to ${formatVol(guideline.mlMax)} upper bound${kcalRangeTxt}`
                : `Above ${formatVol(guideline.mlMax)} window (${Math.round(actualMl / guideline.weightKg)} mL/kg)`);
          heroNeedEl.innerHTML = `
            <span class="kpi-need-kicker">Daily Min Reached</span>
            <span class="kpi-need-val">✓ ${formatVolNum(guideline.mlMin)}+ ${volUnitLabel()} met</span>
            <span class="kpi-need-sub">${metSub}</span>
          `;
        } else if (isActiveCycle) {
          heroNeedEl.className = 'kpi-hero-need is-need';
          const kcalNeedSpan = hasKcal
            ? ` <span class="kpi-need-ml">(~${Math.round(mlToMin * kcalPerMl)} kcal)</span>`
            : '';
          const isEveningOrOvernight = elapsedMinutes >= 14 * 60 || actualMl >= daytimeTargetMl; // >= 9 PM or daytime target hit
          let needSub = '';
          if (overnightPlan.remainingCount > 0 && isEveningOrOvernight) {
            const perFeedTxt = formatVol(mlPerRemainingNightFeed, { ceilMl: true });
            const remWord =
              overnightPlan.remainingCount === 1
                ? `1 night feed left (${overnightPlan.remainingSlots[0].label})`
                : `${overnightPlan.remainingCount} night feeds left`;
            needSub = `~${perFeedTxt}/feed • ${remWord}`;
          } else {
            const rateTxt = mlPerHourForVolMin > 0
              ? ` • ~${formatVol(mlPerHourForVolMin, { ceilMl: true, suffix: '/hr' })}`
              : '';
            needSub = `${timeLeftStr} left${rateTxt}`;
          }
          heroNeedEl.innerHTML = `
            <span class="kpi-need-kicker">Needed Before 7 AM Reset</span>
            <span class="kpi-need-val">${formatVol(mlToMin, { ceilMl: true })}${kcalNeedSpan}</span>
            <span class="kpi-need-sub">${needSub}</span>
          `;
        } else {
          heroNeedEl.className = 'kpi-hero-need is-short';
          heroNeedEl.innerHTML = `
            <span class="kpi-need-kicker">Short Of Min Goal</span>
            <span class="kpi-need-val">${formatVol(mlToMin, { ceilMl: true })} short</span>
            <span class="kpi-need-sub">under ${formatVol(guideline.mlMin)} min (${guideline.kcalMin}–${guideline.kcalMax} kcal goal)</span>
          `;
        }
      }
      if (calBarEl) {
        const scaleMax = Math.max(
          guideline.mlMax * 1.22,
          actualMl * 1.08,
          lurieDailyTargetMl * 1.08,
          hasYesterdayPace ? yesterdayByNowMl * 1.08 : 0,
          700
        );
        const winLeft = Math.max(0, Math.min(100, (guideline.mlMin / scaleMax) * 100));
        const winWidth = Math.max(2, Math.min(100 - winLeft, ((guideline.mlMax - guideline.mlMin) / scaleMax) * 100));
        const actualPct = Math.max(0, Math.min(100, (actualMl / scaleMax) * 100));
        const expectedPct = Math.max(1.5, Math.min(98.5, (expectedByNowMl / scaleMax) * 100));
        const luriePct = Math.max(1.5, Math.min(98.5, (lurieExpectedByNowMl / scaleMax) * 100));
        const actualMet = mlToMin <= 0;

        const paceTitle = `Weighted ${nowTimeLabel} pace (${dayPct}% daytime + ${overnightPlan.summaryLabel}): ~${formatVol(expectedByNowMl)}`;
        const markerHtml = isActiveCycle
          ? `<div class="kpi-cal-marker is-clock" style="left:${expectedPct.toFixed(1)}%" title="${escapeHtml(paceTitle)}"></div>`
          : '';

        const lurieTargetNum = formatVolNum(lurieDailyTargetMl);
        const lurieTitle = isActiveCycle
          ? `Lurie ${nowTimeLabel} pace (${formatVol(lurieDailyTargetMl)}/day): ~${formatVol(lurieExpectedByNowMl)} (${formatVol(luriePaceDeltaMl, { signed: true })} vs today)`
          : `Lurie NICU daily target: ${formatVol(lurieDailyTargetMl)}/day (${formatVol(luriePaceDeltaMl, { signed: true })})`;
        const lurieMarkerHtml = `<div class="kpi-cal-marker is-lurie" style="left:${luriePct.toFixed(1)}%" title="${escapeHtml(lurieTitle)}"></div>`;
        const lurieLegendHtml = isActiveCycle
          ? `<span class="kpi-cal-leg-item" title="${escapeHtml(lurieTitle)}"><span class="kpi-cal-swatch is-lurie"></span>Lurie (${lurieTargetNum}): <strong>~${formatVol(lurieExpectedByNowMl)}</strong></span>`
          : `<span class="kpi-cal-leg-item" title="${escapeHtml(lurieTitle)}"><span class="kpi-cal-swatch is-lurie"></span>Lurie goal: <strong>${formatVol(lurieDailyTargetMl)}</strong></span>`;
        const lurieAxisTickHtml = !isActiveCycle && luriePct - (winLeft + winWidth) > 7
          ? `<span class="kpi-cal-tick is-lurie" style="left:${luriePct.toFixed(1)}%">${lurieTargetNum}</span>`
          : '';

        let yestMarkerHtml = '';
        let yestLegendHtml = '';
        if (hasYesterdayPace) {
          const yestPct = Math.max(1.5, Math.min(98.5, (yesterdayByNowMl / scaleMax) * 100));
          const yestTitle = isActiveCycle
            ? `Yesterday by ${nowTimeLabel}: ${formatVol(yesterdayByNowMl)} (${yesterdayByNowFeeds} feed${yesterdayByNowFeeds === 1 ? '' : 's'} • ${formatVol(yesterdayPaceDeltaMl, { signed: true })} vs today • ${formatVol(yesterdayTotalMl)} day total)`
            : `Yesterday final: ${formatVol(yesterdayTotalMl)} (${formatVol(yesterdayPaceDeltaMl, { signed: true })} vs today)`;
          if (yesterdayByNowMl > 0) {
            yestMarkerHtml = `<div class="kpi-cal-marker is-yesterday" style="left:${yestPct.toFixed(1)}%" title="${escapeHtml(yestTitle)}"></div>`;
          }
          yestLegendHtml = `<span class="kpi-cal-leg-item" title="${escapeHtml(yestTitle)}"><span class="kpi-cal-swatch is-yesterday"></span>Yesterday: <strong>${formatVol(yesterdayByNowMl)}</strong></span>`;
        }

        const clockTickPct = Math.max(10, Math.min(88, expectedPct));
        const clockTickHtml = isActiveCycle && Math.abs(expectedPct - winLeft) > 12
          ? `<span class="kpi-cal-tick is-clock" style="left:${clockTickPct.toFixed(1)}%">${nowTimeLabel} pace</span>`
          : '';
        const paceLegendHtml = isActiveCycle
          ? `<span class="kpi-cal-leg-item"><span class="kpi-cal-swatch is-pace"></span>${nowTimeLabel} pace: <strong>~${formatVol(expectedByNowMl)}</strong></span>`
          : '';
        calBarEl.innerHTML = `
          <div class="kpi-cal-track">
            <div class="kpi-cal-window" style="left:${winLeft.toFixed(1)}%;width:${winWidth.toFixed(1)}%"></div>
            <div class="kpi-cal-actual${actualMet ? ' is-met' : ''}" style="width:${actualPct.toFixed(1)}%"></div>
            ${yestMarkerHtml}
            ${markerHtml}
            ${lurieMarkerHtml}
          </div>
          <div class="kpi-cal-ticks">
            ${clockTickHtml}
            <span class="kpi-cal-tick is-goal" style="left:${winLeft.toFixed(1)}%">${formatVolNum(guideline.mlMin)}</span>
            <span class="kpi-cal-tick is-goal" style="left:${(winLeft + winWidth).toFixed(1)}%">${formatVolNum(guideline.mlMax)}</span>
            ${lurieAxisTickHtml}
          </div>
          <div class="kpi-cal-legend">
            <div class="kpi-cal-legend-primary">
              <span class="kpi-cal-leg-item"><span class="kpi-cal-swatch is-actual${actualMet ? ' is-met' : ''}"></span>${isActiveCycle ? 'Digested' : 'Final'}: <strong>${formatVol(actualMl)}</strong></span>
              <span class="kpi-cal-leg-item"><span class="kpi-cal-swatch is-goal"></span>24h goal: <strong>${formatVolRange(guideline.mlMin, guideline.mlMax)}</strong> (${guideline.kcalMin}–${guideline.kcalMax} kcal)</span>
            </div>
            <div class="kpi-cal-legend-paces">
              ${paceLegendHtml}
              ${lurieLegendHtml}
              ${yestLegendHtml}
            </div>
          </div>
        `;
      }
      if (calSubEl) {
        const fortNote = hasKcal ? ` • ${currentKcalPerOz} kcal/oz` : '';
        const goalHtml = `<span><strong>Goal:</strong> ${formatVolRange(guideline.mlMin, guideline.mlMax, '/24h')} (${guideline.kcalMin}–${guideline.kcalMax} kcal${fortNote})</span>`;
        const rightHtml = isComplete ? `<span>${Math.round(actualMl / guideline.weightKg)} mL/kg</span>` : '';
        calSubEl.innerHTML = `${goalHtml}${rightHtml}`;
      }

      // 1b. Overnight Plan (active) + 9 AM–Midnight 10 oz Check (quiet reference while night feeds active; full active when 0 night feeds)
      const activeNightPlan = overnightPlan.overnightFeeds > 0;
      if (dreamStatusEl && dream) {
        if (activeNightPlan) {
          dreamStatusEl.textContent = `9A–12A: ${dream.digestedOz.toFixed(1)} oz${dream.cleared ? ' ✓' : ''}`;
          dreamStatusEl.className = 'kpi-badge ref';
        } else {
          dreamStatusEl.textContent = dream.pillLabel;
          dreamStatusEl.className = `kpi-badge ${dream.status}${dream.cleared ? ' is-cleared' : ''}`.trim();
        }
      }

      if (dreamSectionEl && dream) {
        const ozMode = isOzMode();
        const fillPct = Math.max(0, Math.min(100, (dream.digestedMl / dream.targetMl) * 100));
        const ozStr = dream.digestedOz.toFixed(1);

        if (activeNightPlan) {
          const slotsHtml = overnightPlan.slots
            .map((s) => {
              if (s.done) {
                return `<span class="hero-plan-slot is-done">✓ ${escapeHtml(s.label)} <span class="hero-plan-slot-meta">${escapeHtml(s.timeLabel)} · ${formatVol(s.digestedMl)}</span></span>`;
              }
              if (s.missed) {
                return `<span class="hero-plan-slot is-missed">— ${escapeHtml(s.label)}</span>`;
              }
              return `<span class="hero-plan-slot">○ ${escapeHtml(s.label)}</span>`;
            })
            .join('');

          let planRightHead = '';
          let planRightSub = '';
          if (!isActiveCycle) {
            planRightHead = `${overnightPlan.doneCount}/${overnightPlan.overnightFeeds} night feeds logged`;
            planRightSub = `${overnightPlan.daytimePctLabel} daytime • ${nightPct}% overnight`;
          } else if (mlToMin <= 0) {
            planRightHead = '✓ Daily min reached';
            planRightSub =
              overnightPlan.remainingCount > 0
                ? `${overnightPlan.remainingCount} planned night feed${overnightPlan.remainingCount === 1 ? '' : 's'} ahead`
                : 'Overnight feeds complete';
          } else if (overnightPlan.remainingCount > 0 && (elapsedMinutes >= 14 * 60 || actualMl >= daytimeTargetMl)) {
            planRightHead = `~${formatVol(mlPerRemainingNightFeed, { ceilMl: true })}/feed needed`;
            planRightSub = `${overnightPlan.remainingCount} planned night feed${overnightPlan.remainingCount === 1 ? '' : 's'} left`;
          } else {
            planRightHead = `${overnightPlan.daytimePctLabel} by 11 PM (~${formatVol(daytimeTargetMl)})`;
            planRightSub = `Leaves ~${formatVol(perNightFeedMl)} × ${overnightPlan.overnightFeeds} overnight`;
          }

          let refRightTxt = '';
          if (dream.cleared) {
            refRightTxt = `✓ ${ozStr} / ${dream.targetOz.toFixed(1)} oz`;
          } else if (dream.phase === 'pre_window') {
            refRightTxt = `0.0 / ${dream.targetOz.toFixed(1)} oz • starts 9 AM`;
          } else if (dream.phase === 'active') {
            refRightTxt = `${ozStr} / ${dream.targetOz.toFixed(1)} oz (${dream.ozRemaining.toFixed(1)} oz left)`;
          } else {
            refRightTxt = `${ozStr} / ${dream.targetOz.toFixed(1)} oz`;
          }

          dreamSectionEl.className = 'kpi-dream-box is-plan';
          dreamSectionEl.innerHTML = `
            <div class="hero-plan-top">
              <div class="hero-plan-left">
                <span class="hero-plan-title">Overnight Plan · <strong>${escapeHtml(overnightPlan.summaryLabel)}</strong></span>
                <div class="hero-plan-slots">${slotsHtml}</div>
              </div>
              <div class="hero-plan-right">
                <span class="hero-plan-status">${planRightHead}</span>
                <span class="hero-plan-sub">${planRightSub}</span>
              </div>
            </div>
            <div class="hero-dream-ref" title="Reference for when she's older: 10 oz digested between 9 AM and midnight">
              <div class="hero-dream-ref-row">
                <span class="hero-dream-ref-label">Future ref · 9 AM–12 AM 10 oz check</span>
                <span class="hero-dream-ref-val${dream.cleared ? ' is-cleared' : ''}">${refRightTxt}</span>
              </div>
            </div>
          `;
        } else {
          // 0 overnight feeds mode: promote 9 AM–Midnight 10 oz Check to active primary tracker
          const clockPct = Math.max(1.5, Math.min(98.5, dream.elapsedFraction * 100));
          const dreamNowLabel = formatTime(dream.now);

          let rightHeadline = '';
          let rightSub = '';
          if (dream.cleared) {
            const extraTxt = dream.excessMl >= 3
              ? (ozMode
                  ? `+${dream.excessOz.toFixed(1)} oz over 10 oz`
                  : `+${dream.excessOz.toFixed(1)} oz (${Math.round(dream.excessMl)} mL) over 10 oz`)
              : 'Hit 10.0 oz threshold';
            rightHeadline = '✓ Cleared — she can sleep & wake you';
            rightSub = dream.phase === 'active'
              ? `${extraTxt} • ${formatDurationHoursMins(dream.remainingMs)} to midnight`
              : extraTxt;
          } else if (dream.phase === 'pre_window') {
            rightHeadline = `Starts at 9:00 AM (in ${formatDurationHoursMins(dream.msUntilStart)})`;
            rightSub = ozMode
              ? `Target: ${dream.targetOz} oz digested 9 AM–12 AM`
              : `Target: ${dream.targetOz} oz (${dream.targetMl} mL) digested 9 AM–12 AM`;
          } else if (dream.phase === 'active') {
            const sign = dream.paceDeltaOz >= 0 ? '+' : '';
            const word = dream.paceDeltaOz >= 0 ? 'ahead' : 'behind';
            rightHeadline = ozMode
              ? `${dream.ozRemaining.toFixed(1)} oz to go`
              : `${dream.ozRemaining.toFixed(1)} oz (${Math.round(dream.mlRemaining)} mL) to go`;
            rightSub = `${formatDurationHoursMins(dream.remainingMs)} to midnight • ${sign}${dream.paceDeltaOz.toFixed(1)} oz ${word} of ${dreamNowLabel} pace`;
          } else {
            rightHeadline = ozMode
              ? `${dream.ozRemaining.toFixed(1)} oz under 10 oz`
              : `${dream.ozRemaining.toFixed(1)} oz (${Math.round(dream.mlRemaining)} mL) under 10 oz`;
            rightSub = dream.phase === 'after_midnight'
              ? '9 AM–12 AM window closed • below 10 oz threshold'
              : `${formatMonthDay(dream.latest.dateInfo)} 9 AM–12 AM total`;
          }

          const showPacePin = dream.phase === 'active' && !dream.cleared;
          const pacePinHtml = showPacePin
            ? `<div class="kpi-dream-pace-pin" style="left:${clockPct.toFixed(1)}%" title="Expected by ${dreamNowLabel}: ${dream.expectedByNowOz.toFixed(1)} oz${ozMode ? '' : ` (${Math.round(dream.expectedByNowMl)} mL)`}"></div>`
            : '';
          const paceLabelPct = Math.max(22, Math.min(78, clockPct));
          const dreamTicksHtml = showPacePin
            ? `<div class="kpi-dream-ticks">
                <span class="kpi-dream-tick is-start">0 oz</span>
                <span class="kpi-dream-tick is-pace" style="left:${paceLabelPct.toFixed(1)}%">${dreamNowLabel} pace (~${dream.expectedByNowOz.toFixed(1)} oz)</span>
                <span class="kpi-dream-tick is-end">${dream.targetOz} oz</span>
              </div>`
            : '';
          const dreamMlSpan = ozMode
            ? ''
            : ` <span class="kpi-dream-ml">(${Math.round(dream.digestedMl)} / ${dream.targetMl} mL)</span>`;

          dreamSectionEl.className = `kpi-dream-box${dream.cleared ? ' is-cleared' : dream.status === 'warn' ? ' is-warn' : ''}`;
          dreamSectionEl.innerHTML = `
            <div class="kpi-dream-top">
              <div class="kpi-dream-left">
                <span class="kpi-dream-title">9 AM – Midnight 10 oz Check</span>
                <span class="kpi-dream-val"><strong>${ozStr} / ${dream.targetOz.toFixed(1)} oz</strong>${dreamMlSpan}</span>
              </div>
              <div class="kpi-dream-right">
                <span class="kpi-dream-status-line">${rightHeadline}</span>
                <span class="kpi-dream-sub">${rightSub}</span>
              </div>
            </div>
            <div class="kpi-dream-track">
              <div class="kpi-dream-fill${dream.cleared ? ' is-cleared' : ''}" style="width:${fillPct.toFixed(1)}%"></div>
              ${pacePinHtml}
            </div>
            ${dreamTicksHtml}
          `;
        }
      }
    }

    // 2. 3-Day Avg Intake (volume primary, calories secondary + in goal range)
    const guideline = calPace ? calPace.guideline : computeIntakeGuideline(state.weightGrams, latest.serial);
    const avgBadgeEl = document.getElementById('kpi-avg-badge');
    const avgValEl = document.getElementById('kpi-avg-val');
    const avgMetaEl = document.getElementById('kpi-avg-meta');
    const avgRollEl = document.getElementById('kpi-avg-rolling');

    if (roll3 && roll3.volCount > 0) {
      const hasKcal = roll3.avgDigestedKcal !== null;
      const avgKcal = hasKcal ? Math.round(roll3.avgDigestedKcal) : null;
      const feedsPerDay = roll3.avgFeedsPerDay >= 10
        ? roll3.avgFeedsPerDay.toFixed(0)
        : roll3.avgFeedsPerDay.toFixed(1);

      if (avgValEl) {
        avgValEl.textContent = formatVol(roll3.avgDigestedMl, { suffix: '/d' });
      }
      if (avgBadgeEl) {
        const inGoal = roll3.avgDigestedMl >= guideline.mlMin;
        const nearGoal = roll3.avgDigestedMl >= guideline.mlMin * 0.9;
        avgBadgeEl.textContent = inGoal ? '✓ In Goal' : nearGoal ? 'Near Goal' : 'Below Goal';
        avgBadgeEl.className = `kpi-badge ${inGoal ? 'good' : nearGoal ? 'mid' : 'warn'}`;
      }
      if (avgMetaEl) {
        const dayNote = roll3.isFullDaysOnly ? `${roll3.volCount} full days` : `${roll3.volCount}d`;
        avgMetaEl.innerHTML = hasKcal
          ? `<span>~${avgKcal} kcal/day • ${feedsPerDay} feeds/day (${dayNote})</span>`
          : `<span>${feedsPerDay} feeds/day (${dayNote})</span>`;
      }
      if (avgRollEl) {
        const parts = [`<strong>Goal:</strong> ${formatVolRange(guideline.mlMin, guideline.mlMax)} (${guideline.kcalMin}–${guideline.kcalMax} kcal)`];
        if (roll7 && roll7.volCount >= 4) {
          parts.push(`<strong>${roll7.volCount}d:</strong> ${formatVol(roll7.avgDigestedMl, { suffix: '/d' })}`);
        }
        avgRollEl.innerHTML = parts.join(' • ');
      }
    } else {
      if (avgBadgeEl) {
        avgBadgeEl.textContent = '—';
        avgBadgeEl.className = 'kpi-badge';
      }
      if (avgValEl) avgValEl.textContent = '—';
      if (avgMetaEl) avgMetaEl.textContent = 'Not enough days yet';
      if (avgRollEl) avgRollEl.innerHTML = '';
    }

    // 3. Latest Day % Held Down
    document.getElementById('kpi-held-date').textContent = formatMonthDay(latest.dateInfo);
    document.getElementById('kpi-held-val').textContent = formatPct(latest.pctHeldDown);

    const heldDeltaHtml = prev ? formatDeltaBadge((latest.pctHeldDown - prev.pctHeldDown) * 100, '%', true) : '';
    const discNote = latest.totalDiscarded > 0 ? ` • ${formatVol(latest.totalDiscarded)} disc.` : '';
    document.getElementById('kpi-held-meta').innerHTML =
      `<span>${formatVol(latest.emesis)} emesis${discNote}</span>${heldDeltaHtml}`;

    if (roll3 && roll3.volCount >= 2) {
      const label = roll3.isFullDaysOnly ? `${roll3.volCount} full-day avg emesis:` : `${roll3.volCount}d avg emesis:`;
      document.getElementById('kpi-held-rolling').innerHTML =
        `<strong>${label}</strong> ${formatVol(roll3.avgEmesisMl, { suffix: '/day' })}`;
    } else {
      document.getElementById('kpi-held-rolling').innerHTML = '';
    }
  }

  function buildDayFeedChainMeta(sortedFeeds) {
    let chainDigested = 0;
    let chainCount = 0;
    let chainDepth = 0;
    return sortedFeeds.map((f, idx) => {
      const prev = idx > 0 ? sortedFeeds[idx - 1] : null;
      const next = idx < sortedFeeds.length - 1 ? sortedFeeds[idx + 1] : null;
      const isSameDayChild = Boolean(prev && f.carriedInAmount > 0 && !f.carriedInFromPriorDay);
      const carriedInFromPriorDay =
        !isSameDayChild && Boolean(f.carriedInFromPriorDay && f.carriedInAmount > 0);
      const carriedInAmount = isSameDayChild || carriedInFromPriorDay ? f.carriedInAmount : 0;
      const isCarryParent = f.amountCarriedOver > 0;
      const hasSameDayNext = Boolean(
        isCarryParent && next && next.carriedInAmount > 0 && !next.carriedInFromPriorDay
      );

      if (isSameDayChild) {
        chainDigested += f.amountDigested;
        chainCount += 1;
        chainDepth += 1;
      } else {
        chainDigested = f.amountDigested;
        chainCount = 1;
        chainDepth = 0;
      }

      const visualDepth = Math.min(chainDepth, 3);
      const isDepthCapped = chainDepth > 3;
      const isChainEnd = isSameDayChild && !hasSameDayNext && chainCount >= 2;
      const isExactCarryover =
        carriedInAmount > 0 && Math.abs(f.amountBottle - carriedInAmount) < 0.01;

      return {
        isSameDayChild,
        carriedInFromPriorDay,
        carriedInAmount,
        isCarryParent,
        hasSameDayNext,
        chainDigested,
        chainCount,
        chainDepth,
        visualDepth,
        isDepthCapped,
        isChainEnd,
        isExactCarryover,
      };
    });
  }

  /**
   * Computes the 2-hour expiration window for an active (unconsumed) carried-over bottle.
   * Walks backward strictly across linked carry-over feeds so a fresh bottle after an
   * expired/unused carry-over never inherits the expired bottle's clock.
   */
  function computeCarryOverExpiry(feeds, now = new Date()) {
    if (!Array.isArray(feeds) || !feeds.length) return null;
    const latestIdx = feeds.length - 1;
    const latestFeed = feeds[latestIdx];
    if (!latestFeed || !(latestFeed.amountCarriedOver > 0)) return null;

    let originIdx = latestIdx;
    while (originIdx > 0 && feeds[originIdx] && feeds[originIdx].carriedInAmount > 0) {
      originIdx -= 1;
    }
    const originFeed = feeds[originIdx];
    const originStartTime =
      originFeed.hasStartTime && originFeed.startTime
        ? originFeed.startTime
        : originFeed.hasTimestampTime && originFeed.timestamp
          ? originFeed.timestamp
          : null;
    if (!originStartTime) return null;

    const isApprox = originFeed.timeSource === 'inferred';
    const expiresAt = new Date(originStartTime.getTime() + CARRYOVER_WINDOW_MS);
    const remainingMs = expiresAt.getTime() - now.getTime();
    const elapsedMs = Math.max(0, now.getTime() - originStartTime.getTime());
    const progressPct = Math.max(0, Math.min(100, (elapsedMs / CARRYOVER_WINDOW_MS) * 100));
    const isExpired = remainingMs <= 0;
    const expiredAgoMs = isExpired ? Math.abs(remainingMs) : 0;
    const isStale = isExpired && expiredAgoMs > CARRYOVER_STALE_EXPIRED_MS;
    const status = isExpired ? 'expired' : remainingMs <= CARRYOVER_SOON_MS ? 'soon' : 'fresh';

    return {
      latestFeed,
      originFeed,
      isChained: originIdx !== latestIdx,
      amountMl: latestFeed.amountCarriedOver,
      originStartTime,
      expiresAt,
      isApprox,
      remainingMs,
      expiredAgoMs,
      progressPct,
      isExpired,
      isStale,
      status,
    };
  }

  function renderCarryOverExpiry(now = new Date()) {
    const bannerEl = document.getElementById('carryover-expiry-banner');
    if (!bannerEl) return;

    const expiry = computeCarryOverExpiry(state.feeds, now);
    if (!expiry || expiry.isStale) {
      bannerEl.className = 'carryover-expiry-banner hidden';
      bannerEl.innerHTML = '';
      return;
    }

    const approxPrefix = expiry.isApprox ? '~' : '';
    const expClock = `${approxPrefix}${formatTime(expiry.expiresAt)}`;
    const startClock = `${approxPrefix}${formatTime(expiry.originStartTime)}`;
    const volText = formatVol(expiry.amountMl);
    const startPrefix = expiry.isChained ? 'Bottle started' : 'Started';
    const approxNote = expiry.isApprox ? ' (inferred)' : '';

    let headline = '';
    let sub = '';
    let pill = '';
    if (expiry.isExpired) {
      const agoStr = expiry.expiredAgoMs < 60000 ? 'just now' : `${formatDurationHoursMins(expiry.expiredAgoMs)} ago`;
      headline = `${volText} carryover · Expired at ${expClock}`;
      sub = `${startPrefix} ${startClock}${approxNote} · Past 2h limit — discard leftover`;
      pill = expiry.expiredAgoMs < 60000 ? 'Expired' : `Expired ${agoStr}`;
    } else if (expiry.status === 'soon') {
      const leftStr = formatDurationHoursMins(expiry.remainingMs);
      headline = `${volText} carryover · Expires ${expClock}`;
      sub = `${startPrefix} ${startClock}${approxNote} · Use soon (2h limit)`;
      pill = `${leftStr} left`;
    } else {
      const leftStr = formatDurationHoursMins(expiry.remainingMs);
      headline = `${volText} carryover · Good until ${expClock}`;
      sub = `${startPrefix} ${startClock}${approxNote} · 2h limit`;
      pill = `${leftStr} left`;
    }

    bannerEl.className = `carryover-expiry-banner is-${expiry.status}`;
    bannerEl.innerHTML = `
      <div class="carryover-expiry-row">
        <div class="carryover-expiry-copy">
          <span class="carryover-expiry-headline">${escapeHtml(headline)}</span>
          <span class="carryover-expiry-sub">${escapeHtml(sub)}</span>
        </div>
        <span class="carryover-expiry-pill">${escapeHtml(pill)}</span>
      </div>
      <div class="carryover-expiry-track" aria-hidden="true">
        <div class="carryover-expiry-fill" style="width:${expiry.progressPct.toFixed(1)}%"></div>
      </div>
    `;
  }

  function renderTodayFeeds(now = new Date()) {
    const card = document.getElementById('today-feeds-card');
    const titleEl = document.getElementById('today-feeds-title');
    const subEl = document.getElementById('today-feeds-sub');
    const listEl = document.getElementById('today-feeds-list');
    if (!card || !listEl || !state.daily.length) return;

    card.classList.toggle('is-night-plan', state.overnightFeeds > 0);
    const cycle = getCurrentCycleWindow(now);
    const latest = state.daily[state.daily.length - 1];
    const isCurrentCycle = latest.serial === cycle.cycleSerial;
    const isFreshEmpty = latest.serial === cycle.cycleSerial - 1;
    const activeDay = isFreshEmpty ? null : latest;
    const activeExpiry = computeCarryOverExpiry(state.feeds, now);

    if (titleEl) {
      titleEl.textContent = isCurrentCycle || isFreshEmpty
        ? "Today's Feeds"
        : `${formatMonthDay(latest.dateInfo)} Feeds`;
    }

    if (!activeDay || !activeDay.feeds.length) {
      if (subEl) {
        subEl.textContent = `${formatMonthDay(cycle.cycleDateInfo)} 7 AM cycle • No feeds logged yet`;
      }
      listEl.innerHTML = `
        <div class="today-feeds-empty">
          <span>Fresh 7:00 AM cycle started — no feeds logged yet.</span>
          <a class="today-log-link" href="log.html">Log first feed →</a>
        </div>
      `;
      return;
    }

    const kcalStr = activeDay.hasKcal ? ` • ${Math.round(activeDay.totalDigestedKcal)} kcal` : '';
    const emesisStr = activeDay.emesis > 0 ? ` • ${formatVol(activeDay.emesis)} emesis` : '';
    if (subEl) {
      subEl.textContent = `${activeDay.feedCount} feed${activeDay.feedCount === 1 ? '' : 's'} • ${formatVol(activeDay.totalDigested)} digested${kcalStr}${emesisStr}`;
    }

    const sorted = [...activeDay.feeds].sort((a, b) => {
      const ma = typeof a.sortMinutes === 'number' ? a.sortMinutes : 9999;
      const mb = typeof b.sortMinutes === 'number' ? b.sortMinutes : 9999;
      if (ma !== mb) return ma - mb;
      return a.timestamp - b.timestamp;
    });

    const chainMeta = buildDayFeedChainMeta(sorted);

    listEl.innerHTML = sorted
      .map((f, idx) => {
        const meta = chainMeta[idx];
        const { chips, notes } = parseAdditionsAndNote(f);
        let timeLabel = f.slot;
        if (f.timeSource === 'inferred' && f.hasStartTime && f.startTime) {
          timeLabel = `~${formatTime(f.startTime)}`;
        } else if (f.timeSource === 'clock' && f.hasStartTime && f.startTime) {
          timeLabel = formatTime(f.startTime);
        } else if (f.hasTimestampTime) {
          timeLabel = formatTime(f.timestamp);
        }

        const inDreamWindow =
          f.sortMinutes >= DREAM_FEED_START_CYCLE_MIN && f.sortMinutes < DREAM_FEED_END_CYCLE_MIN;
        const dreamTag = inDreamWindow
          ? '<span class="today-dream-dot" title="Counts toward 9 AM–Midnight 10 oz check">9A–12A</span>'
          : '';
        const carryHtml =
          f.amountCarriedOver > 0
            ? `<span class="feed-carry-tag">${formatVol(f.amountCarriedOver)} carried over${meta.hasSameDayNext ? ' ↓' : ''}</span>`
            : '';
        let expiryTagHtml = '';
        if (activeExpiry && !activeExpiry.isStale && f === activeExpiry.latestFeed) {
          const expClock = `${activeExpiry.isApprox ? '~' : ''}${formatTime(activeExpiry.expiresAt)}`;
          const expLabel = activeExpiry.isExpired
            ? `Expired ${expClock}`
            : activeExpiry.status === 'soon'
              ? `Exp ${expClock} (${formatDurationHoursMins(activeExpiry.remainingMs)})`
              : `Good until ${expClock}`;
          expiryTagHtml = `<span class="feed-expiry-tag is-${activeExpiry.status}">${escapeHtml(expLabel)}</span>`;
        }
        const chainTotalHtml = meta.isChainEnd
          ? `<span class="feed-carry-total" title="Combined digested across linked feeds">${formatVol(meta.chainDigested)} combined</span>`
          : '';
        const unusedCarryMl = f.carryOverUnused && f.amountCarryOverUnused > 0 ? f.amountCarryOverUnused : 0;
        const otherDiscMl = Math.max(0, f.amountDiscarded - unusedCarryMl);
        const unusedCarryHtml =
          unusedCarryMl > 0
            ? `<span class="feed-disc-tag">${formatVol(unusedCarryMl)} ${f.carryOverExpired ? 'expired' : 'unused'}</span>`
            : '';
        const discHtml =
          otherDiscMl > 0
            ? `<span class="feed-disc-tag">${formatVol(otherDiscMl)} left</span>`
            : '';
        const tubedHtml =
          f.amountTubed > 0
            ? `<span class="feed-disc-tag">${formatVol(f.amountTubed)} tubed</span>`
            : '';
        const emesisHtml =
          f.emesis > 0 ? `<span class="feed-emesis-tag">${formatVol(f.emesis)} emesis</span>` : '';
        const editHtml = f.editUrl
          ? `<a class="feed-edit-link" href="${escapeHtml(f.editUrl)}" target="_blank" rel="noopener noreferrer" title="Edit this submission in Google Forms">Edit ↗</a>`
          : '';

        const additionsChips = chips.filter((c) => c.kind === 'addition');
        const chipsHtml = additionsChips.length
          ? `<div class="feed-tags">${additionsChips
              .map((c) => `<span class="feed-chip">${escapeHtml(c.text)}</span>`)
              .join('')}</div>`
          : '';
        const notesHtml = notes.length
          ? notes.map((n) => `<p class="feed-note">${escapeHtml(n)}</p>`).join('')
          : '';

        const baseBottleText = f.amountCarriedOver > 0
          ? `${formatVol(f.amountPO)} taken of ${formatVol(f.amountBottle)}`
          : `${formatVolNum(f.amountPO)}/${formatVol(f.amountBottle)}`;
        let bottleSub = f.amountCarriedOver > 0 ? baseBottleText : `${baseBottleText} bottle`;
        if (meta.isSameDayChild) {
          bottleSub = meta.isExactCarryover
            ? `Continued bottle · ${baseBottleText}`
            : `Incl. ${formatVol(meta.carriedInAmount)} carryover · ${baseBottleText}`;
        } else if (meta.carriedInFromPriorDay) {
          bottleSub = `From prior day (${formatVol(meta.carriedInAmount)}) · ${baseBottleText}`;
        }

        const rowClasses = ['today-feed-row'];
        if (meta.isCarryParent) rowClasses.push('is-carry-parent');
        if (meta.hasSameDayNext) rowClasses.push('has-carry-next');
        if (meta.isSameDayChild) rowClasses.push('is-carry-child');
        if (meta.isDepthCapped) rowClasses.push('is-carry-depth-capped');
        if (meta.carriedInFromPriorDay) rowClasses.push('is-carry-prior');
        const depthStyle = meta.isSameDayChild ? ` style="--carry-depth:${meta.visualDepth}"` : '';

        const carryArrowHtml =
          meta.isSameDayChild || meta.carriedInFromPriorDay
            ? '<span class="feed-carry-arrow" aria-hidden="true">↳</span>'
            : '';

        return `
          <div class="${rowClasses.join(' ')}"${depthStyle}>
            <div class="today-feed-main">
              <div class="today-feed-left">
                <div class="today-feed-time-row">
                  ${carryArrowHtml}
                  <span class="today-feed-time">${escapeHtml(timeLabel)}</span>
                  ${dreamTag}
                </div>
                <span class="today-feed-bottle">${bottleSub}</span>
              </div>
              <div class="today-feed-right">
                <div class="today-feed-vol-row">
                  <span class="today-feed-dig">${formatVol(f.amountDigested)}</span>
                  ${editHtml}
                </div>
                <div class="today-feed-tags">
                  ${carryHtml}${unusedCarryHtml}${expiryTagHtml}${chainTotalHtml}${discHtml}${tubedHtml}${emesisHtml}
                </div>
              </div>
            </div>
            ${chipsHtml}
            ${notesHtml}
          </div>
        `;
      })
      .join('');
  }

  function formatDeltaBadge(diff, unit = '%', positiveIsGood = true) {
    if (Math.abs(diff) < 0.05) {
      return `<span class="delta flat">0.0${unit} vs prev</span>`;
    }
    const isUp = diff > 0;
    const cls = (isUp === positiveIsGood) ? 'up' : 'down';
    const sign = isUp ? '+' : '';
    return `<span class="delta ${cls}">${sign}${diff.toFixed(1)}${unit}</span>`;
  }

  // --- Trial Decision Dials (4 SVG Red / Yellow / Green Gauges) ---
  function selectTrialFeeds(allFeeds, scope = state.trialScope) {
    if (!allFeeds.length) {
      return { feeds: [], label: 'No feeds logged yet' };
    }

    if (scope === 'unfort') {
      const unfortFeeds = allFeeds.filter((f) => f.fortInfo && f.fortInfo.isUnfortified);
      if (unfortFeeds.length) {
        return { feeds: unfortFeeds, label: 'All unfortified feeds' };
      }
      return { feeds: allFeeds, label: 'All logged feeds (no unfortified feeds recorded yet)' };
    }

    // Current Trial: explicitly anchored to Dec 12, 2026 starting at the 3 (8 AM) feed
    const anchored = allFeeds.filter(
      (f) =>
        f.serial > TRIAL_START_SERIAL ||
        (f.serial === TRIAL_START_SERIAL && getSlotOrder(f.slot) >= TRIAL_START_SLOT_ORDER)
    );
    if (anchored.length) {
      return {
        feeds: anchored,
        label: 'Trial since Dec 12 • 8 AM feed',
      };
    }

    // Fallback for datasets prior to Dec 12, 2026: latest 2 days
    const maxSerial = allFeeds[allFeeds.length - 1].serial;
    const recent = allFeeds.filter((f) => f.serial >= maxSerial - 1);
    return { feeds: recent, label: 'Latest 2 days' };
  }

  function computeTrialDials(allFeeds, daily = state.daily, scope = state.trialScope) {
    const { feeds, label } = selectTrialFeeds(allFeeds, scope);
    const typicalFullDays = (daily || []).filter((d) => d.weight >= 0.9 && d.feeds.length >= 6);
    const fullDays = typicalFullDays.length ? typicalFullDays : (daily || []).filter((d) => d.weight >= 0.9);
    const refDailyMl = fullDays.length
      ? fullDays[fullDays.length - 1].totalFed
      : daily && daily.length
        ? daily[daily.length - 1].totalFed
        : 760;

    const dayFullMlMap = new Map();
    for (const d of daily || []) {
      const isFullDay = d.weight >= 0.9 && (!typicalFullDays.length || d.feeds.length >= 6);
      const fullMl = isFullDay || !fullDays.length ? d.totalFed : refDailyMl;
      dayFullMlMap.set(d.dateKey, fullMl);
    }

    let dayEquivalents = 0;
    let sumDigestedShare = 0;
    let sumDigestedKcalShare = 0;
    let kcalDayEquivalents = 0;
    let sumEmesisShare = 0;
    let sumBottle = 0;
    let sumPO = 0;
    let episodes = 0;

    let nightBottle = 0;
    let nightPO = 0;
    let nightCount = 0;

    for (const f of feeds) {
      const effBottle = f.amountEffectiveBottle;
      const dayFullMl = dayFullMlMap.get(f.dateKey) || refDailyMl || effBottle;
      const invDay = dayFullMl > 0 ? 1 / dayFullMl : 0;

      dayEquivalents += effBottle * invDay;
      sumDigestedShare += f.amountDigested * invDay;
      if (f.digestedKcal !== null) {
        sumDigestedKcalShare += f.digestedKcal * invDay;
        kcalDayEquivalents += effBottle * invDay;
      }
      sumEmesisShare += f.emesis * invDay;
      sumBottle += effBottle;
      sumPO += f.amountPO;
      if (f.emesis > 0) episodes++;

      if (OVERNIGHT_SLOTS.has(f.slot)) {
        nightBottle += effBottle;
        nightPO += f.amountPO;
        nightCount++;
      }
    }

    const pctDigested = dayEquivalents > 0 ? sumDigestedShare / dayEquivalents : null;
    const dailyDigestedMl = pctDigested !== null ? pctDigested * refDailyMl : null;
    const dailyDigestedKcal =
      kcalDayEquivalents > 0 ? (sumDigestedKcalShare / kcalDayEquivalents) * refDailyMl : null;
    const overallPctPO = sumBottle > 0 ? (sumPO / sumBottle) * 100 : null;
    const overnightPctPO = nightBottle > 0 ? (nightPO / nightBottle) * 100 : null;
    const emesisPct = dayEquivalents > 0 ? (sumEmesisShare / dayEquivalents) * 100 : null;
    const dailyEmesisMl = emesisPct !== null ? (emesisPct / 100) * refDailyMl : null;

    const digMax = Math.max(780, Math.ceil(refDailyMl / 20) * 20);
    const digKcalSuffix = dailyDigestedKcal !== null ? ` • ~${Math.round(dailyDigestedKcal)} kcal/d` : '';
    const dials = [
      {
        id: 'digested',
        title: 'Daily Digested Pace',
        value: dailyDigestedMl,
        displayValue: dailyDigestedMl !== null ? formatVol(dailyDigestedMl, { suffix: '/d' }) : '—',
        status:
          dailyDigestedMl === null
            ? 'waiting'
            : dailyDigestedMl >= 650
              ? 'win'
              : dailyDigestedMl >= 580
                ? 'mixed'
                : 'danger',
        min: 400,
        max: digMax,
        t1: 580,
        t2: 650,
        t1Label: formatVolNum(580),
        t2Label: formatVolNum(650),
        zones: ['danger', 'mixed', 'win'],
        detail:
          pctDigested !== null
            ? `${(pctDigested * 100).toFixed(1)}% target${digKcalSuffix}`
            : 'Waiting for feeds',
        goal: `Win ≥ ${formatVolNum(650)} • Red < ${formatVol(580)}`,
      },
      {
        id: 'overall-po',
        title: 'Overall %PO',
        value: overallPctPO,
        displayValue: overallPctPO !== null ? `${overallPctPO.toFixed(1)}%` : '—',
        status:
          overallPctPO === null
            ? 'waiting'
            : overallPctPO >= 85
              ? 'win'
              : overallPctPO >= 75
                ? 'mixed'
                : 'danger',
        min: 40,
        max: 100,
        t1: 75,
        t2: 85,
        t1Label: '75%',
        t2Label: '85%',
        zones: ['danger', 'mixed', 'win'],
        detail:
          sumBottle > 0
            ? `${formatVolNum(sumPO)} / ${formatVol(sumBottle)} • ${feeds.length} feed${feeds.length === 1 ? '' : 's'}`
            : 'Waiting for feeds',
        goal: 'Win ≥ 85% • Red < 75%',
      },
      {
        id: 'overnight-po',
        title: 'Overnight %PO',
        value: overnightPctPO,
        displayValue: overnightPctPO !== null ? `${overnightPctPO.toFixed(1)}%` : '—',
        status:
          overnightPctPO === null
            ? 'waiting'
            : overnightPctPO >= 80
              ? 'win'
              : overnightPctPO >= 65
                ? 'mixed'
                : 'danger',
        min: 35,
        max: 100,
        t1: 65,
        t2: 80,
        t1Label: '65%',
        t2Label: '80%',
        zones: ['danger', 'mixed', 'win'],
        detail:
          nightCount > 0
            ? `${formatVolNum(nightPO)} / ${formatVol(nightBottle)} • ${nightCount} night feed${nightCount === 1 ? '' : 's'}`
            : 'No overnight feeds yet (11p/2a/5a)',
        goal: 'Win ≥ 80% • Red < 65%',
      },
      {
        id: 'emesis-rate',
        title: 'Emesis Rate',
        value: emesisPct,
        displayValue: emesisPct !== null ? `${emesisPct.toFixed(1)}%` : '—',
        status:
          emesisPct === null
            ? 'waiting'
            : emesisPct < 5
              ? 'win'
              : emesisPct < 8
                ? 'mixed'
                : 'danger',
        min: 0,
        max: 15,
        t1: 5,
        t2: 8,
        t1Label: '5%',
        t2Label: '8%',
        zones: ['win', 'mixed', 'danger'],
        detail:
          dailyEmesisMl !== null
            ? `${episodes}/${feeds.length} feeds • ${formatVol(dailyEmesisMl, { suffix: '/d' })}`
            : 'Waiting for feeds',
        goal: 'Win < 5% • Red ≥ 8%',
      },
    ];

    return {
      feeds,
      label,
      dayEquivalents,
      refDailyMl,
      dials,
    };
  }

  function buildDialSvg(dial) {
    const cx = 100;
    const cy = 104;
    const r = 72;
    const sw = 15;
    const gap = 0.008;

    const zoneColor = {
      win: 'var(--dial-win)',
      mixed: 'var(--dial-mixed)',
      danger: 'var(--dial-danger)',
      waiting: 'var(--border-strong)',
    };

    const pt = (t, rad = r) => {
      const ang = Math.PI * (1 - t);
      return [cx + rad * Math.cos(ang), cy - rad * Math.sin(ang)];
    };

    const arcPath = (t0, t1) => {
      const [x0, y0] = pt(t0);
      const [x1, y1] = pt(t1);
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    };

    const p1 = (dial.t1 - dial.min) / (dial.max - dial.min);
    const p2 = (dial.t2 - dial.min) / (dial.max - dial.min);
    const dimOpacity = dial.status === 'waiting' ? '0.32' : '0.92';

    const [sx, sy] = pt(0);
    const [ex, ey] = pt(1);

    // Threshold labels positioned just outside the gauge arc
    const [l1x, l1y] = pt(p1, r + 15);
    const [l2x, l2y] = pt(p2, r + 15);

    let needleHtml = '';
    if (dial.value !== null) {
      const tVal = Math.max(0, Math.min(1, (dial.value - dial.min) / (dial.max - dial.min)));
      const ang = Math.PI * (1 - tVal);
      const tipLen = r - 11;
      const tailLen = 9;
      const halfW = 3.2;

      const tipX = cx + tipLen * Math.cos(ang);
      const tipY = cy - tipLen * Math.sin(ang);
      const tailX = cx - tailLen * Math.cos(ang);
      const tailY = cy + tailLen * Math.sin(ang);
      const perpX = Math.sin(ang) * halfW;
      const perpY = Math.cos(ang) * halfW;

      const points = [
        `${tipX.toFixed(2)},${tipY.toFixed(2)}`,
        `${(tailX + perpX).toFixed(2)},${(tailY + perpY).toFixed(2)}`,
        `${(tailX - perpX).toFixed(2)},${(tailY - perpY).toFixed(2)}`,
      ].join(' ');

      const activeCol = zoneColor[dial.status] || 'var(--text)';
      needleHtml = `
        <polygon points="${points}" fill="var(--text)" opacity="0.92" />
        <circle cx="${cx}" cy="${cy}" r="7.5" fill="${activeCol}" stroke="var(--surface-subtle)" stroke-width="2.5" />
      `;
    } else {
      needleHtml = `<circle cx="${cx}" cy="${cy}" r="6" fill="var(--border-strong)" stroke="var(--surface-subtle)" stroke-width="2" />`;
    }

    return `
      <svg class="dial-svg" viewBox="0 0 200 122" role="img" aria-label="${escapeHtml(dial.title)}: ${escapeHtml(dial.displayValue)}">
        <g opacity="${dimOpacity}">
          <circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="${sw / 2}" fill="${zoneColor[dial.zones[0]]}" />
          <circle cx="${ex.toFixed(2)}" cy="${ey.toFixed(2)}" r="${sw / 2}" fill="${zoneColor[dial.zones[2]]}" />
          <path d="${arcPath(0, p1 - gap)}" fill="none" stroke="${zoneColor[dial.zones[0]]}" stroke-width="${sw}" stroke-linecap="butt" />
          <path d="${arcPath(p1 + gap, p2 - gap)}" fill="none" stroke="${zoneColor[dial.zones[1]]}" stroke-width="${sw}" stroke-linecap="butt" />
          <path d="${arcPath(p2 + gap, 1)}" fill="none" stroke="${zoneColor[dial.zones[2]]}" stroke-width="${sw}" stroke-linecap="butt" />
        </g>
        <text x="${l1x.toFixed(1)}" y="${l1y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="var(--text-faint)" font-size="9.5" font-weight="600">${escapeHtml(dial.t1Label)}</text>
        <text x="${l2x.toFixed(1)}" y="${l2y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="var(--text-faint)" font-size="9.5" font-weight="600">${escapeHtml(dial.t2Label)}</text>
        ${needleHtml}
      </svg>
    `;
  }

  function renderTrialDials() {
    const gridEl = document.getElementById('trial-dials');
    if (!gridEl) return;
    const subEl = document.getElementById('dials-sub');

    const result = computeTrialDials(state.feeds, state.daily, state.trialScope);
    const fmtDays = (d) => `${d >= 10 ? d.toFixed(0) : d.toFixed(1)}d`;
    if (subEl) {
      subEl.textContent = `${result.label} (${result.feeds.length} feed${result.feeds.length === 1 ? '' : 's'} • ~${fmtDays(result.dayEquivalents)})`;
    }

    const statusLabels = {
      win: 'Clear Win',
      mixed: 'Mixed',
      danger: 'Re-evaluate',
      waiting: 'Waiting',
    };

    gridEl.innerHTML = result.dials
      .map(
        (d) => `
          <div class="dial-tile zone-${d.status}" data-dial="${d.id}">
            <div class="dial-title">${escapeHtml(d.title)}</div>
            ${buildDialSvg(d)}
            <div class="dial-val-row">
              <span class="dial-value">${escapeHtml(d.displayValue)}</span>
              <span class="dial-pill ${d.status}">${statusLabels[d.status]}</span>
            </div>
            <div class="dial-detail">${escapeHtml(d.detail)}</div>
            <div class="dial-goal">${escapeHtml(d.goal)}</div>
          </div>
        `
      )
      .join('');

    const contextEl = document.getElementById('dials-context');
    if (contextEl) {
      const extraFort = sanitizeExtraEmesisValue(state.extraEmesis?.fort, 0);
      const extraUnfort = sanitizeExtraEmesisValue(state.extraEmesis?.unfort, 0);
      if (extraFort > extraUnfort) {
        const diff = extraFort - extraUnfort;
        contextEl.innerHTML = `<strong>Between-feed emesis estimate:</strong> <strong>~${formatVol(extraFort, { suffix: '/day' })}</strong> while tubed &amp; fortified vs. <strong>~${formatVol(extraUnfort, { suffix: '/day' })}</strong> unfortified (−${formatVol(diff, { suffix: '/day' })} outside feed windows; adjustable in Fortification Impact below).`;
      } else if (extraFort > 0 || extraUnfort > 0) {
        contextEl.innerHTML = `<strong>Between-feed emesis estimate:</strong> <strong>~${formatVol(extraUnfort, { suffix: '/day' })}</strong> unfortified vs. <strong>~${formatVol(extraFort, { suffix: '/day' })}</strong> fortified (adjustable in Fortification Impact below).`;
      } else {
        contextEl.innerHTML = `<strong>Between-feed emesis estimate:</strong> Currently <strong>${formatVol(0, { suffix: '/day' })}</strong> (logged in-feed emesis only; adjustable in Fortification Impact below).`;
      }
    }
  }

  // --- Common Chart.js config helpers ---
  function destroyChart(key) {
    if (state.charts[key]) {
      state.charts[key].destroy();
      delete state.charts[key];
    }
  }

  function baseTooltipConfig(palette) {
    return {
      backgroundColor: palette.tooltipBg,
      borderColor: palette.tooltipBorder,
      borderWidth: 1,
      titleColor: palette.tooltipTitle,
      bodyColor: palette.tooltipBody,
      footerColor: palette.tooltipFooter,
      padding: 10,
      cornerRadius: 8,
      boxPadding: 5,
      usePointStyle: true,
      titleFont: { family: CHART_FONT, size: 12, weight: '600' },
      bodyFont: { family: CHART_FONT, size: 12, weight: '500' },
      footerFont: { family: CHART_FONT, size: 11, weight: '500' },
    };
  }

  function baseEvents() {
    return ['mousemove', 'mouseout', 'click', 'touchstart', 'touchmove'];
  }

  // --- Chart 1: %PO Ranges by Day ---
  function renderPoRangesChart(days, palette) {
    destroyChart('poRanges');
    const ctx = document.getElementById('chart-po-ranges');
    const reg = state.regression;

    // Build plotted date array + 4 projected days forward (when trend is upward & we're viewing latest data)
    const lastDay = days[days.length - 1];
    const forecastCount = reg && reg.slope > 0 ? 4 : 0;

    const plotItems = days.map((d) => ({ day: d, serial: d.serial, label: d.dateInfo.shortLabel }));
    for (let i = 1; i <= forecastCount; i++) {
      const futureSerial = lastDay.serial + i;
      const futureInfo = serialToDateInfo(futureSerial);
      plotItems.push({ day: null, serial: futureSerial, label: futureInfo.shortLabel });
    }

    const labels = plotItems.map((p) => p.label);
    const bestData = plotItems.map((p) => (p.day ? +(p.day.bestPct * 100).toFixed(2) : null));
    const worstData = plotItems.map((p) => (p.day ? +(p.day.worstPct * 100).toFixed(2) : null));
    const avgData = plotItems.map((p) => (p.day ? +(p.day.avgPct * 100).toFixed(2) : null));
    const trendData = plotItems.map((p) => {
      if (!reg || reg.slope === 0) return null;
      const val = (reg.slope * p.serial + reg.intercept) * 100;
      return +Math.max(0, Math.min(100, val)).toFixed(2);
    });

    state.charts.poRanges = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Best %',
            data: bestData,
            borderColor: palette.best,
            backgroundColor: palette.best,
            borderWidth: 1.75,
            pointRadius: 2.5,
            pointHoverRadius: 5,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Worst %',
            data: worstData,
            borderColor: palette.worst,
            backgroundColor: palette.rangeFill,
            borderWidth: 1.75,
            pointRadius: 2.5,
            pointHoverRadius: 5,
            tension: 0.25,
            fill: '-1', // Shaded band between Best % and Worst %
          },
          {
            label: 'Avg %',
            data: avgData,
            borderColor: palette.primary,
            backgroundColor: palette.primary,
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 6,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Trend',
            data: trendData,
            borderColor: palette.trend,
            backgroundColor: palette.trend,
            borderWidth: 1.75,
            borderDash: [5, 5],
            pointRadius: 0,
            pointHoverRadius: 5,
            tension: 0,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        events: baseEvents(),
        interaction: { mode: 'index', intersect: false },
        plugins: {
          stockCrosshair: { enabled: true },
          goalLines: { enabled: true, value: 80, label: '80% goal' },
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 14,
              font: { family: CHART_FONT, size: 11.5, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const item = plotItems[items[0].dataIndex];
                const info = item.day ? item.day.dateInfo : serialToDateInfo(item.serial);
                return item.day ? formatMonthDayYear(info) : `${formatMonthDayYear(info)} (Projected)`;
              },
              label(context) {
                const v = context.parsed.y;
                if (v === null || v === undefined) return null;
                return ` ${context.dataset.label}: ${v.toFixed(1)}%`;
              },
              footer(items) {
                if (!items.length) return '';
                const d = plotItems[items[0].dataIndex].day;
                if (!d) return '';
                return `Total: ${formatVolNum(d.totalPO)} / ${formatVol(d.totalFed)} PO (${d.feedCount} feeds)`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11 },
              maxRotation: 0,
              autoSkip: true,
            },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              stepSize: 20,
              color: palette.muted,
              font: { family: CHART_FONT, size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });
  }

  // --- Chart 1 (Hero): Daily Intake vs. Goal (mL/oz default or kcal against shaded pediatric target band) ---
  function renderDigestedChart(days, palette) {
    destroyChart('digested');
    const ctx = document.getElementById('chart-digested');
    const subEl = document.getElementById('intake-sub');
    const volBtn = document.getElementById('intake-vol-btn');
    if (volBtn) volBtn.textContent = volUnitLabel();
    if (!ctx || !days.length) return;

    const ozMode = isOzMode();
    const anyKcal = days.some((d) => d.hasKcal);
    const useKcal = state.intakeUnit === 'kcal' && anyKcal;
    const anyTubed = days.some((d) => Math.round(d.totalDigestedTubed) > 0);
    const refSerial = days[days.length - 1].serial;
    const guideline = computeIntakeGuideline(state.weightGrams, refSerial);

    if (subEl) {
      subEl.textContent = useKcal
        ? `Daily digested calories vs. ${guideline.kcalMin}–${guideline.kcalMax} kcal/day goal (${formatVolRange(guideline.mlMin, guideline.mlMax)} • ${guideline.ageBand}, ${guideline.weightKg.toFixed(2)} kg)`
        : `Daily digested volume vs. ${formatVolRange(guideline.mlMin, guideline.mlMax, '/day')} goal (${guideline.kcalMin}–${guideline.kcalMax} kcal • ${guideline.ageBand}, ${guideline.weightKg.toFixed(2)} kg)`;
    }

    let poDigValues;
    let tubeDigValues;
    let emesisValues;

    if (useKcal) {
      poDigValues = days.map((d) => (d.hasKcal ? Math.round(d.totalDigestedPOKcal) : 0));
      tubeDigValues = days.map((d) =>
        d.hasKcal ? Math.max(0, Math.round(d.totalDigestedKcal) - Math.round(d.totalDigestedPOKcal)) : 0
      );
      emesisValues = days.map((d) => (d.hasKcal ? Math.round(d.totalEmesisKcal) : 0));
    } else if (ozMode) {
      poDigValues = days.map((d) => toVol(d.totalDigestedPO));
      tubeDigValues = days.map((d, i) => +Math.max(0, toVol(d.totalDigested) - poDigValues[i]).toFixed(1));
      emesisValues = days.map((d) => toVol(d.emesis));
    } else {
      poDigValues = days.map((d) => Math.round(d.totalDigestedPO));
      tubeDigValues = days.map((d) => Math.max(0, Math.round(d.totalDigested) - Math.round(d.totalDigestedPO)));
      emesisValues = days.map((d) => Math.round(d.emesis));
    }

    const stackArrays = anyTubed
      ? [poDigValues, tubeDigValues, emesisValues]
      : [poDigValues, emesisValues];

    const stackTopRadius = (context) => {
      const idx = context.dataIndex;
      const pos = context.dataset._stackPos;
      const isTop = stackArrays.slice(pos + 1).every((arr) => !arr[idx]);
      return isTop ? { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 } : 0;
    };

    const goalMin = useKcal ? guideline.kcalMin : toVol(guideline.mlMin);
    const goalMax = useKcal ? guideline.kcalMax : toVol(guideline.mlMax);
    const unitStr = useKcal ? 'kcal' : volUnitLabel();
    const bandLabel = useKcal
      ? `Goal: ${guideline.kcalMin}–${guideline.kcalMax} kcal (${formatVolRange(guideline.mlMin, guideline.mlMax)})`
      : `Goal: ${formatVolRange(guideline.mlMin, guideline.mlMax)} (${guideline.kcalMin}–${guideline.kcalMax} kcal)`;

    const maxBar = Math.max(
      ...days.map((_, i) => poDigValues[i] + (anyTubed ? tubeDigValues[i] : 0) + emesisValues[i]),
      goalMax,
      useKcal ? 400 : ozMode ? 18 : 500
    );
    const yStep = !useKcal && ozMode ? 5 : 50;
    const yMax = Math.ceil((maxBar * 1.15) / yStep) * yStep;

    const datasets = [
      {
        type: 'bar',
        label: anyTubed ? 'Digested (PO)' : 'Digested',
        _stackPos: 0,
        data: anyTubed
          ? poDigValues
          : poDigValues.map((v, i) => (ozMode && !useKcal ? +(v + tubeDigValues[i]).toFixed(1) : v + tubeDigValues[i])),
        stack: 'intake',
        backgroundColor: palette.digestedPoBar,
        hoverBackgroundColor: palette.digestedPoHover,
        borderRadius: stackTopRadius,
        borderSkipped: false,
        maxBarThickness: 46,
      },
    ];

    if (anyTubed) {
      datasets.push({
        type: 'bar',
        label: 'Digested (Tubed)',
        _stackPos: 1,
        data: tubeDigValues,
        stack: 'intake',
        backgroundColor: palette.digestedTubeBar,
        hoverBackgroundColor: palette.digestedTubeHover,
        borderRadius: stackTopRadius,
        borderSkipped: false,
        maxBarThickness: 46,
      });
    }

    datasets.push({
      type: 'bar',
      label: 'Emesis',
      _stackPos: anyTubed ? 2 : 1,
      data: emesisValues,
      stack: 'intake',
      backgroundColor: palette.digestedEmesisBar,
      hoverBackgroundColor: palette.digestedEmesisHover,
      borderRadius: stackTopRadius,
      borderSkipped: false,
      maxBarThickness: 46,
    });

    state.charts.digested = new Chart(ctx, {
      data: {
        labels: days.map((d) => d.dateInfo.shortLabel),
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        events: baseEvents(),
        interaction: { mode: 'index', intersect: false },
        plugins: {
          stockCrosshair: { enabled: true },
          targetRangeBand: {
            enabled: true,
            min: goalMin,
            max: goalMax,
            label: bandLabel,
          },
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 12,
              font: { family: CHART_FONT, size: 11, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const d = days[items[0].dataIndex];
                const partialTag = d.weight < 0.9 ? ' (In progress)' : '';
                return `${formatMonthDayYear(d.dateInfo)}${partialTag}`;
              },
              label(context) {
                const v = context.parsed.y;
                if (v === 0 && context.dataset.label === 'Emesis') return null;
                if (v === 0 && context.dataset.label === 'Digested (Tubed)') return null;
                const valTxt = !useKcal && ozMode ? Number(v).toFixed(1) : v;
                return ` ${context.dataset.label}: ${valTxt} ${unitStr}`;
              },
              footer(items) {
                if (!items.length) return '';
                const d = days[items[0].dataIndex];
                const lines = [];
                if (useKcal) {
                  lines.push(`Digested: ${formatVol(d.totalDigested)} (${d.feedCount} feeds)`);
                } else if (d.hasKcal) {
                  lines.push(`Calories: ${Math.round(d.totalDigestedKcal)} kcal (${d.feedCount} feeds)`);
                } else {
                  lines.push(`${d.feedCount} feeds`);
                }
                const dreamMark = d.dreamCleared ? ' ✓ 10 oz' : '';
                lines.push(
                  ozMode
                    ? `9A–12A: ${d.dreamDigestedOz.toFixed(1)} oz${dreamMark}`
                    : `9A–12A: ${d.dreamDigestedOz.toFixed(1)} oz (${Math.round(d.dreamDigestedMl)} mL)${dreamMark}`
                );
                return lines;
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: palette.muted, font: { family: CHART_FONT, size: 11 } },
          },
          y: {
            type: 'linear',
            position: 'left',
            stacked: true,
            beginAtZero: true,
            max: yMax,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11, weight: '500' },
              callback: (v) => `${v} ${unitStr}`,
            },
          },
        },
      },
    });
  }

  // --- Chart 3: Fortification Impact (Normalized Daily Intake Comparison) ---
  function computeFortificationGroups(allFeeds, daily = state.daily, extraEmesis = state.extraEmesis) {
    const fullDays = (daily || []).filter((d) => d.weight >= 0.9);
    const refDailyMl = fullDays.length
      ? fullDays[fullDays.length - 1].totalFed
      : daily && daily.length
        ? daily[daily.length - 1].totalFed
        : 0;

    const dayFullMlMap = new Map();
    for (const d of daily || []) {
      const fullMl = d.weight >= 0.9 || !fullDays.length ? d.totalFed : refDailyMl;
      dayFullMlMap.set(d.dateKey, fullMl);
    }

    const extraUnfort = sanitizeExtraEmesisValue(extraEmesis?.unfort, 0);
    const extraFort = sanitizeExtraEmesisValue(extraEmesis?.fort, 0);

    const map = new Map();
    for (const f of allFeeds) {
      const info = f.fortInfo;
      if (!map.has(info.key)) {
        map.set(info.key, {
          ...info,
          feeds: [],
        });
      }
      map.get(info.key).feeds.push(f);
    }

    return Array.from(map.values())
      .map((g) => {
        const count = g.feeds.length;
        const episodes = g.feeds.filter((f) => f.emesis > 0).length;
        const episodeRate = episodes / count;

        let dayEquivalents = 0;
        let sumDigestedShare = 0;
        let sumEmesisStackShare = 0;
        let sumEmesisRawShare = 0;
        let sumDiscardedShare = 0;
        let sumEnteredShare = 0;
        let sumHeldShare = 0;
        let sumPOShare = 0;
        let sumBottle = 0;

        for (const f of g.feeds) {
          const effBottle = f.amountEffectiveBottle;
          const dayFullMl = dayFullMlMap.get(f.dateKey) || refDailyMl || effBottle;
          const emesisStack = Math.max(0, effBottle - f.amountDiscarded - f.amountDigested);
          const invDay = dayFullMl > 0 ? 1 / dayFullMl : 0;

          sumBottle += effBottle;
          dayEquivalents += effBottle * invDay;
          sumDigestedShare += f.amountDigested * invDay;
          sumEmesisStackShare += emesisStack * invDay;
          sumEmesisRawShare += f.emesis * invDay;
          sumDiscardedShare += f.amountDiscarded * invDay;
          sumEnteredShare += f.amountEntered * invDay;
          sumHeldShare += Math.max(0, f.amountEntered - f.emesis) * invDay;
          sumPOShare += f.amountPO * invDay;
        }

        const avgOffered = sumBottle / count;
        const loggedPctDigested = dayEquivalents > 0 ? sumDigestedShare / dayEquivalents : 0;
        const loggedPctEmesisStack = dayEquivalents > 0 ? sumEmesisStackShare / dayEquivalents : 0;
        const loggedPctEmesisRaw = dayEquivalents > 0 ? sumEmesisRawShare / dayEquivalents : 0;
        const pctDiscarded = dayEquivalents > 0 ? sumDiscardedShare / dayEquivalents : 0;
        const loggedPctHeldDown = sumEnteredShare > 0 ? sumHeldShare / sumEnteredShare : null;
        const avgPctPO = dayEquivalents > 0 ? sumPOShare / dayEquivalents : null;

        const normDailyMl = refDailyMl > 0 ? refDailyMl : avgOffered;
        const loggedDailyDigestedMl = loggedPctDigested * normDailyMl;
        const loggedDailyEmesisMl = loggedPctEmesisRaw * normDailyMl;
        const loggedDailyEmesisStackMl = loggedPctEmesisStack * normDailyMl;
        const normDailyDiscardedMl = pctDiscarded * normDailyMl;

        // Apply user-configured between-feed emesis estimate (mL/day) cleanly onto normalized daily intake
        const extraEmesisMl = g.isUnfortified ? extraUnfort : g.isRecorded ? extraFort : 0;
        const extraEmesisStackMl = Math.min(extraEmesisMl, loggedDailyDigestedMl);
        const normDailyDigestedMl = Math.max(0, loggedDailyDigestedMl - extraEmesisStackMl);
        const normDailyEmesisMl = loggedDailyEmesisMl + extraEmesisMl;
        const normDailyEmesisStackMl = loggedDailyEmesisStackMl;

        const pctDigested = normDailyMl > 0 ? normDailyDigestedMl / normDailyMl : 0;
        const pctEmesisStack = loggedPctEmesisStack;
        const pctExtraEmesisStack = normDailyMl > 0 ? extraEmesisStackMl / normDailyMl : 0;
        const pctEmesisRaw = normDailyMl > 0 ? normDailyEmesisMl / normDailyMl : 0;
        const enteredMl = Math.max(0, normDailyMl - normDailyDiscardedMl);
        const pctHeldDown =
          enteredMl > 0 ? Math.max(0, enteredMl - normDailyEmesisMl) / enteredMl : loggedPctHeldDown;

        const kcalFactor = g.kcalPerOz !== null ? g.kcalPerOz / ML_PER_OZ : null;
        const normDailyOfferedKcal = kcalFactor !== null ? normDailyMl * kcalFactor : null;
        const loggedDailyDigestedKcal = kcalFactor !== null ? loggedDailyDigestedMl * kcalFactor : null;
        const loggedDailyEmesisKcal = kcalFactor !== null ? loggedDailyEmesisMl * kcalFactor : null;
        const loggedDailyEmesisStackKcal = kcalFactor !== null ? loggedDailyEmesisStackMl * kcalFactor : null;
        const extraEmesisKcal = kcalFactor !== null ? extraEmesisMl * kcalFactor : null;
        const extraEmesisStackKcal = kcalFactor !== null ? extraEmesisStackMl * kcalFactor : null;
        const normDailyDigestedKcal = kcalFactor !== null ? normDailyDigestedMl * kcalFactor : null;
        const normDailyEmesisKcal = kcalFactor !== null ? normDailyEmesisMl * kcalFactor : null;
        const normDailyEmesisStackKcal = loggedDailyEmesisStackKcal;
        const normDailyDiscardedKcal = kcalFactor !== null ? normDailyDiscardedMl * kcalFactor : null;

        return {
          ...g,
          count,
          episodes,
          episodeRate,
          dayEquivalents,
          refDailyMl: normDailyMl,
          avgOffered,
          loggedPctDigested,
          loggedPctEmesisRaw,
          loggedPctHeldDown,
          loggedDailyDigestedMl,
          loggedDailyEmesisMl,
          loggedDailyEmesisStackMl,
          loggedDailyDigestedKcal,
          loggedDailyEmesisKcal,
          loggedDailyEmesisStackKcal,
          extraEmesisMl,
          extraEmesisStackMl,
          extraEmesisKcal,
          extraEmesisStackKcal,
          pctDigested,
          pctEmesisStack,
          pctExtraEmesisStack,
          pctEmesisRaw,
          pctDiscarded,
          pctHeldDown,
          avgPctPO,
          normDailyDigestedMl,
          normDailyEmesisMl,
          normDailyEmesisStackMl,
          normDailyDiscardedMl,
          normDailyOfferedKcal,
          normDailyDigestedKcal,
          normDailyEmesisKcal,
          normDailyEmesisStackKcal,
          normDailyDiscardedKcal,
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || b.count - a.count);
  }

  function renderIntakeGoalBar(guideline) {
    const heroWeightLabel = document.getElementById('hero-weight-label');
    const heroWeightMeta = document.getElementById('hero-weight-meta');
    const ageEl = document.getElementById('fort-goal-age');
    const summaryEl = document.getElementById('fort-goal-summary');
    const metaEl = document.getElementById('fort-goal-meta');
    const equivEl = document.getElementById('weight-equiv');
    const lbsOzText = `${guideline.lbs} lb ${guideline.oz.toFixed(1)} oz`;
    const metaText = `DOB 10/1/2026 • ${guideline.weightKg.toFixed(2)} kg • AAP ${guideline.mlPerKgMin}–${guideline.mlPerKgMax} mL/kg/d (${guideline.kcalPerKgMin}–${guideline.kcalPerKgMax} kcal/kg/d)`;
    if (heroWeightLabel) heroWeightLabel.textContent = `${guideline.grams} g · ${lbsOzText}`;
    if (heroWeightMeta) heroWeightMeta.textContent = `${guideline.ageLabel} (${guideline.ageBand}) • ${metaText}`;
    if (ageEl) ageEl.textContent = `${guideline.ageLabel} (${guideline.ageBand})`;
    if (summaryEl) {
      summaryEl.textContent = `${formatVolRange(guideline.mlMin, guideline.mlMax, '/day')} • ${guideline.kcalMin}–${guideline.kcalMax} kcal/day`;
    }
    if (metaEl) metaEl.textContent = metaText;
    if (equivEl) equivEl.textContent = lbsOzText;
  }

  function renderFortificationAnalysis(allFeeds, palette, daily = state.daily) {
    destroyChart('fortification');
    const ctx = document.getElementById('chart-fortification');
    const summaryEl = document.getElementById('fortification-summary');
    const subEl = document.getElementById('fort-sub');

    const groups = computeFortificationGroups(allFeeds, daily, state.extraEmesis);
    const kcalGroups = groups.filter((g) => g.normDailyDigestedKcal !== null);
    const useKcal = state.fortUnit === 'kcal' && kcalGroups.length > 0;
    const plotted = useKcal ? kcalGroups : groups;
    const refDailyMl = groups.length ? groups[0].refDailyMl : 0;

    const refDateSerial = daily && daily.length ? daily[daily.length - 1].serial : null;
    const guideline = computeIntakeGuideline(state.weightGrams, refDateSerial);
    renderIntakeGoalBar(guideline);

    if (subEl) {
      subEl.textContent = useKcal
        ? `Normalized to ${formatVol(refDailyMl, { suffix: '/day' })} (weighted by each feed's share of its day) — shaded band shows ${guideline.ageBand} daily goal`
        : `Share of offered milk weighted by each feed's share of its day — shaded band shows ${guideline.ageBand} volume goal`;
    }

    let digVals;
    let inFeedEmVals;
    let betweenEmVals;
    let discVals;
    let offeredVals;

    if (useKcal) {
      offeredVals = plotted.map((g) => Math.round(g.normDailyOfferedKcal));
      digVals = plotted.map((g) => Math.round(g.normDailyDigestedKcal));
      discVals = plotted.map((g, i) =>
        Math.min(Math.max(0, offeredVals[i] - digVals[i]), Math.round(g.normDailyDiscardedKcal))
      );
      betweenEmVals = plotted.map((g, i) => {
        const rem = Math.max(0, offeredVals[i] - digVals[i] - discVals[i]);
        if (g.extraEmesisStackMl <= 0) return 0;
        if (g.loggedDailyEmesisStackMl <= 0) return rem;
        return Math.min(rem, Math.round(g.extraEmesisStackKcal));
      });
      inFeedEmVals = plotted.map((g, i) =>
        Math.max(0, offeredVals[i] - digVals[i] - discVals[i] - betweenEmVals[i])
      );
    } else {
      offeredVals = plotted.map(() => 100);
      digVals = plotted.map((g) => +(g.pctDigested * 100).toFixed(1));
      discVals = plotted.map((g, i) =>
        +Math.min(Math.max(0, 100 - digVals[i]), +(g.pctDiscarded * 100).toFixed(1)).toFixed(1)
      );
      betweenEmVals = plotted.map((g, i) => {
        const rem = +Math.max(0, 100 - digVals[i] - discVals[i]).toFixed(1);
        if (g.extraEmesisStackMl <= 0) return 0;
        if (g.loggedDailyEmesisStackMl <= 0) return rem;
        return +Math.min(rem, +(g.pctExtraEmesisStack * 100).toFixed(1)).toFixed(1);
      });
      inFeedEmVals = plotted.map((g, i) =>
        +Math.max(0, 100 - digVals[i] - discVals[i] - betweenEmVals[i]).toFixed(1)
      );
    }

    const stackArrays = [digVals, inFeedEmVals, betweenEmVals, discVals];
    const stackTopRadius = (context) => {
      const idx = context.dataIndex;
      const pos = context.dataset._stackPos;
      const isTop = stackArrays.slice(pos + 1).every((arr) => !arr[idx]);
      return isTop ? { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 } : 0;
    };

    let targetBandCfg;
    if (useKcal) {
      targetBandCfg = {
        enabled: true,
        min: guideline.kcalMin,
        max: guideline.kcalMax,
        label: `Goal: ${guideline.kcalMin}–${guideline.kcalMax} kcal/d (${formatVolRange(guideline.mlMin, guideline.mlMax)})`,
      };
    } else if (refDailyMl > 0) {
      const pctMin = +((guideline.mlMin / refDailyMl) * 100).toFixed(1);
      const pctMax = +((guideline.mlMax / refDailyMl) * 100).toFixed(1);
      targetBandCfg = {
        enabled: true,
        min: pctMin,
        max: pctMax,
        label: `Goal: ${formatVolRange(guideline.mlMin, guideline.mlMax, '/d')} (${Math.round(pctMin)}–${Math.round(pctMax)}%)`,
      };
    } else {
      targetBandCfg = { enabled: false };
    }

    const yMax = useKcal
      ? Math.ceil((Math.max(...offeredVals, guideline.kcalMax, 400) * 1.18) / 50) * 50
      : Math.max(112, Math.ceil((Math.min(targetBandCfg.max || 100, 140) * 1.1) / 10) * 10);

    const barLabels = plotted.map((g, i) =>
      useKcal
        ? {
            digLabel: `${digVals[i]} kcal/d`,
            subLabel: `${(g.pctDigested * 100).toFixed(1)}% kept`,
            topLabel: `${offeredVals[i]} kcal offered`,
          }
        : {
            digLabel: `${digVals[i].toFixed(1)}%`,
            subLabel: formatVol(g.normDailyDigestedMl, { suffix: '/d' }),
            topLabel: `${(g.pctEmesisRaw * 100).toFixed(1)}% emesis`,
          }
    );

    const fmtDays = (d) => `${d >= 10 ? d.toFixed(0) : d.toFixed(1)}d`;

    state.charts.fortification = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: plotted.map((g) => [g.label, `${g.count} feeds (~${fmtDays(g.dayEquivalents)})`]),
        datasets: [
          {
            label: 'Digested',
            _stackPos: 0,
            data: digVals,
            stack: 'fort',
            backgroundColor: palette.digestedPoBar,
            hoverBackgroundColor: palette.digestedPoHover,
            borderRadius: stackTopRadius,
            borderSkipped: false,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Emesis (In-Feed)',
            _stackPos: 1,
            data: inFeedEmVals,
            stack: 'fort',
            backgroundColor: palette.digestedEmesisBar,
            hoverBackgroundColor: palette.digestedEmesisHover,
            borderRadius: stackTopRadius,
            borderSkipped: false,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Emesis (Between-Feed)',
            _stackPos: 2,
            data: betweenEmVals,
            stack: 'fort',
            backgroundColor: palette.betweenFeedEmesisBar,
            hoverBackgroundColor: palette.betweenFeedEmesisHover,
            borderRadius: stackTopRadius,
            borderSkipped: false,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Discarded',
            _stackPos: 3,
            data: discVals,
            stack: 'fort',
            backgroundColor: palette.discardedBar,
            hoverBackgroundColor: palette.discardedHover,
            borderRadius: stackTopRadius,
            borderSkipped: false,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { top: 8 } },
        events: baseEvents(),
        interaction: { mode: 'index', intersect: false },
        plugins: {
          targetRangeBand: targetBandCfg,
          fortBarLabels: { enabled: true, items: barLabels },
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 12,
              font: { family: CHART_FONT, size: 11, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const g = plotted[items[0].dataIndex];
                return `${g.label} (${g.count} feeds • ~${fmtDays(g.dayEquivalents)})`;
              },
              label(context) {
                const g = plotted[context.dataIndex];
                const pos = context.dataset._stackPos;
                if (pos === 0) {
                  if (useKcal) {
                    return ` Digested: ${Math.round(g.normDailyDigestedKcal)} kcal/day (${(g.pctDigested * 100).toFixed(1)}% • ${formatVol(g.normDailyDigestedMl, { suffix: '/day' })})`;
                  }
                  const kcalTxt =
                    g.normDailyDigestedKcal !== null ? ` • ${Math.round(g.normDailyDigestedKcal)} kcal/day` : '';
                  return ` Digested: ${(g.pctDigested * 100).toFixed(1)}% (${formatVol(g.normDailyDigestedMl, { suffix: '/day' })}${kcalTxt})`;
                }
                if (pos === 1) {
                  if (g.loggedPctEmesisRaw < 0.0005) return ` Emesis (In-Feed): 0% (0/${g.count} feeds)`;
                  if (useKcal) {
                    return ` Emesis (In-Feed): ${Math.round(g.loggedDailyEmesisKcal)} kcal/day (${(g.loggedPctEmesisRaw * 100).toFixed(1)}% • ${formatVol(g.loggedDailyEmesisMl, { suffix: '/day' })} • ${g.episodes}/${g.count})`;
                  }
                  return ` Emesis (In-Feed): ${(g.loggedPctEmesisRaw * 100).toFixed(1)}% (${formatVol(g.loggedDailyEmesisMl, { suffix: '/day' })} • ${g.episodes}/${g.count} feeds)`;
                }
                if (pos === 2) {
                  if (g.extraEmesisMl <= 0) return null;
                  const extraPct = g.refDailyMl > 0 ? (g.extraEmesisMl / g.refDailyMl) * 100 : 0;
                  if (useKcal) {
                    return ` Emesis (Between-Feed): ${Math.round(g.extraEmesisKcal)} kcal/day (${extraPct.toFixed(1)}% • ${formatVol(g.extraEmesisMl, { suffix: '/day' })})`;
                  }
                  return ` Emesis (Between-Feed): ${extraPct.toFixed(1)}% (${formatVol(g.extraEmesisMl, { suffix: '/day' })})`;
                }
                if (pos === 3) {
                  if (g.pctDiscarded < 0.0005) return null;
                  if (useKcal) {
                    return ` Discarded: ${Math.round(g.normDailyDiscardedKcal)} kcal/day (${(g.pctDiscarded * 100).toFixed(1)}% • ${formatVol(g.normDailyDiscardedMl, { suffix: '/day' })})`;
                  }
                  return ` Discarded: ${(g.pctDiscarded * 100).toFixed(1)}% (${formatVol(g.normDailyDiscardedMl, { suffix: '/day' })})`;
                }
                return null;
              },
              footer(items) {
                if (!items.length) return '';
                const g = plotted[items[0].dataIndex];
                const base = `Total emesis: ${formatVol(g.normDailyEmesisMl, { suffix: '/day' })} (${(g.pctEmesisRaw * 100).toFixed(1)}%)`;
                return `${base} • Normalized to ${formatVol(g.refDailyMl, { suffix: '/day' })}`;
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11.5, weight: '600' },
            },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            max: yMax,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11, weight: '600' },
              callback: (v) => (useKcal ? `${v} kcal` : v <= 100 ? `${v}%` : ''),
            },
          },
        },
      },
    });

    // Render normalized companion summary cards & comparative takeaway below chart
    const cardsHtml = groups
      .map((g) => {
        const cls = g.isUnfortified ? 'is-unfort' : !g.isRecorded ? 'is-unrecorded' : '';
        const emesisPct = g.pctEmesisRaw * 100;
        const emesisCls = emesisPct <= 5 ? 'good' : emesisPct >= 8 ? 'warn' : '';
        const emesisSub =
          g.extraEmesisMl > 0
            ? `${formatVol(g.normDailyEmesisMl, { suffix: '/d' })} (${formatVolNum(g.loggedDailyEmesisMl)} + ${formatVolNum(g.extraEmesisMl)} extra)`
            : `${formatVol(g.loggedDailyEmesisMl, { suffix: '/d' })} (${g.episodes}/${g.count} feeds)`;

        const kcalBlock =
          g.normDailyDigestedKcal !== null
            ? `<div class="fort-stat">
                 <span class="fort-stat-label">Net kcal / day</span>
                 <span class="fort-stat-val kcal">${Math.round(g.normDailyDigestedKcal)}</span>
                 <span class="fort-stat-sub">of ${Math.round(g.normDailyOfferedKcal)} offered</span>
               </div>`
            : `<div class="fort-stat">
                 <span class="fort-stat-label">Avg %PO</span>
                 <span class="fort-stat-val">${formatPct(g.avgPctPO)}</span>
                 <span class="fort-stat-sub">${formatPct(g.pctHeldDown)} held</span>
               </div>`;

        return `
          <div class="fort-card ${cls}">
            <div class="fort-card-head">
              <span class="fort-title">${escapeHtml(g.label)}</span>
              <span class="fort-n">${g.count} feeds (~${fmtDays(g.dayEquivalents)})</span>
            </div>
            <div class="fort-stats">
              <div class="fort-stat">
                <span class="fort-stat-label">Kept / Digested</span>
                <span class="fort-stat-val">${(g.pctDigested * 100).toFixed(1)}%</span>
                <span class="fort-stat-sub">${formatVolNum(g.normDailyDigestedMl)} / ${formatVol(g.refDailyMl)}</span>
              </div>
              <div class="fort-stat">
                <span class="fort-stat-label">Emesis Loss</span>
                <span class="fort-stat-val ${emesisCls}">${emesisPct.toFixed(1)}%</span>
                <span class="fort-stat-sub">${emesisSub}</span>
              </div>
              ${kcalBlock}
            </div>
          </div>
        `;
      })
      .join('');

    // Build comparative takeaway on equal-day normalized basis (incorporating active between-feed estimates)
    const unfort = groups.find((g) => g.isUnfortified);
    const fortified = groups
      .filter((g) => g.isRecorded && !g.isUnfortified && g.kcalPerOz !== null)
      .sort((a, b) => b.count - a.count)[0];

    let verdictHtml = '';
    if (unfort && fortified) {
      const emesisPctDiff = (fortified.pctEmesisRaw - unfort.pctEmesisRaw) * 100;
      const emesisMlDiff = fortified.normDailyEmesisMl - unfort.normDailyEmesisMl;
      const kcalDiff = Math.round(unfort.normDailyDigestedKcal) - Math.round(fortified.normDailyDigestedKcal);

      const emesisPhrase =
        Math.abs(emesisPctDiff) < 0.3
          ? 'similar emesis rate'
          : emesisPctDiff > 0
            ? `${emesisPctDiff.toFixed(1)}% less emesis (−${formatVol(emesisMlDiff, { suffix: '/day' })})`
            : `${Math.abs(emesisPctDiff).toFixed(1)}% more emesis (+${formatVol(Math.abs(emesisMlDiff), { suffix: '/day' })})`;

      const kcalPhrase =
        Math.abs(kcalDiff) < 5
          ? `roughly the same net daily calories (${Math.round(unfort.normDailyDigestedKcal)} vs. ${Math.round(fortified.normDailyDigestedKcal)} kcal/day)`
          : kcalDiff > 0
            ? `+${kcalDiff} kcal/day net (${Math.round(unfort.normDailyDigestedKcal)} vs. ${Math.round(fortified.normDailyDigestedKcal)} kcal/day)`
            : `${kcalDiff} kcal/day net (${Math.round(unfort.normDailyDigestedKcal)} vs. ${Math.round(fortified.normDailyDigestedKcal)} kcal/day)`;

      const hasExtra = unfort.extraEmesisMl > 0 || fortified.extraEmesisMl > 0;
      const modeTag = hasExtra
        ? `incl. +${formatVolNum(unfort.extraEmesisMl)} / +${formatVol(fortified.extraEmesisMl, { suffix: '/d' })} between-feed`
        : 'logged in-feed only';

      const lowN = Math.min(unfort.dayEquivalents, fortified.dayEquivalents) < 2;
      const sampleNote = lowN
        ? ` <em>(Early signal — ~${fmtDays(unfort.dayEquivalents)} unfortified vs. ~${fmtDays(fortified.dayEquivalents)} ${escapeHtml(fortified.shortLabel)} so far.)</em>`
        : '';

      verdictHtml = `<div class="fort-verdict"><strong>Unfortified vs. ${escapeHtml(fortified.shortLabel)} (${modeTag}, at ${formatVol(refDailyMl, { suffix: '/day' })}):</strong> ${emesisPhrase} and ${kcalPhrase}.${sampleNote}</div>`;
    }

    const unrecorded = groups.find((g) => !g.isRecorded);
    const noteHtml = unrecorded
      ? `<div class="fort-note">${unrecorded.count} earlier feed${unrecorded.count === 1 ? '' : 's'} had no prior Milk Fortification value in the sheet — once a baseline is entered on the earliest row, they will automatically carry forward into their fortification group.</div>`
      : '';

    summaryEl.innerHTML = `<div class="fort-grid">${cardsHtml}</div>${verdictHtml}${noteHtml}`;
  }

  // --- Chart 4: Emesis & % Held Down (Combined Dual-Axis) ---
  function renderEmesisHeldChart(days, palette) {
    destroyChart('emesisHeld');
    const ctx = document.getElementById('chart-emesis-held');

    const ozMode = isOzMode();
    const unitStr = volUnitLabel();
    const heldValues = days.map((d) => +(d.pctHeldDown * 100).toFixed(2));
    const emesisValues = days.map((d) => toVol(d.emesis));

    const minHeld = Math.min(...heldValues);
    const yHeldMin = minHeld < 75 ? Math.max(0, Math.floor((minHeld - 5) / 5) * 5) : 75;
    const maxEmesis = Math.max(...emesisValues, ozMode ? 1.5 : 30);
    const yEmesisMax = ozMode
      ? Math.max(2, Math.ceil(maxEmesis * 1.25))
      : Math.ceil((maxEmesis * 1.25) / 10) * 10;

    state.charts.emesisHeld = new Chart(ctx, {
      data: {
        labels: days.map((d) => d.dateInfo.shortLabel),
        datasets: [
          {
            type: 'line',
            label: '% Held Down',
            data: heldValues,
            yAxisID: 'yHeld',
            borderColor: palette.primary,
            backgroundColor: palette.primary,
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 6,
            tension: 0.25,
            fill: false,
            order: 1,
          },
          {
            type: 'bar',
            label: `Emesis (${unitStr})`,
            data: emesisValues,
            yAxisID: 'yEmesis',
            backgroundColor: palette.emesisBar,
            hoverBackgroundColor: palette.emesisBarHover,
            borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
            borderSkipped: false,
            maxBarThickness: 44,
            order: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        events: baseEvents(),
        interaction: { mode: 'index', intersect: false },
        plugins: {
          stockCrosshair: { enabled: true },
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'circle',
              boxWidth: 8,
              boxHeight: 8,
              padding: 14,
              font: { family: CHART_FONT, size: 11.5, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                const d = days[items[0].dataIndex];
                return formatMonthDayYear(d.dateInfo);
              },
              label(context) {
                if (context.dataset.yAxisID === 'yHeld') {
                  return ` Held Down: ${context.parsed.y.toFixed(1)}%`;
                }
                const valTxt = ozMode ? Number(context.parsed.y).toFixed(1) : context.parsed.y;
                return ` Emesis: ${valTxt} ${unitStr}`;
              },
              footer(items) {
                if (!items.length) return '';
                const d = days[items[0].dataIndex];
                const episodes = d.feeds.filter((f) => f.emesis > 0).length;
                return `Digested: ${formatVolNum(d.totalDigested)} / ${formatVol(d.totalEntered)} taken • Emesis in ${episodes}/${d.feedCount} feeds`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: palette.muted, font: { family: CHART_FONT, size: 11 } },
          },
          yHeld: {
            type: 'linear',
            position: 'left',
            min: yHeldMin,
            max: 100,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11, weight: '500' },
              callback: (v) => `${v}%`,
            },
          },
          yEmesis: {
            type: 'linear',
            position: 'right',
            min: 0,
            max: yEmesisMax,
            grid: { drawOnChartArea: false },
            border: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11, weight: '500' },
              callback: (v) => `${v} ${unitStr}`,
            },
          },
        },
      },
    });
  }

  // --- Insight Card 1: Emesis by Feed Window ---
  function renderEmesisBySlotChart(days, slots, palette) {
    destroyChart('emesisBySlot');
    const ctx = document.getElementById('chart-emesis-by-slot');
    const ozMode = isOzMode();
    const unitStr = volUnitLabel();

    const slotStats = slots.map((slot) => {
      let totalMl = 0;
      let feedCount = 0;
      let episodeCount = 0;
      const episodeDetails = [];

      for (const d of days) {
        const bucket = d.bySlot.get(slot);
        if (!bucket || !bucket.length) continue;
        feedCount += bucket.length;
        const dayEmesis = bucket.reduce((s, f) => s + f.emesis, 0);
        totalMl += dayEmesis;
        const eps = bucket.filter((f) => f.emesis > 0);
        episodeCount += eps.length;
        if (dayEmesis > 0) {
          episodeDetails.push(`${d.dateInfo.shortLabel}: ${formatVol(dayEmesis)}`);
        }
      }

      return {
        slot,
        totalMl: Math.round(totalMl),
        totalDisplay: toVol(totalMl),
        avgMl: feedCount > 0 ? totalMl / feedCount : 0,
        feedCount,
        episodeCount,
        episodeDetails,
        labelText: feedCount > 0 ? `${episodeCount}/${feedCount}` : '',
      };
    });

    const maxVal = Math.max(...slotStats.map((s) => s.totalDisplay), ozMode ? 1 : 25);
    const yMax = ozMode
      ? Math.max(2, Math.ceil(maxVal * 1.28))
      : Math.ceil((maxVal * 1.28) / 10) * 10;

    state.charts.emesisBySlot = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: slots.map((s) => s.replace(/^\d+\s*\((.*)\)$/, '$1')),
        datasets: [
          {
            label: `Total Emesis (${unitStr})`,
            data: slotStats.map((s) => s.totalDisplay),
            backgroundColor: palette.emesisBar,
            hoverBackgroundColor: palette.emesisBarHover,
            borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
            borderSkipped: false,
            maxBarThickness: 38,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 8 } },
        events: baseEvents(),
        interaction: { mode: 'index', intersect: false },
        plugins: {
          stockCrosshair: { enabled: true },
          emesisEpisodeLabels: { enabled: true, labels: slotStats.map((s) => s.labelText) },
          legend: { display: false },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                return slotStats[items[0].dataIndex].slot;
              },
              label(context) {
                const st = slotStats[context.dataIndex];
                return ` Total Emesis: ${formatVol(st.totalMl)}`;
              },
              afterLabel(context) {
                const st = slotStats[context.dataIndex];
                const avgTxt = ozMode
                  ? `${(st.avgMl / DREAM_FEED_ML_PER_OZ).toFixed(2)} oz`
                  : `${st.avgMl.toFixed(1)} mL`;
                const lines = [
                  ` Avg per feed: ${avgTxt}`,
                  ` Episodes: ${st.episodeCount} of ${st.feedCount} feeds`,
                ];
                if (st.episodeDetails.length) {
                  const shown = st.episodeDetails.slice(-4).join(' • ');
                  lines.push(` Days: ${shown}`);
                }
                return lines;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 10.5 },
              maxRotation: 0,
              minRotation: 0,
            },
          },
          y: {
            beginAtZero: true,
            max: yMax,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: CHART_FONT, size: 11 },
              callback: (v) => `${v} ${unitStr}`,
            },
          },
        },
      },
    });
  }

  // --- Insight Card 2: Bottle & Nipple Comparison ---
  function computeBreakdownGroups(days) {
    const feeds = days.flatMap((d) => d.feeds);
    const groups = new Map();
    let unrecordedCount = 0;

    for (const f of feeds) {
      const parts = [f.bottleType, f.nipple].filter(Boolean);
      if (!parts.length) {
        unrecordedCount++;
        continue;
      }
      const key = parts.join(' • ');

      if (!groups.has(key)) {
        groups.set(key, { label: key, feeds: [] });
      }
      groups.get(key).feeds.push(f);
    }

    const items = Array.from(groups.values())
      .map((g) => {
        const count = g.feeds.length;
        const sumEntered = g.feeds.reduce((s, f) => s + f.amountEntered, 0);
        const sumPO = g.feeds.reduce((s, f) => s + f.amountPO, 0);
        const sumEmesis = g.feeds.reduce((s, f) => s + f.emesis, 0);
        const episodes = g.feeds.filter((f) => f.emesis > 0).length;
        const validPctFeeds = g.feeds.filter((f) => f.pctPO !== null);
        const avgPctPO = validPctFeeds.length
          ? validPctFeeds.reduce((s, f) => s + f.pctPO, 0) / validPctFeeds.length
          : 0;
        const avgEmesis = sumEmesis / count;
        const pctHeldDown = sumEntered > 0 ? Math.max(0, sumEntered - sumEmesis) / sumEntered : null;
        return {
          label: g.label,
          count,
          avgPctPO,
          avgEmesis,
          episodes,
          pctHeldDown,
          avgPOml: sumPO / count,
        };
      })
      .sort((a, b) => b.avgPctPO - a.avgPctPO);

    return { items, unrecordedCount, totalFeeds: feeds.length };
  }

  function renderBreakdown(days) {
    const listEl = document.getElementById('breakdown-list');
    const footEl = document.getElementById('breakdown-footnote');

    const { items, unrecordedCount, totalFeeds } = computeBreakdownGroups(days);

    if (!items.length) {
      listEl.innerHTML = '<div class="breakdown-empty">No bottle/nipple types recorded in this date range.</div>';
      if (footEl) footEl.textContent = '';
      return;
    }

    listEl.innerHTML = items
      .map((item) => {
        const pctWidth = Math.max(0, Math.min(100, item.avgPctPO * 100)).toFixed(1);
        const emesisCls = item.avgEmesis <= 6 ? 'low' : '';
        const emesisAvgTxt = isOzMode()
          ? `${(item.avgEmesis / DREAM_FEED_ML_PER_OZ).toFixed(2)} oz/feed`
          : `${item.avgEmesis.toFixed(1)} mL/feed`;
        return `
          <div class="breakdown-row">
            <div class="breakdown-top">
              <div>
                <span class="breakdown-label">${escapeHtml(item.label)}</span>
                <span class="breakdown-count">${item.count} feed${item.count === 1 ? '' : 's'}</span>
              </div>
              <span class="breakdown-po">${formatPct(item.avgPctPO)} PO</span>
            </div>
            <div class="breakdown-bar-track">
              <div class="breakdown-bar-fill" style="width: ${pctWidth}%"></div>
            </div>
            <div class="breakdown-metrics">
              <span>Avg ${formatVol(item.avgPOml)} PO • ${formatPct(item.pctHeldDown)} held</span>
              <span class="breakdown-emesis ${emesisCls}">Emesis: ${emesisAvgTxt} (${item.episodes}/${item.count})</span>
            </div>
          </div>
        `;
      })
      .join('');

    if (footEl) {
      if (unrecordedCount > 0) {
        footEl.textContent = `${unrecordedCount} of ${totalFeeds} feeds in this range did not have nipple recorded.`;
      } else {
        footEl.textContent = `Based on ${totalFeeds} feeds in selected range.`;
      }
    }
  }

  // --- Daily Summary Table (with Digested Volume, 9A-12A, Emesis, kcal & Tap-to-Expand Individual Feeds) ---
  function parseAdditionsAndNote(feed) {
    const chips = [];
    const notes = [];

    if (feed.bottleType || feed.nipple) {
      const bn = [feed.bottleType, feed.nipple].filter(Boolean).join(' • ');
      chips.push({ text: bn, kind: 'nipple' });
    }

    if (feed.fortInfo && feed.fortInfo.isRecorded) {
      chips.push({
        text: feed.fortInfo.label,
        kind: feed.fortInfo.isUnfortified ? 'unfort' : 'fort',
      });
    }

    // Earlier rows stored free-text notes in Additions before the dedicated Note column existed.
    if (feed.additions) {
      const looksLikeTagList =
        feed.additions.length <= 48 &&
        !/[.!?:\n]/.test(feed.additions) &&
        feed.additions.split(/\s+/).length <= 8;
      if (looksLikeTagList) {
        feed.additions
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .forEach((t) => chips.push({ text: t, kind: 'addition' }));
      } else {
        notes.push(feed.additions);
      }
    }

    if (feed.note) {
      notes.push(feed.note);
    }

    return { chips, notes };
  }

  function renderExpandedFeedsHtml(day) {
    const sorted = [...day.feeds].sort((a, b) => {
      const oa = getSlotOrder(a.slot);
      const ob = getSlotOrder(b.slot);
      if (oa !== ob) return oa - ob;
      const ma = typeof a.sortMinutes === 'number' ? a.sortMinutes : 9999;
      const mb = typeof b.sortMinutes === 'number' ? b.sortMinutes : 9999;
      if (ma !== mb) return ma - mb;
      return a.timestamp - b.timestamp;
    });

    const chainMeta = buildDayFeedChainMeta(sorted);

    const itemsHtml = sorted
      .map((f, idx) => {
        const meta = chainMeta[idx];
        const { chips, notes } = parseAdditionsAndNote(f);
        let slotLabel = f.slot;
        let timeStr = f.hasTimestampTime ? formatTime(f.timestamp) : '';
        if (f.timeSource === 'inferred' && f.hasStartTime && f.startTime) {
          slotLabel = `~${formatTime(f.startTime)}`;
          timeStr = `${f.slot}${f.hasTimestampTime ? ` • logged ${formatTime(f.timestamp)}` : ''}`;
        } else if (f.timeSource === 'clock' && f.hasStartTime && f.startTime) {
          slotLabel = formatTime(f.startTime);
          timeStr = f.slot;
        }
        const carryHtml =
          f.amountCarriedOver > 0
            ? `<span class="feed-carry-tag">${formatVol(f.amountCarriedOver)} carried over${meta.hasSameDayNext ? ' ↓' : ''}</span>`
            : '';
        const chainTotalHtml = meta.isChainEnd
          ? `<span class="feed-carry-total" title="Combined digested across linked feeds">${formatVol(meta.chainDigested)} combined</span>`
          : '';
        const carriedInBadgeHtml = meta.isSameDayChild
          ? `<span class="feed-carry-in-tag">${meta.isExactCarryover ? 'Continued bottle' : `Incl. ${formatVol(meta.carriedInAmount)} carryover`}</span>`
          : meta.carriedInFromPriorDay
            ? `<span class="feed-carry-in-tag">From prior day (${formatVol(meta.carriedInAmount)})</span>`
            : '';
        const unusedCarryMl = f.carryOverUnused && f.amountCarryOverUnused > 0 ? f.amountCarryOverUnused : 0;
        const otherDiscMl = Math.max(0, f.amountDiscarded - unusedCarryMl);
        const unusedCarryHtml =
          unusedCarryMl > 0
            ? `<span class="feed-disc-tag">${formatVol(unusedCarryMl)} ${f.carryOverExpired ? 'expired' : 'unused'}</span>`
            : '';
        const discHtml =
          otherDiscMl > 0
            ? `<span class="feed-disc-tag">${formatVol(otherDiscMl)} disc.</span>`
            : '';
        const tubedStr = f.amountTubed > 0 ? ` (${formatVol(f.amountTubed)} tubed)` : '';
        const emesisHtml =
          f.emesis > 0 ? `<span class="feed-emesis-tag">${formatVol(f.emesis)} emesis</span>` : '';
        const poVolText = f.amountCarriedOver > 0
          ? `${formatVol(f.amountPO)} PO (of ${formatVol(f.amountBottle)}) • ${formatVol(f.amountDigested)} dig.`
          : `${formatVolNum(f.amountPO)}/${formatVol(f.amountBottle)}${tubedStr} • ${formatVol(f.amountDigested)} dig.`;
        const chipsHtml = chips.length
          ? `<div class="feed-tags">${chips
              .map((c) => {
                const cls = c.kind === 'nipple' || c.kind === 'fort' || c.kind === 'unfort' ? c.kind : '';
                return `<span class="feed-chip ${cls}">${escapeHtml(c.text)}</span>`;
              })
              .join('')}</div>`
          : '';
        const notesHtml = notes.length
          ? notes.map((n) => `<p class="feed-note">${escapeHtml(n)}</p>`).join('')
          : '';
        const editHtml = f.editUrl
          ? `<a class="feed-edit-link" href="${escapeHtml(f.editUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="Edit this submission in Google Forms">Edit ↗</a>`
          : '';

        const itemClasses = ['feed-item'];
        if (meta.isCarryParent) itemClasses.push('is-carry-parent');
        if (meta.hasSameDayNext) itemClasses.push('has-carry-next');
        if (meta.isSameDayChild) itemClasses.push('is-carry-child');
        if (meta.isDepthCapped) itemClasses.push('is-carry-depth-capped');
        if (meta.carriedInFromPriorDay) itemClasses.push('is-carry-prior');
        const depthStyle = meta.isSameDayChild ? ` style="--carry-depth:${meta.visualDepth}"` : '';

        const carryArrowHtml =
          meta.isSameDayChild || meta.carriedInFromPriorDay
            ? '<span class="feed-carry-arrow" aria-hidden="true">↳</span>'
            : '';

        return `
          <div class="${itemClasses.join(' ')}"${depthStyle}>
            <div class="feed-top">
              <div class="feed-slot-group">
                ${carryArrowHtml}
                <span class="feed-slot">${escapeHtml(slotLabel)}</span>
                ${timeStr ? `<span class="feed-time">${escapeHtml(timeStr)}</span>` : ''}
                ${carriedInBadgeHtml}
              </div>
              <div class="feed-stats">
                <span class="po-pill">${formatPct(f.pctPO)}</span>
                <span class="feed-po-vol">${poVolText}</span>
                ${carryHtml}
                ${unusedCarryHtml}
                ${chainTotalHtml}
                ${discHtml}
                ${emesisHtml}
                ${editHtml}
              </div>
            </div>
            ${chipsHtml}
            ${notesHtml}
          </div>
        `;
      })
      .join('');

    return `
      <tr class="day-detail-row" data-detail-for="${day.dateKey}">
        <td colspan="6" class="day-detail-cell">
          <div class="day-detail-inner">${itemsHtml}</div>
        </td>
      </tr>
    `;
  }

  function renderTable() {
    const tbody = document.getElementById('summary-tbody');
    const rows = state.tableDesc ? [...state.daily].reverse() : [...state.daily];

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">No feeding records yet.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((d) => {
        const isExpanded = state.expandedDays.has(d.dateKey);
        const hasNotes = d.feeds.some((f) => f.note || f.additions);
        const kcalTxt = d.hasKcal ? `${Math.round(d.totalDigestedKcal)}` : '—';
        const dreamOzStr = `${d.dreamDigestedOz.toFixed(1)} oz`;
        const dreamHtml = d.dreamCleared
          ? `<span class="held-pill high">✓ ${dreamOzStr}</span>`
          : `<span class="num-muted">${dreamOzStr}</span>`;
        const emesisCls = d.emesis > 0 ? '' : 'num-muted';

        const mainRow = `
          <tr class="day-row ${isExpanded ? 'is-expanded' : ''}" data-date-key="${d.dateKey}" aria-expanded="${isExpanded}">
            <td class="sticky-col">
              <div class="date-cell-flex">
                <span class="day-chevron" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="9 6 15 12 9 18" />
                  </svg>
                </span>
                <div>
                  ${d.dateInfo.shortLabel}${hasNotes ? '<span class="note-dot" title="Contains feed notes or additions"></span>' : ''}
                </div>
              </div>
            </td>
            <td class="num">${d.feedCount}</td>
            <td class="num"><strong>${formatVol(d.totalDigested)}</strong></td>
            <td class="num">${dreamHtml}</td>
            <td class="num ${emesisCls}">${formatVol(d.emesis)}</td>
            <td class="num num-muted">${kcalTxt}</td>
          </tr>
        `;

        return isExpanded ? mainRow + renderExpandedFeedsHtml(d) : mainRow;
      })
      .join('');

    document.getElementById('sort-label').textContent = state.tableDesc ? 'Newest first' : 'Oldest first';
  }

  // --- Quiet Log Check (flags missing full days and accidental ≤5 min identical double-submits; ignores materially different batch-logged feeds) ---
  function normalizeCompareText(val) {
    return String(val || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function isLikelyDuplicatePair(prev, curr) {
    if (!prev || !curr || !prev.hasTimestampTime || !curr.hasTimestampTime) return false;
    const diffMs = Math.abs(curr.timestamp - prev.timestamp);
    if (diffMs > DOUBLE_SUBMIT_WINDOW_MS) return false;

    // Distinct explicit start times / slots -> clearly separate feeds, not a double-submit
    const prevExplicit = prev.timeSource !== 'inferred';
    const currExplicit = curr.timeSource !== 'inferred';
    if (prevExplicit && currExplicit) {
      if (prev.slot !== curr.slot) return false;
      if (prev.hasStartTime && curr.hasStartTime && prev.startTime && curr.startTime) {
        if (Math.abs(curr.startTime.getTime() - prev.startTime.getTime()) > DOUBLE_SUBMIT_WINDOW_MS) {
          return false;
        }
      }
    } else if (prevExplicit !== currExplicit) {
      if (prev.hasStartTime && curr.hasStartTime && prev.startTime && curr.startTime) {
        if (Math.abs(curr.startTime.getTime() - prev.startTime.getTime()) > 15 * 60 * 1000) {
          return false;
        }
      }
    }

    // Materially different feed data -> batch-logging multiple feeds at once, not an accidental double-submit
    if (Math.round(prev.amountBottle) !== Math.round(curr.amountBottle)) return false;
    if (Math.round(prev.amountNotFinished) !== Math.round(curr.amountNotFinished)) return false;
    if (Boolean(prev.isCarryOver) !== Boolean(curr.isCarryOver)) return false;
    if (Boolean(prev.isDiscarded) !== Boolean(curr.isDiscarded)) return false;
    if ((prev.usedCarryOver || '') !== (curr.usedCarryOver || '')) return false;
    if (Math.round(prev.emesis) !== Math.round(curr.emesis)) return false;
    if (normalizeCompareText(prev.additions) !== normalizeCompareText(curr.additions)) return false;
    if (normalizeCompareText(prev.note) !== normalizeCompareText(curr.note)) return false;
    if (normalizeCompareText(prev.fortification) !== normalizeCompareText(curr.fortification)) return false;
    if (normalizeCompareText(prev.bottleType) !== normalizeCompareText(curr.bottleType)) return false;
    if (normalizeCompareText(prev.nipple) !== normalizeCompareText(curr.nipple)) return false;

    return true;
  }

  function computeMissingDataWarnings(daily) {
    if (!daily.length) return [];

    const firstSerial = daily[0].serial;
    const latestSerial = daily[daily.length - 1].serial;
    const bySerial = new Map(daily.map((d) => [d.serial, d]));

    const warnings = [];

    for (let serial = firstSerial; serial <= latestSerial; serial++) {
      const d = bySerial.get(serial);
      const dInfo = d ? d.dateInfo : serialToDateInfo(serial);
      const dateKey = d
        ? d.dateKey
        : `${dInfo.year}-${String(dInfo.month).padStart(2, '0')}-${String(dInfo.day).padStart(2, '0')}`;

      if (!d) {
        warnings.push({
          id: `missing-day:${serial}`,
          serial,
          dateKey,
          dateLabel: formatMonthDay(dInfo),
          type: 'missing-day',
          message: 'No feeds logged for this entire day',
          chips: [],
          feeds: [],
          sortTs: serial * 86400000,
        });
        continue;
      }

      // Flag accidental double-submits (identical submissions <= 5 min apart)
      const timed = d.feeds
        .filter((f) => f.hasTimestampTime)
        .sort((a, b) => a.timestamp - b.timestamp);
      const dupGroups = [];
      let currentGroup = null;
      for (let i = 1; i < timed.length; i++) {
        const prev = timed[i - 1];
        const curr = timed[i];
        if (isLikelyDuplicatePair(prev, curr)) {
          if (currentGroup && currentGroup[currentGroup.length - 1] === prev) {
            currentGroup.push(curr);
          } else {
            currentGroup = [prev, curr];
            dupGroups.push(currentGroup);
          }
        } else {
          currentGroup = null;
        }
      }

      for (const group of dupGroups) {
        const tsKey = group.map((f) => f.timestamp.getTime()).join(',');
        const lastTs = group[group.length - 1].timestamp.getTime();
        warnings.push({
          id: `dup:${serial}:${tsKey}`,
          serial,
          dateKey,
          dateLabel: formatMonthDay(dInfo),
          type: 'possible-duplicate',
          message: `Possible double-submit (${group.length} identical entries ≤5 min apart)`,
          chips: group.map((f) => formatTime(f.timestamp)),
          feeds: group,
          sortTs: lastTs,
        });
      }
    }

    // Newest first
    return warnings.sort((a, b) => {
      if (b.serial !== a.serial) return b.serial - a.serial;
      return (b.sortTs || 0) - (a.sortTs || 0);
    });
  }

  function renderWarningFeedRow(f) {
    let timeText = f.slot;
    if (f.timeSource === 'inferred' && f.hasStartTime && f.startTime) {
      timeText = `~${formatTime(f.startTime)}`;
    } else if (f.timeSource === 'clock' && f.hasStartTime && f.startTime) {
      timeText = formatTime(f.startTime);
    }
    const loggedText = f.hasTimestampTime ? `logged ${formatTime(f.timestamp)}` : '';

    const summaryParts = [];
    if (f.amountCarriedOver > 0) {
      summaryParts.push(`${formatVol(f.amountPO)} PO of ${formatVol(f.amountBottle)}`);
      summaryParts.push(`${formatVol(f.amountCarriedOver)} carryover`);
    } else {
      const baseVol = `${formatVolNum(f.amountPO)}/${formatVol(f.amountBottle)}`;
      summaryParts.push(baseVol);
      if (f.amountTubed > 0) summaryParts.push(`${formatVol(f.amountTubed)} tubed`);
      if (f.amountDiscarded > 0) summaryParts.push(`${formatVol(f.amountDiscarded)} disc.`);
    }
    if (f.emesis > 0) summaryParts.push(`${formatVol(f.emesis)} emesis`);

    const metaParts = [];
    const { chips, notes } = parseAdditionsAndNote(f);
    for (const c of chips) {
      if (c.kind === 'addition') metaParts.push(c.text);
    }
    if (notes.length) metaParts.push(notes[0]);
    const extraHtml = metaParts.length
      ? `<span class="warning-log-note">${escapeHtml(metaParts.join(' • '))}</span>`
      : '';

    const editHtml = f.editUrl
      ? `<a class="feed-edit-link" href="${escapeHtml(f.editUrl)}" target="_blank" rel="noopener noreferrer" title="Edit this submission in Google Forms">Edit ↗</a>`
      : '';

    return `
      <div class="warning-log-row">
        <div class="warning-log-main">
          <div class="warning-log-times">
            <span class="warning-log-start">${escapeHtml(timeText)}</span>
            ${loggedText ? `<span class="warning-log-logged">${escapeHtml(loggedText)}</span>` : ''}
          </div>
          <div class="warning-log-summary">
            <span class="warning-log-vol">${escapeHtml(summaryParts.join(' • '))}</span>
            ${extraHtml}
          </div>
        </div>
        ${editHtml ? `<div class="warning-log-actions">${editHtml}</div>` : ''}
      </div>
    `;
  }

  function renderWarnings() {
    const section = document.getElementById('warnings-section');
    const icon = document.getElementById('warnings-icon');
    const sub = document.getElementById('warnings-sub');
    const list = document.getElementById('warnings-list');
    const inlineRestoreBtn = document.getElementById('warnings-restore-inline');
    const footerRestoreBtn = document.getElementById('restore-warnings-btn');
    const footerRestoreSep = document.getElementById('restore-warnings-sep');

    const allWarnings = computeMissingDataWarnings(state.daily);
    const dismissedWarnings = allWarnings.filter((w) => state.dismissedWarnings.has(w.id));
    const visibleWarnings = allWarnings.filter((w) => !state.dismissedWarnings.has(w.id));

    const dismissedCount = dismissedWarnings.length;
    const showFooterRestore = visibleWarnings.length === 0 && dismissedCount > 0;
    if (footerRestoreBtn) {
      footerRestoreBtn.classList.toggle('hidden', !showFooterRestore);
      if (showFooterRestore) {
        footerRestoreBtn.textContent = `${dismissedCount} dismissed ${dismissedCount === 1 ? 'check' : 'checks'} · Restore`;
      }
    }
    if (footerRestoreSep) {
      footerRestoreSep.classList.toggle('hidden', !showFooterRestore);
    }
    if (inlineRestoreBtn) {
      const showInlineRestore = visibleWarnings.length > 0 && dismissedCount > 0;
      inlineRestoreBtn.classList.toggle('hidden', !showInlineRestore);
      if (showInlineRestore) {
        inlineRestoreBtn.textContent = `Show ${dismissedCount} dismissed`;
      }
    }

    if (!visibleWarnings.length) {
      section.classList.add('hidden');
      section.classList.remove('has-warnings');
      section.classList.add('all-clear');
      icon.textContent = '✓';
      sub.textContent = 'No duplicate submits or missing days detected.';
      list.innerHTML = '';
      return;
    }

    section.classList.remove('hidden', 'all-clear');
    section.classList.add('has-warnings');
    icon.textContent = '!';
    sub.textContent = `${visibleWarnings.length} log ${visibleWarnings.length === 1 ? 'note' : 'notes'} to review`;

    list.innerHTML = visibleWarnings
      .map((w) => {
        const viewBtnHtml =
          w.type === 'possible-duplicate' && w.dateKey
            ? `<button type="button" class="warning-action-btn" data-warning-view-day="${escapeHtml(w.dateKey)}">View day</button>`
            : `<a class="warning-action-btn" href="log.html">+ Log</a>`;
        const dismissBtnHtml = `<button type="button" class="warning-action-btn is-dismiss" data-warning-dismiss="${escapeHtml(w.id)}" title="Dismiss this log check">Dismiss</button>`;
        const logsHtml =
          w.feeds && w.feeds.length
            ? `<div class="warning-logs">${w.feeds.map((f) => renderWarningFeedRow(f)).join('')}</div>`
            : '';

        return `
          <li class="warning-item" data-warning-id="${escapeHtml(w.id)}">
            <div class="warning-item-top">
              <div class="warning-item-copy">
                <span class="warning-date">${escapeHtml(w.dateLabel)}</span>
                <span class="warning-detail">${escapeHtml(w.message)}</span>
              </div>
              <div class="warning-item-actions">
                ${viewBtnHtml}
                ${dismissBtnHtml}
              </div>
            </div>
            ${logsHtml}
          </li>
        `;
      })
      .join('');
  }

  function updateRangeTags(visibleDays) {
    const label =
      state.range === 'all'
        ? `All ${visibleDays.length} days`
        : visibleDays.length < Number(state.range)
          ? `All ${visibleDays.length} days`
          : `Last ${state.range} days`;
    for (const id of ['tag-emesis-slot', 'tag-nipple']) {
      const el = document.getElementById(id);
      if (el) el.textContent = label;
    }
  }

  function isArchiveOpen() {
    const drawer = document.getElementById('archive-drawer');
    return Boolean(drawer && drawer.open);
  }

  function renderArchival() {
    if (!state.daily.length) return;
    const visibleDays = getVisibleDays();
    const activeSlots = getActiveSlots(visibleDays);
    const palette = getPalette();

    renderTrialDials();
    renderFortificationAnalysis(state.feeds, palette);
    renderPoRangesChart(visibleDays, palette);
    renderEmesisBySlotChart(visibleDays, activeSlots, palette);
    renderBreakdown(visibleDays);
    state.archiveDirty = false;
  }

  function renderAll() {
    if (!state.daily.length) return;
    const visibleDays = getVisibleDays();
    const palette = getPalette();
    const refSerial = state.daily[state.daily.length - 1].serial;

    renderIntakeGoalBar(computeIntakeGuideline(state.weightGrams, refSerial));
    renderCarryOverExpiry();
    renderKPIs();
    renderTodayFeeds();
    updateRangeTags(visibleDays);
    renderDigestedChart(visibleDays, palette);
    renderEmesisHeldChart(visibleDays, palette);
    renderTable();
    renderWarnings();

    if (isArchiveOpen()) {
      renderArchival();
    } else {
      state.archiveDirty = true;
    }
  }

  // --- Data fetching (CSV fetch + CORS-free JSONP fallback for file:// and strict environments) ---
  async function fetchViaCSV() {
    const url = `${CSV_BASE_URL}&_=${Date.now()}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Google Sheets returned HTTP ${res.status}`);
    }
    const csvText = await res.text();
    if (csvText.trim().startsWith('<!DOCTYPE') || csvText.trim().startsWith('<html')) {
      throw new Error('Sheet is not publicly viewable. Set sharing to "Anyone with the link can view".');
    }
    return processCSV(csvText);
  }

  function fetchViaJSONP(timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      const cbName = `__poSheetCb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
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
        reject(new Error('Timed out waiting for Google Sheets response.'));
      }, timeoutMs);

      window[cbName] = (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        try {
          if (!response || response.status !== 'ok' || !response.table) {
            const msg = response?.errors?.[0]?.detailed_message || 'Google Sheets returned an error.';
            throw new Error(msg);
          }
          resolve(processRows(gvizTableToRows(response.table)));
        } catch (err) {
          reject(err);
        }
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('Could not reach Google Sheets. Check your internet connection and sheet sharing settings.'));
      };

      script.async = true;
      script.src = `${GVIZ_JSONP_BASE_URL}&tqx=${encodeURIComponent(`responseHandler:${cbName}`)}&_=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  async function fetchSheetData() {
    // Opening index.html directly via file:// sends Origin: null, which Google Sheets blocks for fetch() CORS.
    // JSONP works everywhere (file://, localhost, and GitHub Pages).
    if (window.location.protocol === 'file:') {
      return fetchViaJSONP();
    }
    try {
      return await fetchViaCSV();
    } catch (csvErr) {
      console.warn('CSV fetch failed, falling back to Google Visualization JSONP:', csvErr);
      return fetchViaJSONP();
    }
  }

  async function loadData(isManualRefresh = false) {
    const refreshBtn = document.getElementById('refresh-btn');
    const liveDot = document.getElementById('live-dot');
    const liveText = document.getElementById('live-text');
    const errorBanner = document.getElementById('error-banner');
    const dashboard = document.getElementById('dashboard');

    refreshBtn.classList.add('is-spinning');
    if (isManualRefresh) {
      liveText.textContent = 'Refreshing…';
    }

    try {
      const parsed = await fetchSheetData();
      state.feeds = parsed.feeds;
      state.daily = parsed.daily;
      state.regression = parsed.regression;
      state.lastFetchedAt = new Date();

      errorBanner.classList.add('hidden');
      dashboard.classList.remove('is-loading');

      liveDot.className = 'live-dot is-live';
      liveText.textContent = 'Live';

      const latestFeed = state.feeds[state.feeds.length - 1];
      const latestFeedText = latestFeed
        ? `Latest feed: ${formatMonthDay(latestFeed.dateInfo)}${latestFeed.hasTimestampTime ? ` at ${formatTime(latestFeed.timestamp)}` : ''}`
        : '';
      document.getElementById('last-updated').textContent =
        `${latestFeedText} • Synced ${formatTime(state.lastFetchedAt)} (${state.feeds.length} feeds)`;

      renderAll();
    } catch (err) {
      console.error('Failed to load sheet:', err);
      liveDot.className = 'live-dot is-error';
      liveText.textContent = 'Offline';
      document.getElementById('error-message').textContent = err.message || 'Unable to fetch spreadsheet.';
      errorBanner.classList.remove('hidden');
      dashboard.classList.remove('is-loading');
    } finally {
      refreshBtn.classList.remove('is-spinning');
    }
  }

  // --- Controls & Events ---
  function initControls() {
    // Global Volume Unit toggle (mL / oz at clinical 30 mL/oz, persisted in localStorage)
    const syncVolUnitControls = () => {
      document.querySelectorAll('.seg-btn[data-vol-unit]').forEach((b) => {
        const active = b.dataset.volUnit === state.volUnit;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      const intakeVolBtn = document.getElementById('intake-vol-btn');
      if (intakeVolBtn) intakeVolBtn.textContent = volUnitLabel();
    };

    document.querySelectorAll('.seg-btn[data-vol-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextVol = btn.dataset.volUnit === 'oz' ? 'oz' : 'ml';
        if (nextVol === state.volUnit) return;
        state.volUnit = nextVol;
        saveVolUnit(nextVol);
        syncVolUnitControls();
        const refSerial = state.daily.length ? state.daily[state.daily.length - 1].serial : null;
        renderIntakeGoalBar(computeIntakeGuideline(state.weightGrams, refSerial));
        if (state.daily.length) {
          renderAll();
        }
      });
    });
    syncVolUnitControls();

    // Range toggle (7D / 14D / All)
    document.querySelectorAll('.seg-btn[data-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRange = btn.dataset.range;
        if (nextRange === state.range) return;
        state.range = nextRange;
        document.querySelectorAll('.seg-btn[data-range]').forEach((b) => {
          const active = b.dataset.range === nextRange;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        renderAll();
      });
    });

    // Refresh & retry buttons
    document.getElementById('refresh-btn').addEventListener('click', () => loadData(true));
    document.getElementById('retry-btn').addEventListener('click', () => loadData(true));

    // Daily Intake vs. Goal unit toggle (mL or oz / kcal)
    document.querySelectorAll('.mini-seg-btn[data-intake-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUnit = btn.dataset.intakeUnit;
        if (nextUnit === state.intakeUnit) return;
        state.intakeUnit = nextUnit;
        document.querySelectorAll('.mini-seg-btn[data-intake-unit]').forEach((b) => {
          const active = b.dataset.intakeUnit === nextUnit;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        if (state.daily.length) {
          renderDigestedChart(getVisibleDays(), getPalette());
        }
      });
    });

    // Collapsible Archival & Care Team Analysis drawer (lazy-render charts when opened so canvases size cleanly)
    const archiveDrawer = document.getElementById('archive-drawer');
    if (archiveDrawer) {
      archiveDrawer.addEventListener('toggle', () => {
        if (archiveDrawer.open && state.daily.length) {
          renderArchival();
        }
      });
    }

    // Hero Weight & Overnight Plan pill toggles (mutually exclusive inline drawers inside the Hero card)
    const heroWeightBtn = document.getElementById('hero-weight-btn');
    const heroWeightPanel = document.getElementById('hero-weight-panel');
    const heroPlanBtn = document.getElementById('hero-plan-btn');
    const heroPlanPanel = document.getElementById('hero-plan-panel');

    const closeHeroPanel = (panel, btn) => {
      if (panel) panel.classList.add('hidden');
      if (btn) {
        btn.setAttribute('aria-expanded', 'false');
        btn.classList.remove('is-open');
      }
    };

    if (heroWeightBtn && heroWeightPanel) {
      heroWeightBtn.addEventListener('click', () => {
        const willOpen = heroWeightPanel.classList.contains('hidden');
        if (willOpen) closeHeroPanel(heroPlanPanel, heroPlanBtn);
        heroWeightPanel.classList.toggle('hidden', !willOpen);
        heroWeightBtn.setAttribute('aria-expanded', String(willOpen));
        heroWeightBtn.classList.toggle('is-open', willOpen);
      });
    }

    const syncOvernightPlanControls = () => {
      const plan = sanitizeOvernightFeeds(state.overnightFeeds);
      document.querySelectorAll('.seg-btn[data-overnight-plan]').forEach((b) => {
        const active = Number(b.dataset.overnightPlan) === plan;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      const labelEl = document.getElementById('hero-plan-label');
      if (labelEl) {
        labelEl.textContent = plan === 2 ? '2 night feeds' : plan === 1 ? '1 night feed' : '0 night feeds';
      }
    };

    if (heroPlanBtn && heroPlanPanel) {
      heroPlanBtn.addEventListener('click', () => {
        const willOpen = heroPlanPanel.classList.contains('hidden');
        if (willOpen) closeHeroPanel(heroWeightPanel, heroWeightBtn);
        heroPlanPanel.classList.toggle('hidden', !willOpen);
        heroPlanBtn.setAttribute('aria-expanded', String(willOpen));
        heroPlanBtn.classList.toggle('is-open', willOpen);
      });
    }

    document.querySelectorAll('.seg-btn[data-overnight-plan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextPlan = sanitizeOvernightFeeds(btn.dataset.overnightPlan);
        if (nextPlan === state.overnightFeeds) return;
        state.overnightFeeds = nextPlan;
        saveOvernightFeeds(nextPlan);
        syncOvernightPlanControls();
        if (state.daily.length) {
          renderKPIs();
        }
      });
    });
    syncOvernightPlanControls();

    // Trial Decision Dials scope toggle (Current Trial / All Unfort.)
    document.querySelectorAll('.mini-seg-btn[data-trial-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextScope = btn.dataset.trialScope;
        if (nextScope === state.trialScope) return;
        state.trialScope = nextScope;
        document.querySelectorAll('.mini-seg-btn[data-trial-scope]').forEach((b) => {
          const active = b.dataset.trialScope === nextScope;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        if (state.feeds.length) {
          renderTrialDials();
        }
      });
    });

    // Fortification chart unit toggle (kcal/day / % Offered)
    document.querySelectorAll('.mini-seg-btn[data-fort-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUnit = btn.dataset.fortUnit;
        if (nextUnit === state.fortUnit) return;
        state.fortUnit = nextUnit;
        document.querySelectorAll('.mini-seg-btn[data-fort-unit]').forEach((b) => {
          const active = b.dataset.fortUnit === nextUnit;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        if (state.feeds.length) {
          renderFortificationAnalysis(state.feeds, getPalette());
        }
      });
    });

    // Between-Feed Emesis interactive sliders + numeric entry (persisted in localStorage)
    const unfortRange = document.getElementById('extra-emesis-unfort-range');
    const unfortNum = document.getElementById('extra-emesis-unfort-num');
    const fortRange = document.getElementById('extra-emesis-fort-range');
    const fortNum = document.getElementById('extra-emesis-fort-num');
    const zeroBtn = document.getElementById('extra-emesis-zero');
    const resetBtn = document.getElementById('extra-emesis-reset');

    const syncExtraEmesisInputs = ({ skipNumKey = null } = {}) => {
      const u = sanitizeExtraEmesisValue(state.extraEmesis.unfort, DEFAULT_EXTRA_EMESIS.unfort);
      const f = sanitizeExtraEmesisValue(state.extraEmesis.fort, DEFAULT_EXTRA_EMESIS.fort);
      if (unfortRange) unfortRange.value = String(Math.min(EXTRA_EMESIS_SLIDER_MAX, u));
      if (unfortNum && skipNumKey !== 'unfort') unfortNum.value = String(u);
      if (fortRange) fortRange.value = String(Math.min(EXTRA_EMESIS_SLIDER_MAX, f));
      if (fortNum && skipNumKey !== 'fort') fortNum.value = String(f);
      if (zeroBtn) zeroBtn.classList.toggle('active', u === 0 && f === 0);
      if (resetBtn) {
        resetBtn.classList.toggle('active', u === DEFAULT_EXTRA_EMESIS.unfort && f === DEFAULT_EXTRA_EMESIS.fort);
      }
    };

    const applyExtraEmesisChange = (opts = {}) => {
      saveExtraEmesis(state.extraEmesis);
      syncExtraEmesisInputs(opts);
      if (state.feeds.length) {
        renderFortificationAnalysis(state.feeds, getPalette());
        renderTrialDials();
      }
    };

    const bindExtraEmesisPair = (key, rangeEl, numEl) => {
      if (rangeEl) {
        rangeEl.addEventListener('input', () => {
          state.extraEmesis[key] = sanitizeExtraEmesisValue(rangeEl.value, 0);
          applyExtraEmesisChange();
        });
      }
      if (numEl) {
        numEl.addEventListener('input', () => {
          const raw = String(numEl.value ?? '').trim();
          state.extraEmesis[key] = raw === '' ? 0 : sanitizeExtraEmesisValue(raw, 0);
          applyExtraEmesisChange({ skipNumKey: key });
        });
        numEl.addEventListener('change', () => {
          state.extraEmesis[key] = sanitizeExtraEmesisValue(numEl.value, 0);
          applyExtraEmesisChange();
        });
      }
    };

    bindExtraEmesisPair('unfort', unfortRange, unfortNum);
    bindExtraEmesisPair('fort', fortRange, fortNum);

    if (zeroBtn) {
      zeroBtn.addEventListener('click', () => {
        state.extraEmesis = { unfort: 0, fort: 0 };
        applyExtraEmesisChange();
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.extraEmesis = { ...DEFAULT_EXTRA_EMESIS };
        applyExtraEmesisChange();
      });
    }
    syncExtraEmesisInputs();

    // Weight adjustment (grams + up/down 10 g stepper, persisted in localStorage)
    const weightGramsEl = document.getElementById('weight-grams');
    const weightUpBtn = document.getElementById('weight-up-btn');
    const weightDownBtn = document.getElementById('weight-down-btn');

    const syncWeightInputs = ({ skipInput = false } = {}) => {
      const safeG = sanitizeWeightGrams(state.weightGrams, DEFAULT_WEIGHT_G);
      if (weightGramsEl && !skipInput) weightGramsEl.value = String(safeG);
    };

    const applyWeightChange = (opts = {}) => {
      state.weightGrams = sanitizeWeightGrams(state.weightGrams, DEFAULT_WEIGHT_G);
      saveWeightGrams(state.weightGrams);
      syncWeightInputs(opts);
      const refSerial = state.daily.length ? state.daily[state.daily.length - 1].serial : null;
      renderIntakeGoalBar(computeIntakeGuideline(state.weightGrams, refSerial));
      if (state.feeds.length) {
        renderKPIs();
        renderDigestedChart(getVisibleDays(), getPalette());
        if (isArchiveOpen()) {
          renderFortificationAnalysis(state.feeds, getPalette());
        } else {
          state.archiveDirty = true;
        }
      }
    };

    if (weightGramsEl) {
      weightGramsEl.addEventListener('input', () => {
        const rawStr = String(weightGramsEl.value ?? '').trim();
        if (rawStr === '') return;
        const n = Number(rawStr);
        if (!Number.isFinite(n) || n < WEIGHT_MIN_G) return;
        state.weightGrams = sanitizeWeightGrams(n, state.weightGrams);
        applyWeightChange({ skipInput: true });
      });
      weightGramsEl.addEventListener('change', () => {
        state.weightGrams = sanitizeWeightGrams(weightGramsEl.value, state.weightGrams);
        applyWeightChange();
      });
    }
    if (weightUpBtn) {
      weightUpBtn.addEventListener('click', () => {
        state.weightGrams = sanitizeWeightGrams(state.weightGrams + WEIGHT_STEP_G, state.weightGrams);
        applyWeightChange();
      });
    }
    if (weightDownBtn) {
      weightDownBtn.addEventListener('click', () => {
        state.weightGrams = sanitizeWeightGrams(state.weightGrams - WEIGHT_STEP_G, state.weightGrams);
        applyWeightChange();
      });
    }
    syncWeightInputs();
    renderIntakeGoalBar(computeIntakeGuideline(state.weightGrams));

    // Tap-to-expand individual feed details in Daily Feeding Summary
    document.getElementById('summary-tbody').addEventListener('click', (e) => {
      const row = e.target.closest('tr.day-row');
      if (!row) return;
      const key = row.dataset.dateKey;
      if (!key) return;
      if (state.expandedDays.has(key)) {
        state.expandedDays.delete(key);
      } else {
        state.expandedDays.add(key);
      }
      renderTable();
    });

    // Table sort toggle
    document.getElementById('sort-table-btn').addEventListener('click', () => {
      state.tableDesc = !state.tableDesc;
      renderTable();
    });

    // Log Check actions: inspect day, dismiss individual alerts, or restore dismissed checks
    const warningsListEl = document.getElementById('warnings-list');
    if (warningsListEl) {
      warningsListEl.addEventListener('click', (e) => {
        const target = e.target;
        const dismissBtn = target && target.closest ? target.closest('[data-warning-dismiss]') : null;
        if (dismissBtn) {
          const warnId = dismissBtn.dataset ? dismissBtn.dataset.warningDismiss : dismissBtn.getAttribute('data-warning-dismiss');
          if (warnId) {
            state.dismissedWarnings.add(warnId);
            saveDismissedWarnings(state.dismissedWarnings);
            renderWarnings();
          }
          return;
        }
        const viewBtn = target && target.closest ? target.closest('[data-warning-view-day]') : null;
        if (viewBtn) {
          const dateKey = viewBtn.dataset ? viewBtn.dataset.warningViewDay : viewBtn.getAttribute('data-warning-view-day');
          if (dateKey) {
            state.expandedDays.add(dateKey);
            renderTable();
            if (typeof document.querySelector === 'function') {
              const rowEl = document.querySelector(`tr.day-row[data-date-key="${dateKey}"]`);
              if (rowEl && typeof rowEl.scrollIntoView === 'function') {
                rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
            }
          }
        }
      });
    }

    const restoreDismissedWarnings = () => {
      if (!state.dismissedWarnings.size) return;
      state.dismissedWarnings.clear();
      saveDismissedWarnings(state.dismissedWarnings);
      renderWarnings();
    };
    const inlineRestoreWarningsBtn = document.getElementById('warnings-restore-inline');
    if (inlineRestoreWarningsBtn) {
      inlineRestoreWarningsBtn.addEventListener('click', restoreDismissedWarnings);
    }
    const footerRestoreWarningsBtn = document.getElementById('restore-warnings-btn');
    if (footerRestoreWarningsBtn) {
      footerRestoreWarningsBtn.addEventListener('click', restoreDismissedWarnings);
    }

    // Theme toggle (switches explicitly between light and dark, saved in localStorage)
    document.getElementById('theme-btn').addEventListener('click', () => {
      const next = isDarkMode() ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('po-theme', next);
      renderAll();
    });

    // React to OS theme change if user hasn't explicitly overridden
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onSchemeChange = () => {
        if (!document.documentElement.getAttribute('data-theme')) {
          renderAll();
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', onSchemeChange);
      else if (mq.addListener) mq.addListener(onSchemeChange);
    }

    // Dismiss chart tooltips when tapping/clicking outside any chart canvas,
    // and clear all other charts immediately when tapping a different chart.
    const handleOutsideOrSwitch = (e) => {
      const target = e.target;
      const canvas = target && target.closest ? target.closest('.chart-wrap canvas') : null;
      if (!canvas) {
        dismissAllTooltips();
        return;
      }
      const targetChart = Object.values(state.charts).find((ch) => ch && ch.canvas === canvas) || null;
      dismissAllTooltips(targetChart);
    };

    document.addEventListener('pointerdown', handleOutsideOrSwitch, { passive: true });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') dismissAllTooltips();
    });

    // Keep active carry-over 2-hour expiration countdown fresh while the dashboard stays open
    if (typeof setInterval === 'function') {
      setInterval(() => {
        if (!state.feeds.length) return;
        const expiry = computeCarryOverExpiry(state.feeds);
        renderCarryOverExpiry();
        if (expiry && !expiry.isStale) {
          renderTodayFeeds();
        }
      }, 30000);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initControls();
    loadData(false);
  });
})();
