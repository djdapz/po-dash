import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeFeedAndDailyMetrics } from '../../packages/shared/dist/index.js';
import {
  compareDailyParity,
  parseSheetCsvViaAppJs,
  transformSheetFeedsToDbRecords,
} from '../lib/sheetAdapter.mjs';

function makeCsv(rows) {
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
    'Used Carryover',
    'Milk Fortification',
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

describe('Sheet -> Postgres adapter parity', () => {
  it('achieves zero daily discrepancies across carry-forward, morning cycle, carry-over chains, expiry, backfill, and fortification', () => {
    const csv = makeCsv([
      // Day 1 normal feed with blank fortification + additions tags
      [
        '12/17/2026 8:45:00',
        '100',
        '10',
        '8:00 AM',
        '12/17/2026',
        '5',
        'Reflux Meds, Veg Oil',
        'Wide',
        'P',
        '',
        'Tubed',
        '',
        'Unfortified',
      ],
      // Day 1 Carry Over (25 mL left) -> chained continuation 60 min later
      [
        '12/17/2026 11:45:00',
        '100',
        '25',
        '11:00 AM',
        '12/17/2026',
        '0',
        '',
        '',
        '',
        '',
        'Carry Over',
        '',
        '24cal',
      ],
      [
        '12/17/2026 12:30:00',
        '65',
        '15',
        '12:00 PM',
        '12/17/2026',
        '0',
        '',
        '',
        '',
        'Finished remainder',
        'Carry Over',
        'Yes',
        '',
      ],
      // Second step of chain: leftover 15 mL used with exact-volume bottle 90m later
      [
        '12/17/2026 2:10:00',
        '15',
        '0',
        '1:30 PM',
        '12/17/2026',
        '0',
        '',
        '',
        '',
        '',
        '',
        'Yes',
        '',
      ],
      // Expired unused Carry Over (next feed starts 3h later with blank Used Carryover)
      [
        '12/17/2026 5:45:00',
        '100',
        '30',
        '5:00 PM',
        '12/17/2026',
        '0',
        '',
        '',
        '',
        '',
        'Carry Over',
        '',
        '',
      ],
      [
        '12/17/2026 8:45:00',
        '100',
        '20',
        '8:00 PM',
        '12/17/2026',
        '10',
        'Long historical prose note written inside additions column.',
        '',
        '',
        '',
        'Discarded',
        '',
        '',
      ],
      // Out-of-order backfilled morning feed (< 7 AM rolls onto 12/17 cycle)
      [
        '12/18/2026 9:00:00',
        '',
        '0',
        '4:30 AM',
        '',
        '0',
        '',
        '',
        '',
        'Backfilled overnight',
        '',
        'No',
        '',
      ],
      // Blank Time Started on Day 2 (infers -45m -> 8:15 AM)
      [
        '12/18/2026 9:00:00',
        '105',
        '5',
        '',
        '',
        '0',
        '',
        'Narrow',
        '1',
        '',
        'Tubed',
        '',
        '22cal',
      ],
    ]);

    const sheet = parseSheetCsvViaAppJs(csv);
    const transformed = transformSheetFeedsToDbRecords(sheet.feeds, {
      childId: '11111111-1111-4111-8111-111111111111',
      timeZone: 'America/Chicago',
    });

    assert.equal(transformed.records.length, sheet.feeds.length);
    assert.equal(transformed.linkedCarryOvers, 2);
    assert.equal(transformed.defaults.defaultBottleMl, 105);
    assert.equal(transformed.defaults.defaultLeftoverAction, 'tubed');
    assert.equal(transformed.defaults.defaultFortificationKcal, 22);
    assert.equal(transformed.defaults.defaultBottleType, 'Narrow');
    assert.equal(transformed.defaults.defaultNippleType, '1');

    // Verify historical prose moved cleanly out of additions into note
    const proseFeed = transformed.records.find((r) => r.note && r.note.includes('prose note'));
    assert.ok(proseFeed);
    assert.deepEqual(proseFeed.additions, []);

    const dbMetrics = computeFeedAndDailyMetrics(transformed.records);
    const parity = compareDailyParity(sheet.daily, dbMetrics.daily);

    assert.equal(
      parity.ok,
      true,
      `Expected 0 parity discrepancies, got: ${JSON.stringify(parity.discrepancies)}`
    );
    assert.equal(parity.daysCompared, 2);
  });
});
