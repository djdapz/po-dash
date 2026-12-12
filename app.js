(() => {
  'use strict';

  const SHEET_ID = '1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g';
  const RESPONSES_GID = '873090269';
  const CSV_BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${RESPONSES_GID}`;
  const GVIZ_JSONP_BASE_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?gid=${RESPONSES_GID}`;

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

  const state = {
    feeds: [],
    daily: [],
    regression: null,
    range: '7', // '7' | '14' | 'all'
    breakdownMode: 'nipple', // 'nipple' | 'volume'
    expandedDays: new Set(),
    tableDesc: true,
    charts: {},
    lastFetchedAt: null,
  };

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

  function getPalette() {
    const dark = isDarkMode();
    return {
      text: dark ? '#e8f1f4' : '#15252b',
      muted: dark ? '#93aab4' : '#5a7079',
      grid: dark ? 'rgba(147, 170, 180, 0.13)' : 'rgba(21, 37, 43, 0.08)',
      crosshair: dark ? 'rgba(147, 170, 180, 0.45)' : 'rgba(21, 37, 43, 0.28)',
      tooltipBg: dark ? 'rgba(19, 30, 35, 0.96)' : 'rgba(21, 37, 43, 0.94)',
      tooltipBorder: dark ? '#2d4550' : '#2c414a',
      primary: dark ? '#3ab4c9' : '#006879',
      best: dark ? '#43d398' : '#3EC08A',
      worst: dark ? '#f08269' : '#E57259',
      rangeFill: dark ? 'rgba(58, 180, 201, 0.13)' : 'rgba(0, 104, 121, 0.10)',
      trend: dark ? '#b47aff' : '#7226BF',
      emesis: dark ? '#e3876e' : '#334951',
      emesisHover: dark ? '#f09a82' : '#1f3238',
      emesisBar: dark ? 'rgba(240, 130, 105, 0.36)' : 'rgba(229, 114, 89, 0.32)',
      emesisBarHover: dark ? 'rgba(240, 130, 105, 0.58)' : 'rgba(229, 114, 89, 0.52)',
      emesisBarBorder: dark ? '#f08269' : '#d45d42',
      surfaceHalo: dark ? '#131e23' : '#ffffff',
      pillBg: dark ? 'rgba(19, 30, 35, 0.90)' : 'rgba(255, 255, 255, 0.92)',
      series: dark
        ? ['#3ab4c9', '#7dd3fc', '#43d398', '#fbbf77', '#b47aff', '#f08269', '#94a3b8', '#facc15', '#2dd4bf', '#c084fc', '#fb7185', '#60a5fa', '#a3e635', '#f472b6']
        : ['#006879', '#334951', '#68B6C9', '#3D4564', '#3EC08A', '#F29D63', '#8CA6B0', '#7226BF', '#E57259', '#2E8B8B', '#5C6F84', '#4EA87E', '#C97B5D', '#6D7F99'],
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

  function normalizeSlot(raw) {
    const s = (raw || '').trim();
    if (!s) return 'Other';
    const m = s.match(/^(\d)/);
    if (m) {
      const digit = Number(m[1]);
      if (SLOT_BY_DIGIT[digit]) return SLOT_BY_DIGIT[digit];
    }
    return s;
  }

  // --- Data processing (exact parity with spreadsheet formulas) ---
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
      tubed: headers.findIndex((h) => h.includes('amount not finished') || h.includes('amount tubed')),
      timeStarted: headers.findIndex((h) => h.includes('time started')),
      feedDate: headers.findIndex((h) => h.includes('date to count')),
      emesis: headers.findIndex((h) => h.includes('emesis')),
      additions: headers.findIndex((h) => h.includes('additions')),
      bottleType: headers.findIndex((h) => h === 'bottle'),
      nipple: headers.findIndex((h) => h === 'nipple'),
      note: headers.findIndex((h) => h === 'note'),
    };

    if (idx.bottle === -1 || idx.tubed === -1) {
      throw new Error('Expected columns ("Amount in Bottle", "Amount Not Finished") were not found.');
    }

    const feeds = [];
    for (let i = 1; i < rawRows.length; i++) {
      const r = rawRows[i];
      if (!r || r.every((c) => !String(c || '').trim())) continue;

      const tsRaw = idx.timestamp >= 0 ? r[idx.timestamp] : '';
      const tsInfo = parseDateParts(tsRaw);
      const explicitDateInfo = idx.feedDate >= 0 ? parseDateParts(r[idx.feedDate]) : null;
      const dateInfo = explicitDateInfo || tsInfo;

      const amountBottle = parseNum(r[idx.bottle]);
      const amountTubedRaw = parseNum(r[idx.tubed]);
      if (!dateInfo || amountBottle === null || amountBottle <= 0) continue;

      const amountTubed = amountTubedRaw !== null ? amountTubedRaw : 0;
      const amountPO = amountBottle - amountTubed;
      const pctPO = amountPO / amountBottle;
      const emesis = idx.emesis >= 0 ? (parseNum(r[idx.emesis]) || 0) : 0;
      const amountHeldDown = amountBottle - emesis;
      const pctHeldDown = amountHeldDown / amountBottle;
      const rawSlot = idx.timeStarted >= 0 ? (r[idx.timeStarted] || '').trim() : '';
      const slot = normalizeSlot(rawSlot);

      feeds.push({
        timestamp: tsInfo ? tsInfo.dateObj : dateInfo.dateObj,
        hasTimestampTime: tsInfo ? tsInfo.hasTime : false,
        dateInfo,
        dateKey: dateInfo.key,
        serial: dateInfo.serial,
        amountBottle,
        amountTubed,
        amountPO,
        pctPO,
        emesis,
        amountHeldDown,
        pctHeldDown,
        rawSlot,
        slot,
        additions: idx.additions >= 0 ? (r[idx.additions] || '').trim() : '',
        bottleType: idx.bottleType >= 0 ? (r[idx.bottleType] || '').trim() : '',
        nipple: idx.nipple >= 0 ? (r[idx.nipple] || '').trim() : '',
        note: idx.note >= 0 ? (r[idx.note] || '').trim() : '',
      });
    }

    if (feeds.length === 0) {
      throw new Error('No valid feeding records found in the sheet.');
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
        const totalFed = d.feeds.reduce((s, f) => s + f.amountBottle, 0);
        const totalTubed = d.feeds.reduce((s, f) => s + f.amountTubed, 0);
        const totalPO = totalFed - totalTubed;
        const pctPO = totalFed > 0 ? totalPO / totalFed : null;
        const emesis = d.feeds.reduce((s, f) => s + f.emesis, 0);
        const pctHeldDown = totalFed > 0 ? (totalFed - emesis) / totalFed : null;

        const pcts = d.feeds.map((f) => f.pctPO);
        const bestPct = Math.max(...pcts);
        const worstPct = Math.min(...pcts);
        const avgPct = pcts.reduce((s, v) => s + v, 0) / pcts.length;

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
          totalTubed,
          totalPO,
          pctPO,
          avgPct,
          bestPct,
          worstPct,
          bestMl,
          worstMl,
          emesis,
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

  // --- Per-feeding-window trend line & pill plugin ---
  const slotTrendPlugin = {
    id: 'slotTrend',
    afterDatasetsDraw(chart) {
      const cfg = chart.options.plugins?.slotTrend;
      if (!cfg || !cfg.enabled || !Array.isArray(cfg.trends)) return;

      const { ctx, chartArea, scales } = chart;
      const yScale = scales.y;
      if (!yScale) return;

      const palette = getPalette();
      const slotCount = chart.data.labels.length;
      const dsCount = chart.data.datasets.length;
      const compact = chart.width < 520;

      ctx.save();

      for (let sIdx = 0; sIdx < slotCount; sIdx++) {
        const tr = cfg.trends[sIdx];
        if (!tr || tr.count < 2) continue;

        let firstX = null;
        let lastX = null;
        let minTopY = chartArea.bottom;

        for (let dIdx = 0; dIdx < dsCount; dIdx++) {
          const val = chart.data.datasets[dIdx].data[sIdx];
          if (val === null || val === undefined) continue;
          const meta = chart.getDatasetMeta(dIdx);
          if (meta.hidden) continue;
          const bar = meta.data[sIdx];
          if (!bar) continue;
          if (firstX === null) firstX = bar.x;
          lastX = bar.x;
          if (bar.y < minTopY) minTopY = bar.y;
        }

        if (firstX === null || lastX === null || firstX === lastX) continue;

        const y1 = yScale.getPixelForValue(Math.max(0, Math.min(100, tr.startVal)));
        const y2 = yScale.getPixelForValue(Math.max(0, Math.min(100, tr.endVal)));

        const color =
          tr.slope >= 0.5
            ? palette.best
            : tr.slope <= -0.5
              ? palette.worst
              : palette.muted;

        // Halo stroke underneath for crisp readability over bars
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = palette.surfaceHalo;
        ctx.moveTo(firstX, y1);
        ctx.lineTo(lastX, y2);
        ctx.stroke();

        // Trend line
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = color;
        ctx.moveTo(firstX, y1);
        ctx.lineTo(lastX, y2);
        ctx.stroke();

        // Start & end dots
        ctx.fillStyle = color;
        ctx.strokeStyle = palette.surfaceHalo;
        ctx.lineWidth = 1.5;

        ctx.beginPath();
        ctx.arc(firstX, y1, 2.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.arc(lastX, y2, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Compact slope pill centered above the cluster
        const arrow = tr.slope >= 0.5 ? '↗' : tr.slope <= -0.5 ? '↘' : '→';
        const rounded = Math.abs(tr.slope) >= 9.95 ? tr.slope.toFixed(0) : tr.slope.toFixed(1);
        const sign = tr.slope > 0.05 ? '+' : '';
        const text = compact ? `${arrow}${sign}${rounded}%` : `${arrow} ${sign}${rounded}%/d`;

        ctx.font = `700 ${compact ? 9.5 : 10.5}px Inter, -apple-system, sans-serif`;
        const textW = ctx.measureText(text).width;
        const padX = compact ? 4 : 6;
        const pillW = textW + padX * 2;
        const pillH = compact ? 16 : 18;

        const centerX = Math.max(
          chartArea.left + pillW / 2 + 2,
          Math.min(chartArea.right - pillW / 2 - 2, (firstX + lastX) / 2)
        );
        const highestVisualY = Math.min(minTopY, y1, y2);
        const pillY = Math.max(chartArea.top - 18, highestVisualY - pillH - 6);
        const pillX = centerX - pillW / 2;

        // Rounded pill background
        ctx.beginPath();
        const r = 5;
        ctx.moveTo(pillX + r, pillY);
        ctx.lineTo(pillX + pillW - r, pillY);
        ctx.quadraticCurveTo(pillX + pillW, pillY, pillX + pillW, pillY + r);
        ctx.lineTo(pillX + pillW, pillY + pillH - r);
        ctx.quadraticCurveTo(pillX + pillW, pillY + pillH, pillX + pillW - r, pillY + pillH);
        ctx.lineTo(pillX + r, pillY + pillH);
        ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - r);
        ctx.lineTo(pillX, pillY + r);
        ctx.quadraticCurveTo(pillX, pillY, pillX + r, pillY);
        ctx.closePath();

        ctx.fillStyle = palette.pillBg;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = color;
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, centerX, pillY + pillH / 2 + 0.5);
      }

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
        ctx.globalAlpha = 0.9;
        ctx.font = '600 10px Inter, -apple-system, sans-serif';
        const textW = ctx.measureText(cfg.label).width;
        const padX = 5;
        const boxW = textW + padX * 2;
        const boxH = 15;
        const boxX = chartArea.right - boxW - 4;
        const boxY = y - boxH - 3;

        ctx.fillStyle = palette.pillBg;
        ctx.fillRect(boxX, boxY, boxW, boxH);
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
      ctx.font = '600 10px Inter, -apple-system, sans-serif';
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

  Chart.register(singleTooltipPlugin, crosshairPlugin, slotTrendPlugin, goalLinesPlugin, emesisEpisodeLabelsPlugin);

  // --- KPI rendering ---
  function computeRollingStats(daily, windowDays) {
    const slice = daily.slice(-windowDays);
    if (!slice.length) return null;
    const sumFed = slice.reduce((s, d) => s + d.totalFed, 0);
    const sumPO = slice.reduce((s, d) => s + d.totalPO, 0);

    // For daily net mL average, exclude an in-progress partial latest day so morning feeds
    // don't artificially drag down the daily intake average.
    const latest = daily[daily.length - 1];
    const isLatestPartial = daily.length > 1 && latest.weight < 0.9;
    const completedDays = isLatestPartial ? daily.slice(0, -1) : daily;
    const netSlice = completedDays.slice(-windowDays);
    const sumNet = netSlice.reduce((s, d) => s + (d.totalFed - d.emesis), 0);

    return {
      count: slice.length,
      pctPO: sumFed > 0 ? sumPO / sumFed : null,
      netCount: netSlice.length,
      isFullDaysOnly: isLatestPartial,
      avgNetMl: netSlice.length ? sumNet / netSlice.length : 0,
    };
  }

  function renderKPIs() {
    const daily = state.daily;
    if (!daily.length) return;

    const latest = daily[daily.length - 1];
    const prev = daily.length >= 2 ? daily[daily.length - 2] : null;
    const roll3 = computeRollingStats(daily, 3);
    const roll7 = daily.length >= 7 ? computeRollingStats(daily, 7) : null;

    // 1. Latest Day %PO
    document.getElementById('kpi-po-date').textContent = formatMonthDay(latest.dateInfo);
    document.getElementById('kpi-po-val').textContent = formatPct(latest.pctPO);

    const poDeltaHtml = prev ? formatDeltaBadge((latest.pctPO - prev.pctPO) * 100, '%', true) : '';
    document.getElementById('kpi-po-meta').innerHTML =
      `<span>${Math.round(latest.totalPO)} / ${Math.round(latest.totalFed)} mL • ${latest.feedCount} feed${latest.feedCount === 1 ? '' : 's'}</span>${poDeltaHtml}`;

    const poRollParts = [];
    if (roll3 && roll3.count >= 2) poRollParts.push(`<strong>${roll3.count}d rolling:</strong> ${formatPct(roll3.pctPO)}`);
    if (roll7) poRollParts.push(`<strong>7d:</strong> ${formatPct(roll7.pctPO)}`);
    document.getElementById('kpi-po-rolling').innerHTML = poRollParts.join(' • ');

    // 2. Latest Day % Held Down
    const latestNet = Math.round(latest.totalFed - latest.emesis);
    document.getElementById('kpi-held-date').textContent = formatMonthDay(latest.dateInfo);
    document.getElementById('kpi-held-val').textContent = formatPct(latest.pctHeldDown);

    const heldDeltaHtml = prev ? formatDeltaBadge((latest.pctHeldDown - prev.pctHeldDown) * 100, '%', true) : '';
    document.getElementById('kpi-held-meta').innerHTML =
      `<span>${latestNet} mL net (${Math.round(latest.emesis)} mL emesis)</span>${heldDeltaHtml}`;

    if (roll3 && roll3.netCount >= 2) {
      const label = roll3.isFullDaysOnly ? `${roll3.netCount} full-day avg net:` : `${roll3.netCount}d avg net:`;
      document.getElementById('kpi-held-rolling').innerHTML =
        `<strong>${label}</strong> ${Math.round(roll3.avgNetMl)} mL/day`;
    } else {
      document.getElementById('kpi-held-rolling').innerHTML = '';
    }

    // 3. Projected 100% PO Date
    const reg = state.regression;
    const projValEl = document.getElementById('kpi-proj-val');
    const projDaysEl = document.getElementById('kpi-proj-days');
    const projMetaEl = document.getElementById('kpi-proj-meta');
    const projSubEl = document.getElementById('kpi-proj-sub');

    if (latest.avgPct >= 0.999) {
      projValEl.textContent = '100% Reached!';
      projDaysEl.textContent = 'Goal met';
      projMetaEl.textContent = `Latest day avg ${formatPct(latest.avgPct)}`;
      projSubEl.innerHTML = '';
    } else if (reg && reg.projectedDate && reg.slope > 0) {
      projValEl.textContent = formatMonthDayYear(reg.projectedDate);
      projDaysEl.textContent = reg.daysRemaining === 0 ? 'Today' : `~${reg.daysRemaining}d away`;
      const ratePct = (reg.slope * 100).toFixed(1);
      projMetaEl.textContent = `+${ratePct}% avg PO / day (weighted trend)`;
      if (latest.avgPct < 0.8) {
        const serial80 = (0.8 - reg.intercept) / reg.slope;
        const d80 = serialToDateInfo(Math.floor(serial80));
        projSubEl.innerHTML = `<strong>80% milestone est:</strong> ${formatMonthDay(d80)}`;
      } else {
        projSubEl.innerHTML = `<strong>80% milestone:</strong> Reached`;
      }
    } else {
      projValEl.textContent = 'N/A';
      projDaysEl.textContent = 'No upward trend';
      projMetaEl.textContent = 'Needs upward daily trend to project';
      projSubEl.innerHTML = '';
    }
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
      titleColor: '#ffffff',
      bodyColor: '#e2eef2',
      footerColor: '#9fc0cb',
      padding: 10,
      cornerRadius: 10,
      boxPadding: 5,
      usePointStyle: true,
      titleFont: { family: 'Inter, sans-serif', size: 12, weight: '700' },
      bodyFont: { family: 'Inter, sans-serif', size: 12, weight: '500' },
      footerFont: { family: 'Inter, sans-serif', size: 11, weight: '500' },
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
            borderWidth: 2,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Worst %',
            data: worstData,
            borderColor: palette.worst,
            backgroundColor: palette.rangeFill,
            borderWidth: 2,
            pointRadius: 3.5,
            pointHoverRadius: 6,
            tension: 0.25,
            fill: '-1', // Shaded band between Best % and Worst %
          },
          {
            label: 'Avg %',
            data: avgData,
            borderColor: palette.primary,
            backgroundColor: palette.primary,
            borderWidth: 3,
            pointRadius: 4.5,
            pointHoverRadius: 7,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Trend',
            data: trendData,
            borderColor: palette.trend,
            backgroundColor: palette.trend,
            borderWidth: 2,
            borderDash: [6, 5],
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
              font: { family: 'Inter, sans-serif', size: 11.5, weight: '600' },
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
                return `Total: ${Math.round(d.totalPO)} / ${Math.round(d.totalFed)} mL PO (${d.feedCount} feeds)`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: 'Inter, sans-serif', size: 11 },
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
              font: { family: 'Inter, sans-serif', size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });
  }

  // --- Chart 2: Emesis (mL) & % Held Down (Combined Dual-Axis) ---
  function renderEmesisHeldChart(days, palette) {
    destroyChart('emesisHeld');
    const ctx = document.getElementById('chart-emesis-held');

    const heldValues = days.map((d) => +(d.pctHeldDown * 100).toFixed(2));
    const emesisValues = days.map((d) => Math.round(d.emesis));

    const minHeld = Math.min(...heldValues);
    const yHeldMin = minHeld < 75 ? Math.max(0, Math.floor((minHeld - 5) / 5) * 5) : 75;
    const maxEmesis = Math.max(...emesisValues, 30);
    const yEmesisMax = Math.ceil((maxEmesis * 1.25) / 10) * 10;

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
            borderWidth: 2.75,
            pointRadius: 4.5,
            pointHoverRadius: 7,
            tension: 0.25,
            fill: false,
            order: 1,
          },
          {
            type: 'bar',
            label: 'Emesis (mL)',
            data: emesisValues,
            yAxisID: 'yEmesis',
            backgroundColor: palette.emesisBar,
            hoverBackgroundColor: palette.emesisBarHover,
            borderColor: palette.emesisBarBorder,
            borderWidth: 1.25,
            borderRadius: 6,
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
              font: { family: 'Inter, sans-serif', size: 11.5, weight: '600' },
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
                return ` Emesis: ${context.parsed.y} mL`;
              },
              footer(items) {
                if (!items.length) return '';
                const d = days[items[0].dataIndex];
                const heldMl = Math.round(d.totalFed - d.emesis);
                const episodes = d.feeds.filter((f) => f.emesis > 0).length;
                return `Retained: ${heldMl} / ${Math.round(d.totalFed)} mL • Emesis in ${episodes}/${d.feedCount} feeds`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: palette.muted, font: { family: 'Inter, sans-serif', size: 11 } },
          },
          yHeld: {
            type: 'linear',
            position: 'left',
            min: yHeldMin,
            max: 100,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              color: palette.primary,
              font: { family: 'Inter, sans-serif', size: 11, weight: '600' },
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
              color: palette.emesisBarBorder,
              font: { family: 'Inter, sans-serif', size: 11, weight: '600' },
              callback: (v) => `${v} mL`,
            },
          },
        },
      },
    });
  }

  // Helper to summarize feeds in a (day, slot) bucket
  function summarizeBucket(bucket) {
    if (!bucket || !bucket.length) return null;
    const avgPct = bucket.reduce((s, f) => s + f.pctPO, 0) / bucket.length;
    const totalPO = bucket.reduce((s, f) => s + f.amountPO, 0);
    const totalBottle = bucket.reduce((s, f) => s + f.amountBottle, 0);
    const totalTubed = bucket.reduce((s, f) => s + f.amountTubed, 0);
    const totalEmesis = bucket.reduce((s, f) => s + f.emesis, 0);
    return {
      pct: +(avgPct * 100).toFixed(2),
      totalPO: Math.round(totalPO),
      totalBottle: Math.round(totalBottle),
      totalTubed: Math.round(totalTubed),
      totalEmesis: Math.round(totalEmesis),
      count: bucket.length,
    };
  }

  // --- Chart 4: %PO by Date and Time Started ---
  function renderByDateSlotChart(days, slots, palette) {
    destroyChart('byDateSlot');
    const ctx = document.getElementById('chart-by-date-slot');

    const datasets = slots.map((slot, sIdx) => {
      const color = palette.series[sIdx % palette.series.length];
      const meta = days.map((d) => summarizeBucket(d.bySlot.get(slot)));
      return {
        label: slot,
        data: meta.map((m) => (m ? m.pct : null)),
        _meta: meta,
        backgroundColor: color,
        borderRadius: 4,
        borderSkipped: false,
        barPercentage: 0.9,
        categoryPercentage: 0.82,
      };
    });

    state.charts.byDateSlot = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: days.map((d) => d.dateInfo.shortLabel),
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        events: baseEvents(),
        interaction: { mode: 'nearest', axis: 'xy', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'rectRounded',
              boxWidth: 9,
              boxHeight: 9,
              padding: 10,
              font: { family: 'Inter, sans-serif', size: 11, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const d = days[items[0].dataIndex];
                const slot = items[0].dataset.label;
                return `${formatMonthDay(d.dateInfo)} • ${slot}`;
              },
              label(context) {
                const m = context.dataset._meta[context.dataIndex];
                if (!m) return null;
                return ` %PO: ${m.pct.toFixed(1)}%`;
              },
              afterLabel(context) {
                const m = context.dataset._meta[context.dataIndex];
                if (!m) return [];
                const lines = [` Bottle PO: ${m.totalPO} / ${m.totalBottle} mL (${m.totalTubed} mL tubed)`];
                if (m.totalEmesis > 0) lines.push(` Emesis: ${m.totalEmesis} mL`);
                if (m.count > 1) lines.push(` Avg of ${m.count} feeds in this slot`);
                return lines;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: palette.muted, font: { family: 'Inter, sans-serif', size: 11 } },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: palette.grid },
            border: { display: false },
            ticks: {
              stepSize: 20,
              color: palette.muted,
              font: { family: 'Inter, sans-serif', size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });
  }

  // --- Per-feeding-window linear trend helper ---
  function computeSlotTrends(days, slots) {
    return slots.map((slot) => {
      const pts = [];
      for (const d of days) {
        const m = summarizeBucket(d.bySlot.get(slot));
        if (m) pts.push({ x: d.serial, y: m.pct });
      }
      if (pts.length < 2) {
        return { count: pts.length, slope: 0, startVal: null, endVal: null };
      }
      const n = pts.length;
      const xBar = pts.reduce((s, p) => s + p.x, 0) / n;
      const yBar = pts.reduce((s, p) => s + p.y, 0) / n;
      let num = 0;
      let den = 0;
      for (const p of pts) {
        const dx = p.x - xBar;
        num += dx * (p.y - yBar);
        den += dx * dx;
      }
      const slope = den > 0 ? num / den : 0; // percentage points per day
      const intercept = yBar - slope * xBar;
      const startVal = slope * pts[0].x + intercept;
      const endVal = slope * pts[n - 1].x + intercept;
      return { count: n, slope, intercept, startVal, endVal };
    });
  }

  // --- Chart 4: %PO by Time Started and Date (with per-window trends) ---
  function renderBySlotDateChart(days, slots, palette) {
    destroyChart('bySlotDate');
    const ctx = document.getElementById('chart-by-slot-date');
    const slotTrends = computeSlotTrends(days, slots);

    const datasets = days.map((d, dIdx) => {
      const color = palette.series[dIdx % palette.series.length];
      const meta = slots.map((slot) => summarizeBucket(d.bySlot.get(slot)));
      return {
        label: d.dateInfo.shortLabel,
        _dateInfo: d.dateInfo,
        data: meta.map((m) => (m ? m.pct : null)),
        _meta: meta,
        backgroundColor: color,
        borderRadius: 4,
        borderSkipped: false,
        barPercentage: 0.9,
        categoryPercentage: 0.82,
      };
    });

    state.charts.bySlotDate = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: slots,
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: {
          padding: { top: 8 },
        },
        events: baseEvents(),
        interaction: { mode: 'nearest', axis: 'xy', intersect: false },
        plugins: {
          slotTrend: { enabled: true, trends: slotTrends },
          legend: {
            position: 'top',
            align: 'start',
            labels: {
              color: palette.muted,
              usePointStyle: true,
              pointStyle: 'rectRounded',
              boxWidth: 9,
              boxHeight: 9,
              padding: 12,
              font: { family: 'Inter, sans-serif', size: 11, weight: '600' },
            },
          },
          tooltip: {
            ...baseTooltipConfig(palette),
            callbacks: {
              title(items) {
                if (!items.length) return '';
                const slot = slots[items[0].dataIndex];
                const dInfo = items[0].dataset._dateInfo;
                return `${slot} • ${formatMonthDay(dInfo)}`;
              },
              label(context) {
                const m = context.dataset._meta[context.dataIndex];
                if (!m) return null;
                return ` %PO: ${m.pct.toFixed(1)}%`;
              },
              afterLabel(context) {
                const m = context.dataset._meta[context.dataIndex];
                if (!m) return [];
                const lines = [` Bottle PO: ${m.totalPO} / ${m.totalBottle} mL (${m.totalTubed} mL tubed)`];
                if (m.totalEmesis > 0) lines.push(` Emesis: ${m.totalEmesis} mL`);
                if (m.count > 1) lines.push(` Avg of ${m.count} feeds in this slot`);
                return lines;
              },
              footer(items) {
                if (!items.length) return '';
                const tr = slotTrends[items[0].dataIndex];
                if (!tr || tr.count < 2) return '';
                const sign = tr.slope > 0.05 ? '+' : '';
                return `Window trend: ${sign}${tr.slope.toFixed(1)}%/day (${tr.count} days)`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: palette.muted,
              font: { family: 'Inter, sans-serif', size: 10.5 },
              maxRotation: 35,
              minRotation: 0,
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
              font: { family: 'Inter, sans-serif', size: 11 },
              callback: (v) => `${v}%`,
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
          episodeDetails.push(`${d.dateInfo.shortLabel}: ${Math.round(dayEmesis)} mL`);
        }
      }

      return {
        slot,
        totalMl: Math.round(totalMl),
        avgMl: feedCount > 0 ? totalMl / feedCount : 0,
        feedCount,
        episodeCount,
        episodeDetails,
        labelText: feedCount > 0 ? `${episodeCount}/${feedCount}` : '',
      };
    });

    const maxMl = Math.max(...slotStats.map((s) => s.totalMl), 25);
    const yMax = Math.ceil((maxMl * 1.28) / 10) * 10;

    state.charts.emesisBySlot = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: slots.map((s) => s.replace(/^\d+\s*\((.*)\)$/, '$1')),
        datasets: [
          {
            label: 'Total Emesis (mL)',
            data: slotStats.map((s) => s.totalMl),
            backgroundColor: palette.emesisBar,
            hoverBackgroundColor: palette.emesisBarHover,
            borderColor: palette.emesisBarBorder,
            borderWidth: 1.25,
            borderRadius: 6,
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
                return ` Total Emesis: ${st.totalMl} mL`;
              },
              afterLabel(context) {
                const st = slotStats[context.dataIndex];
                const lines = [
                  ` Avg per feed: ${st.avgMl.toFixed(1)} mL`,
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
              font: { family: 'Inter, sans-serif', size: 10.5 },
              maxRotation: 35,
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
              font: { family: 'Inter, sans-serif', size: 11 },
              callback: (v) => `${v} mL`,
            },
          },
        },
      },
    });
  }

  // --- Insight Card 2: Bottle / Nipple & Bottle Size Breakdown ---
  function computeBreakdownGroups(days, mode) {
    const feeds = days.flatMap((d) => d.feeds);
    const groups = new Map();
    let unrecordedCount = 0;

    for (const f of feeds) {
      let key = '';
      if (mode === 'nipple') {
        const parts = [f.bottleType, f.nipple].filter(Boolean);
        if (!parts.length) {
          unrecordedCount++;
          continue;
        }
        key = parts.join(' • ');
      } else {
        key = `${Math.round(f.amountBottle)} mL`;
      }

      if (!groups.has(key)) {
        groups.set(key, {
          label: key,
          sortNum: mode === 'volume' ? f.amountBottle : 0,
          feeds: [],
        });
      }
      groups.get(key).feeds.push(f);
    }

    const items = Array.from(groups.values()).map((g) => {
      const count = g.feeds.length;
      const sumBottle = g.feeds.reduce((s, f) => s + f.amountBottle, 0);
      const sumPO = g.feeds.reduce((s, f) => s + f.amountPO, 0);
      const sumEmesis = g.feeds.reduce((s, f) => s + f.emesis, 0);
      const episodes = g.feeds.filter((f) => f.emesis > 0).length;
      const avgPctPO = g.feeds.reduce((s, f) => s + f.pctPO, 0) / count;
      const avgEmesis = sumEmesis / count;
      const pctHeldDown = sumBottle > 0 ? (sumBottle - sumEmesis) / sumBottle : null;
      return {
        label: g.label,
        sortNum: g.sortNum,
        count,
        avgPctPO,
        avgEmesis,
        episodes,
        pctHeldDown,
        avgPOml: sumPO / count,
      };
    });

    if (mode === 'volume') {
      items.sort((a, b) => a.sortNum - b.sortNum);
    } else {
      items.sort((a, b) => b.avgPctPO - a.avgPctPO);
    }

    return { items, unrecordedCount, totalFeeds: feeds.length };
  }

  function renderBreakdown(days) {
    const listEl = document.getElementById('breakdown-list');
    const subEl = document.getElementById('breakdown-sub');
    const footEl = document.getElementById('breakdown-footnote');

    const mode = state.breakdownMode;
    subEl.textContent =
      mode === 'nipple'
        ? 'Avg %PO vs. emesis by bottle & nipple type'
        : 'Avg %PO vs. emesis by bottle size (mL)';

    const { items, unrecordedCount, totalFeeds } = computeBreakdownGroups(days, mode);

    if (!items.length) {
      listEl.innerHTML =
        mode === 'nipple'
          ? '<div class="breakdown-empty">No bottle/nipple types recorded in this date range.</div>'
          : '<div class="breakdown-empty">No feed data available.</div>';
      footEl.textContent = '';
      return;
    }

    listEl.innerHTML = items
      .map((item) => {
        const pctWidth = Math.max(0, Math.min(100, item.avgPctPO * 100)).toFixed(1);
        const emesisCls = item.avgEmesis <= 6 ? 'low' : '';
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
              <span>Avg ${Math.round(item.avgPOml)} mL PO • ${formatPct(item.pctHeldDown)} held</span>
              <span class="breakdown-emesis ${emesisCls}">Emesis: ${item.avgEmesis.toFixed(1)} mL/feed (${item.episodes}/${item.count})</span>
            </div>
          </div>
        `;
      })
      .join('');

    if (mode === 'nipple' && unrecordedCount > 0) {
      footEl.textContent = `${unrecordedCount} of ${totalFeeds} feeds in this range did not have nipple recorded.`;
    } else {
      footEl.textContent = `Based on ${totalFeeds} feeds in selected range.`;
    }
  }

  // --- Daily Summary Table (with Net Retained mL & Tap-to-Expand Individual Feeds) ---
  function parseAdditionsAndNote(feed) {
    const chips = [];
    const notes = [];

    if (feed.bottleType || feed.nipple) {
      const bn = [feed.bottleType, feed.nipple].filter(Boolean).join(' • ');
      chips.push({ text: bn, kind: 'nipple' });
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
      const ia = CANONICAL_SLOTS.indexOf(a.slot);
      const ib = CANONICAL_SLOTS.indexOf(b.slot);
      const oa = ia === -1 ? 99 : ia;
      const ob = ib === -1 ? 99 : ib;
      if (oa !== ob) return oa - ob;
      return a.timestamp - b.timestamp;
    });

    const itemsHtml = sorted
      .map((f) => {
        const { chips, notes } = parseAdditionsAndNote(f);
        const timeStr = f.hasTimestampTime ? formatTime(f.timestamp) : '';
        const emesisHtml =
          f.emesis > 0 ? `<span class="feed-emesis-tag">${Math.round(f.emesis)} mL emesis</span>` : '';
        const chipsHtml = chips.length
          ? `<div class="feed-tags">${chips
              .map((c) => `<span class="feed-chip ${c.kind === 'nipple' ? 'nipple' : ''}">${escapeHtml(c.text)}</span>`)
              .join('')}</div>`
          : '';
        const notesHtml = notes.length
          ? notes.map((n) => `<p class="feed-note">${escapeHtml(n)}</p>`).join('')
          : '';

        return `
          <div class="feed-item">
            <div class="feed-top">
              <div class="feed-slot-group">
                <span class="feed-slot">${escapeHtml(f.slot)}</span>
                ${timeStr ? `<span class="feed-time">${escapeHtml(timeStr)}</span>` : ''}
              </div>
              <div class="feed-stats">
                <span class="po-pill">${formatPct(f.pctPO)}</span>
                <span class="feed-po-vol">${Math.round(f.amountPO)}/${Math.round(f.amountBottle)} mL (${Math.round(f.amountTubed)} tubed)</span>
                ${emesisHtml}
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
        <td colspan="8" class="day-detail-cell">
          <div class="day-detail-inner">${itemsHtml}</div>
        </td>
      </tr>
    `;
  }

  function renderTable() {
    const tbody = document.getElementById('summary-tbody');
    const rows = state.tableDesc ? [...state.daily].reverse() : [...state.daily];

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No feeding records yet.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((d) => {
        const heldCls = d.pctHeldDown >= 0.94 ? 'high' : d.pctHeldDown >= 0.88 ? 'mid' : 'low';
        const netMl = Math.round(d.totalFed - d.emesis);
        const isExpanded = state.expandedDays.has(d.dateKey);
        const hasNotes = d.feeds.some((f) => f.note || f.additions);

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
                  <span class="feed-count-sub">${d.feedCount} feed${d.feedCount === 1 ? '' : 's'}</span>
                </div>
              </div>
            </td>
            <td class="num">${Math.round(d.totalFed)} mL</td>
            <td class="num">${Math.round(d.totalTubed)} mL</td>
            <td class="num"><span class="po-pill">${formatPct(d.pctPO)}</span></td>
            <td class="num">${formatPct(d.avgPct)}</td>
            <td class="num">${Math.round(d.emesis)} mL</td>
            <td class="num">${netMl} mL</td>
            <td class="num"><span class="held-pill ${heldCls}">${formatPct(d.pctHeldDown)}</span></td>
          </tr>
        `;

        return isExpanded ? mainRow + renderExpandedFeedsHtml(d) : mainRow;
      })
      .join('');

    document.getElementById('sort-label').textContent = state.tableDesc ? 'Newest first' : 'Oldest first';
  }

  // --- Missed Data Warnings ---
  function computeMissingDataWarnings(daily) {
    if (!daily.length) return [];

    // Determine expected daily slots: any canonical slot appearing on >= 50% of logged days
    // (defaults to slots 1-7 when history is very short)
    let expectedSlots;
    if (daily.length < 3) {
      expectedSlots = CANONICAL_SLOTS.slice(0, 7);
    } else {
      const counts = new Map();
      for (const d of daily) {
        for (const s of d.bySlot.keys()) {
          counts.set(s, (counts.get(s) || 0) + 1);
        }
      }
      expectedSlots = CANONICAL_SLOTS.filter((s) => (counts.get(s) || 0) >= daily.length * 0.5);
      if (!expectedSlots.length) expectedSlots = CANONICAL_SLOTS.slice(0, 7);
    }

    const now = new Date();
    const todaySerial = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const firstSerial = daily[0].serial;
    const latestSerial = daily[daily.length - 1].serial;
    const bySerial = new Map(daily.map((d) => [d.serial, d]));

    const warnings = [];

    for (let serial = firstSerial; serial <= latestSerial; serial++) {
      const d = bySerial.get(serial);
      const dInfo = d ? d.dateInfo : serialToDateInfo(serial);

      if (!d) {
        warnings.push({
          serial,
          dateLabel: formatMonthDay(dInfo),
          type: 'missing-day',
          message: 'No feeds logged for this entire day',
          chips: [],
        });
        continue;
      }

      const isCompletedDay = serial < latestSerial || serial < todaySerial;
      if (isCompletedDay) {
        const missing = expectedSlots.filter((s) => !d.bySlot.has(s));
        if (missing.length) {
          warnings.push({
            serial,
            dateLabel: formatMonthDay(dInfo),
            type: 'missing-slots',
            message: `Missing ${missing.length === 1 ? 'feed window' : `${missing.length} feed windows`}:`,
            chips: missing,
          });
        }
      } else {
        // Latest / in-progress day: only warn about skipped earlier slots before the latest logged slot
        let maxLoggedIdx = -1;
        for (const s of d.bySlot.keys()) {
          const idx = expectedSlots.indexOf(s);
          if (idx > maxLoggedIdx) maxLoggedIdx = idx;
        }
        if (maxLoggedIdx > 0) {
          const skipped = expectedSlots.slice(0, maxLoggedIdx).filter((s) => !d.bySlot.has(s));
          if (skipped.length) {
            warnings.push({
              serial,
              dateLabel: formatMonthDay(dInfo),
              type: 'skipped-slots',
              message: `Skipped earlier ${skipped.length === 1 ? 'window' : 'windows'}:`,
              chips: skipped,
            });
          }
        }
      }

      // Check for accidental duplicate slot entries on the same day
      const dupes = [];
      for (const [slot, list] of d.bySlot.entries()) {
        if (list.length > 1) dupes.push(`${slot} (×${list.length})`);
      }
      if (dupes.length) {
        warnings.push({
          serial,
          dateLabel: formatMonthDay(dInfo),
          type: 'duplicate-slots',
          message: 'Duplicate entries logged:',
          chips: dupes,
        });
      }
    }

    // Newest first
    return warnings.sort((a, b) => b.serial - a.serial);
  }

  function renderWarnings() {
    const section = document.getElementById('warnings-section');
    const icon = document.getElementById('warnings-icon');
    const sub = document.getElementById('warnings-sub');
    const list = document.getElementById('warnings-list');

    const warnings = computeMissingDataWarnings(state.daily);

    if (!warnings.length) {
      section.classList.remove('has-warnings');
      section.classList.add('all-clear');
      icon.textContent = '✓';
      sub.textContent = `All expected feed windows are logged across ${state.daily.length} days.`;
      list.innerHTML = '';
      return;
    }

    section.classList.remove('all-clear');
    section.classList.add('has-warnings');
    icon.textContent = '!';
    sub.textContent = `${warnings.length} missed or irregular ${warnings.length === 1 ? 'entry' : 'entries'} detected`;

    list.innerHTML = warnings
      .map((w) => {
        const chipsHtml = w.chips.map((c) => `<span class="warning-chip">${c}</span>`).join('');
        return `
          <li class="warning-item">
            <span class="warning-date">${w.dateLabel}</span>
            <span class="warning-detail">${w.message} ${chipsHtml}</span>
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
    document.getElementById('tag-date-slot').textContent = label;
    document.getElementById('tag-slot-date').textContent = label;
    document.getElementById('tag-emesis-slot').textContent = label;
  }

  function renderAll() {
    if (!state.daily.length) return;
    const visibleDays = getVisibleDays();
    const activeSlots = getActiveSlots(visibleDays);
    const palette = getPalette();

    renderKPIs();
    updateRangeTags(visibleDays);
    renderPoRangesChart(visibleDays, palette);
    renderEmesisHeldChart(visibleDays, palette);
    renderByDateSlotChart(visibleDays, activeSlots, palette);
    renderBySlotDateChart(visibleDays, activeSlots, palette);
    renderEmesisBySlotChart(visibleDays, activeSlots, palette);
    renderBreakdown(visibleDays);
    renderTable();
    renderWarnings();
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
    // Range toggle (7D / 14D / All)
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRange = btn.dataset.range;
        if (nextRange === state.range) return;
        state.range = nextRange;
        document.querySelectorAll('.seg-btn').forEach((b) => {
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

    // Breakdown toggle (Nipple / Bottle mL)
    document.querySelectorAll('.mini-seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.breakdown;
        if (nextMode === state.breakdownMode) return;
        state.breakdownMode = nextMode;
        document.querySelectorAll('.mini-seg-btn').forEach((b) => {
          const active = b.dataset.breakdown === nextMode;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        renderBreakdown(getVisibleDays());
      });
    });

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
  }

  document.addEventListener('DOMContentLoaded', () => {
    initControls();
    loadData(false);
  });
})();
