'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const APP_JS = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

const LIVE_CSV_URL =
  'https://docs.google.com/spreadsheets/d/1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g/gviz/tq?tqx=out:csv&gid=873090269';

const HTML_IDS = new Set([...INDEX_HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

/**
 * Loads the real app.js inside a lightweight browser-like VM sandbox without modifying app.js.
 * Mirrors real browser DOM behavior by returning null for any ID not present in index.html.
 */
function createAppSandbox({ dark = false, omitIds = [] } = {}) {
  const omitted = new Set(omitIds);
  const elements = new Map();
  const createdCharts = {};
  const storage = new Map();
  let themeAttr = dark ? 'dark' : 'light';

  function makeEl(id) {
    if (!HTML_IDS.has(id) || omitted.has(id)) return null;
    if (!elements.has(id)) {
      const classes = new Set();
      if (
        id === 'hero-weight-panel' ||
        id === 'warnings-section' ||
        id === 'warnings-restore-inline' ||
        id === 'restore-warnings-btn' ||
        id === 'restore-warnings-sep'
      ) {
        classes.add('hidden');
      }
      const attrs = {};
      const listeners = new Map();
      elements.set(id, {
        id,
        open: false,
        textContent: '',
        innerHTML: '',
        className: '',
        value: '',
        dataset: {},
        classList: {
          add: (...cls) => cls.forEach((c) => classes.add(c)),
          remove: (...cls) => cls.forEach((c) => classes.delete(c)),
          toggle: (c, force) => {
            if (force === undefined) {
              if (classes.has(c)) classes.delete(c);
              else classes.add(c);
            } else if (force) {
              classes.add(c);
            } else {
              classes.delete(c);
            }
          },
          contains: (c) => classes.has(c),
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch(type, evt = {}) {
          for (const fn of listeners.get(type) || []) fn(evt);
        },
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return k in attrs ? attrs[k] : null;
        },
        focus() {},
        select() {},
      });
    }
    return elements.get(id);
  }

  class FakeChart {
    constructor(ctx, config) {
      this.canvas = ctx;
      this.config = config;
      this.data = config.data;
      this.options = config.options;
      this.destroyed = false;
      createdCharts[ctx.id] = this;
    }
    destroy() {
      this.destroyed = true;
    }
    update() {}
    setActiveElements() {}
    getActiveElements() {
      return [];
    }
  }
  const registeredPlugins = {};
  FakeChart.register = (...plugins) => {
    for (const p of plugins) {
      if (p && p.id) registeredPlugins[p.id] = p;
    }
  };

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
    Chart: FakeChart,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    window: {
      location: { protocol: 'https:' },
      matchMedia: () => ({ matches: dark, addEventListener() {} }),
    },
    document: {
      documentElement: {
        getAttribute: (name) => (name === 'data-theme' ? themeAttr : null),
        setAttribute: (name, val) => {
          if (name === 'data-theme') themeAttr = val;
        },
      },
      getElementById: (id) => makeEl(id),
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
    },
    fetch: globalThis.fetch,
  };

  // Expose internals cleanly inside the VM only
  const hook =
    'globalThis.__app = { state, parseCSV, normalizeSlot, parseClockTime, slotFromMinutes, getCurrentCycleWindow, parseFortification, processCSV, processRows, computeRollingStats, computeDailyCaloriePace, computeDreamFeedStatus, computeFortificationGroups, computeIntakeGuideline, gramsToLbsOz, computeBreakdownGroups, computeMissingDataWarnings, computeTrialDials, computeCarryOverExpiry, parseAdditionsAndNote, renderAll, renderArchival, renderKPIs, renderCarryOverExpiry, renderTodayFeeds, renderTrialDials, renderDigestedChart, renderFortificationAnalysis, renderTable, renderWarnings, getPalette, initControls };';
  const instrumented = APP_JS.replace(
    "document.addEventListener('DOMContentLoaded'",
    `${hook} document.addEventListener('DOMContentLoaded'`
  );

  vm.runInNewContext(instrumented, sandbox);
  return {
    app: sandbox.__app,
    charts: createdCharts,
    plugins: registeredPlugins,
    getEl: (id) => makeEl(id),
    setTheme: (mode) => {
      themeAttr = mode;
    },
  };
}

function makeCSV(rows) {
  const header = [
    'Timestamp',
    'Amount in Bottle ',
    'Amount Not Finished',
    'Time Started',
    'Date to count feed for',
    'Emesis (mL)',
    'Additions',
    'Bottle',
    'Nipple',
    'Note',
    'What was done with the leftovers?',
    'Milk Fortification',
  ];
  const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(escape).join(',')).join('\n');
}

describe('HTML & DOM contract', () => {
  it('every getElementById() in app.js exists in index.html', () => {
    const ids = [...new Set([...APP_JS.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]))];
    assert.ok(ids.length > 0, 'Expected getElementById calls in app.js');
    const missing = ids.filter((id) => !INDEX_HTML.includes(`id="${id}"`));
    assert.deepEqual(missing, [], `Missing DOM IDs in index.html: ${missing.join(', ')}`);
  });

  it('index.html has no duplicate element IDs', () => {
    const ids = [...INDEX_HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    const seen = new Set();
    const dupes = [];
    for (const id of ids) {
      if (seen.has(id)) dupes.push(id);
      seen.add(id);
    }
    assert.deepEqual(dupes, [], `Duplicate IDs in index.html: ${dupes.join(', ')}`);
  });

  it('index.html cache-busts styles.css and app.js with matching ?v= query strings', () => {
    const cssMatch = INDEX_HTML.match(/href="styles\.css\?v=([^"]+)"/);
    const jsMatch = INDEX_HTML.match(/src="app\.js\?v=([^"]+)"/);
    assert.ok(cssMatch, 'Expected cache-busting ?v= query param on styles.css');
    assert.ok(jsMatch, 'Expected cache-busting ?v= query param on app.js');
    assert.equal(cssMatch[1], jsMatch[1], 'Expected styles.css and app.js ?v= versions to match');
  });
});

describe('Parsing & normalization', () => {
  it('parses RFC-4180 CSV with quoted commas, escaped quotes, and embedded newlines', () => {
    const { app } = createAppSandbox();
    const raw = 'A,B,C\n"hello, world","line1\nline2","she said ""hi"""';
    const rows = app.parseCSV(raw);
    assert.equal(rows.length, 2);
    assert.deepEqual(Array.from(rows[1]), ['hello, world', 'line1\nline2', 'she said "hi"']);
  });

  it('normalizes shifted feed window slot labels into canonical slots', () => {
    const { app } = createAppSandbox();
    assert.equal(app.normalizeSlot('1 (12 AM)'), '1 (12/2 AM)');
    assert.equal(app.normalizeSlot('1 (2 AM)'), '1 (12/2 AM)');
    assert.equal(app.normalizeSlot('2 (4 AM)'), '2 (4/5 AM)');
    assert.equal(app.normalizeSlot('2 (5 AM)'), '2 (4/5 AM)');
    assert.equal(app.normalizeSlot('7 (8 PM)'), '7 (8 PM)');
    assert.equal(app.normalizeSlot('2:15 PM'), '5 (2 PM)');
    assert.equal(app.normalizeSlot('17:10'), '6 (5 PM)');
  });

  it('infers Timestamp - 45 min into nearest 3-hour window when Time Started is blank (including midnight rollover)', () => {
    const { app, getEl } = createAppSandbox();
    const csv = makeCSV([
      // Legacy explicit slot: stays unchanged
      ['12/12/2026 8:30:00', 95, 5, '3 (8 AM)', '12/12/2026', 0, '', 'Wide', 'T', '', 'Discarded', 'None'],
      // Blank Time Started at 2:15 PM -> inferred 1:30 PM -> 5 (2 PM)
      ['12/12/2026 14:15:00', 95, 0, '', '', 0, '', '', '', '', '', ''],
      // Blank Time Started + blank Date submitted at 12:15 AM Dec 13 -> inferred 11:30 PM Dec 12 -> Dec 12, 8 (11 PM)
      // Blank Time Started submitted at 12:15 AM Dec 13 -> inferred 11:30 PM Dec 12 -> Dec 12 cycle, 8 (11 PM)
      ['12/13/2026 0:15:00', 95, 10, '', '', 0, '', '', '', '', '', ''],
      // Blank Time Started submitted at 12:55 AM Dec 13 -> inferred 12:10 AM Dec 13 -> STILL Dec 12 cycle (< 7 AM), 1 (12/2 AM)
      ['12/13/2026 0:55:00', 95, 8, '', '', 0, '', '', '', '', '', ''],
      // Explicit pre-7 AM clock time 6:45 AM Dec 13 -> STILL Dec 12 cycle, 2 (4/5 AM)
      ['12/13/2026 7:20:00', 95, 5, '6:45 AM', '12/13/2026', 0, '', '', '', '', '', ''],
      // Explicit post-7 AM clock time 7:15 AM Dec 13 -> starts Dec 13 cycle, 3 (8 AM)
      ['12/13/2026 8:00:00', 95, 0, '7:15 AM', '12/13/2026', 0, '', '', '', '', '', ''],
      // Explicit clock time override (backfill)
      ['12/13/2026 17:00:00', 95, 0, '11:20 AM', '12/13/2026', 0, '', '', '', '', '', ''],
    ]);

    const { feeds, daily } = app.processCSV(csv);
    assert.equal(feeds.length, 7);

    // 1. Legacy slot on Dec 12 (8 AM starts the Dec 12 cycle)
    assert.equal(feeds[0].dateKey, '2026-12-12');
    assert.equal(feeds[0].slot, '3 (8 AM)');
    assert.equal(feeds[0].timeSource, 'slot');

    // 2. Cue-based 2:15 PM submit -> 1:30 PM inferred -> 5 (2 PM)
    assert.equal(feeds[1].dateKey, '2026-12-12');
    assert.equal(feeds[1].slot, '5 (2 PM)');
    assert.equal(feeds[1].timeSource, 'inferred');
    assert.equal(feeds[1].startTime.getHours(), 13);
    assert.equal(feeds[1].startTime.getMinutes(), 30);

    // 3. Midnight rollover: 12:15 AM Dec 13 - 45 min -> 11:30 PM Dec 12 (8 (11 PM))
    assert.equal(feeds[2].dateKey, '2026-12-12');
    assert.equal(feeds[2].slot, '8 (11 PM)');
    assert.equal(feeds[2].timeSource, 'inferred');
    assert.equal(feeds[2].startTime.getHours(), 23);
    assert.equal(feeds[2].startTime.getMinutes(), 30);

    // 4. Post-midnight < 7 AM: 12:55 AM Dec 13 - 45 min -> 12:10 AM Dec 13 -> Dec 12 cycle (1 (12/2 AM))
    assert.equal(feeds[3].dateKey, '2026-12-12');
    assert.equal(feeds[3].slot, '1 (12/2 AM)');
    assert.equal(feeds[3].timeSource, 'inferred');
    assert.equal(feeds[3].startTime.getHours(), 0);
    assert.equal(feeds[3].startTime.getMinutes(), 10);

    // 5. 6:45 AM Dec 13 (< 7:00 AM cutoff) -> Dec 12 cycle (2 (4/5 AM))
    assert.equal(feeds[4].dateKey, '2026-12-12');
    assert.equal(feeds[4].slot, '2 (4/5 AM)');
    assert.equal(feeds[4].timeSource, 'clock');

    // 6. 7:15 AM Dec 13 (>= 7:00 AM cutoff) -> starts Dec 13 cycle (3 (8 AM))
    assert.equal(feeds[5].dateKey, '2026-12-13');
    assert.equal(feeds[5].slot, '3 (8 AM)');
    assert.equal(feeds[5].timeSource, 'clock');

    // 7. Explicit clock time "11:20 AM" -> Dec 13 cycle (4 (11 AM))
    assert.equal(feeds[6].dateKey, '2026-12-13');
    assert.equal(feeds[6].slot, '4 (11 AM)');
    assert.equal(feeds[6].timeSource, 'clock');

    // Expanded table renders inferred start time with ~ prefix
    app.state.feeds = feeds;
    app.state.daily = daily;
    app.state.expandedDays.add('2026-12-12');
    app.renderTable();
    const tableHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tableHtml.includes('~1:30'), `Expected inferred ~1:30 time in expanded table, got: ${tableHtml}`);
    assert.ok(tableHtml.includes('~11:30'), `Expected inferred ~11:30 time in expanded table`);
  });

  it('parses Milk Fortification strictly without hardcoded baseline defaults', () => {
    const { app } = createAppSandbox();

    const blank = app.parseFortification('');
    assert.equal(blank.isRecorded, false);
    assert.equal(blank.kcalPerOz, null);
    assert.equal(blank.label, 'Unrecorded');

    for (const raw of ['None', 'Unfortified', '0', '20', '20 kcal']) {
      const f = app.parseFortification(raw);
      assert.equal(f.isRecorded, true);
      assert.equal(f.isUnfortified, true);
      assert.equal(f.kcalPerOz, 20);
    }

    for (const raw of ['24', '24. Cal', '24 kcal', '24 kcal/oz']) {
      const f = app.parseFortification(raw);
      assert.equal(f.isRecorded, true);
      assert.equal(f.isUnfortified, false);
      assert.equal(f.kcalPerOz, 24);
      assert.equal(f.label, '24 kcal/oz');
    }

    const custom = app.parseFortification('Fortified');
    assert.equal(custom.isRecorded, true);
    assert.equal(custom.kcalPerOz, null);
  });
});

describe('Chronological carry-forward vs. event columns', () => {
  it('starts empty with zero hardcoded defaults before the first recorded change value', () => {
    const { app } = createAppSandbox();
    const csv = makeCSV([
      ['12/5/2026 0:15:00', 100, 20, '1 (12 AM)', '12/5/2026', 5, '', '', '', '', '', ''],
    ]);
    const { feeds } = app.processCSV(csv);
    assert.equal(feeds.length, 1);
    assert.equal(feeds[0].bottleType, '');
    assert.equal(feeds[0].nipple, '');
    assert.equal(feeds[0].leftoverAction, '');
    assert.equal(feeds[0].fortification, '');
    assert.equal(feeds[0].fortInfo.isRecorded, false);
    assert.equal(feeds[0].digestedKcal, null);
  });

  it('propagates change columns chronologically so backfilled rows inherit prior state and never overwrite later days', () => {
    const { app } = createAppSandbox();
    const csv = makeCSV([
      // Day 1 slot 1: sets baseline Wide / P / Tubed / 24. Cal
      ['12/10/2026 0:15:00', 108, 30, '1 (12 AM)', '12/10/2026', 0, '', 'Wide', 'P', '', 'Tubed', '24. Cal'],
      // Day 1 slot 6: switches to Nipple T
      ['12/10/2026 17:15:00', 108, 20, '6 (5 PM)', '12/10/2026', 0, '', '', 'T', '', '', ''],
      // Day 2 slot 1: switches to Discarded / None and 95 mL bottle
      ['12/11/2026 2:15:00', 95, 10, '1 (2 AM)', '12/11/2026', 0, 'Reflux Meds', '', '', 'Morning note', 'Discarded', 'None'],
      // Day 2 slot 2: blank bottle amount carries 95; blank notFinished/emesis/additions/note stay 0/empty
      ['12/11/2026 5:15:00', '', '', '2 (5 AM)', '12/11/2026', '', '', '', '', '', '', ''],
      // Backfilled Day 1 slot 7 entered late on Day 2: MUST inherit Day 1 slot 6 (Wide/T/Tubed/24), NOT Day 2 (Discarded/None)!
      ['12/11/2026 23:00:00', 108, 12, '7 (8 PM)', '12/10/2026', '', 'Veg Oil', '', '', '', '', ''],
    ]);

    const { feeds } = app.processCSV(csv);
    assert.equal(feeds.length, 5);

    // Chronological order check: Day 1 slot 7 is index 2
    const backfill = feeds[2];
    assert.equal(backfill.dateKey, '2026-12-10');
    assert.equal(backfill.slot, '7 (8 PM)');
    assert.equal(backfill.bottleType, 'Wide');
    assert.equal(backfill.nipple, 'T');
    assert.equal(backfill.leftoverAction, 'Tubed');
    assert.equal(backfill.fortInfo.kcalPerOz, 24);
    assert.equal(backfill.amountTubed, 12);
    assert.equal(backfill.amountDiscarded, 0);

    // Day 2 slot 2 (index 4): carries bottle=95, Discarded, None; does NOT carry notFinished/additions/note
    const day2Slot2 = feeds[4];
    assert.equal(day2Slot2.amountBottle, 95);
    assert.equal(day2Slot2.amountNotFinished, 0);
    assert.equal(day2Slot2.emesis, 0);
    assert.equal(day2Slot2.additions, '');
    assert.equal(day2Slot2.note, '');
    assert.equal(day2Slot2.isDiscarded, true);
    assert.equal(day2Slot2.fortInfo.isUnfortified, true);
  });
});

describe('Clinical & metric formulas', () => {
  it('computes Amount Digested = Bottle - Discarded - Emesis (never double-counting discarded or subtracting tubed)', () => {
    const { app } = createAppSandbox();
    const csv = makeCSV([
      // Tubed leftovers + emesis: 95 - 0 - 13 = 82 mL digested
      ['12/12/2026 8:30:00', 95, 17, '3 (8 AM)', '12/12/2026', 13, '', 'Wide', 'T', '', 'Tubed', '24. Cal'],
      // Discarded leftovers + 0 emesis: 95 - 8 - 0 = 87 mL digested (NOT 79!)
      ['12/12/2026 11:30:00', 95, 8, '4 (11 AM)', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      // Extreme emesis clamping: emesis > entered clamps digested to 0
      ['12/12/2026 14:30:00', 95, 15, '5 (2 PM)', '12/12/2026', 90, '', '', '', '', 'Discarded', 'None'],
    ]);

    const { feeds, daily } = app.processCSV(csv);

    // Feed 1 (Tubed)
    assert.equal(feeds[0].amountPO, 78);
    assert.equal(feeds[0].amountTubed, 17);
    assert.equal(feeds[0].amountDiscarded, 0);
    assert.equal(feeds[0].amountDigested, 82);
    assert.ok(Math.abs(feeds[0].digestedPO + feeds[0].digestedTubed - 82) < 1e-9);

    // Feed 2 (Discarded)
    assert.equal(feeds[1].amountPO, 87);
    assert.equal(feeds[1].amountTubed, 0);
    assert.equal(feeds[1].amountDiscarded, 8);
    assert.equal(feeds[1].amountDigested, 87);
    assert.equal(feeds[1].pctHeldDown, 1); // 0 emesis of 87 mL entered stomach
    assert.ok(Math.abs(feeds[1].pctTargetDigested - 87 / 95) < 1e-9);
    assert.ok(Math.abs(feeds[1].digestedKcal - 87 * (20 / 29.5735)) < 1e-6);

    // Feed 3 (Clamped)
    assert.equal(feeds[2].amountEntered, 80);
    assert.equal(feeds[2].amountDigested, 0);
    assert.equal(feeds[2].digestedPO, 0);
    assert.equal(feeds[2].digestedTubed, 0);

    // Daily aggregation
    const d = daily[0];
    assert.equal(d.totalFed, 285);
    assert.equal(d.totalTubed, 17);
    assert.equal(d.totalDiscarded, 23);
    assert.equal(d.totalDigested, 169);
    assert.ok(Math.abs(d.totalDigestedPO + d.totalDigestedTubed - 169) < 1e-9);
  });

  it('excludes Carry Over leftover milk from penalties and double-counting while keeping it a one-off event', () => {
    const { app, charts, getEl } = createAppSandbox();
    const csv = makeCSV([
      // Baseline feed sets Discarded / None / 95 mL
      ['12/13/2026 8:30:00', 95, 0, '8:00 AM', '12/13/2026', 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
      // Feed 2: 95 mL bottle, 40 mL Carry Over -> 55 mL PO, 55 mL effective offered, 100% PO, 0 discarded
      ['12/13/2026 11:30:00', 95, 40, '11:00 AM', '12/13/2026', 0, '', '', '', '', 'Carry Over', ''],
      // Feed 3: offers the carried-over 40 mL bottle, leaves 10 mL (blank leftover MUST inherit Discarded, NOT Carry Over!)
      ['12/13/2026 12:30:00', 40, 10, '12:15 PM', '12/13/2026', 0, '', '', '', '', '', ''],
      // Feed 4: back to normal 95 mL bottle, all finished
      ['12/13/2026 15:30:00', 95, 0, '3:00 PM', '12/13/2026', 0, '', '', '', '', '', ''],
    ]);

    const { feeds, daily } = app.processCSV(csv);
    assert.equal(feeds.length, 4);

    // Feed 2 (Carry Over)
    assert.equal(feeds[1].isCarryOver, true);
    assert.equal(feeds[1].isDiscarded, false);
    assert.equal(feeds[1].amountCarriedOver, 40);
    assert.equal(feeds[1].amountDiscarded, 0);
    assert.equal(feeds[1].amountTubed, 0);
    assert.equal(feeds[1].amountEffectiveBottle, 55);
    assert.equal(feeds[1].amountPO, 55);
    assert.equal(feeds[1].pctPO, 1); // Not penalized for carried-over milk!
    assert.equal(feeds[1].amountDigested, 55);

    // Feed 3 (Follow-up on carried-over 40 mL bottle) inherits Discarded (NOT Carry Over)
    assert.equal(feeds[2].isCarryOver, false);
    assert.equal(feeds[2].isDiscarded, true);
    assert.equal(feeds[2].leftoverAction, 'Discarded');
    assert.equal(feeds[2].amountEffectiveBottle, 40);
    assert.equal(feeds[2].amountPO, 30);
    assert.equal(feeds[2].amountDiscarded, 10);
    assert.equal(feeds[2].amountDigested, 30);

    // Daily total: 95 + 55 + 40 + 95 = 285 mL net offered (ZERO double-counting of the 40 mL!)
    assert.equal(daily.length, 1);
    const d = daily[0];
    assert.equal(d.totalFed, 285);
    assert.equal(d.totalCarriedOver, 40);
    assert.equal(d.totalPO, 275);
    assert.equal(d.totalDiscarded, 10);
    assert.equal(d.totalDigested, 275);
    assert.ok(Math.abs(d.pctPO - 275 / 285) < 1e-9);

    // Daily Intake chart renders exact net digested mL (default) and exact digested kcal (kcal toggle), and expanded row tags Carry Over
    app.state.feeds = feeds;
    app.state.daily = daily;
    app.state.expandedDays.add('2026-12-13');
    app.renderAll();
    const mlBarDatasets = charts['chart-digested'].data.datasets.filter((ds) => ds.type === 'bar');
    const mlSum = mlBarDatasets.reduce((acc, ds) => acc + ds.data[0], 0);
    assert.equal(mlSum, 275);
    app.state.intakeUnit = 'kcal';
    app.renderDigestedChart(daily, app.getPalette());
    const kcalBarDatasets = charts['chart-digested'].data.datasets.filter((ds) => ds.type === 'bar');
    const kcalSum = kcalBarDatasets.reduce((acc, ds) => acc + ds.data[0], 0);
    assert.equal(kcalSum, Math.round(d.totalDigestedKcal));
    assert.ok(getEl('summary-tbody').innerHTML.includes('40 mL carried over'));
  });

  it('computes weighted linear regression and excludes partial latest day from rolling full-day volume averages', () => {
    const { app } = createAppSandbox();
    const csv = makeCSV([
      // Day 1 (full: 200 mL offered, 50% PO, 0 emesis -> 200 digested)
      ['12/10/2026 8:00:00', 100, 50, '3 (8 AM)', '12/10/2026', 0, '', '', '', '', 'Tubed', '24'],
      ['12/10/2026 11:00:00', 100, 50, '4 (11 AM)', '12/10/2026', 0, '', '', '', '', 'Tubed', '24'],
      // Day 2 (full: 200 mL offered, 70% PO, 20 emesis -> 180 digested)
      ['12/11/2026 8:00:00', 100, 30, '3 (8 AM)', '12/11/2026', 20, '', '', '', '', 'Tubed', '24'],
      ['12/11/2026 11:00:00', 100, 30, '4 (11 AM)', '12/11/2026', 0, '', '', '', '', 'Tubed', '24'],
      // Day 3 (partial: 100 mL offered -> weight = 0.5, 90% PO, 0 emesis -> 100 digested)
      ['12/12/2026 8:00:00', 100, 10, '3 (8 AM)', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
    ]);

    const { daily, regression } = app.processCSV(csv);
    assert.equal(daily[0].weight, 1);
    assert.equal(daily[1].weight, 1);
    assert.equal(daily[2].weight, 0.5);

    // Slope is +20%/day -> hits 100% at serial(12/12) + 0.5 -> floor is 12/12 (0 days remaining)
    assert.ok(Math.abs(regression.slope - 0.2) < 1e-9);
    assert.equal(regression.projectedDate.shortLabel, '12/12');
    assert.equal(regression.daysRemaining, 0);

    // Rolling volume average excludes partial Day 3 (avg of 200 and 180 = 190 mL/day)
    const roll3 = app.computeRollingStats(daily, 3);
    assert.equal(roll3.isFullDaysOnly, true);
    assert.equal(roll3.volCount, 2);
    assert.equal(roll3.avgDigestedMl, 190);
    assert.equal(roll3.avgEmesisMl, 10);
  });

  it('flags missing full days and accidental ≤5 min double-submits quietly without cue-based feed-count false alarms', () => {
    const { app, getEl } = createAppSandbox();
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const cycleNow = app.getCurrentCycleWindow(new Date());
    const makeCycleDay = (offsetDays) => {
      const dt = new Date(
        cycleNow.cycleDateInfo.year,
        cycleNow.cycleDateInfo.month - 1,
        cycleNow.cycleDateInfo.day + offsetDays
      );
      return {
        str: `${dt.getMonth() + 1}/${dt.getDate()}/${dt.getFullYear()}`,
        label: `${MONTHS[dt.getMonth()]} ${dt.getDate()}`,
      };
    };
    const d1 = makeCycleDay(-3);
    const dMissing = makeCycleDay(-2);
    const dDup = makeCycleDay(-1);
    const dToday = makeCycleDay(0);

    // Clean cue-based 6-feed days + materially different batch-logged feeds (1-2 min apart) should produce ZERO warnings
    const cleanRows = [
      [`${d1.str} 8:15:00`, 95, 0, '', '', 0, '', '', '', '', '', ''],
      [`${d1.str} 8:16:00`, 95, 20, '', '', 0, '', '', '', '', 'Carry Over', ''], // different leftover + action
      [`${d1.str} 8:17:00`, 60, 0, '', '', 0, '', '', '', '', '', ''], // different bottle amount
      [`${d1.str} 8:18:00`, 60, 0, '', '', 10, '', '', '', '', '', ''], // different emesis
      [`${d1.str} 8:19:00`, 60, 0, '', '', 10, 'Reflux Meds', '', '', '', '', ''], // different additions
      [`${d1.str} 8:20:00`, 60, 0, '', '', 10, 'Reflux Meds', '', '', 'Sleepy feed', '', ''], // different note
      [`${d1.str} 14:15:00`, 95, 0, '1:15 PM', '', 0, '', '', '', '', '', ''],
      [`${d1.str} 14:17:00`, 95, 0, '2:15 PM', '', 0, '', '', '', '', '', ''], // same 3-hr slot, distinct explicit clock time
    ];
    const cleanParsed = app.processCSV(makeCSV(cleanRows));
    assert.equal(app.computeMissingDataWarnings(cleanParsed.daily).length, 0);
    app.state.daily = cleanParsed.daily;
    app.renderWarnings();
    assert.equal(getEl('warnings-section').classList.contains('hidden'), true);

    // Missing full day (dMissing) + truly identical accidental double-submit 2 min apart (dDup) -> both flagged and inspectable
    const editUrl1 = 'https://docs.google.com/forms/d/e/test/viewform?edit2=dup-1';
    const editUrl2 = 'https://docs.google.com/forms/d/e/test/viewform?edit2=dup-2';
    const headerWithEdit = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
      'Edit URL',
    ];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const issueCsv = [
      headerWithEdit,
      ...cleanRows.map((r) => [...r, '']),
      [`${dDup.str} 8:15:00`, 95, 0, '', '', 0, 'Reflux Meds', '', '', '', '', '', editUrl1],
      [`${dDup.str} 8:17:00`, 95, 0, '', '', 0, 'Reflux Meds', '', '', '', '', '', editUrl2],
      [`${dDup.str} 11:15:00`, 95, 0, '', '', 0, '', '', '', '', '', '', ''],
      [`${dToday.str} 8:30:00`, 95, 0, '', '', 0, '', '', '', '', '', '', ''],
    ]
      .map((r) => r.map(esc).join(','))
      .join('\n');

    const issueParsed = app.processCSV(issueCsv);
    const warnings = app.computeMissingDataWarnings(issueParsed.daily);

    const missingWarn = warnings.find((w) => w.type === 'missing-day' && w.dateLabel === dMissing.label);
    const dupWarn = warnings.find((w) => w.type === 'possible-duplicate' && w.dateLabel === dDup.label);
    assert.ok(missingWarn, 'Expected missing-day warning for completely unlogged day');
    assert.ok(dupWarn, 'Expected possible-duplicate warning for identical entries 2 min apart');
    assert.equal(dupWarn.feeds.length, 2, 'Expected both duplicate feed entries attached for inspection');
    assert.ok(
      !warnings.some((w) => w.type === 'low-feed-count'),
      'Should never emit noisy cue-based low-feed-count warnings'
    );

    app.initControls();
    app.state.feeds = issueParsed.feeds;
    app.state.daily = issueParsed.daily;
    app.renderWarnings();
    assert.equal(getEl('warnings-section').classList.contains('hidden'), false);
    const listHtml = getEl('warnings-list').innerHTML;
    assert.ok(listHtml.includes('95/95 mL'), 'Warning should show flagged feed volume inline');
    assert.ok(listHtml.includes('Reflux Meds'), 'Warning should render addition chips (c.kind === addition)');
    assert.ok(listHtml.includes(editUrl1) && listHtml.includes(editUrl2), 'Warning should render 1-tap Edit links for each flagged entry');
    assert.ok(listHtml.includes(`data-warning-view-day="${dupWarn.dateKey}"`), 'Warning should include View day action');
    assert.ok(listHtml.includes(`data-warning-dismiss="${dupWarn.id}"`), 'Warning should include Dismiss action');

    // Global oz toggle updates inline warning volumes cleanly
    app.state.volUnit = 'oz';
    app.renderWarnings();
    assert.ok(getEl('warnings-list').innerHTML.includes('3.2 oz'), 'Warning log rows should respect oz mode');
    app.state.volUnit = 'ml';
    app.renderWarnings();

    // Clicking View day expands that day in Daily Feeding Summary
    getEl('warnings-list').dispatch('click', {
      target: {
        closest: (sel) =>
          sel === '[data-warning-view-day]'
            ? { dataset: { warningViewDay: dupWarn.dateKey } }
            : null,
      },
    });
    assert.ok(app.state.expandedDays.has(dupWarn.dateKey), 'View day should expand the flagged day in the summary table');

    // Dismissing the first warning hides it and surfaces inline "Show 1 dismissed" button
    getEl('warnings-list').dispatch('click', {
      target: {
        closest: (sel) =>
          sel === '[data-warning-dismiss]'
            ? { dataset: { warningDismiss: dupWarn.id } }
            : null,
      },
    });
    assert.equal(getEl('warnings-section').classList.contains('hidden'), false);
    assert.ok(!getEl('warnings-list').innerHTML.includes(dupWarn.id), 'Dismissed warning should disappear immediately');
    assert.equal(getEl('warnings-restore-inline').classList.contains('hidden'), false);
    assert.ok(getEl('warnings-restore-inline').textContent.includes('Show 1 dismissed'));

    // Dismissing the remaining warning hides #warnings-section completely and reveals quiet footer restore button
    getEl('warnings-list').dispatch('click', {
      target: {
        closest: (sel) =>
          sel === '[data-warning-dismiss]'
            ? { dataset: { warningDismiss: missingWarn.id } }
            : null,
      },
    });
    assert.equal(getEl('warnings-section').classList.contains('hidden'), true);
    assert.equal(getEl('restore-warnings-btn').classList.contains('hidden'), false);
    assert.ok(getEl('restore-warnings-btn').textContent.includes('2 dismissed checks'));

    // Clicking Restore brings both warnings back and hides the footer restore button
    getEl('restore-warnings-btn').dispatch('click');
    assert.equal(getEl('warnings-section').classList.contains('hidden'), false);
    assert.equal(getEl('restore-warnings-btn').classList.contains('hidden'), true);
    assert.ok(getEl('warnings-list').innerHTML.includes(dupWarn.id));
  });
});

describe('Charts, table & theme rendering invariants', () => {
  function sampleCSV() {
    return makeCSV([
      ['12/10/2026 8:15:00', 100, 40, '3 (8 AM)', '12/10/2026', 10, 'Veg Oil', 'Wide', 'P', '', 'Tubed', '24. Cal'],
      ['12/10/2026 11:15:00', 100, 30, '4 (11 AM)', '12/10/2026', 0, '', '', '', '', '', ''],
      ['12/11/2026 8:15:00', 95, 20, '3 (8 AM)', '12/11/2026', 15, '', '', 'T', 'Longer clinical note here.', '', ''],
      ['12/11/2026 11:15:00', 95, 10, '4 (11 AM)', '12/11/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/12/2026 8:15:00', 95, 8, '3 (8 AM)', '12/12/2026', 5, 'Reflux Meds', '', '', '', 'Discarded', 'None'],
    ]);
  }

  it('renders core charts immediately and lazily renders archival charts cleanly across light/dark themes and date ranges', () => {
    const { app, charts, getEl, setTheme } = createAppSandbox({ dark: false });
    app.initControls();
    const parsed = app.processCSV(sampleCSV());
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;

    const coreCharts = ['chart-digested', 'chart-emesis-held'];
    const archiveCharts = ['chart-po-ranges', 'chart-fortification', 'chart-emesis-by-slot'];

    // Collapsed by default: core charts render, archival canvases wait until drawer opens
    app.renderAll();
    for (const id of coreCharts) {
      assert.ok(charts[id], `Expected core chart ${id} to render while archive is closed`);
    }
    for (const id of archiveCharts) {
      assert.equal(charts[id], undefined, `Expected archival chart ${id} to defer until drawer opens`);
    }

    // Opening #archive-drawer triggers lazy render of all archival charts + dials + breakdown
    const drawer = getEl('archive-drawer');
    drawer.open = true;
    drawer.dispatch('toggle');
    for (const id of archiveCharts) {
      assert.ok(charts[id], `Expected archival chart ${id} to render when drawer opens`);
    }

    // Switching light/dark themes and date ranges re-renders every core + open archival chart cleanly
    for (const theme of ['light', 'dark']) {
      setTheme(theme);
      for (const range of ['7', '14', 'all']) {
        app.state.range = range;
        app.renderAll();
        for (const id of [...coreCharts, ...archiveCharts]) {
          assert.ok(charts[id], `Expected chart ${id} to render in ${theme}/${range}`);
        }
      }
    }
  });

  it('renders Daily Intake vs. Goal in mL (default), oz, and kcal modes with shaded pediatric target band showing both volume and calories', () => {
    const { app, charts, getEl } = createAppSandbox();
    const parsed = app.processCSV(sampleCSV());
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    app.renderAll();

    // Default unit: volume (mL) with shaded AAP mL goal band (that also displays kcal range) and exact mL totals
    let ch = charts['chart-digested'];
    assert.deepEqual(Object.keys(ch.options.scales), ['x', 'y']);
    const mlBand = ch.options.plugins.targetRangeBand;
    assert.equal(mlBand.enabled, true);
    assert.ok(mlBand.min > 600 && mlBand.max > mlBand.min);
    assert.ok(mlBand.label.includes('mL') && mlBand.label.includes('kcal'), `Expected mL + kcal in band label, got: ${mlBand.label}`);
    assert.deepEqual(
      Array.from(ch.data.datasets, (d) => d.label),
      ['Digested (PO)', 'Digested (Tubed)', 'Emesis']
    );
    parsed.daily.forEach((day, i) => {
      const digestedSum = ch.data.datasets[0].data[i] + ch.data.datasets[1].data[i];
      assert.equal(digestedSum, Math.round(day.totalDigested), `Digested mL mismatch on ${day.dateKey}`);
      assert.equal(ch.data.datasets[2].data[i], Math.round(day.emesis), `Emesis mL mismatch on ${day.dateKey}`);
    });

    // Switch global unit to oz: shaded band switches to oz (30 mL/oz) while preserving kcal range, and #intake-vol-btn shows "oz"
    app.state.volUnit = 'oz';
    app.renderDigestedChart(parsed.daily, app.getPalette());
    ch = charts['chart-digested'];
    assert.equal(getEl('intake-vol-btn').textContent, 'oz');
    const ozBand = ch.options.plugins.targetRangeBand;
    assert.ok(ozBand.min > 20 && ozBand.max < 30);
    assert.ok(ozBand.label.includes('oz') && ozBand.label.includes('kcal'), `Expected oz + kcal in band label, got: ${ozBand.label}`);
    app.state.volUnit = 'ml';

    // Switch chart toggle to kcal mode: shaded AAP kcal goal band (also noting volume range)
    app.state.intakeUnit = 'kcal';
    app.renderDigestedChart(parsed.daily, app.getPalette());
    ch = charts['chart-digested'];
    const kcalBand = ch.options.plugins.targetRangeBand;
    assert.equal(kcalBand.enabled, true);
    assert.ok(kcalBand.min > 400 && kcalBand.max > kcalBand.min);
    assert.ok(kcalBand.label.includes('kcal') && kcalBand.label.includes('mL'));

    // Tube-free days omit the Digested (Tubed) dataset cleanly
    app.state.intakeUnit = 'vol';
    const tubeFreeOnly = parsed.daily.filter((d) => d.totalDigestedTubed === 0);
    app.renderDigestedChart(tubeFreeOnly, app.getPalette());
    ch = charts['chart-digested'];
    assert.deepEqual(
      Array.from(ch.data.datasets, (d) => d.label),
      ['Digested', 'Emesis']
    );
  });

  it('normalizes Fortification Impact by day-share across different bottle sizes (7x108 mL vs 8x95 mL) with interactive Between-Feed Emesis sliders', () => {
    const { app, charts, getEl } = createAppSandbox();
    const rows = [];
    // Day 1 (Dec 10 7 AM cycle): 7 feeds x 108 mL = 756 mL (24 kcal/oz), 10% emesis on every feed
    const day1Feeds = [
      { d: '12/10/2026', h: 8, slot: '3 (8 AM)' },
      { d: '12/10/2026', h: 11, slot: '4 (11 AM)' },
      { d: '12/10/2026', h: 14, slot: '5 (2 PM)' },
      { d: '12/10/2026', h: 17, slot: '6 (5 PM)' },
      { d: '12/10/2026', h: 20, slot: '7 (8 PM)' },
      { d: '12/11/2026', h: 1, slot: '1 (12 AM)' },
      { d: '12/11/2026', h: 4, slot: '2 (4 AM)' },
    ];
    day1Feeds.forEach(({ d, h, slot }) => {
      rows.push([`${d} ${h}:15:00`, 108, 20, slot, d, 10.8, '', 'Wide', 'T', '', 'Tubed', '24. Cal']);
    });
    // Day 2 (Dec 11 7 AM cycle): 8 feeds x 95 mL = 760 mL (20 kcal/oz), 10% emesis on every feed
    const day2Feeds = [
      { d: '12/11/2026', h: 8, slot: '3 (8 AM)' },
      { d: '12/11/2026', h: 11, slot: '4 (11 AM)' },
      { d: '12/11/2026', h: 14, slot: '5 (2 PM)' },
      { d: '12/11/2026', h: 17, slot: '6 (5 PM)' },
      { d: '12/11/2026', h: 20, slot: '7 (8 PM)' },
      { d: '12/11/2026', h: 23, slot: '8 (11 PM)' },
      { d: '12/12/2026', h: 2, slot: '1 (2 AM)' },
      { d: '12/12/2026', h: 5, slot: '2 (5 AM)' },
    ];
    day2Feeds.forEach(({ d, h, slot }) => {
      rows.push([`${d} ${h}:15:00`, 95, 10, slot, d, 9.5, '', '', '', '', 'Tubed', 'None']);
    });

    const parsed = app.processCSV(makeCSV(rows));
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;

    // Default between-feed emesis: 7 mL/day unfortified, 40 mL/day fortified
    assert.deepEqual({ ...app.state.extraEmesis }, { unfort: 7, fort: 40 });

    // 1. Logged-only baseline (0 / 0): equal 10% emesis -> equal 90% digested regardless of 108 mL vs 95 mL bottles
    const loggedGroups = app.computeFortificationGroups(parsed.feeds, parsed.daily, { unfort: 0, fort: 0 });
    const unfortLogged = loggedGroups.find((g) => g.isUnfortified);
    const fort24Logged = loggedGroups.find((g) => g.kcalPerOz === 24);
    assert.ok(Math.abs(unfortLogged.dayEquivalents - 1.0) < 1e-9);
    assert.ok(Math.abs(fort24Logged.dayEquivalents - 1.0) < 1e-9);
    assert.equal(unfortLogged.refDailyMl, 760);
    assert.equal(fort24Logged.refDailyMl, 760);
    assert.ok(Math.abs(unfortLogged.pctDigested - 0.9) < 1e-9);
    assert.ok(Math.abs(fort24Logged.pctDigested - 0.9) < 1e-9);
    // Offered kcal ratio is strictly 24/20 = 1.20 (zero bottle-size bias)
    assert.ok(Math.abs(fort24Logged.normDailyOfferedKcal / unfortLogged.normDailyOfferedKcal - 1.2) < 1e-9);

    // 2. With defaults (7 / 40 mL/day): reduces digested volume by exact extra between-feed emesis
    const groups = app.computeFortificationGroups(parsed.feeds, parsed.daily, app.state.extraEmesis);
    const unfort = groups.find((g) => g.isUnfortified);
    const fort24 = groups.find((g) => g.kcalPerOz === 24);
    assert.equal(unfort.extraEmesisMl, 7);
    assert.equal(fort24.extraEmesisMl, 40);
    assert.ok(Math.abs(unfort.normDailyDigestedMl - (760 * 0.9 - 7)) < 1e-9);
    assert.ok(Math.abs(fort24.normDailyDigestedMl - (760 * 0.9 - 40)) < 1e-9);
    assert.ok(Math.abs(fort24.normDailyEmesisMl - (760 * 0.1 + 40)) < 1e-9);

    // 3. kcal/day mode: single Y-axis, 4 stacked datasets sum strictly to rounded normDailyOfferedKcal
    app.state.fortUnit = 'kcal';
    app.renderFortificationAnalysis(app.state.feeds, app.getPalette(), app.state.daily);
    let ch = charts['chart-fortification'];
    assert.deepEqual(Object.keys(ch.options.scales), ['x', 'y']);
    assert.deepEqual(
      Array.from(ch.data.datasets, (d) => d.label),
      ['Digested', 'Emesis (In-Feed)', 'Emesis (Between-Feed)', 'Discarded']
    );
    groups.forEach((g, i) => {
      const sum = ch.data.datasets.reduce((acc, ds) => acc + ds.data[i], 0);
      assert.equal(sum, Math.round(g.normDailyOfferedKcal));
      assert.ok(ch.data.datasets[2].data[i] > 0);
    });
    assert.ok(getEl('fortification-summary').innerHTML.includes('fort-verdict'));
    assert.ok(getEl('fortification-summary').innerHTML.includes('incl. +7 / +40 mL/d between-feed'));

    // 4. % Offered mode: single Y-axis, every bar sums strictly to 100.0%
    app.state.fortUnit = 'pct';
    app.renderFortificationAnalysis(app.state.feeds, app.getPalette(), app.state.daily);
    ch = charts['chart-fortification'];
    assert.deepEqual(Object.keys(ch.options.scales), ['x', 'y']);
    groups.forEach((_, i) => {
      const sum = ch.data.datasets.reduce((acc, ds) => acc + ds.data[i], 0);
      assert.ok(Math.abs(sum - 100) < 1e-6, `Expected 100% stack, got ${sum}`);
    });

    // 5. Interactive controls sync sliders, free entry, Logged only, Reset, and Trial Dials callout
    app.initControls();
    assert.equal(getEl('extra-emesis-unfort-num').value, '7');
    assert.equal(getEl('extra-emesis-fort-num').value, '40');

    // Type custom number > slider max (150 mL/day) into Fortified free-entry box
    getEl('extra-emesis-fort-num').value = '150';
    getEl('extra-emesis-fort-num').dispatch('input');
    assert.equal(app.state.extraEmesis.fort, 150);
    assert.equal(getEl('extra-emesis-fort-range').value, '120');
    assert.ok(getEl('dials-context').innerHTML.includes('~150 mL/day'));

    // Click "Logged only" -> zeroes both and collapses Between-Feed segment to 0
    getEl('extra-emesis-zero').dispatch('click');
    assert.deepEqual({ ...app.state.extraEmesis }, { unfort: 0, fort: 0 });
    assert.equal(getEl('extra-emesis-unfort-num').value, '0');
    assert.equal(getEl('extra-emesis-fort-num').value, '0');
    assert.deepEqual(Array.from(charts['chart-fortification'].data.datasets[2].data), [0, 0]);
    assert.ok(getEl('fortification-summary').innerHTML.includes('logged in-feed only'));

    // Click "Reset" -> restores 7 / 40 defaults
    getEl('extra-emesis-reset').dispatch('click');
    assert.deepEqual({ ...app.state.extraEmesis }, { unfort: 7, fort: 40 });
    assert.equal(getEl('extra-emesis-unfort-range').value, '7');
    assert.equal(getEl('extra-emesis-fort-range').value, '40');
  });

  it('expands Daily Summary rows with discarded, fortification, and note markup', () => {
    const { app, getEl } = createAppSandbox();
    const parsed = app.processCSV(sampleCSV());
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    app.state.expandedDays.add('2026-12-11');
    app.renderTable();

    const html = getEl('summary-tbody').innerHTML;
    assert.ok(html.includes('day-detail-row'));
    assert.ok(html.includes('10 mL disc.'));
    assert.ok(html.includes('Unfortified (20 kcal)'));
    assert.ok(html.includes('Longer clinical note here.'));
  });

  it('initializes controls cleanly and degrades gracefully if optional badges/subtitles are absent from cached HTML', () => {
    const { app, charts, getEl } = createAppSandbox({
      omitIds: ['tag-nipple', 'fort-sub', 'breakdown-footnote'],
    });
    app.initControls();
    const parsed = app.processCSV(sampleCSV());
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    app.renderAll();
    assert.ok(charts['chart-digested']);
    const drawer = getEl('archive-drawer');
    drawer.open = true;
    drawer.dispatch('toggle');
    assert.ok(charts['chart-fortification']);
  });

  it('computes and renders the 4 Trial Decision Dials across Current Trial and All Unfort. scopes', () => {
    const { app, getEl } = createAppSandbox();
    const rows = [];
    // Day 1 (Dec 10 full 760 mL unfortified tubed 7 AM cycle): mixed PO (~78%), night ~75%, emesis ~6%
    const day1Feeds = [
      { d: '12/10/2026', h: 8, slot: '3 (8 AM)', notFin: 18, em: 0 },
      { d: '12/10/2026', h: 11, slot: '4 (11 AM)', notFin: 18, em: 0 },
      { d: '12/10/2026', h: 14, slot: '5 (2 PM)', notFin: 18, em: 0 },
      { d: '12/10/2026', h: 17, slot: '6 (5 PM)', notFin: 18, em: 0 },
      { d: '12/10/2026', h: 20, slot: '7 (8 PM)', notFin: 18, em: 0 },
      { d: '12/10/2026', h: 23, slot: '8 (11 PM)', notFin: 18, em: 26 },
      { d: '12/11/2026', h: 2, slot: '1 (2 AM)', notFin: 24, em: 20 },
      { d: '12/11/2026', h: 5, slot: '2 (5 AM)', notFin: 24, em: 0 },
    ];
    day1Feeds.forEach(({ d, h, slot, notFin, em }) => {
      rows.push([`${d} ${h}:15:00`, 95, notFin, slot, d, em, '', 'Wide', 'T', '', 'Tubed', 'None']);
    });
    // Pre-trial fortified overnight feeds (Dec 11 7 AM cycle: 2 AM & 5 AM Dec 12)
    rows.push(['12/12/2026 2:15:00', 95, 20, '1 (2 AM)', '12/12/2026', 13, '', '', '', '', 'Tubed', '24. Cal']);
    rows.push(['12/12/2026 5:15:00', 95, 40, '2 (5 AM)', '12/12/2026', 5, '', '', '', '', 'Tubed', '24. Cal']);
    // Dec 12 daytime: 3 tube-free unfortified feeds (Current Trial streak: 0 night feeds, 97.2% PO, 0% emesis)
    rows.push(['12/12/2026 8:15:00', 95, 0, '3 (8 AM)', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None']);
    rows.push(['12/12/2026 11:15:00', 95, 8, '4 (11 AM)', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None']);
    rows.push(['12/12/2026 14:15:00', 95, 0, '5 (2 PM)', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None']);

    const parsed = app.processCSV(makeCSV(rows));
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;

    // Current Trial scope: strictly anchored to Dec 12 8 AM onward (excludes Dec 12 2 AM & 5 AM)
    const trialRes = app.computeTrialDials(parsed.feeds, parsed.daily, 'trial');
    assert.equal(trialRes.feeds.length, 3);
    assert.equal(trialRes.feeds[0].dateKey, '2026-12-12');
    assert.equal(trialRes.feeds[0].slot, '3 (8 AM)');
    assert.equal(trialRes.label, 'Trial since Dec 12 • 8 AM feed');
    const byId = Object.fromEntries(trialRes.dials.map((d) => [d.id, d]));
    assert.equal(byId.digested.status, 'win');
    assert.equal(byId['overall-po'].status, 'win');
    assert.equal(byId['overnight-po'].status, 'waiting');
    assert.equal(byId['emesis-rate'].status, 'win');

    // Adding an overnight feed on Dec 12 11 PM (even if temporarily Tubed) stays anchored to Dec 12 8 AM
    const withNight = app.processCSV(
      makeCSV([...rows, ['12/12/2026 23:15:00', 95, 10, '8 (11 PM)', '12/12/2026', 0, '', '', '', '', 'Tubed', 'None']])
    );
    const trialWithNight = app.computeTrialDials(withNight.feeds, withNight.daily, 'trial');
    assert.equal(trialWithNight.feeds.length, 4);
    assert.equal(trialWithNight.feeds[0].slot, '3 (8 AM)');
    const nightDial = trialWithNight.dials.find((d) => d.id === 'overnight-po');
    assert.equal(nightDial.status, 'win'); // 85 / 95 = 89.5% >= 80%

    // All Unfort. scope: all 11 unfortified feeds (includes Day 1 overnight feeds)
    const unfortRes = app.computeTrialDials(parsed.feeds, parsed.daily, 'unfort');
    assert.equal(unfortRes.feeds.length, 11);
    const uById = Object.fromEntries(unfortRes.dials.map((d) => [d.id, d]));
    assert.equal(uById.digested.status, 'win');
    assert.equal(uById['overall-po'].status, 'mixed');
    assert.equal(uById['overnight-po'].status, 'mixed');
    assert.equal(uById['emesis-rate'].status, 'win'); // 46 / 1045 = 4.4% < 5%

    // Renders 4 SVG dials cleanly + Dial 1 kcal/d pace + between-feed emesis context callout
    app.renderTrialDials();
    const html = getEl('trial-dials').innerHTML;
    assert.equal((html.match(/<svg class="dial-svg"/g) || []).length, 4);
    assert.ok(html.includes('Clear Win'));
    assert.ok(html.includes('Waiting'));
    assert.ok(html.includes('kcal/d'));
    assert.ok(getEl('dials-context').innerHTML.includes('~40 mL/day'));
    assert.ok(getEl('dials-context').innerHTML.includes('~7 mL/day'));
  });

  it('computes DOB- and weight-based intake guideline bands in grams with lbs/oz readout and updates live via ±10 g arrows', () => {
    const { app, charts, getEl } = createAppSandbox();
    const parsed = app.processCSV(sampleCSV());
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;

    // Default weight is 4624 g (10 lb 3.1 oz = 4.624 kg)
    assert.equal(app.state.weightGrams, 4624);
    const dec12Serial = Math.floor(Date.UTC(2026, 11, 12) / 86400000);
    const gNow = app.computeIntakeGuideline(app.state.weightGrams, dec12Serial);
    assert.equal(gNow.grams, 4624);
    assert.equal(gNow.lbs, 10);
    assert.equal(gNow.oz, 3.1);
    assert.equal(gNow.ageDays, 72);
    assert.equal(gNow.ageBand, '0–3 mo');
    assert.equal(gNow.kcalMin, 462);
    assert.equal(gNow.kcalMax, 555);
    assert.equal(gNow.mlMin, 647);
    assert.equal(gNow.mlMax, 740);

    // At 4.5 months (Feb 15, 2027), guideline automatically shifts to 3–6 mo bracket (90–110 kcal/kg/d)
    const feb15Serial = Math.floor(Date.UTC(2027, 1, 15) / 86400000);
    const gOlder = app.computeIntakeGuideline(5443, feb15Serial);
    assert.equal(gOlder.ageBand, '3–6 mo');
    assert.equal(gOlder.kcalPerKgMin, 90);
    assert.equal(gOlder.kcalPerKgMax, 110);

    // Renders targetRangeBand behind Fortification chart in kcal/day mode + grams input & lbs/oz below
    app.initControls();
    assert.equal(getEl('weight-grams').value, '4624');
    assert.equal(getEl('weight-equiv').textContent, '10 lb 3.1 oz');
    app.state.fortUnit = 'kcal';
    app.renderFortificationAnalysis(app.state.feeds, app.getPalette(), app.state.daily);
    let band = charts['chart-fortification'].options.plugins.targetRangeBand;
    assert.equal(band.enabled, true);
    assert.equal(band.min, 462);
    assert.equal(band.max, 555);
    assert.ok(getEl('fort-goal-summary').textContent.includes('462–555 kcal/day'));

    // Renders targetRangeBand in % Offered mode as share of refDailyMl
    app.state.fortUnit = 'pct';
    app.renderFortificationAnalysis(app.state.feeds, app.getPalette(), app.state.daily);
    band = charts['chart-fortification'].options.plugins.targetRangeBand;
    assert.equal(band.enabled, true);
    assert.ok(band.min > 0 && band.max > band.min);
    assert.ok(band.label.includes('647–740 mL/d'));

    // Up/down arrow buttons step cleanly by ±10 g and live-update lbs/oz readout, Hero weight pill, Daily Intake band & open Fortification band
    getEl('archive-drawer').open = true;
    app.state.fortUnit = 'kcal';
    app.state.weightGrams = 4985;
    getEl('weight-up-btn').dispatch('click');
    assert.equal(app.state.weightGrams, 4995);
    assert.equal(getEl('weight-grams').value, '4995');
    assert.equal(getEl('hero-weight-label').textContent, '4995 g · 11 lb 0.2 oz');
    assert.equal(getEl('weight-equiv').textContent, '11 lb 0.2 oz');
    assert.ok(charts['chart-digested'].options.plugins.targetRangeBand.min > 462);
    const updatedBand = charts['chart-fortification'].options.plugins.targetRangeBand;
    assert.ok(updatedBand.min > 462);

    getEl('weight-down-btn').dispatch('click');
    assert.equal(app.state.weightGrams, 4985);
    assert.equal(getEl('weight-grams').value, '4985');
    assert.equal(getEl('weight-equiv').textContent, '10 lb 15.8 oz');
  });

  it("computes and renders the time-based Hero Calorie Tracker across active 7 AM cycles, overnight, fresh morning reset, and completed days", () => {
    const { app, getEl } = createAppSandbox();
    const rows = [
      // Completed prior cycle (Dec 11 7 AM cycle)
      ['12/11/2026 8:15:00', 95, 0, '8:00 AM', '12/11/2026', 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
      ['12/11/2026 14:15:00', 95, 0, '2:00 PM', '12/11/2026', 0, '', '', '', '', '', ''],
      // Dec 12 7 AM cycle: 4 feeds = 372 mL digested (~252 kcal at 20 kcal/oz)
      ['12/12/2026 8:15:00', 95, 0, '8:00 AM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/12/2026 11:15:00', 95, 8, '11:00 AM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/12/2026 14:15:00', 95, 0, '2:00 PM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/12/2026 17:15:00', 95, 0, '5:00 PM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
    ];

    const parsed = app.processCSV(makeCSV(rows));
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;

    // 1. Mid-cycle at 7:00 PM Dec 12 (12h elapsed = 50% clock, 12/16 * 75% = 56.25% weighted pace -> expected ~260 kcal / ~364 mL)
    const midCycleNow = new Date(2026, 11, 12, 19, 0, 0);
    const paceMid = app.computeDailyCaloriePace(parsed.daily, app.state.weightGrams, midCycleNow);
    assert.equal(paceMid.hasKcal, true);
    assert.equal(paceMid.isActiveCycle, true);
    assert.equal(paceMid.isComplete, false);
    assert.equal(paceMid.actualMl, 372);
    assert.ok(Math.abs(paceMid.elapsedFraction - 0.5) < 1e-6);
    assert.ok(Math.abs(paceMid.paceFraction - 0.5625) < 1e-6);
    assert.equal(Math.round(paceMid.expectedByNowKcal), 260);
    assert.equal(Math.round(paceMid.expectedByNowMl), 364);
    assert.ok(paceMid.paceDeltaMl > 5, `Expected ahead of weighted 7 PM volume pace, got ${paceMid.paceDeltaMl}`);
    assert.equal(paceMid.volStatus, 'good');
    assert.equal(paceMid.volStatusLabel, 'On Track · Daily Goal');
    assert.equal(paceMid.status, 'good');
    assert.equal(paceMid.statusLabel, 'On Track · Caloric Range');
    assert.equal(Math.round(paceMid.remainingHours), 12);
    assert.ok(paceMid.kcalToMin > 200 && paceMid.mlNeededForMin > 300);

    // 2. Overnight at 2:00 AM Dec 13 (still inside Dec 12 7 AM cycle! 19h elapsed -> sleep plateau 87.5%, 5h left -> behind pace)
    const overnightNow = new Date(2026, 11, 13, 2, 0, 0);
    const paceNight = app.computeDailyCaloriePace(parsed.daily, app.state.weightGrams, overnightNow);
    assert.equal(paceNight.isActiveCycle, true);
    assert.equal(paceNight.isFreshCycleEmpty, false);
    assert.ok(Math.abs(paceNight.paceFraction - 0.875) < 1e-6);
    assert.equal(Math.round(paceNight.remainingHours), 5);
    assert.equal(paceNight.status, 'warn');
    assert.equal(paceNight.statusLabel, 'Behind · Caloric Range');

    // 3. Fresh morning reset at 7:20 AM Dec 13 (no feeds logged yet for Dec 13 -> 0 kcal, full 462 kcal needed)
    const freshMorningNow = new Date(2026, 11, 13, 7, 20, 0);
    const paceFresh = app.computeDailyCaloriePace(parsed.daily, app.state.weightGrams, freshMorningNow);
    assert.equal(paceFresh.isActiveCycle, true);
    assert.equal(paceFresh.isFreshCycleEmpty, true);
    assert.equal(paceFresh.actualMl, 0);
    assert.equal(paceFresh.actualKcal, 0);
    assert.equal(Math.round(paceFresh.kcalToMin), 462);

    // 4. Live renderKPIs() on an active cycle matching real-clock today + weight stepper sync
    const liveCycle = app.getCurrentCycleWindow(new Date());
    const d0 = liveCycle.cycleDateInfo;
    const d0Str = `${d0.month}/${d0.day}/${d0.year}`;
    const activeRows = [
      [`${d0Str} 8:15:00`, 95, 0, '8:00 AM', d0Str, 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
      [`${d0Str} 11:15:00`, 95, 5, '11:00 AM', d0Str, 0, '', '', '', '', 'Discarded', 'None'],
    ];
    const parsedActive = app.processCSV(makeCSV(activeRows));
    app.state.feeds = parsedActive.feeds;
    app.state.daily = parsedActive.daily;
    app.state.regression = parsedActive.regression;
    app.initControls();
    app.renderKPIs();

    assert.equal(getEl('kpi-cal-label').textContent, "Today's Intake (7 AM Cycle)");
    assert.equal(getEl('kpi-cal-val-label').textContent, 'Digested Today');
    assert.equal(getEl('kpi-cal-val').textContent, '185 mL');
    assert.ok(getEl('kpi-dig-val').textContent.endsWith('kcal'));
    assert.equal(getEl('kpi-hero-need').className, 'kpi-hero-need is-need');
    assert.ok(getEl('kpi-hero-need').innerHTML.includes('Needed Before 7 AM Reset'));
    assert.ok(
      getEl('kpi-hero-need').innerHTML.includes('mL/hr') ||
        getEl('kpi-hero-need').innerHTML.includes('mL/feed')
    );
    assert.ok(getEl('kpi-hero-need').innerHTML.includes('kcal)'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('kpi-cal-legend'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('Digested:'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('24h goal:'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('kcal)'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('kpi-cal-window'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('class="kpi-cal-marker is-clock"'));
    assert.ok(getEl('kpi-cal-sub').innerHTML.includes('mL/24h'));
    assert.ok(getEl('kpi-cal-sub').innerHTML.includes('kcal'));

    // Adjusting weight via up arrow (+10 g) live-updates KPI goal
    const beforeSub = getEl('kpi-cal-sub').innerHTML;
    getEl('weight-up-btn').dispatch('click');
    assert.equal(app.state.weightGrams, 4634);
    assert.notEqual(getEl('kpi-cal-sub').innerHTML, beforeSub);

    // 5. Completed historical day hitting goal: shows Final Digested & green "Daily Min Reached"
    const completedRows = [
      ...rows,
      ['12/12/2026 20:15:00', 95, 0, '8:00 PM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/12/2026 23:15:00', 95, 0, '11:00 PM', '12/12/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/13/2026 2:15:00', 95, 0, '2:00 AM', '12/13/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ['12/13/2026 5:15:00', 95, 0, '5:00 AM', '12/13/2026', 0, '', '', '', '', 'Discarded', 'None'],
    ];
    const parsedFull = app.processCSV(makeCSV(completedRows));
    app.state.feeds = parsedFull.feeds;
    app.state.daily = parsedFull.daily;
    app.renderKPIs();
    assert.equal(getEl('kpi-cal-val-label').textContent, 'Final Digested');
    assert.equal(getEl('kpi-cal-status').textContent, '✓ Above Daily Goal');
    assert.equal(getEl('kpi-hero-need').className, 'kpi-hero-need is-met');
    assert.ok(getEl('kpi-hero-need').innerHTML.includes('Daily Min Reached'));

    // 6. Completed historical day short of goal: shows red "Short Of Min Goal"
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.renderKPIs();
    assert.equal(getEl('kpi-hero-need').className, 'kpi-hero-need is-short');
    assert.ok(getEl('kpi-hero-need').innerHTML.includes('mL short'));
    assert.ok(getEl('kpi-hero-need').innerHTML.includes('kcal goal'));
  });

  it('tracks the 9 AM–Midnight 10 oz (300 mL) Dream Feed threshold across pre-window, pace, cleared, and after-midnight phases', () => {
    const { app, getEl } = createAppSandbox();
    const baseRows = [
      // 8:00 AM feed (95 mL) is BEFORE 9 AM and must NOT count toward the 9 AM–Midnight 10 oz window
      ['12/14/2026 8:30:00', 95, 0, '8:00 AM', '12/14/2026', 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
      // 9:15 AM feed: 95 mL, 5 discarded, 10 emesis -> 80 mL digested (counts!)
      ['12/14/2026 10:00:00', 95, 5, '9:15 AM', '12/14/2026', 10, '', '', '', '', 'Discarded', 'None'],
      // 1:00 PM feed: 95 mL -> 95 mL digested (running 9A-12A = 175 mL = 5.83 oz)
      ['12/14/2026 13:45:00', 95, 0, '1:00 PM', '12/14/2026', 0, '', '', '', '', 'Discarded', 'None'],
    ];
    const parsed = app.processCSV(makeCSV(baseRows));

    // 1. Pre-window (8:30 AM Dec 14): window starts at 9:00 AM
    const pre = app.computeDreamFeedStatus(parsed.daily, new Date(2026, 11, 14, 8, 30, 0));
    assert.equal(pre.phase, 'pre_window');
    assert.equal(pre.cleared, false);
    assert.equal(pre.pillLabel, 'Dream Feed Window · 9 AM');

    // 2. Active & On Track (3:00 PM Dec 14 -> 6/15h = 40% elapsed -> expected 120 mL; actual 175 mL -> ahead!)
    const onTrack = app.computeDreamFeedStatus(parsed.daily, new Date(2026, 11, 14, 15, 0, 0));
    assert.equal(onTrack.phase, 'active');
    assert.equal(onTrack.digestedMl, 175); // Excludes 8:00 AM feed, subtracts discarded + emesis
    assert.ok(Math.abs(onTrack.digestedOz - 175 / 30) < 1e-6);
    assert.equal(onTrack.mlRemaining, 125);
    assert.equal(onTrack.cleared, false);
    assert.equal(onTrack.status, 'good');
    assert.equal(onTrack.pillLabel, 'On Track · No Dream Feed');

    // 3. Active & Behind (10:30 PM Dec 14 -> 13.5/15h = 90% elapsed -> expected 270 mL; actual 175 mL -> behind!)
    const behind = app.computeDreamFeedStatus(parsed.daily, new Date(2026, 11, 14, 22, 30, 0));
    assert.equal(behind.phase, 'active');
    assert.equal(behind.status, 'warn');
    assert.equal(behind.pillLabel, 'Behind · Dream Feed Likely');

    // 4. After Midnight (12:30 AM Dec 15, still Dec 14's 7 AM cycle) with a 12:15 AM feed:
    // The 12:15 AM feed is AFTER midnight so it must NOT clear the 9 AM–Midnight window!
    const withMidnightFeed = app.processCSV(
      makeCSV([
        ...baseRows,
        ['12/15/2026 0:45:00', 130, 0, '12:15 AM', '12/15/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ])
    );
    const afterMidShort = app.computeDreamFeedStatus(withMidnightFeed.daily, new Date(2026, 11, 15, 1, 0, 0));
    assert.equal(afterMidShort.phase, 'after_midnight');
    assert.equal(afterMidShort.digestedMl, 175);
    assert.equal(afterMidShort.cleared, false);
    assert.equal(afterMidShort.pillLabel, 'Under 10 oz · Dream Feed');

    // 5. Cleared! Adding a 5:00 PM (95 mL) + 8:30 PM (45 mL) -> 175 + 140 = 315 mL = 10.5 oz >= 300 mL
    const clearedParsed = app.processCSV(
      makeCSV([
        ...baseRows,
        ['12/14/2026 17:30:00', 95, 0, '5:00 PM', '12/14/2026', 0, '', '', '', '', 'Discarded', 'None'],
        ['12/14/2026 21:00:00', 45, 0, '8:30 PM', '12/14/2026', 0, '', '', '', '', 'Discarded', 'None'],
      ])
    );
    const cleared = app.computeDreamFeedStatus(clearedParsed.daily, new Date(2026, 11, 14, 21, 15, 0));
    assert.equal(cleared.cleared, true);
    assert.equal(cleared.digestedMl, 315);
    assert.equal(cleared.digestedOz, 10.5);
    assert.equal(cleared.mlRemaining, 0);
    assert.equal(cleared.status, 'good');
    assert.equal(cleared.pillLabel, '✓ 10 oz Cleared · No Dream Feed');

    // Renders both status markers + Dream Feed bar cleanly in the Hero card (date-independent active cycle)
    const liveCycle = app.getCurrentCycleWindow(new Date());
    const d0 = liveCycle.cycleDateInfo;
    const d0Str = `${d0.month}/${d0.day}/${d0.year}`;
    const liveCleared = app.processCSV(
      makeCSV([
        [`${d0Str} 8:30:00`, 95, 0, '8:00 AM', d0Str, 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
        [`${d0Str} 10:00:00`, 95, 5, '9:15 AM', d0Str, 10, '', '', '', '', 'Discarded', 'None'],
        [`${d0Str} 13:45:00`, 95, 0, '1:00 PM', d0Str, 0, '', '', '', '', 'Discarded', 'None'],
        [`${d0Str} 17:30:00`, 95, 0, '5:00 PM', d0Str, 0, '', '', '', '', 'Discarded', 'None'],
        [`${d0Str} 21:00:00`, 45, 0, '8:30 PM', d0Str, 0, '', '', '', '', 'Discarded', 'None'],
      ])
    );
    app.state.feeds = liveCleared.feeds;
    app.state.daily = liveCleared.daily;
    app.renderKPIs();
    // Default plan (2 night feeds): 10 oz check displays quietly as future reference without "No Dream Feed" badge
    assert.equal(getEl('kpi-dream-status').className, 'kpi-badge ref');
    assert.ok(getEl('kpi-dream-status').textContent.includes('10.5 oz ✓'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('Overnight Plan'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('11/12 AM + ~4 AM'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('Future ref'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('10.5 / 10.0 oz'));

    // Switching to 0 night feeds (daytime only) promotes 10 oz check back to active "No Dream Feed" status
    app.state.overnightFeeds = 0;
    app.renderKPIs();
    assert.ok(getEl('kpi-dream-status').textContent.includes('10 oz Cleared'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('10.5 / 10.0 oz'));
  });

  it('weights Today pace around planned overnight feeds (11/12 AM + ~4 AM) and tracks overnight slot completion', () => {
    const { app, getEl } = createAppSandbox();
    const rows = [
      ['12/15/2026 8:00:00', 100, 0, '7:30 AM', '12/15/2026', 0, '', 'Narrow', '1', '', 'Discarded', 'None'],
      ['12/15/2026 11:00:00', 100, 0, '10:30 AM', '12/15/2026', 0, '', '', '', '', '', ''],
      ['12/15/2026 14:00:00', 100, 0, '1:30 PM', '12/15/2026', 0, '', '', '', '', '', ''],
      ['12/15/2026 17:00:00', 100, 0, '4:30 PM', '12/15/2026', 0, '', '', '', '', '', ''],
      ['12/15/2026 20:00:00', 100, 0, '7:30 PM', '12/15/2026', 0, '', '', '', '', '', ''],
    ];
    const parsed = app.processCSV(makeCSV(rows));

    // 1. At 11:00 PM (16h into 7 AM cycle): 2-night plan expects 75% (not 66.7% linear), leaving 2 overnight feeds
    const at11pm = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 15, 23, 0, 0), 2);
    assert.ok(Math.abs(at11pm.paceFraction - 0.75) < 1e-6);
    assert.equal(Math.round(at11pm.daytimeTargetMl), Math.round(at11pm.guideline.mlMin * 0.75));
    assert.equal(at11pm.overnightPlan.remainingCount, 2);
    assert.equal(at11pm.overnightPlan.slots[0].done, false);
    assert.equal(at11pm.overnightPlan.slots[1].done, false);
    // 500 mL actual vs 647 min -> 147 mL left -> ~73.5 mL per remaining overnight feed
    assert.ok(Math.abs(at11pm.mlPerRemainingNightFeed - (at11pm.mlToMin / 2)) < 1e-6);

    // 2. Sleep plateau between 1:00 AM and 3:30 AM stays steady at 87.5% (no false "behind" drift while sleeping)
    const at1am = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 16, 1, 0, 0), 2);
    const at3am = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 16, 3, 0, 0), 2);
    assert.ok(Math.abs(at1am.paceFraction - 0.875) < 1e-6);
    assert.ok(Math.abs(at3am.paceFraction - 0.875) < 1e-6);

    // 3. Reaches 100% by 6:00 AM (after ~4 AM feed window)
    const at6am = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 16, 6, 0, 0), 2);
    assert.equal(at6am.paceFraction, 1);

    // 4. Logging the 11/12 AM feed checks off slot 1 and leaves 1 overnight feed (~4 AM)
    const withLateNight = app.processCSV(
      makeCSV([
        ...rows,
        ['12/15/2026 23:55:00', 80, 0, '11:45 PM', '12/15/2026', 0, '', '', '', '', '', ''],
      ])
    );
    const at1230am = app.computeDailyCaloriePace(withLateNight.daily, 4624, new Date(2026, 11, 16, 0, 30, 0), 2);
    assert.equal(at1230am.overnightPlan.doneCount, 1);
    assert.equal(at1230am.overnightPlan.remainingCount, 1);
    assert.equal(at1230am.overnightPlan.slots[0].done, true);
    assert.equal(at1230am.overnightPlan.slots[0].digestedMl, 80);
    assert.equal(at1230am.overnightPlan.slots[1].done, false);

    // 5. Logging the ~4 AM feed checks off slot 2 -> 0 remaining overnight feeds
    const withBothNight = app.processCSV(
      makeCSV([
        ...rows,
        ['12/15/2026 23:55:00', 80, 0, '11:45 PM', '12/15/2026', 0, '', '', '', '', '', ''],
        ['12/16/2026 4:25:00', 80, 0, '4:00 AM', '12/16/2026', 0, '', '', '', '', '', ''],
      ])
    );
    const at430am = app.computeDailyCaloriePace(withBothNight.daily, 4624, new Date(2026, 11, 16, 4, 30, 0), 2);
    assert.equal(at430am.overnightPlan.doneCount, 2);
    assert.equal(at430am.overnightPlan.remainingCount, 0);
    assert.equal(at430am.overnightPlan.slots[0].done, true);
    assert.equal(at430am.overnightPlan.slots[1].done, true);

    // 6. Changing overnight plan to 1 feed (87.5% by 11 PM) or 0 feeds (100% by 11 PM) updates weighted pace cleanly
    const oneNight11pm = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 15, 23, 0, 0), 1);
    const zeroNight11pm = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 15, 23, 0, 0), 0);
    assert.ok(Math.abs(oneNight11pm.paceFraction - 0.875) < 1e-6);
    assert.equal(zeroNight11pm.paceFraction, 1);

    // 7. Hero card renders the Overnight Plan pills cleanly and updates header label
    app.state.feeds = withBothNight.feeds;
    app.state.daily = withBothNight.daily;
    app.state.overnightFeeds = 2;
    app.renderKPIs();
    assert.equal(getEl('hero-plan-label').textContent, '2 night feeds');
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('✓ 11/12 AM'));
    assert.ok(getEl('kpi-dream-section').innerHTML.includes('✓ ~4 AM'));
  });

  it("computes and renders Lurie 800 mL/day gold pace and Yesterday's same-time pace across mL and oz modes", () => {
    const { app, getEl } = createAppSandbox();
    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];
    const rows = [
      header,
      // Yesterday (Dec 14 7 AM cycle): 8:00 AM (100), 11:00 AM (110), 2:30 PM (95), 8:00 PM (120), 4:00 AM Dec 15 (105 -> rolls to Dec 14) = 530 mL total
      ['12/14/2026 8:30:00', '100', '0', '8:00 AM', '12/14/2026', '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
      ['12/14/2026 11:30:00', '110', '0', '11:00 AM', '12/14/2026', '0', '', '', '', '', '', ''],
      ['12/14/2026 15:00:00', '95', '0', '2:30 PM', '12/14/2026', '0', '', '', '', '', '', ''],
      ['12/14/2026 20:30:00', '120', '0', '8:00 PM', '12/14/2026', '0', '', '', '', '', '', ''],
      ['12/15/2026 4:30:00', '105', '0', '4:00 AM', '12/15/2026', '0', '', '', '', '', '', ''],
      // Today (Dec 15 7 AM cycle): 8:30 AM (120), 12:00 PM (115), 3:00 PM (115) = 350 mL so far
      ['12/15/2026 9:00:00', '120', '0', '8:30 AM', '12/15/2026', '0', '', '', '', '', '', ''],
      ['12/15/2026 12:30:00', '115', '0', '12:00 PM', '12/15/2026', '0', '', '', '', '', '', ''],
      ['12/15/2026 15:30:00', '115', '0', '3:00 PM', '12/15/2026', '0', '', '', '', '', '', ''],
    ];

    const parsed = app.processRows(rows);
    assert.equal(parsed.daily.length, 2);

    // 1. Mid-day at 7:00 PM Dec 15 (12h elapsed -> 56.25% weighted pace -> Lurie = 450 mL; Yesterday by 7 PM = 100 + 110 + 95 = 305 mL, excluding 8 PM & 4 AM)
    const at7pm = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 15, 19, 0, 0), 2);
    assert.equal(at7pm.lurieDailyTargetMl, 800);
    assert.equal(Math.round(at7pm.lurieExpectedByNowMl), 450);
    assert.equal(Math.round(at7pm.luriePaceDeltaMl), 350 - 450);
    assert.equal(at7pm.hasYesterdayPace, true);
    assert.equal(at7pm.yesterdayByNowMl, 305);
    assert.equal(at7pm.yesterdayByNowFeeds, 3);
    assert.equal(at7pm.yesterdayTotalMl, 530);
    assert.equal(at7pm.yesterdayPaceDeltaMl, 45);

    // 2. Overnight at 2:00 AM Dec 16 (sleep plateau 87.5% -> Lurie = 700 mL; Yesterday by 2 AM includes 8 PM feed = 425 mL, still excluding 4 AM)
    const at2am = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 16, 2, 0, 0), 2);
    assert.equal(Math.round(at2am.lurieExpectedByNowMl), 700);
    assert.equal(at2am.yesterdayByNowMl, 425);
    assert.equal(at2am.yesterdayByNowFeeds, 4);

    // 3. Early morning 7:15 AM Dec 15 (before yesterday's first 8 AM feed -> yesterdayByNowMl = 0)
    const at715am = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 15, 7, 15, 0), 2);
    assert.equal(at715am.hasYesterdayPace, true);
    assert.equal(at715am.yesterdayByNowMl, 0);
    assert.equal(at715am.yesterdayByNowFeeds, 0);

    // 4. Fresh empty next-day morning cycle at 9:00 AM Dec 16 (Dec 15 becomes yesterday; 8:30 AM 120 mL feed included)
    const freshDec16 = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 16, 9, 0, 0), 2);
    assert.equal(freshDec16.isFreshCycleEmpty, true);
    assert.equal(freshDec16.hasYesterdayPace, true);
    assert.equal(freshDec16.yesterdayByNowMl, 120);
    assert.equal(freshDec16.yesterdayTotalMl, 350);

    // 5. Completed historical day (Dec 15 viewed days later -> Lurie = 800 mL, Yesterday = full 530 mL)
    const completed = app.computeDailyCaloriePace(parsed.daily, 4624, new Date(2026, 11, 20, 12, 0, 0), 2);
    assert.equal(completed.isComplete, true);
    assert.equal(completed.lurieExpectedByNowMl, 800);
    assert.equal(completed.hasYesterdayPace, true);
    assert.equal(completed.yesterdayByNowMl, 530);

    // 6. Missing yesterday (single day log -> hasYesterdayPace = false, Lurie still renders)
    const singleDay = app.computeDailyCaloriePace([parsed.daily[0]], 4624, new Date(2026, 11, 14, 15, 0, 0), 2);
    assert.equal(singleDay.hasYesterdayPace, false);
    assert.equal(singleDay.yesterdayByNowMl, null);
    assert.ok(singleDay.lurieExpectedByNowMl > 0);

    // 7. Live DOM rendering in both mL and oz modes shows gold Lurie tick + Yesterday tick & legend items
    const liveCycle = app.getCurrentCycleWindow(new Date());
    const dToday = liveCycle.cycleDateInfo;
    const todayStr = `${dToday.month}/${dToday.day}/${dToday.year}`;
    const prevDt = new Date(dToday.year, dToday.month - 1, dToday.day - 1);
    const prevStr = `${prevDt.getMonth() + 1}/${prevDt.getDate()}/${prevDt.getFullYear()}`;
    const liveParsed = app.processRows([
      header,
      [`${prevStr} 7:30:00`, '150', '0', '7:05 AM', prevStr, '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
      [`${todayStr} 7:30:00`, '180', '0', '7:05 AM', todayStr, '0', '', '', '', '', '', ''],
    ]);
    app.state.feeds = liveParsed.feeds;
    app.state.daily = liveParsed.daily;
    app.state.volUnit = 'ml';
    app.renderKPIs();
    const barMl = getEl('kpi-cal-bar').innerHTML;
    assert.ok(barMl.includes('class="kpi-cal-marker is-lurie"'));
    assert.ok(barMl.includes('Lurie (800):'));
    assert.ok(barMl.includes('class="kpi-cal-marker is-yesterday"'));
    assert.ok(barMl.includes('Yesterday: <strong>150 mL</strong>'));

    app.state.volUnit = 'oz';
    app.renderKPIs();
    const barOz = getEl('kpi-cal-bar').innerHTML;
    assert.ok(barOz.includes('Lurie (26.7):'));
    assert.ok(barOz.includes('Yesterday: <strong>5.0 oz</strong>'));
  });

  it('parses Google Form Edit URLs safely (non-carry-forward) and renders 1-tap Edit links in dashboard and log form', () => {
    const { app, getEl } = createAppSandbox();
    const editUrl1 = 'https://docs.google.com/forms/d/e/1FAIpQLSd7hI4/viewform?edit2=abc123';
    const rowsWithEdit = [
      [
        'Timestamp',
        'Amount in Bottle ',
        'Amount Not Finished',
        'Time Started',
        'Date to count feed for',
        'Emesis (mL)',
        'Additions',
        'Bottle',
        'Nipple',
        'Note',
        'What was done with the leftovers?',
        'Milk Fortification',
        'Edit URL',
      ],
      ['12/14/2026 10:00:00', '95', '0', '9:15 AM', '12/14/2026', '0', '', 'Narrow', 'T', '', 'Discarded', 'None', editUrl1],
      // Blank Edit URL must NOT inherit editUrl1 (one-off event column!)
      ['12/14/2026 13:00:00', '95', '10', '12:15 PM', '12/14/2026', '0', '', '', '', '', '', '', ''],
      // Non-Google-Forms URL must be rejected for safety
      ['12/14/2026 16:00:00', '95', '0', '3:15 PM', '12/14/2026', '0', '', '', '', '', '', '', 'javascript:alert(1)'],
    ];

    const parsed = app.processRows(rowsWithEdit);
    assert.equal(parsed.feeds[0].editUrl, editUrl1);
    assert.equal(parsed.feeds[1].editUrl, '');
    assert.equal(parsed.feeds[2].editUrl, '');

    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.expandedDays.add(parsed.daily[0].dateKey);
    app.renderTable();
    const tableHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tableHtml.includes(`href="${editUrl1}"`));
    assert.ok(tableHtml.includes('Edit ↗'));
    assert.ok(!tableHtml.includes('javascript:alert'));

    // Also verify log.js extracts recentFeeds with editUrl and 9 AM–Midnight dreamDigestedMl
    const { logApp } = createLogSandbox();
    const logRes = logApp.extractLatestDefaults(rowsWithEdit, new Date(2026, 11, 14, 17, 0, 0));
    assert.equal(logRes.recentFeeds.length, 3);
    assert.equal(logRes.recentFeeds[0].editUrl, ''); // newest (rejected unsafe URL)
    assert.equal(logRes.recentFeeds[2].editUrl, editUrl1); // oldest (valid Edit URL)
    assert.equal(logRes.today.dreamDigestedMl, 95 + 85 + 95); // 275 mL across all 3 feeds after 9 AM
  });

  it("renders Today's Feeds card, 3-Day Avg Intake KPI, Hero weight drawer, 6-column home summary table, and Level 1 nipple support", () => {
    const { app, getEl } = createAppSandbox();
    const editUrl = 'https://docs.google.com/forms/d/e/1FAIpQLSd7hI4/viewform?edit2=today1';
    const liveCycle = app.getCurrentCycleWindow(new Date());
    const dToday = liveCycle.cycleDateInfo;
    const todayStr = `${dToday.month}/${dToday.day}/${dToday.year}`;
    const prevDt = new Date(dToday.year, dToday.month - 1, dToday.day - 1);
    const prevStr = `${prevDt.getMonth() + 1}/${prevDt.getDate()}/${prevDt.getFullYear()}`;

    const rows = [
      [
        'Timestamp',
        'Amount in Bottle ',
        'Amount Not Finished',
        'Time Started',
        'Date to count feed for',
        'Emesis (mL)',
        'Additions',
        'Bottle',
        'Nipple',
        'Note',
        'What was done with the leftovers?',
        'Milk Fortification',
        'Edit URL',
      ],
      // Prior completed full day: 8 feeds x 95 mL = 760 mL digested (~514 kcal) -> hits kcal goal & 10 oz check
      [`${prevStr} 8:30:00`, '95', '0', '8:00 AM', prevStr, '0', '', 'Narrow', 'T', '', 'Discarded', 'None', ''],
      [`${prevStr} 10:00:00`, '95', '0', '9:30 AM', prevStr, '0', '', '', '', '', '', '', ''],
      [`${prevStr} 13:00:00`, '95', '0', '12:30 PM', prevStr, '0', '', '', '', '', '', '', ''],
      [`${prevStr} 16:00:00`, '95', '0', '3:30 PM', prevStr, '0', '', '', '', '', '', '', ''],
      [`${prevStr} 19:00:00`, '95', '0', '6:30 PM', prevStr, '0', '', '', '', '', '', '', ''],
      [`${prevStr} 22:00:00`, '95', '0', '9:30 PM', prevStr, '0', '', '', '', '', '', '', ''],
      // Today active 7 AM cycle: 2 feeds (8:00 AM outside 9A-12A + 10:15 AM inside 9A-12A with Level 1 nipple & Edit URL)
      [`${todayStr} 8:30:00`, '95', '0', '8:00 AM', todayStr, '0', '', 'Narrow', 'T', '', 'Discarded', 'None', ''],
      [`${todayStr} 11:00:00`, '95', '5', '10:15 AM', todayStr, '0', 'Reflux Meds', 'Narrow', '1', 'Took well', 'Discarded', 'None', editUrl],
    ];

    const parsed = app.processRows(rows);
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    app.initControls();
    app.renderAll();

    // 1. 3-Day Avg Intake KPI leads with volume (mL/d) and shows calories secondarily & in goal range
    assert.ok(getEl('kpi-avg-val').textContent.endsWith('mL/d'));
    assert.ok(getEl('kpi-avg-meta').innerHTML.includes('kcal/day'));
    assert.ok(getEl('kpi-avg-meta').innerHTML.includes('feeds/day'));
    assert.ok(getEl('kpi-avg-rolling').innerHTML.includes('kcal)'));

    // 2. Hero Weight pill opens/closes inline #hero-weight-panel
    const weightBtn = getEl('hero-weight-btn');
    const weightPanel = getEl('hero-weight-panel');
    assert.equal(weightPanel.classList.contains('hidden'), true);
    weightBtn.dispatch('click');
    assert.equal(weightPanel.classList.contains('hidden'), false);
    assert.equal(weightBtn.getAttribute('aria-expanded'), 'true');
    weightBtn.dispatch('click');
    assert.equal(weightPanel.classList.contains('hidden'), true);

    // 3. Today's Feeds card shows chronological list, 9A-12A pill, Reflux Meds chip, note, and 1-tap Edit link
    assert.equal(getEl('today-feeds-title').textContent, "Today's Feeds");
    assert.ok(getEl('today-feeds-sub').textContent.includes('2 feeds'));
    const todayHtml = getEl('today-feeds-list').innerHTML;
    assert.ok(todayHtml.includes('8:00 AM'));
    assert.ok(todayHtml.includes('10:15 AM'));
    assert.ok(todayHtml.includes('9A–12A'));
    assert.ok(todayHtml.includes(`href="${editUrl}"`));
    assert.ok(todayHtml.includes('Reflux Meds'));
    assert.ok(todayHtml.includes('Took well'));

    // 4. Home 6-column summary table shows ✓ oz badge for days clearing 10 oz (300 mL) in 9A-12A
    const tableHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tableHtml.includes('✓ 15.8 oz'));

    // 5. log.js supports Level 1 nipple from live sheet
    const { logApp } = createLogSandbox();
    const logRes = logApp.extractLatestDefaults(rows, new Date());
    assert.equal(logRes.defaults.nipple, '1');
  });

  it('switches the entire dashboard cleanly between mL and oz (at clinical 30 mL/oz) while keeping calories visible in ranges', () => {
    const { app, charts, getEl } = createAppSandbox();
    const liveCycle = app.getCurrentCycleWindow(new Date());
    const dToday = liveCycle.cycleDateInfo;
    const todayStr = `${dToday.month}/${dToday.day}/${dToday.year}`;
    const prevDt = new Date(dToday.year, dToday.month - 1, dToday.day - 1);
    const prevStr = `${prevDt.getMonth() + 1}/${prevDt.getDate()}/${prevDt.getFullYear()}`;

    const csv = makeCSV([
      // Completed prior day: 6 x 90 mL = 540 mL (18.0 oz), 15 mL (0.5 oz) emesis -> 525 mL (17.5 oz) digested
      [`${prevStr} 8:15:00`, 90, 0, '8:00 AM', prevStr, 0, '', 'Narrow', 'T', '', 'Discarded', 'None'],
      [`${prevStr} 11:15:00`, 90, 0, '11:00 AM', prevStr, 15, '', '', '', '', '', ''],
      [`${prevStr} 14:15:00`, 90, 0, '2:00 PM', prevStr, 0, '', '', '', '', '', ''],
      [`${prevStr} 17:15:00`, 90, 0, '5:00 PM', prevStr, 0, '', '', '', '', '', ''],
      [`${prevStr} 20:15:00`, 90, 0, '8:00 PM', prevStr, 0, '', '', '', '', '', ''],
      [`${prevStr} 23:15:00`, 90, 0, '11:00 PM', prevStr, 0, '', '', '', '', '', ''],
      // Active today: 2 x 90 mL = 180 mL (6.0 oz) digested
      [`${todayStr} 8:15:00`, 90, 0, '8:00 AM', todayStr, 0, '', '', '', '', 'Discarded', 'None'],
      [`${todayStr} 11:15:00`, 90, 0, '11:00 AM', todayStr, 0, '', '', '', '', 'Discarded', 'None'],
    ]);

    const parsed = app.processCSV(csv);
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    app.state.expandedDays.add(parsed.daily[0].dateKey);
    const drawer = getEl('archive-drawer');
    drawer.open = true;

    // Switch globally to oz
    app.state.volUnit = 'oz';
    app.renderAll();

    // 1. Hero card leads with oz (180 mL = 6.0 oz), keeps kcal secondary and inside goal bar + footer
    assert.equal(getEl('kpi-cal-val').textContent, '6.0 oz');
    assert.ok(getEl('kpi-dig-val').textContent.endsWith('kcal'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('oz'));
    assert.ok(getEl('kpi-cal-bar').innerHTML.includes('kcal)'));
    assert.ok(getEl('kpi-cal-sub').innerHTML.includes('oz/24h'));
    assert.ok(getEl('kpi-cal-sub').innerHTML.includes('kcal'));

    // 2. 3-Day Avg Intake KPI & Held Down KPI switch to oz
    assert.equal(getEl('kpi-avg-val').textContent, '17.5 oz/d');
    assert.ok(getEl('kpi-avg-rolling').innerHTML.includes('oz'));
    assert.ok(getEl('kpi-avg-rolling').innerHTML.includes('kcal)'));
    assert.ok(getEl('kpi-held-meta').innerHTML.includes('0.0 oz emesis'));

    // 3. Today's Feeds card shows 3.0 oz per feed and 6.0 oz total
    assert.ok(getEl('today-feeds-sub').textContent.includes('6.0 oz digested'));
    assert.ok(getEl('today-feeds-list').innerHTML.includes('3.0 oz'));

    // 4. Daily Intake vs. Goal chart & Emesis chart use oz (17.5 oz & 6.0 oz; 0.5 oz emesis)
    const intakeChart = charts['chart-digested'];
    assert.equal(getEl('intake-vol-btn').textContent, 'oz');
    assert.equal(intakeChart.data.datasets[0].data[0], 17.5);
    assert.equal(intakeChart.data.datasets[0].data[1], 6);
    assert.ok(intakeChart.options.plugins.targetRangeBand.label.includes('oz'));
    assert.ok(intakeChart.options.plugins.targetRangeBand.label.includes('kcal'));

    const emesisChart = charts['chart-emesis-held'];
    assert.equal(emesisChart.data.datasets[1].label, 'Emesis (oz)');
    assert.equal(emesisChart.data.datasets[1].data[0], 0.5);

    // 5. Daily Summary Table + Expanded feeds + Archival tools all reflect oz
    const tbodyHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tbodyHtml.includes('17.5 oz'));
    assert.ok(tbodyHtml.includes('0.5 oz'));
    assert.ok(tbodyHtml.includes('3.0/3.0 oz'));
    assert.ok(getEl('trial-dials').innerHTML.includes('oz/d'));
    assert.ok(getEl('breakdown-list').innerHTML.includes('oz PO'));
    assert.equal(charts['chart-emesis-by-slot'].data.datasets[0].label, 'Total Emesis (oz)');
  });

  it('visually links and indents carried-over continuation feeds across Today\'s Feeds and expanded daily rows', () => {
    const { app, getEl } = createAppSandbox();
    const now = new Date();
    const todayD = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (now.getHours() < 7) todayD.setDate(todayD.getDate() - 1);
    const prevD = new Date(todayD);
    prevD.setDate(prevD.getDate() - 1);
    const fmtDate = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const prevStr = fmtDate(prevD);
    const todayStr = fmtDate(todayD);

    const csv = makeCSV([
      // Prior day ends with 30 mL Carry Over at 6:15 AM (still prior 7 AM cycle, 1h 15m before 7:30 AM -> valid cross-day carryover!)
      [`${todayStr} 6:30:00`, 90, 30, '6:15 AM', todayStr, 0, '', 'Narrow', 'T', '', 'Carry Over', 'None'],
      // Today Feed 1 (7:30 AM): finishes prior day's 30 mL (cross-day -> is-carry-prior, NOT indented child)
      [`${todayStr} 7:45:00`, 30, 0, '7:30 AM', todayStr, 0, '', '', '', '', 'Discarded', 'None'],
      // Today Feed 2 (10:00 AM): 100 mL bottle, 50 mL Carry Over -> starts 3-step chain
      [`${todayStr} 10:30:00`, 100, 50, '10:00 AM', todayStr, 0, '', '', '', '', 'Carry Over', ''],
      // Today Feed 3 (11:00 AM): 50 mL carried over, 20 mL Carry Over -> middle of 3-step chain (both child & parent)
      [`${todayStr} 11:20:00`, 50, 20, '11:00 AM', todayStr, 0, '', '', '', '', 'Carry Over', ''],
      // Today Feed 4 (11:45 AM): 20 mL finished -> ends 3-step chain (50 + 30 + 20 = 100 mL combined)
      [`${todayStr} 12:00:00`, 20, 0, '11:45 AM', todayStr, 0, '', '', '', '', '', ''],
      // Today Feed 5 (2:00 PM): 90 mL bottle, 30 mL Carry Over -> starts 2-step topped-up chain
      [`${todayStr} 14:30:00`, 90, 30, '2:00 PM', todayStr, 0, '', '', '', '', 'Carry Over', ''],
      // Today Feed 6 (3:00 PM): topped up to 60 mL (30 carryover + 30 fresh), finished -> 60 + 60 = 120 mL combined
      [`${todayStr} 15:20:00`, 60, 0, '3:00 PM', todayStr, 0, '', '', '', '', '', ''],
      // Today Feed 7 (5:00 PM): 90 mL bottle, 25 mL Carry Over (pending — latest feed, no child yet)
      [`${todayStr} 17:30:00`, 90, 25, '5:00 PM', todayStr, 0, '', '', '', '', 'Carry Over', ''],
    ]);

    const parsed = app.processCSV(csv);
    app.state.feeds = parsed.feeds;
    app.state.daily = parsed.daily;
    app.state.regression = parsed.regression;
    const todayKey = parsed.daily[parsed.daily.length - 1].dateKey;
    app.state.expandedDays.add(todayKey);
    app.renderAll();

    const todayHtml = getEl('today-feeds-list').innerHTML;
    // Cross-day continuation is flagged is-carry-prior (not indented child) with prior-day context
    assert.ok(todayHtml.includes('today-feed-row is-carry-prior'));
    assert.ok(todayHtml.includes('From prior day (30 mL)'));
    // 3-step chain: parent -> middle (child + parent + has-carry-next, depth 1) -> end child (depth 2) with 100 mL combined
    assert.ok(todayHtml.includes('today-feed-row is-carry-parent has-carry-next'));
    assert.ok(todayHtml.includes('today-feed-row is-carry-parent has-carry-next is-carry-child" style="--carry-depth:1"'));
    assert.ok(todayHtml.includes('today-feed-row is-carry-child" style="--carry-depth:2"'));
    assert.ok(todayHtml.includes('50 mL carried over ↓'));
    assert.ok(todayHtml.includes('20 mL carried over ↓'));
    assert.ok(todayHtml.includes('Continued bottle · 20/20 mL'));
    assert.ok(todayHtml.includes('100 mL combined'));
    // Topped-up continuation notes carryover portion & sums combined volume (60 + 60 = 120 mL)
    assert.ok(todayHtml.includes('Incl. 30 mL carryover · 60/60 mL'));
    assert.ok(todayHtml.includes('120 mL combined'));
    // Pending carry-over at end of day has NO downward arrow
    assert.ok(todayHtml.includes('25 mL carried over</span>'));
    assert.ok(!todayHtml.includes('25 mL carried over ↓'));

    // Expanded Daily Summary row mirrors the same linked classes, progressive depths, and combined totals
    const tbodyHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tbodyHtml.includes('feed-item is-carry-parent has-carry-next is-carry-child" style="--carry-depth:1"'));
    assert.ok(tbodyHtml.includes('feed-item is-carry-child" style="--carry-depth:2"'));
    assert.ok(tbodyHtml.includes('Continued bottle'));
    assert.ok(tbodyHtml.includes('100 mL combined'));
    assert.ok(tbodyHtml.includes('120 mL combined'));

    // Switching to global oz mode converts carried-over, carryover-in, and combined totals cleanly
    app.state.volUnit = 'oz';
    app.renderAll();
    const ozTodayHtml = getEl('today-feeds-list').innerHTML;
    assert.ok(ozTodayHtml.includes('3.3 oz combined')); // 100 mL / 30 = 3.33 -> 3.3 oz
    assert.ok(ozTodayHtml.includes('4.0 oz combined')); // 120 mL / 30 = 4.0 oz
    assert.ok(ozTodayHtml.includes('Incl. 1.0 oz carryover'));

    // 5-feed chain caps visual indentation at depth 3 and flags step 5 with is-carry-depth-capped
    app.state.volUnit = 'ml';
    const csvDeep = makeCSV([
      [`${todayStr} 8:15:00`, 100, 80, '8:00 AM', todayStr, 0, '', 'Narrow', 'T', '', 'Carry Over', 'None'],
      [`${todayStr} 8:40:00`, 80, 60, '8:25 AM', todayStr, 0, '', '', '', '', 'Carry Over', 'None', 'Yes'],
      [`${todayStr} 9:05:00`, 60, 40, '8:50 AM', todayStr, 0, '', '', '', '', 'Carry Over', 'None', 'Yes'],
      [`${todayStr} 9:30:00`, 40, 20, '9:15 AM', todayStr, 0, '', '', '', '', 'Carry Over', 'None', 'Yes'],
      [`${todayStr} 9:55:00`, 20, 0, '9:40 AM', todayStr, 0, '', '', '', '', '', 'None', 'Yes'],
    ]);
    const parsedDeep = app.processCSV(csvDeep);
    app.state.feeds = parsedDeep.feeds;
    app.state.daily = parsedDeep.daily;
    app.state.regression = parsedDeep.regression;
    app.state.expandedDays = new Set([parsedDeep.daily[0].dateKey]);
    app.renderAll();

    const deepTodayHtml = getEl('today-feeds-list').innerHTML;
    assert.ok(deepTodayHtml.includes('today-feed-row is-carry-parent has-carry-next is-carry-child" style="--carry-depth:1"'));
    assert.ok(deepTodayHtml.includes('today-feed-row is-carry-parent has-carry-next is-carry-child" style="--carry-depth:2"'));
    assert.ok(deepTodayHtml.includes('today-feed-row is-carry-parent has-carry-next is-carry-child" style="--carry-depth:3"'));
    assert.ok(deepTodayHtml.includes('today-feed-row is-carry-child is-carry-depth-capped" style="--carry-depth:3"'));
    assert.ok(deepTodayHtml.includes('100 mL combined'));

    const deepTbodyHtml = getEl('summary-tbody').innerHTML;
    assert.ok(deepTbodyHtml.includes('feed-item is-carry-parent has-carry-next is-carry-child" style="--carry-depth:3"'));
    assert.ok(deepTbodyHtml.includes('feed-item is-carry-child is-carry-depth-capped" style="--carry-depth:3"'));

    // Ensure sibling vertical rail ::after rules are removed from styles.css
    const cssSource = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
    assert.ok(!cssSource.includes('.is-carry-child.has-carry-next::after'));
    assert.ok(cssSource.includes('.is-carry-child.is-carry-depth-capped::before'));
  });

  it('tracks 2-hour carry-over expiration on the dashboard from original feed start time (fresh, soon, expired, chained, and consumed)', () => {
    const { app, getEl } = createAppSandbox();
    app.initControls();

    // Feed started at 2:00 PM but logged 1 hour later at 3:00 PM with 27 mL Carry Over
    const csvSingle = makeCSV([
      ['12/17/2026 15:00:00', '100', '27', '2:00 PM', '', '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ]);
    const parsedSingle = app.processCSV(csvSingle);
    app.state.feeds = parsedSingle.feeds;
    app.state.daily = parsedSingle.daily;

    // 1. At 3:15 PM (45m remaining -> fresh, expires 4:00 PM)
    const at315 = new Date(2026, 11, 17, 15, 15, 0);
    const expFresh = app.computeCarryOverExpiry(parsedSingle.feeds, at315);
    assert.equal(expFresh.status, 'fresh');
    assert.equal(expFresh.isExpired, false);
    assert.equal(expFresh.isApprox, false);
    assert.equal(expFresh.isChained, false);
    assert.equal(expFresh.expiresAt.getHours(), 16);
    assert.equal(expFresh.expiresAt.getMinutes(), 0);
    assert.equal(Math.round(expFresh.remainingMs / 60000), 45);

    app.renderCarryOverExpiry(at315);
    const banner = getEl('carryover-expiry-banner');
    assert.ok(banner.className.includes('is-fresh'));
    assert.ok(banner.innerHTML.includes('27 mL carryover'));
    assert.ok(banner.innerHTML.includes('Good until'));
    assert.ok(banner.innerHTML.includes('45m left'));

    app.renderTodayFeeds(at315);
    assert.ok(getEl('today-feeds-list').innerHTML.includes('feed-expiry-tag is-fresh'));
    assert.ok(getEl('today-feeds-list').innerHTML.includes('Good until'));

    // 2. At 3:42 PM (18m remaining -> soon)
    const at342 = new Date(2026, 11, 17, 15, 42, 0);
    const expSoon = app.computeCarryOverExpiry(parsedSingle.feeds, at342);
    assert.equal(expSoon.status, 'soon');
    app.renderCarryOverExpiry(at342);
    assert.ok(banner.className.includes('is-soon'));
    assert.ok(banner.innerHTML.includes('18m left'));
    assert.ok(banner.innerHTML.includes('Use soon'));

    // 3. At 4:15 PM (15m past 4:00 PM -> expired)
    const at415 = new Date(2026, 11, 17, 16, 15, 0);
    const expExpired = app.computeCarryOverExpiry(parsedSingle.feeds, at415);
    assert.equal(expExpired.status, 'expired');
    assert.equal(expExpired.isExpired, true);
    assert.equal(expExpired.isStale, false);
    app.renderCarryOverExpiry(at415);
    assert.ok(banner.className.includes('is-expired'));
    assert.ok(banner.innerHTML.includes('Expired at'));
    assert.ok(banner.innerHTML.includes('Expired 15m ago'));
    assert.ok(banner.innerHTML.includes('discard leftover'));

    // Global oz mode formats carry-over volume in oz
    app.state.volUnit = 'oz';
    app.renderCarryOverExpiry(at315);
    assert.ok(banner.innerHTML.includes('0.9 oz carryover'));
    app.state.volUnit = 'ml';

    // 4. Stale (> 12h past expiry) hides the top banner automatically
    const atNextMorning = new Date(2026, 11, 18, 6, 0, 0); // 14h after 4:00 PM expiry
    const expStale = app.computeCarryOverExpiry(parsedSingle.feeds, atNextMorning);
    assert.equal(expStale.isStale, true);
    app.renderCarryOverExpiry(atNextMorning);
    assert.ok(banner.className.includes('hidden'));

    // 5. Chained carry-over: 1:00 PM (40 mL Carry Over) -> 1:45 PM (20 mL Carry Over)
    // Clock stays anchored to original bottle start (1:00 PM -> expires 3:00 PM, NOT 3:45 PM!)
    const csvChained = makeCSV([
      ['12/17/2026 13:20:00', '100', '40', '1:00 PM', '', '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
      ['12/17/2026 14:05:00', '40', '20', '1:45 PM', '', '0', '', '', '', '', 'Carry Over', ''],
    ]);
    const parsedChained = app.processCSV(csvChained);
    app.state.feeds = parsedChained.feeds;
    app.state.daily = parsedChained.daily;
    const at230 = new Date(2026, 11, 17, 14, 30, 0);
    const expChain = app.computeCarryOverExpiry(parsedChained.feeds, at230);
    assert.equal(expChain.isChained, true);
    assert.equal(expChain.amountMl, 20);
    assert.equal(expChain.originStartTime.getHours(), 13);
    assert.equal(expChain.originStartTime.getMinutes(), 0);
    assert.equal(expChain.expiresAt.getHours(), 15);
    assert.equal(expChain.expiresAt.getMinutes(), 0);
    assert.equal(expChain.status, 'soon'); // 30m remaining at 2:30 PM
    app.renderCarryOverExpiry(at230);
    assert.ok(banner.innerHTML.includes('Bottle started'));

    // 6. Once consumed by a finished follow-up feed, expiration banner disappears
    const csvConsumed = makeCSV([
      ['12/17/2026 13:20:00', '100', '40', '1:00 PM', '', '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
      ['12/17/2026 14:05:00', '40', '0', '1:45 PM', '', '0', '', '', '', '', '', ''],
    ]);
    const parsedConsumed = app.processCSV(csvConsumed);
    app.state.feeds = parsedConsumed.feeds;
    app.state.daily = parsedConsumed.daily;
    assert.equal(app.computeCarryOverExpiry(parsedConsumed.feeds, at230), null);
    app.renderCarryOverExpiry(at230);
    assert.ok(banner.className.includes('hidden'));

    // 7. Inferred start time (blank Time Started -> Timestamp - 45 min) marks ~ approximate
    const csvInferred = makeCSV([
      ['12/17/2026 14:45:00', '100', '30', '', '', '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ]);
    const parsedInferred = app.processCSV(csvInferred);
    app.state.feeds = parsedInferred.feeds;
    app.state.daily = parsedInferred.daily;
    const expInferred = app.computeCarryOverExpiry(parsedInferred.feeds, at315);
    assert.equal(expInferred.isApprox, true);
    assert.equal(expInferred.expiresAt.getHours(), 16);
    assert.equal(expInferred.expiresAt.getMinutes(), 0);
    app.renderCarryOverExpiry(at315);
    assert.ok(banner.innerHTML.includes('(inferred)'));
  });
});

function createLogSandbox(opts = {}) {
  const LOG_HTML = fs.readFileSync(path.join(ROOT, 'log.html'), 'utf8');
  const LOG_JS = fs.readFileSync(path.join(ROOT, 'log.js'), 'utf8');
  const LOG_HTML_IDS = new Set([...LOG_HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const elements = new Map();
  const storage = new Map();

  function createMockNode(id, initialDataset = {}) {
    const classes = new Set();
    const listeners = new Map();
    return {
      id,
      textContent: '',
      innerHTML: '',
      className: '',
      value: '',
      min: '',
      placeholder: '',
      disabled: false,
      dataset: { ...initialDataset },
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) classes.add(c);
          else classes.delete(c);
        },
        contains: (c) => classes.has(c),
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, evt = {}) {
        (listeners.get(type) || []).forEach((fn) => fn(evt));
      },
      setAttribute() {},
      focus() {},
    };
  }

  function makeEl(id) {
    if (!LOG_HTML_IDS.has(id)) return null;
    if (!elements.has(id)) {
      elements.set(id, createMockNode(id));
    }
    return elements.get(id);
  }

  const volUnitBtns = ['ml', 'oz'].map((v) => createMockNode('', { volUnit: v }));
  const topupPresetChips = ['0', '20', '30', '40', '50', '60'].map((v) =>
    createMockNode('', { topupMl: v })
  );
  const bottlePresetChips = ['85', '90', '95', '100', '105', '110'].map((v) =>
    createMockNode('', { bottleMl: v })
  );
  const nfPresetChips = ['0', '5', '10', '15', '20', '30', '40'].map((v) =>
    createMockNode('', { nf: v })
  );
  const emesisPresetChips = ['', '2', '5', '10', '15', '25'].map((v) =>
    createMockNode('', { emesis: v })
  );
  const timePresetChips = ['15', '20', '30', '40', 'auto45', '60', 'custom'].map((v) =>
    createMockNode('', { timeMode: v })
  );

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
    URLSearchParams,
    setTimeout: opts.fastTimers ? (fn) => { fn(); return 0; } : setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    encodeURIComponent,
    fetch: opts.fetchImpl || (async () => ({ ok: false, text: async () => '' })),
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    window: {
      location: { protocol: 'https:' },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      scrollTo(arg) {
        if (opts.onScrollTo) opts.onScrollTo(arg);
      },
    },
    document: {
      documentElement: {
        getAttribute: () => 'light',
        setAttribute() {},
      },
      activeElement: null,
      head: { appendChild() {} },
      createElement: () => ({}),
      getElementById: (id) => makeEl(id),
      querySelectorAll: (sel) => {
        if (sel === '#log-vol-unit-toggle .seg-btn') {
          return volUnitBtns;
        }
        if (sel === '#topup-ml-chips .log-chip') {
          return [...topupPresetChips, makeEl('topup-to-normal-btn')];
        }
        if (sel === '#bottle-ml-chips .log-chip') {
          return bottlePresetChips;
        }
        if (sel === '#nf-chips .log-chip') {
          return nfPresetChips;
        }
        if (sel === '#emesis-chips .log-chip') {
          return emesisPresetChips;
        }
        if (sel === '#time-chips .log-chip') {
          return timePresetChips;
        }
        return [];
      },
      addEventListener() {},
    },
    __exports: null,
  };

  const instrumented = LOG_JS.replace(
    /document\.addEventListener\('DOMContentLoaded'[\s\S]*?\}\);/,
    `__exports = {
      ENTRIES,
      FORM_OPTIONS,
      parseCSV,
      extractLatestDefaults,
      resolveSubmissionTime,
      buildFormPayload,
      mapFortificationToFormOption,
      mapLeftoverToFormOption,
      applySheetResult,
      renderSettingsUI,
      renderFeedPreview,
      isCarryOverActive,
      evaluatePendingCarryOverTiming,
      getEffectiveBottleAmount,
      setVolUnit,
      mlToUnitVal,
      unitValToMl,
      setScaleMode,
      computeScaleLeftover,
      handleSubmit,
      initControls,
      state,
    };`
  );

  vm.runInNewContext(instrumented, sandbox, { filename: 'log.js' });
  return {
    logApp: sandbox.__exports,
    getEl: makeEl,
    volUnitBtns,
    topupPresetChips,
    bottlePresetChips,
    nfPresetChips,
    emesisPresetChips,
    timePresetChips,
    storage,
    LOG_HTML,
    LOG_JS,
    LOG_HTML_IDS,
  };
}

describe('Bookmarkable Log Feed form (log.html / log.js)', () => {
  it('ensures every getElementById() in log.js matches an id in log.html and cache-busters match', () => {
    const { LOG_HTML, LOG_JS, LOG_HTML_IDS } = createLogSandbox();
    const referenced = new Set([...LOG_JS.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]));
    const missing = [...referenced].filter((id) => !LOG_HTML_IDS.has(id));
    assert.deepEqual(missing, [], `IDs referenced in log.js but missing in log.html: ${missing.join(', ')}`);

    const indexCssV = INDEX_HTML.match(/styles\.css\?v=([^"]+)/)?.[1];
    const indexJsV = INDEX_HTML.match(/app\.js\?v=([^"]+)/)?.[1];
    const logCssV = LOG_HTML.match(/styles\.css\?v=([^"]+)/)?.[1];
    const logJsV = LOG_HTML.match(/log\.js\?v=([^"]+)/)?.[1];
    assert.ok(indexCssV && indexJsV && logCssV && logJsV, 'Expected ?v= cache-busters on HTML assets');
    assert.equal(indexCssV, indexJsV);
    assert.equal(logCssV, indexCssV);
    assert.equal(logJsV, indexCssV);
  });

  it('extracts latest carried-forward settings chronologically mapped to exact Google Form options', () => {
    const { logApp } = createLogSandbox();
    const rows = [
      [
        'Timestamp',
        'Amount in Bottle ',
        'Amount Not Finished',
        'Time Started',
        'Date to count feed for',
        'Emesis (mL)',
        'Additions',
        'Bottle',
        'Nipple',
        'Note',
        'What was done with the leftovers?',
        'Milk Fortification',
      ],
      ['12/11/2026 8:45:00', '108', '10', '3 (8 AM)', '', '0', '', 'Wide', 'P', '', 'Tubed', '24cal'],
      ['12/12/2026 8:45:00', '95', '0', '3 (8 AM)', '', '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
      // Out-of-order backfill for Dec 11 evening should NOT overwrite Dec 12 settings
      ['12/12/2026 10:00:00', '', '5', '7 (8 PM)', '12/11/2026', '0', '', '', '', '', '', ''],
      // Cue-based feed today with blank settings inherits Dec 12 settings
      ['12/13/2026 9:15:00', '', '15', '', '', '5', '', '', '', '', '', ''],
    ];

    const res = logApp.extractLatestDefaults(rows, new Date(2026, 11, 13, 12, 0, 0));
    assert.equal(res.rowCount, 4);
    assert.deepEqual({ ...res.defaults }, {
      bottleAmount: 95,
      leftoverAction: 'Discarded',
      fortification: 'None',
      bottleType: 'Narrow',
      nipple: 'T',
      pendingCarryOverMl: null,
      pendingCarryOverOriginMs: null,
      pendingCarryOverOriginApprox: false,
      pendingCarryOverTimeLabel: '',
      sheetLastBottleAmount: 95,
      sheetLastLeftoverAction: 'Discarded',
    });
    assert.equal(res.today.feeds, 1);
    assert.equal(res.today.totalFedMl, 95);
    assert.equal(res.today.totalPoMl, 80);
    assert.equal(res.today.digestedMl, 75);
  });

  it('handles Carry Over prefill, chained Carry Over, normal-bottle snap-back, and 7 AM cycle boundaries', () => {
    const { logApp } = createLogSandbox();
    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];

    const baseSheet = {
      bottleAmount: 95,
      leftoverAction: 'Discarded',
      fortification: 'None',
      bottleType: 'Narrow',
      nipple: 'T',
      pendingCarryOverMl: null,
      pendingCarryOverOriginMs: null,
      pendingCarryOverOriginApprox: false,
      pendingCarryOverTimeLabel: '',
      sheetLastBottleAmount: 95,
      sheetLastLeftoverAction: 'Discarded',
    };

    // Feed 1: 95 mL offered, 40 mL left -> Carry Over
    const feed1Payload = logApp.buildFormPayload(
      {
        notFinished: '40',
        emesis: '',
        note: 'Paused to burp',
        additions: [],
        timeMode: 'auto45',
        feedLeftoverAction: 'Carry Over',
        sheetDefaults: baseSheet,
        settings: { ...baseSheet },
      },
      new Date(2026, 11, 13, 10, 0, 0)
    );
    assert.equal(feed1Payload.error, null);
    assert.equal(feed1Payload.params.get(logApp.ENTRIES.notFinished), '40');
    assert.equal(feed1Payload.params.get(logApp.ENTRIES.leftoverAction), 'Carry Over');
    assert.equal(feed1Payload.params.get(logApp.ENTRIES.bottleAmount), null);
    assert.equal(feed1Payload.meta.isCarryOver, true);
    assert.equal(feed1Payload.meta.carriedOverMl, 40);
    assert.equal(feed1Payload.meta.effectiveLeftoverAction, 'Carry Over');

    // After Feed 1 is in sheet: normal bottle stays 95, pendingCarryOverMl is 40, Carry Over is non-sticky
    const rowsAfterFeed1 = [
      header,
      ['12/12/2026 9:00:00', '95', '0', '3 (8 AM)', '', '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
      ['12/13/2026 10:00:00', '', '40', '', '', '0', '', '', '', 'Paused', 'Carry Over', ''],
    ];
    const after1 = logApp.extractLatestDefaults(rowsAfterFeed1, new Date(2026, 11, 13, 11, 0, 0));
    assert.equal(after1.defaults.bottleAmount, 95);
    assert.equal(after1.defaults.pendingCarryOverMl, 40);
    assert.equal(after1.defaults.leftoverAction, 'Discarded');
    assert.equal(after1.defaults.sheetLastBottleAmount, 95);
    assert.equal(after1.defaults.sheetLastLeftoverAction, 'Carry Over');
    // Today excludes carried-over 40 mL (55 mL effectively offered & taken PO)
    assert.equal(after1.today.feeds, 1);
    assert.equal(after1.today.totalFedMl, 55);
    assert.equal(after1.today.totalPoMl, 55);
    assert.equal(after1.today.digestedMl, 55);

    // Feed 2: Follow-up prefilled to 40 mL, 10 mL left -> Discarded
    const feed2Payload = logApp.buildFormPayload(
      {
        notFinished: '10',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        feedLeftoverAction: 'Discarded',
        sheetDefaults: after1.defaults,
        settings: { ...after1.defaults, bottleAmount: 40 },
      },
      new Date(2026, 11, 13, 11, 30, 0)
    );
    assert.equal(feed2Payload.error, null);
    assert.equal(feed2Payload.params.get(logApp.ENTRIES.bottleAmount), '40');
    assert.equal(feed2Payload.params.get(logApp.ENTRIES.leftoverAction), 'Discarded');
    assert.equal(feed2Payload.meta.isCarryOver, false);

    // After Feed 2: normal bottle stays 95 (40 <= prevCarryOverMl), pendingCarryOverMl clears, zero double-counting
    const rowsAfterFeed2 = [
      ...rowsAfterFeed1,
      ['12/13/2026 11:30:00', '40', '10', '', '', '0', '', '', '', '', 'Discarded', ''],
    ];
    const after2 = logApp.extractLatestDefaults(rowsAfterFeed2, new Date(2026, 11, 13, 12, 0, 0));
    assert.equal(after2.defaults.bottleAmount, 95);
    assert.equal(after2.defaults.pendingCarryOverMl, null);
    assert.equal(after2.defaults.sheetLastBottleAmount, 40);
    assert.equal(after2.defaults.sheetLastLeftoverAction, 'Discarded');
    assert.equal(after2.today.feeds, 2);
    assert.equal(after2.today.totalFedMl, 95); // 55 + 40 = 95 (no double-counting!)
    assert.equal(after2.today.totalPoMl, 85); // 55 + 30
    assert.equal(after2.today.digestedMl, 85);

    // Feed 3: Snaps back to 95 mL, finished (0 left) -> sends entry.bottleAmount=95 because sheetLastBottleAmount was 40
    const feed3Payload = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        sheetDefaults: after2.defaults,
        settings: { ...after2.defaults, bottleAmount: 95 },
      },
      new Date(2026, 11, 13, 15, 0, 0)
    );
    assert.equal(feed3Payload.error, null);
    assert.equal(feed3Payload.params.get(logApp.ENTRIES.bottleAmount), '95');
    assert.equal(feed3Payload.params.get(logApp.ENTRIES.leftoverAction), null);

    // Chained Carry Over: 95 -> 40 Carry Over -> 15 Carry Over preserves normal 95 mL & sets pending 15 mL
    const rowsChained = [
      ...rowsAfterFeed1,
      ['12/13/2026 11:30:00', '40', '15', '', '', '0', '', '', '', '', 'Carry Over', ''],
    ];
    const afterChained = logApp.extractLatestDefaults(rowsChained, new Date(2026, 11, 13, 12, 0, 0));
    assert.equal(afterChained.defaults.bottleAmount, 95);
    assert.equal(afterChained.defaults.pendingCarryOverMl, 15);
    assert.equal(afterChained.defaults.leftoverAction, 'Discarded');
    assert.equal(afterChained.today.totalFedMl, 80); // 55 + 25 = 80

    // 7 AM cycle boundary in extractLatestDefaults:
    // A 2:00 AM Dec 14 feed belongs to Dec 13's 7 AM cycle (active at 3:00 AM Dec 14, closed after 7:15 AM Dec 14)
    const rowsWithOvernight = [
      ...rowsAfterFeed2,
      ['12/14/2026 2:45:00', '95', '0', '', '', '0', '', '', '', '', '', ''],
    ];
    const at3am = logApp.extractLatestDefaults(rowsWithOvernight, new Date(2026, 11, 14, 3, 0, 0));
    assert.equal(at3am.today.feeds, 3);
    assert.equal(at3am.today.totalFedMl, 190); // 95 + 95
    assert.equal(at3am.today.digestedMl, 180); // 85 + 95

    const at715am = logApp.extractLatestDefaults(rowsWithOvernight, new Date(2026, 11, 14, 7, 15, 0));
    assert.equal(at715am.today.feeds, 0);
    assert.equal(at715am.today.totalFedMl, 0);
    assert.equal(at715am.today.digestedMl, 0);
  });

  it('builds Google Form POST payload omitting unchanged settings and handling midnight rollover', () => {
    const { logApp } = createLogSandbox();
    const baseDefaults = {
      bottleAmount: 95,
      leftoverAction: 'Discarded',
      fortification: 'None',
      bottleType: 'Narrow',
      nipple: 'T',
    };

    // Case 1: Normal feed — unchanged settings omitted, auto45 omits Time Started & Date
    const normal = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: ['Reflux Meds', 'Multivitamin'],
        timeMode: 'auto45',
        sheetDefaults: baseDefaults,
        settings: { ...baseDefaults },
      },
      new Date(2026, 11, 13, 18, 0, 0)
    );
    assert.equal(normal.error, null);
    assert.equal(normal.params.get(logApp.ENTRIES.notFinished), '0');
    assert.equal(normal.params.get(logApp.ENTRIES.timeStarted), null);
    assert.equal(normal.params.get(`${logApp.ENTRIES.feedDateBase}_year`), null);
    assert.equal(normal.params.get(logApp.ENTRIES.emesis), null);
    assert.equal(normal.params.get(logApp.ENTRIES.bottleAmount), null);
    assert.equal(normal.params.get(logApp.ENTRIES.leftoverAction), null);
    assert.equal(normal.params.get(logApp.ENTRIES.fortification), null);
    assert.equal(normal.params.get(logApp.ENTRIES.bottleType), null);
    assert.equal(normal.params.get(logApp.ENTRIES.nipple), null);
    assert.deepEqual(normal.params.getAll(logApp.ENTRIES.additions), ['Reflux Meds', 'Multivitamin']);

    // Case 2: Changed fortification + bottle size, plus 1h ago crossing midnight (12:20 AM Dec 14 -> 11:20 PM Dec 13)
    const midnight = logApp.buildFormPayload(
      {
        notFinished: '12',
        emesis: '5',
        note: 'Sleepy feed',
        additions: [],
        timeMode: '60',
        sheetDefaults: baseDefaults,
        settings: { ...baseDefaults, bottleAmount: 100, fortification: '22cal' },
      },
      new Date(2026, 11, 14, 0, 20, 0)
    );
    assert.equal(midnight.error, null);
    assert.equal(midnight.params.get(logApp.ENTRIES.notFinished), '12');
    assert.equal(midnight.params.get(logApp.ENTRIES.emesis), '5');
    assert.equal(midnight.params.get(logApp.ENTRIES.note), 'Sleepy feed');
    assert.equal(midnight.params.get(logApp.ENTRIES.timeStarted), '11:20 PM');
    assert.equal(midnight.params.get(`${logApp.ENTRIES.feedDateBase}_year`), '2026');
    assert.equal(midnight.params.get(`${logApp.ENTRIES.feedDateBase}_month`), '12');
    assert.equal(midnight.params.get(`${logApp.ENTRIES.feedDateBase}_day`), '13');
    assert.equal(midnight.params.get(logApp.ENTRIES.bottleAmount), '100');
    assert.equal(midnight.params.get(logApp.ENTRIES.fortification), '22cal');
    assert.equal(midnight.params.get(logApp.ENTRIES.bottleType), null);
    assert.equal(midnight.params.get(logApp.ENTRIES.nipple), null);

    // Case 3: Validation rejects missing Amount Not Finished, missing Amount in Bottle, or leftover > bottle
    const missingNf = logApp.buildFormPayload({ notFinished: '', sheetDefaults: baseDefaults, settings: baseDefaults });
    assert.ok(missingNf.error);
    const missingBottle = logApp.buildFormPayload({
      notFinished: '0',
      sheetDefaults: baseDefaults,
      settings: { ...baseDefaults, bottleAmount: null },
    });
    assert.ok(missingBottle.error);
    const overBottle = logApp.buildFormPayload({ notFinished: '120', sheetDefaults: baseDefaults, settings: baseDefaults });
    assert.ok(overBottle.error);

    // Layout check: Amount in Bottle appears front-and-center before Amount Not Finished in log.html
    const { LOG_HTML } = createLogSandbox();
    assert.ok(
      LOG_HTML.indexOf('id="input-bottle-ml"') > 0 &&
        LOG_HTML.indexOf('id="input-bottle-ml"') < LOG_HTML.indexOf('id="input-not-finished"'),
      'Expected Amount in Bottle to appear above Amount Not Finished'
    );
  });

  it('supports dismissible carry-over chip with additive fresh milk top-ups while preserving normal sticky bottle size', () => {
    const { logApp, getEl, topupPresetChips } = createLogSandbox();
    logApp.initControls();

    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];

    // Feed 1: 100 mL normal bottle, 27 mL left -> Carry Over (use current live clock so it is fresh, not expired)
    const now = new Date();
    const recentStart = new Date(now.getTime() - 90 * 60 * 1000);
    const fmtDate = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const fmtTs = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    const fmtClock = (d) => {
      let h = d.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`;
    };
    const rowsAfterFeed1 = [
      header,
      [fmtTs(now), '100', '27', fmtClock(recentStart), fmtDate(recentStart), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ];
    const res1 = logApp.extractLatestDefaults(rowsAfterFeed1, now);
    logApp.applySheetResult(res1);

    // Default MUST be opt-in (NOT auto-attached!), normal 100 mL bottle stays ready, and offer bar is visible
    assert.equal(logApp.isCarryOverActive(), false);
    assert.equal(logApp.getEffectiveBottleAmount(), 100);
    assert.equal(getEl('carryover-chip-row').classList.contains('hidden'), true);
    assert.equal(getEl('carryover-restore-bar').classList.contains('hidden'), false);
    assert.equal(getEl('restore-carryover-btn').classList.contains('hidden'), false);
    assert.equal(getEl('input-bottle-ml').value, '100');
    assert.equal(getEl('tag-bottle-ml').textContent, 'Default');

    // Submitting fresh bottle without opting in sends Used Carryover = No
    const declinedCarry = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        carryOverBaseMl: null,
        addedBottleMl: 0,
        sheetDefaults: logApp.state.sheetDefaults,
        settings: logApp.state.settings,
      },
      now
    );
    assert.equal(declinedCarry.error, null);
    assert.equal(declinedCarry.params.get(logApp.ENTRIES.usedCarryOver), 'No');

    // Parent explicitly taps "+ Use 27 mL carryover" -> chip activates, input starts empty (0 fresh), Top to 100 (+73) shows
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(logApp.isCarryOverActive(), true);
    assert.equal(logApp.getEffectiveBottleAmount(), 27);
    assert.equal(getEl('carryover-chip-row').classList.contains('hidden'), false);
    assert.equal(getEl('carryover-chip-text').textContent, '↳ 27 mL carried over');
    assert.equal(getEl('carryover-total-pill').textContent, 'Total: 27 mL');
    assert.equal(getEl('input-bottle-ml').value, '');
    assert.equal(getEl('bottle-ml-chips').classList.contains('hidden'), true);
    assert.equal(getEl('topup-ml-chips').classList.contains('hidden'), false);
    assert.equal(getEl('topup-to-normal-btn').classList.contains('hidden'), false);
    assert.equal(getEl('topup-to-normal-btn').textContent, 'Top to 100 (+73)');
    assert.equal(getEl('topup-to-normal-btn').dataset.topupMl, '73');
    assert.equal(getEl('tag-bottle-ml').textContent, 'Carry over');
    assert.equal(getEl('bottle-size-pill').textContent, 'of 27 mL bottle');

    // Leftover-only submission (0 added fresh) submits 27 mL and Used Carryover = Yes
    const leftoverOnly = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        carryOverBaseMl: logApp.state.sheetDefaults.pendingCarryOverMl,
        addedBottleMl: logApp.state.addedBottleMl,
        sheetDefaults: logApp.state.sheetDefaults,
        settings: logApp.state.settings,
      },
      now
    );
    assert.equal(leftoverOnly.error, null);
    assert.equal(leftoverOnly.params.get(logApp.ENTRIES.bottleAmount), '27');
    assert.equal(leftoverOnly.params.get(logApp.ENTRIES.usedCarryOver), 'Yes');
    assert.equal(leftoverOnly.meta.bottleAmount, 27);
    assert.equal(leftoverOnly.meta.usedCarryOver, true);
    assert.equal(leftoverOnly.meta.addedFreshMl, 0);

    // Parent adds 60 mL fresh on top in main box -> live equation 27 + 60 = 87 mL
    const bottleInput = getEl('input-bottle-ml');
    bottleInput.value = '60';
    bottleInput.dispatch('input');
    assert.equal(logApp.state.addedBottleMl, 60);
    assert.equal(logApp.getEffectiveBottleAmount(), 87);
    assert.equal(getEl('carryover-total-pill').textContent, '27 + 60 = 87 mL');
    assert.equal(getEl('tag-bottle-ml').textContent, 'Carry over +60');
    assert.equal(getEl('bottle-size-pill').textContent, 'of 87 mL total');

    const toppedUp = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        carryOverBaseMl: logApp.state.sheetDefaults.pendingCarryOverMl,
        addedBottleMl: logApp.state.addedBottleMl,
        sheetDefaults: logApp.state.sheetDefaults,
        settings: logApp.state.settings,
      },
      new Date(2026, 11, 13, 10, 15, 0)
    );
    assert.equal(toppedUp.error, null);
    assert.equal(toppedUp.params.get(logApp.ENTRIES.bottleAmount), '87');
    assert.equal(toppedUp.meta.bottleAmount, 87);
    assert.equal(toppedUp.meta.carryOverBaseMl, 27);
    assert.equal(toppedUp.meta.addedFreshMl, 60);
    assert.equal(toppedUp.meta.sentSettings.includes('87 mL bottle'), false);

    // Tapping "Top to 100 (+73)" sets +73 mL -> total 100 mL (matches sheetLastBottleAmount=100 so bottle param omitted)
    getEl('topup-to-normal-btn').dispatch('click');
    assert.equal(logApp.state.addedBottleMl, 73);
    assert.equal(logApp.getEffectiveBottleAmount(), 100);
    assert.equal(getEl('carryover-total-pill').textContent, '27 + 73 = 100 mL');
    const toppedToNormal = logApp.buildFormPayload(
      {
        notFinished: '0',
        emesis: '',
        note: '',
        additions: [],
        timeMode: 'auto45',
        carryOverBaseMl: logApp.state.sheetDefaults.pendingCarryOverMl,
        addedBottleMl: logApp.state.addedBottleMl,
        sheetDefaults: logApp.state.sheetDefaults,
        settings: logApp.state.settings,
      },
      new Date(2026, 11, 13, 10, 15, 0)
    );
    assert.equal(toppedToNormal.error, null);
    assert.equal(toppedToNormal.meta.bottleAmount, 100);
    assert.equal(toppedToNormal.params.get(logApp.ENTRIES.bottleAmount), null);

    // Dismissing carry-over chip (×) snaps back to normal 100 mL bottle and shows restore bar
    getEl('dismiss-carryover-btn').dispatch('click');
    assert.equal(logApp.isCarryOverActive(), false);
    assert.equal(logApp.getEffectiveBottleAmount(), 100);
    assert.equal(getEl('carryover-chip-row').classList.contains('hidden'), true);
    assert.equal(getEl('bottle-ml-chips').classList.contains('hidden'), false);
    assert.equal(getEl('topup-ml-chips').classList.contains('hidden'), true);
    assert.equal(getEl('carryover-restore-bar').classList.contains('hidden'), false);
    assert.equal(getEl('input-bottle-ml').value, '100');
    assert.equal(getEl('tag-bottle-ml').textContent, 'Default');

    // Re-attaching carry-over restores chip mode cleanly
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(logApp.isCarryOverActive(), true);
    assert.equal(logApp.getEffectiveBottleAmount(), 27);
    assert.equal(getEl('carryover-chip-row').classList.contains('hidden'), false);
    assert.equal(getEl('carryover-restore-bar').classList.contains('hidden'), true);
    assert.equal(getEl('input-bottle-ml').value, '');

    // When diff-to-normal equals a preset chip (40 carryover -> diff 60 to 100), duplicate plain +60 chip hides
    const rowsDiff60 = [
      header,
      [fmtTs(now), '100', '40', fmtClock(recentStart), fmtDate(recentStart), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ];
    logApp.applySheetResult(logApp.extractLatestDefaults(rowsDiff60, now));
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(getEl('topup-to-normal-btn').textContent, 'Top to 100 (+60)');
    const plain60Chip = topupPresetChips.find((c) => c.dataset.topupMl === '60');
    assert.equal(plain60Chip.classList.contains('hidden'), true);

    // Sheet extraction after topped-up carry-over (27 + 60 = 87 mL) within 2h preserves normal 100 mL sticky bottle
    const followUpBaseRows = [
      header,
      ['12/13/2026 10:00:00', '100', '27', '10:00 AM', '12/13/2026', '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ];
    const followUpNow = new Date(2026, 11, 13, 11, 0, 0);
    const rowsAfterTopUp = [
      ...followUpBaseRows,
      ['12/13/2026 11:00:00', '87', '0', '11:00 AM', '12/13/2026', '0', '', '', '', '', '', ''],
    ];
    const afterTopUp = logApp.extractLatestDefaults(rowsAfterTopUp, followUpNow);
    assert.equal(afterTopUp.defaults.bottleAmount, 100);
    assert.equal(afterTopUp.defaults.sheetLastBottleAmount, 87);
    assert.equal(afterTopUp.defaults.pendingCarryOverMl, null);
    assert.equal(afterTopUp.today.totalFedMl, 160); // 73 + 87 = 160 (original 100 + fresh 60, zero double-counting)
    assert.equal(afterTopUp.today.digestedMl, 160);

    // Chained carry-over after top-up (87 mL with 20 mL Carry Over) keeps normal 100 mL and sets pending 20 mL
    const rowsAfterChainedTopUp = [
      ...followUpBaseRows,
      ['12/13/2026 11:00:00', '87', '20', '11:00 AM', '12/13/2026', '0', '', '', '', '', 'Carry Over', ''],
    ];
    const afterChainedTopUp = logApp.extractLatestDefaults(rowsAfterChainedTopUp, followUpNow);
    assert.equal(afterChainedTopUp.defaults.bottleAmount, 100);
    assert.equal(afterChainedTopUp.defaults.pendingCarryOverMl, 20);
    assert.equal(afterChainedTopUp.today.totalFedMl, 140); // 73 + (87 - 20) = 140

    // Validation rejects negative added fresh milk or leftover > (carryover + added)
    const negAdded = logApp.buildFormPayload({
      notFinished: '0',
      carryOverBaseMl: 27,
      addedBottleMl: '-5',
      sheetDefaults: res1.defaults,
      settings: res1.defaults,
    });
    assert.ok(negAdded.error);
    const overTotal = logApp.buildFormPayload({
      notFinished: '90',
      carryOverBaseMl: 27,
      addedBottleMl: '60',
      sheetDefaults: res1.defaults,
      settings: res1.defaults,
    });
    assert.ok(overTotal.error);
  });

  it('supports shorter Time Started chips (15m/20m/30m/40m/~45m/1h), 5m-2h slider, and custom manual entry', () => {
    const { logApp, getEl, timePresetChips, LOG_HTML } = createLogSandbox();
    logApp.initControls();

    // Verify shorter chips and slider exist in log.html (and no expiration UI in the form)
    for (const preset of ['15', '20', '30', '40', 'auto45', '60', 'custom']) {
      assert.ok(LOG_HTML.includes(`data-time-mode="${preset}"`), `Expected time preset ${preset} in log.html`);
    }
    assert.ok(LOG_HTML.includes('id="input-time-slider"'));
    assert.ok(!LOG_HTML.includes('carryover-expiry-banner'), 'Carry-over expiration belongs on dashboard only, not form');

    const slider = getEl('input-time-slider');
    const sliderWrap = getEl('time-slider-wrap');
    const customPanel = getEl('custom-time-panel');

    // Initial auto45 state keeps slider visible at 45
    assert.equal(logApp.state.timeMode, 'auto45');
    assert.equal(sliderWrap.classList.contains('hidden'), false);
    assert.equal(customPanel.classList.contains('hidden'), true);
    assert.equal(slider.value, '45');

    // Tapping 15m chip updates timeMode and syncs slider to 15
    const chip15 = timePresetChips.find((c) => c.dataset.timeMode === '15');
    chip15.dispatch('click');
    assert.equal(logApp.state.timeMode, '15');
    assert.equal(slider.value, '15');
    assert.equal(chip15.classList.contains('active'), true);

    // Dragging slider to 25m updates timeMode='25', unhighlights non-matching chips, and resolves exact clock time
    slider.value = '25';
    slider.dispatch('input');
    assert.equal(logApp.state.timeMode, '25');
    assert.equal(chip15.classList.contains('active'), false);
    const resolved25 = logApp.resolveSubmissionTime({
      timeMode: '25',
      now: new Date(2026, 11, 17, 15, 40, 0),
    });
    assert.equal(resolved25.timeStartedStr, '3:15 PM');
    assert.equal(resolved25.feedDateParts, null);
    assert.ok(resolved25.previewLabel.includes('3:15 PM'));
    assert.ok(resolved25.previewLabel.includes('25m ago'));

    // Switching to Custom hides slider and opens manual time/date pickers prefilled from previous 25m offset
    const chipCustom = timePresetChips.find((c) => c.dataset.timeMode === 'custom');
    chipCustom.dispatch('click');
    assert.equal(logApp.state.timeMode, 'custom');
    assert.equal(sliderWrap.classList.contains('hidden'), true);
    assert.equal(customPanel.classList.contains('hidden'), false);
    assert.ok(getEl('input-custom-time').value.length > 0);
  });

  it('converts form inputs on the fly between oz and mL without rounding drift and always submits canonical mL', async () => {
    const submittedPayloads = [];
    const {
      logApp,
      getEl,
      volUnitBtns,
      bottlePresetChips,
      nfPresetChips,
      emesisPresetChips,
      storage,
      LOG_HTML,
    } = createLogSandbox({
      fastTimers: true,
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          submittedPayloads.push(init.body);
          return { ok: true, text: async () => '' };
        }
        return { ok: false, text: async () => '' };
      },
    });

    assert.ok(LOG_HTML.includes('id="log-vol-unit-toggle"'), 'Expected mL | oz toggle in log.html');
    logApp.initControls();

    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];
    const baseRows = [
      header,
      ['12/18/2026 8:45:00', '95', '0', '', '', '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
    ];
    logApp.applySheetResult(logApp.extractLatestDefaults(baseRows, new Date(2026, 11, 18, 11, 0, 0)));

    const mlBtn = volUnitBtns.find((b) => b.dataset.volUnit === 'ml');
    const ozBtn = volUnitBtns.find((b) => b.dataset.volUnit === 'oz');
    const bottleInput = getEl('input-bottle-ml');
    const nfInput = getEl('input-not-finished');
    const emesisInput = getEl('input-emesis');

    // Exact user workflow with volumetric US fl oz (29.5735 mL/oz):
    // switch to oz -> enter 3.5 oz bottle -> flip back to mL -> bottle turns into 103.5 -> enter 23 mL remaining
    ozBtn.dispatch('click');
    assert.equal(logApp.state.volUnit, 'oz');
    assert.equal(storage.get('po-log-vol-unit'), 'oz');
    assert.equal(getEl('bottle-field-unit').textContent, '(oz)');
    assert.equal(getEl('nf-field-unit').textContent, '(oz)');
    assert.equal(getEl('emesis-field-unit').textContent, '(oz)');
    assert.equal(getEl('bottle-minus-btn').textContent, '−0.5');
    assert.equal(getEl('nf-plus-btn').textContent, '+0.25');
    assert.equal(bottlePresetChips[2].textContent, '3.5');
    assert.equal(bottlePresetChips[2].dataset.bottleMl, '103.5');

    bottleInput.value = '3.5';
    bottleInput.dispatch('input');
    assert.equal(logApp.state.settings.bottleAmount, 103.5);
    assert.equal(getEl('bottle-size-pill').textContent, 'of 3.5 oz (103.5 mL) bottle');

    mlBtn.dispatch('click');
    assert.equal(logApp.state.volUnit, 'ml');
    assert.equal(bottleInput.value, '103.5');
    assert.equal(getEl('bottle-field-unit').textContent, '(mL)');
    assert.equal(getEl('bottle-minus-btn').textContent, '−5');
    assert.equal(getEl('nf-plus-btn').textContent, '+5');

    nfInput.value = '23';
    nfInput.dispatch('input');
    assert.equal(logApp.state.notFinishedMl, 23);
    assert.ok(getEl('log-feed-preview').innerHTML.includes('80.5 / 103.5 mL PO (78%)'));
    assert.ok(getEl('log-feed-preview').innerHTML.includes('80.5 mL digested'));

    // Zero rounding drift round-trip: 23 mL -> 0.78 oz -> back to exact 23 mL (and 103.5 mL -> 3.5 oz -> 103.5 mL)
    ozBtn.dispatch('click');
    assert.equal(bottleInput.value, '3.5');
    assert.equal(nfInput.value, '0.78');
    assert.ok(getEl('log-feed-preview').innerHTML.includes('2.72 / 3.5 oz PO (78%)'));
    assert.ok(getEl('log-feed-preview').innerHTML.includes('2.72 oz (80.5 mL) digested'));
    mlBtn.dispatch('click');
    assert.equal(bottleInput.value, '103.5');
    assert.equal(nfInput.value, '23');
    assert.equal(logApp.state.notFinishedMl, 23);

    // Exact active-unit volumetric oz steppers: bottle ±0.5 oz (3.5 -> 4 -> 3.5), leftover +0.25 oz (7.4 mL), emesis 0.5 oz (14.8 mL)
    ozBtn.dispatch('click');
    getEl('bottle-plus-btn').dispatch('click'); // 3.5 -> 4 oz (118.3 mL)
    assert.equal(bottleInput.value, '4');
    assert.equal(logApp.state.settings.bottleAmount, 118.3);
    getEl('bottle-minus-btn').dispatch('click'); // 4 -> 3.5 oz (103.5 mL)
    assert.equal(bottleInput.value, '3.5');
    assert.equal(logApp.state.settings.bottleAmount, 103.5);

    nfPresetChips[0].dispatch('click'); // 0
    assert.equal(nfInput.value, '0');
    getEl('nf-plus-btn').dispatch('click'); // +0.25 oz (7.4 mL)
    assert.equal(nfInput.value, '0.25');
    assert.equal(logApp.state.notFinishedMl, 7.4);

    const emesisHalfOzChip = emesisPresetChips.find((c) => c.textContent === '0.5');
    assert.ok(emesisHalfOzChip);
    assert.equal(emesisHalfOzChip.dataset.emesis, '14.8');
    emesisHalfOzChip.dispatch('click');
    assert.equal(emesisInput.value, '0.5');
    assert.equal(logApp.state.emesisMl, 14.8);

    // Submitting directly in oz mode posts exact canonical mL to Google Form
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submittedPayloads.length, 1);
    const params = submittedPayloads[0];
    assert.equal(params.get(logApp.ENTRIES.bottleAmount), '103.5');
    assert.equal(params.get(logApp.ENTRIES.notFinished), '7.4');
    assert.equal(params.get(logApp.ENTRIES.emesis), '14.8');

    // Carry-over chip + fresh top-up conversion across volumetric oz <-> mL (27 mL carryover + 1 oz fresh = 56.6 mL)
    const nowCarry = new Date();
    const recentCarryStart = new Date(nowCarry.getTime() - 90 * 60 * 1000);
    const fmtDateC = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const fmtTsC = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    const fmtClockC = (d) => {
      let h = d.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`;
    };
    const carryRows = [
      header,
      [fmtTsC(nowCarry), '103.5', '27', fmtClockC(recentCarryStart), fmtDateC(recentCarryStart), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ];
    logApp.applySheetResult(logApp.extractLatestDefaults(carryRows, nowCarry));
    assert.equal(logApp.isCarryOverActive(), false);
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(logApp.state.volUnit, 'oz');
    assert.equal(getEl('carryover-chip-text').textContent, '↳ 0.91 oz carried over');
    assert.equal(getEl('bottle-field-unit').textContent, '(carryover + fresh oz)');
    assert.equal(getEl('topup-to-normal-btn').textContent, 'Top to 3.5 oz (+2.59)');

    bottleInput.value = '1';
    bottleInput.dispatch('input');
    assert.equal(logApp.state.addedBottleMl, 29.6);
    assert.equal(logApp.getEffectiveBottleAmount(), 56.6);
    assert.equal(getEl('carryover-total-pill').textContent, '0.91 + 1 = 1.91 oz (56.6 mL)');

    mlBtn.dispatch('click');
    assert.equal(bottleInput.value, '29.6');
    assert.equal(getEl('carryover-chip-text').textContent, '↳ 27 mL carried over');
    assert.equal(getEl('carryover-total-pill').textContent, '27 + 29.6 = 56.6 mL');
  });

  it('supports optional scale-weight leftover calculation with remembered bottle tares and never defaults to scale mode', async () => {
    const submittedPayloads = [];
    const { logApp, getEl, volUnitBtns, storage, LOG_HTML } = createLogSandbox({
      fastTimers: true,
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          submittedPayloads.push(init.body);
          return { ok: true, text: async () => '' };
        }
        return { ok: false, text: async () => '' };
      },
    });

    assert.ok(LOG_HTML.includes('id="nf-scale-toggle"'), 'Expected Scale (g) toggle in log.html');
    assert.ok(LOG_HTML.includes('id="scale-tare-bar"'), 'Expected scale tare bar in log.html');
    logApp.initControls();

    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];
    const baseRows = [
      header,
      ['12/18/2026 8:45:00', '95', '0', '', '', '0', '', 'Narrow', 'T', '', 'Discarded', 'None'],
    ];
    logApp.applySheetResult(logApp.extractLatestDefaults(baseRows, new Date(2026, 11, 18, 4, 15, 0)));

    // 1. Scale mode is NEVER on by default
    const scaleToggle = getEl('nf-scale-toggle');
    const scaleBar = getEl('scale-tare-bar');
    const nfChips = getEl('nf-chips');
    const nfInput = getEl('input-not-finished');
    const bottleInput = getEl('input-bottle-ml');
    const glassBtn = getEl('tare-glass-btn');
    const plasticBtn = getEl('tare-plastic-btn');
    const readoutEl = getEl('scale-calc-readout');
    const mlBtn = volUnitBtns.find((b) => b.dataset.volUnit === 'ml');
    const ozBtn = volUnitBtns.find((b) => b.dataset.volUnit === 'oz');

    assert.equal(logApp.state.scaleMode, false);
    assert.equal(scaleBar.classList.contains('hidden'), true);
    assert.equal(nfChips.classList.contains('hidden'), false);
    assert.equal(getEl('nf-field-title').textContent, 'Amount Not Finished');

    // 2. Exact 4 AM workflow: 3 oz bottle -> weigh bottle with leftovers (178 g) -> tap Glass (160 g) -> 18 mL left
    ozBtn.dispatch('click');
    bottleInput.value = '3';
    bottleInput.dispatch('input');
    assert.equal(logApp.state.settings.bottleAmount, 88.7);

    scaleToggle.dispatch('click');
    assert.equal(logApp.state.scaleMode, true);
    assert.equal(scaleBar.classList.contains('hidden'), false);
    assert.equal(nfChips.classList.contains('hidden'), true);
    assert.equal(getEl('nf-field-title').textContent, 'Scale Weight');
    assert.equal(getEl('nf-field-unit').textContent, '(g)');
    assert.equal(getEl('nf-minus-btn').textContent, '−1');
    assert.equal(getEl('nf-plus-btn').textContent, '+1');
    assert.equal(glassBtn.textContent, 'Glass · 160g');
    assert.equal(plasticBtn.textContent, 'Plastic · 54.54g');

    nfInput.value = '178';
    nfInput.dispatch('input');
    assert.ok(readoutEl.innerHTML.includes('178 g'), 'Prompt should echo weight before tare is selected');

    // Submitting without picking Glass/Plastic should block cleanly
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submittedPayloads.length, 0);
    assert.equal(getEl('log-error-title').textContent, 'Select bottle type');

    glassBtn.dispatch('click');
    assert.equal(logApp.state.scaleBottle, 'glass');
    assert.equal(logApp.computeScaleLeftover().leftoverMl, 18);
    assert.ok(readoutEl.innerHTML.includes('178 g − 160 g glass = <strong>0.61 oz (18 mL) left</strong>'));
    assert.ok(getEl('log-feed-preview').innerHTML.includes('2.39 / 3 oz PO (80%)'));
    assert.ok(getEl('log-feed-preview').innerHTML.includes('2.39 oz (70.7 mL) digested'));
    assert.equal(getEl('leftover-inline-row').classList.contains('hidden'), false);

    // 3. Flipping mL <-> oz while in Scale mode keeps input untouched in grams (178) while updating readout/preview units
    mlBtn.dispatch('click');
    assert.equal(nfInput.value, '178');
    assert.equal(getEl('nf-field-unit').textContent, '(g)');
    assert.ok(readoutEl.innerHTML.includes('178 g − 160 g glass = <strong>18 mL left</strong>'));
    assert.ok(getEl('log-feed-preview').innerHTML.includes('70.7 / 88.7 mL PO (80%)'));

    // 4. Below-tare warning & submit guard
    nfInput.value = '150';
    nfInput.dispatch('input');
    assert.equal(logApp.computeScaleLeftover().status, 'below-tare');
    assert.equal(scaleBar.classList.contains('is-warn'), true);
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submittedPayloads.length, 0);
    assert.equal(getEl('log-error-title').textContent, 'Check scale weight');

    // 5. Plastic bottle (54.54 g) + 1 g empty-bottle scale tolerance
    plasticBtn.dispatch('click');
    nfInput.value = '72.54';
    nfInput.dispatch('input');
    assert.equal(logApp.computeScaleLeftover().leftoverMl, 18);
    assert.ok(readoutEl.innerHTML.includes('72.54 g − 54.54 g plastic = <strong>18 mL left</strong>'));

    nfInput.value = '54.5';
    nfInput.dispatch('input');
    assert.equal(logApp.computeScaleLeftover().status, 'ok');
    assert.equal(logApp.computeScaleLeftover().leftoverMl, 0);
    assert.equal(logApp.computeScaleLeftover().clampedEmpty, true);
    assert.ok(readoutEl.innerHTML.includes('empty bottle'));

    // 6. Submitting in Scale mode posts canonical mL (18) AND always resets scale mode back to OFF
    glassBtn.dispatch('click');
    nfInput.value = '178';
    nfInput.dispatch('input');
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submittedPayloads.length, 1);
    assert.equal(submittedPayloads[0].get(logApp.ENTRIES.notFinished), '18');
    assert.equal(submittedPayloads[0].get(logApp.ENTRIES.bottleAmount), '88.7');
    assert.equal(logApp.state.scaleMode, false);
    assert.equal(scaleBar.classList.contains('hidden'), true);
    assert.equal(nfChips.classList.contains('hidden'), false);
    assert.equal(getEl('nf-field-title').textContent, 'Amount Not Finished');

    // 7. Typing weight FIRST (before tapping Scale) adopts it smoothly, and exiting Scale carries leftover back
    nfInput.value = '178';
    nfInput.dispatch('input');
    scaleToggle.dispatch('click');
    assert.equal(logApp.state.scaleMode, true);
    assert.equal(nfInput.value, '178');
    glassBtn.dispatch('click');
    assert.equal(logApp.computeScaleLeftover().leftoverMl, 18);
    scaleToggle.dispatch('click'); // exit Scale -> carries 18 mL into normal mode
    assert.equal(logApp.state.scaleMode, false);
    assert.equal(nfInput.value, '18');
    assert.equal(logApp.state.notFinishedMl, 18);

    // 8. Custom tare weights persist in localStorage and Reset restores 160g / 54.54g
    scaleToggle.dispatch('click');
    getEl('scale-edit-tares-btn').dispatch('click');
    assert.equal(getEl('scale-tare-editor').classList.contains('hidden'), false);
    getEl('input-tare-glass').value = '162.5';
    getEl('input-tare-glass').dispatch('input');
    assert.equal(logApp.state.bottleTares.glass, 162.5);
    assert.equal(glassBtn.textContent, 'Glass · 162.5g');
    assert.equal(JSON.parse(storage.get('po-bottle-tares')).glass, 162.5);
    assert.equal(getEl('scale-reset-tares-btn').classList.contains('hidden'), false);

    getEl('scale-reset-tares-btn').dispatch('click');
    assert.equal(logApp.state.bottleTares.glass, 160);
    assert.equal(logApp.state.bottleTares.plastic, 54.54);
    assert.equal(glassBtn.textContent, 'Glass · 160g');
    assert.equal(getEl('scale-reset-tares-btn').classList.contains('hidden'), true);
  });

  it('uses volume-first today summary, updates carry-over heading to Fresh Milk Added, and scrolls to top on validation errors', async () => {
    const scrollCalls = [];
    const { logApp, getEl } = createLogSandbox({
      onScrollTo: (arg) => scrollCalls.push(arg),
    });
    logApp.initControls();

    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
    ];
    const now = new Date();
    const origin = new Date(now.getTime() - 90 * 60 * 1000);
    const fmtDateL = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const fmtTsL = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    const fmtClockL = (d) => {
      let h = d.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`;
    };
    const rows = [
      header,
      [fmtTsL(now), '100', '27', fmtClockL(origin), fmtDateL(origin), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None'],
    ];
    logApp.applySheetResult(logApp.extractLatestDefaults(rows, now));

    assert.equal(getEl('bottle-field-title').textContent, 'Amount in Bottle');
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(getEl('bottle-field-title').textContent, 'Fresh Milk Added');
    assert.ok(getEl('log-today-summary').textContent.startsWith('Today: '), `Expected volume-first Today summary, got: ${getEl('log-today-summary').textContent}`);
    assert.ok(!getEl('log-today-summary').textContent.includes('kcal'), 'Expected volume-first summary without kcal');

    await logApp.handleSubmit({ preventDefault() {} });
    assert.ok(scrollCalls.length > 0, 'Expected validation error to scroll to top so error banner is visible');
    assert.equal(scrollCalls[0].top, 0);
  });

  it('breaks expired/unused carry-overs strictly, respects explicit Used Carryover Yes/No, and reclassifies unused leftovers', () => {
    const { app, getEl } = createAppSandbox();
    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
      'Used Carryover',
    ];

    // Reproduces real 12/18 & 12/19 patterns:
    // - 8:35 AM (120 mL, 16 Carry Over) -> 11:27 AM (100 mL fresh, 2h 52m later, blank Used Carryover) => MUST UNLINK & reclassify 16 mL expired!
    // - 11:27 AM (78 Carry Over) -> ~11:53 AM (138 mL, 33 Carry Over) -> 1:28 PM (33/33 mL exact match, 2h 01m from 11:27 AM) => MUST LINK via exact-match grace!
    // - 2:58 PM (110 mL, 20 Carry Over) -> 3:40 PM (100 mL, Used Carryover = No) => explicit No unlinks even within 2h!
    // - 3:40 PM (100 mL, 15 Carry Over) -> 5:45 PM (100 mL, Used Carryover = Yes) => explicit Yes links even past 2h!
    const rows = [
      header,
      ['12/18/2026 9:57:00', '120', '16', '8:35 AM', '12/18/2026', '0', '', 'Narrow', '1', '', 'Carry Over', 'None', ''],
      ['12/18/2026 12:39:00', '100', '78', '11:27 AM', '12/18/2026', '0', '', '', '', '', 'Carry Over', '', ''],
      ['12/18/2026 12:38:00', '138', '33', '', '12/18/2026', '0', '', '', '', '', 'Carry Over', '', ''],
      ['12/18/2026 13:38:00', '33', '0', '1:28 PM', '12/18/2026', '0', '', '', '', '', '', '', ''],
      ['12/18/2026 16:02:00', '110', '20', '2:58 PM', '12/18/2026', '0', '', '', '', '', 'Carry Over', '', ''],
      ['12/18/2026 16:25:00', '100', '15', '3:40 PM', '12/18/2026', '0', '', '', '', '', 'Carry Over', '', 'No'],
      ['12/18/2026 18:10:00', '100', '0', '5:45 PM', '12/18/2026', '0', '', '', '', '', '', '', 'Yes'],
    ];

    const { feeds, daily } = app.processRows(rows);
    assert.equal(feeds.length, 7);

    // 1. 8:35 AM expired carryover (16 mL) reclassified as discarded/expired, NOT chained into 11:27 AM
    assert.equal(feeds[0].carryOverUnused, true);
    assert.equal(feeds[0].carryOverExpired, true);
    assert.equal(feeds[0].amountCarriedOver, 0);
    assert.equal(feeds[0].amountDiscarded, 16);
    assert.equal(feeds[0].amountEffectiveBottle, 120);
    assert.ok(Math.abs(feeds[0].pctPO - 104 / 120) < 1e-6);
    assert.equal(feeds[1].carriedInAmount, 0);

    // 2. 11:27 AM -> ~11:53 AM -> 1:28 PM (33/33 mL exact match at 2h 01m) stays linked as one 3-step chain
    assert.equal(feeds[2].carriedInAmount, 78);
    assert.equal(feeds[3].carriedInAmount, 33);

    // 3. Explicit Used Carryover = No breaks 2:58 PM -> 3:40 PM even within 2h
    assert.equal(feeds[4].carryOverUnused, true);
    assert.equal(feeds[4].carryOverExpired, false);
    assert.equal(feeds[4].amountDiscarded, 20);
    assert.equal(feeds[5].carriedInAmount, 0);

    // 4. Explicit Used Carryover = Yes links 3:40 PM -> 5:45 PM even past 2h
    assert.equal(feeds[5].carryOverUnused, false);
    assert.equal(feeds[5].amountCarriedOver, 15);
    assert.equal(feeds[6].carriedInAmount, 15);

    // 5. Expiry clock on a fresh bottle (11:27 AM) after expired 8:35 AM stays anchored to 11:27 AM (NOT 8:35 AM!)
    const freshAfterExpired = app.processRows(rows.slice(0, 3));
    const exp = app.computeCarryOverExpiry(freshAfterExpired.feeds, new Date(2026, 11, 18, 12, 0, 0));
    assert.equal(exp.isChained, false);
    assert.equal(exp.originStartTime.getHours(), 11);
    assert.equal(exp.originStartTime.getMinutes(), 27);
    assert.equal(exp.expiresAt.getHours(), 13);
    assert.equal(exp.expiresAt.getMinutes(), 27);

    // 6. Expanded summary renders "16 mL expired" and "20 mL unused" without duplicating "disc."
    app.state.feeds = feeds;
    app.state.daily = daily;
    app.state.expandedDays.add('2026-12-18');
    app.renderTable();
    const tableHtml = getEl('summary-tbody').innerHTML;
    assert.ok(tableHtml.includes('16 mL expired'));
    assert.ok(tableHtml.includes('20 mL unused'));
    assert.ok(!tableHtml.includes('16 mL disc.'));
    assert.ok(!tableHtml.includes('20 mL disc.'));
  });

  it('guards log.html against expired carryover on opt-in and asks Are you sure if start time changes to expired', async () => {
    const submitted = [];
    const { logApp, getEl, timePresetChips } = createLogSandbox({
      fastTimers: true,
      fetchImpl: async (url, init) => {
        if (init && init.method === 'POST') {
          submitted.push(init.body);
          return { ok: true, text: async () => '' };
        }
        return { ok: false, text: async () => '' };
      },
    });
    logApp.initControls();

    const header = [
      'Timestamp',
      'Amount in Bottle ',
      'Amount Not Finished',
      'Time Started',
      'Date to count feed for',
      'Emesis (mL)',
      'Additions',
      'Bottle',
      'Nipple',
      'Note',
      'What was done with the leftovers?',
      'Milk Fortification',
      'Used Carryover',
    ];
    const fmtTs = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    const fmtClock = (d) => {
      let h = d.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`;
    };

    const fmtDate = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
    const now = new Date();
    // 1. Expired carryover (started 3h ago) -> offer bar says expired and hides "+ Use carryover" button
    const threeHoursAgo = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    logApp.applySheetResult(
      logApp.extractLatestDefaults(
        [header, [fmtTs(threeHoursAgo), '100', '20', fmtClock(threeHoursAgo), fmtDate(threeHoursAgo), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None', '']],
        now
      )
    );
    assert.equal(logApp.isCarryOverActive(), false);
    assert.equal(getEl('carryover-restore-bar').classList.contains('hidden'), false);
    assert.equal(getEl('carryover-restore-bar').classList.contains('is-expired'), true);
    assert.equal(getEl('restore-carryover-btn').classList.contains('hidden'), true);

    // 2. Carryover started 1h 45m ago -> valid for default ~45m ago (1h after origin), so offer button IS shown
    const borderStart = new Date(now.getTime() - 105 * 60 * 1000);
    logApp.applySheetResult(
      logApp.extractLatestDefaults(
        [header, [fmtTs(borderStart), '100', '20', fmtClock(borderStart), fmtDate(borderStart), '0', '', 'Narrow', 'T', '', 'Carry Over', 'None', '']],
        now
      )
    );
    assert.equal(getEl('restore-carryover-btn').classList.contains('hidden'), false);
    getEl('restore-carryover-btn').dispatch('click');
    assert.equal(logApp.isCarryOverActive(), true);
    assert.equal(getEl('carryover-expired-warn').classList.contains('hidden'), true);

    // Change Time Started to a custom time 3h AFTER origin -> warning shows & submit blocks with "Are you sure..."
    const customTimeEl = getEl('input-custom-time');
    const customDateEl = getEl('input-custom-date');
    const expiredChoice = new Date(borderStart.getTime() + 180 * 60 * 1000);
    customTimeEl.value = `${String(expiredChoice.getHours()).padStart(2, '0')}:${String(expiredChoice.getMinutes()).padStart(2, '0')}`;
    customDateEl.value = `${expiredChoice.getFullYear()}-${String(expiredChoice.getMonth() + 1).padStart(2, '0')}-${String(expiredChoice.getDate()).padStart(2, '0')}`;
    timePresetChips.find((c) => c.dataset.timeMode === 'custom').dispatch('click');

    assert.equal(getEl('carryover-expired-warn').classList.contains('hidden'), false);
    assert.ok(getEl('carryover-expired-warn-text').textContent.includes('are you sure'));

    getEl('input-not-finished').value = '0';
    getEl('input-not-finished').dispatch('input');
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submitted.length, 0);
    assert.ok(getEl('log-error-title').textContent.includes('Are you sure'));

    // Clicking "Yes, I used it" lets the parent override intentionally and posts Used Carryover = Yes
    getEl('carryover-expired-confirm-btn').dispatch('click');
    await logApp.handleSubmit({ preventDefault() {} });
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].get(logApp.ENTRIES.usedCarryOver), 'Yes');
  });
});

if (process.env.LIVE_SHEET === '1') {
  describe('Live Google Sheet smoke test', () => {
    it('fetches, parses, and renders the live feeding log without errors', async () => {
      const res = await fetch(`${LIVE_CSV_URL}&_=${Date.now()}`);
      assert.equal(res.ok, true, `Live sheet HTTP error: ${res.status}`);
      const csv = await res.text();
      assert.ok(!csv.trim().startsWith('<!DOCTYPE'), 'Expected CSV, got HTML login/error page');

      const { app, charts, getEl } = createAppSandbox();
      app.initControls();
      const parsed = app.processCSV(csv);
      assert.ok(parsed.feeds.length > 0);
      assert.ok(parsed.daily.length > 0);

      app.state.feeds = parsed.feeds;
      app.state.daily = parsed.daily;
      app.state.regression = parsed.regression;
      app.renderAll();

      // Core charts rendered in default mL mode — verify exact digested + emesis totals
      assert.ok(charts['chart-digested']);
      assert.ok(charts['chart-emesis-held']);
      const visible = parsed.daily.slice(-7);
      const ch = charts['chart-digested'];
      const barDatasets = ch.data.datasets.filter((d) => d.type === 'bar');
      visible.forEach((day, i) => {
        const sum = barDatasets.reduce((acc, ds) => acc + ds.data[i], 0);
        const expected = Math.round(day.totalDigested) + Math.round(day.emesis);
        assert.ok(
          Math.abs(sum - expected) <= 1,
          `Live digested+emesis total mismatch on ${day.dateKey}: ${sum} vs ${expected}`
        );
      });

      // Global oz mode renders cleanly against live data
      app.state.volUnit = 'oz';
      app.renderAll();
      assert.equal(getEl('intake-vol-btn').textContent, 'oz');
      assert.equal(charts['chart-emesis-held'].data.datasets[1].label, 'Emesis (oz)');
      app.state.volUnit = 'ml';
      app.renderAll();

      // Archival drawer opens and renders cleanly against live data
      const drawer = getEl('archive-drawer');
      drawer.open = true;
      drawer.dispatch('toggle');
      assert.ok(charts['chart-po-ranges']);
      assert.ok(charts['chart-fortification']);
      assert.ok(charts['chart-emesis-by-slot']);

      // Also verify log.js extracts valid Google Form defaults from the live sheet
      const { logApp } = createLogSandbox();
      const logDefaults = logApp.extractLatestDefaults(logApp.parseCSV(csv));
      assert.ok(logDefaults.rowCount > 0);
      assert.ok(logDefaults.defaults.bottleAmount > 0, 'Expected live bottle amount default');
      assert.ok(logApp.FORM_OPTIONS.leftoverAction.includes(logDefaults.defaults.leftoverAction));
      assert.ok(logApp.FORM_OPTIONS.fortification.includes(logDefaults.defaults.fortification));
      assert.ok(logApp.FORM_OPTIONS.bottleType.includes(logDefaults.defaults.bottleType));
      assert.ok(logApp.FORM_OPTIONS.nipple.includes(logDefaults.defaults.nipple));
    });
  });
}
