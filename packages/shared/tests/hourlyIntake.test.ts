import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  circularHourDistance,
  computeFeedAndDailyMetrics,
  computeHourlyIntakeProfile,
  formatHourLabel,
  hourToSlotIndex,
  slotIndexToHour,
  type ChildProfile,
  type FeedRecord,
} from '../src/index.js';

const TEST_CHILD: ChildProfile = {
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'siena',
  name: 'Siena',
  dob: '2026-10-01',
  timezone: 'America/Chicago',
  dayStartHour: 7,
  nicuDailyGoalMl: 800,
  overnightFeedsPlanned: 2,
  defaultBottleMl: 120,
  defaultLeftoverAction: 'discarded',
  defaultFortificationKcal: 22,
  defaultBottleType: 'Wide',
  defaultNippleType: 'P',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function makeFeed(id: string, startedAt: string, bottleMl: number, notFinishedMl = 0): FeedRecord {
  return {
    id,
    childId: TEST_CHILD.id,
    startedAt,
    startedAtInferred: false,
    cycleDate: startedAt.slice(0, 10),
    legacySlotCode: null,
    bottleMl,
    notFinishedMl,
    leftoverAction: notFinishedMl > 0 ? 'discarded' : null,
    emesisMl: 0,
    parentFeedId: null,
    usedCarryover: null,
    carryoverUsedMl: 0,
    carryoverExpiredOverride: false,
    fortificationKcal: 22,
    bottleType: 'Wide',
    nippleType: 'P',
    additions: [],
    note: null,
    loggedAt: startedAt,
    updatedAt: startedAt,
    deletedAt: null,
    legacySheetRow: null,
    createdBy: null,
    updatedBy: null,
  };
}

describe('@po/shared hourly usual-intake profile', () => {
  it('maps cycle slots and hours cleanly and computes circular hour distance', () => {
    assert.equal(slotIndexToHour(0, 7), 7);
    assert.equal(slotIndexToHour(7, 7), 14);
    assert.equal(slotIndexToHour(19, 7), 2);
    assert.equal(hourToSlotIndex(7, 7), 0);
    assert.equal(hourToSlotIndex(14, 7), 7);
    assert.equal(hourToSlotIndex(2, 7), 19);
    assert.equal(formatHourLabel(0), '12 AM');
    assert.equal(formatHourLabel(12), '12 PM');
    assert.equal(formatHourLabel(14, true), '2p');
    assert.equal(circularHourDistance(23, 1), 2);
    assert.equal(circularHourDistance(22.5, 0.5), 2);
  });

  it('uses only the last 7 cycle days and distinguishes afternoon vs overnight intake', () => {
    const raw: FeedRecord[] = [
      // Day 1 (10 days old — MUST be excluded by 7-day window)
      makeFeed('00000000-0000-4000-8000-000000000101', '2026-12-10T20:00:00.000Z', 220, 0),
    ];

    // 7 recent days (Dec 14..Dec 20 CST): 2 PM = 115 mL PO, 2 AM = 80 mL PO
    for (let d = 14; d <= 20; d++) {
      const dd = String(d).padStart(2, '0');
      const nextDd = String(d + 1).padStart(2, '0');
      // 2 PM CST = 20:00 UTC
      raw.push(makeFeed(`00000000-0000-4000-8000-0000000002${dd}`, `2026-12-${dd}T20:00:00.000Z`, 125, 10));
      // 2 AM CST next morning = 08:00 UTC (belongs to cycleDate Dec dd)
      raw.push({
        ...makeFeed(`00000000-0000-4000-8000-0000000003${dd}`, `2026-12-${nextDd}T08:00:00.000Z`, 100, 20),
        cycleDate: `2026-12-${dd}`,
      });
    }

    // Add a 0 mL pure carry-over row (should be excluded)
    raw.push({
      ...makeFeed('00000000-0000-4000-8000-000000000999', '2026-12-20T20:15:00.000Z', 50, 50),
      leftoverAction: 'carry_over',
    });

    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone, { days: 7 });

    assert.equal(profile.dayCount, 7);
    assert.equal(profile.feedCount, 14);
    assert.equal(profile.buckets.length, 24);

    const b2pm = profile.buckets[hourToSlotIndex(14, 7)];
    const b2am = profile.buckets[hourToSlotIndex(2, 7)];
    assert.equal(b2pm.hour, 14);
    assert.equal(b2am.hour, 2);
    assert.ok(b2pm.smoothMl > 110 && b2pm.smoothMl < 120, `Expected ~115 mL at 2 PM, got ${b2pm.smoothMl}`);
    assert.ok(b2am.smoothMl > 75 && b2am.smoothMl < 85, `Expected ~80 mL at 2 AM, got ${b2am.smoothMl}`);
    assert.equal(b2pm.directCount, 7);
    assert.equal(b2pm.suggestedPourMl, 120); // 115 + 5 -> 120 mL (4.0 oz)
    assert.equal(b2am.suggestedPourMl, 90);  // 80 + 5 -> 90 mL (3.0 oz)
  });

  it('sizes suggested bottles from the 80th percentile high end instead of the average', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000501', '2026-12-16T20:00:00.000Z', 125, 30), // 95 mL PO
      makeFeed('00000000-0000-4000-8000-000000000502', '2026-12-17T20:00:00.000Z', 125, 20), // 105 mL PO
      makeFeed('00000000-0000-4000-8000-000000000503', '2026-12-18T20:00:00.000Z', 125, 15), // 110 mL PO
      makeFeed('00000000-0000-4000-8000-000000000504', '2026-12-19T20:00:00.000Z', 125, 0),  // 125 mL PO
      makeFeed('00000000-0000-4000-8000-000000000505', '2026-12-20T20:00:00.000Z', 125, 0),  // 125 mL PO
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone, { days: 7 });
    const b2pm = profile.buckets[hourToSlotIndex(14, 7)];

    assert.ok(b2pm.smoothMl < 115, `Mean should be ~112 mL, got ${b2pm.smoothMl}`);
    assert.equal(b2pm.nearbyP80Ml, 125);
    assert.equal(b2pm.suggestedPourMl, 135); // 125 + 5 -> 135 mL (4.5 oz), NOT 120 mL!
  });

  it('smoothly wraps overnight feeds across midnight (11 PM and 1 AM blend at 12 AM)', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000401', '2026-12-21T05:00:00.000Z', 90, 0), // 11 PM CST
      makeFeed('00000000-0000-4000-8000-000000000402', '2026-12-21T07:00:00.000Z', 70, 0), // 1 AM CST
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone);

    const midnight = profile.buckets[hourToSlotIndex(0, 7)];
    assert.equal(midnight.nearbyCount, 2);
    assert.ok(
      Math.abs(midnight.smoothMl - 80) < 0.5,
      `Expected ~80 mL midpoint at 12 AM, got ${midnight.smoothMl}`
    );
  });

  it('excludes carryover continuation feeds from curve and sizing while keeping them in excludedSamples', () => {
    const baseRaw: FeedRecord[] = [
      // Parent feed at 9:30 AM CST (15:30 UTC) leaving 30 mL carryover
      {
        ...makeFeed('00000000-0000-4000-8000-000000000701', '2026-12-20T15:30:00.000Z', 120, 30),
        leftoverAction: 'carry_over',
      },
      // Normal feeds at 11:00 AM CST (17:00 UTC) across 3 days (Dec 20 marked usedCarryover: false so it is not legacy-linked to 0701 when testing baseline)
      makeFeed('00000000-0000-4000-8000-000000000702', '2026-12-18T17:00:00.000Z', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000703', '2026-12-19T17:00:00.000Z', 120, 10),
      {
        ...makeFeed('00000000-0000-4000-8000-000000000704', '2026-12-20T17:00:00.000Z', 120, 5),
        usedCarryover: false,
      },
      // Expired carryover parent (12:00 PM CST -> 3:00 PM CST is 3h later)
      {
        ...makeFeed('00000000-0000-4000-8000-000000000705', '2026-12-19T18:00:00.000Z', 120, 25),
        leftoverAction: 'carry_over',
      },
      // Fresh bottle after expired carryover MUST stay included
      makeFeed('00000000-0000-4000-8000-000000000706', '2026-12-19T21:00:00.000Z', 120, 0),
    ];

    const baselineMetrics = computeFeedAndDailyMetrics(baseRaw);
    const baseline = computeHourlyIntakeProfile(
      baselineMetrics.feeds,
      baselineMetrics.daily,
      TEST_CHILD.timezone,
      { days: 7 }
    );

    const withCarryovers: FeedRecord[] = [
      ...baseRaw,
      // Explicit parentFeedId continuation at 11:00 AM CST (finishing 30 mL)
      {
        ...makeFeed('00000000-0000-4000-8000-000000000711', '2026-12-20T17:00:00.000Z', 30, 0),
        parentFeedId: '00000000-0000-4000-8000-000000000701',
        usedCarryover: true,
        carryoverUsedMl: 30,
      },
      // Parent for legacy adjacency-linked carryover at 1:30 PM CST (19:30 UTC)
      {
        ...makeFeed('00000000-0000-4000-8000-000000000712', '2026-12-18T19:30:00.000Z', 110, 20),
        leftoverAction: 'carry_over',
      },
      // Legacy unlinked continuation (no parentFeedId / usedCarryover) 45 min later -> carriedInAmount > 0
      makeFeed('00000000-0000-4000-8000-000000000713', '2026-12-18T20:15:00.000Z', 20, 0),
      // Flagged usedCarryover=true without parentFeedId at 11:00 AM CST
      {
        ...makeFeed('00000000-0000-4000-8000-000000000714', '2026-12-18T17:05:00.000Z', 25, 0),
        usedCarryover: true,
      },
    ];

    // Also compare against a version with ONLY the added parent (0712) to verify zero impact of 0711/0713/0714
    const withoutContinuationsMetrics = computeFeedAndDailyMetrics([
      ...baseRaw,
      {
        ...makeFeed('00000000-0000-4000-8000-000000000712', '2026-12-18T19:30:00.000Z', 110, 20),
        leftoverAction: 'carry_over',
      },
    ]);
    const expected = computeHourlyIntakeProfile(
      withoutContinuationsMetrics.feeds,
      withoutContinuationsMetrics.daily,
      TEST_CHILD.timezone,
      { days: 7 }
    );

    const { feeds, daily } = computeFeedAndDailyMetrics(withCarryovers);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone, { days: 7 });

    assert.equal(profile.feedCount, expected.feedCount);
    assert.equal(profile.excludedFeedCount, 3);
    assert.equal(profile.excludedCarryOverCount, 3);
    assert.equal(profile.excludedSnackCount, 0);
    assert.equal(profile.excludedSamples.length, 3);
    assert.ok(profile.excludedSamples.every((s) => s.isCarryOverContinuation));
    assert.ok(profile.excludedSamples.every((s) => s.exclusionReason === 'carryover'));
    assert.ok(profile.excludedSamples.every((s) => !s.isSnack));
    assert.ok(profile.samples.every((s) => !s.isCarryOverContinuation));
    assert.ok(profile.samples.every((s) => s.exclusionReason === null));

    // Parent feed (9:30 AM) and fresh bottle after expired carryover (3:00 PM) remain included
    const sampleIds = new Set(profile.samples.map((s) => s.id));
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000000701'));
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000000706'));
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000000712'));

    const excludedIds = new Set(profile.excludedSamples.map((s) => s.id));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000000711'));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000000713'));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000000714'));

    // 11 AM bucket is completely unaffected by the 30 mL / 25 mL carryover finishes
    const idx11am = hourToSlotIndex(11, 7);
    assert.equal(profile.buckets[idx11am].smoothMl, expected.buckets[idx11am].smoothMl);
    assert.equal(profile.buckets[idx11am].nearbyCount, expected.buckets[idx11am].nearbyCount);
    assert.equal(profile.buckets[idx11am].nearbyMinMl, expected.buckets[idx11am].nearbyMinMl);
    assert.equal(profile.buckets[idx11am].nearbyMaxMl, expected.buckets[idx11am].nearbyMaxMl);
    assert.equal(profile.buckets[idx11am].nearbyP80Ml, expected.buckets[idx11am].nearbyP80Ml);
    assert.equal(profile.buckets[idx11am].suggestedPourMl, expected.buckets[idx11am].suggestedPourMl);
    assert.equal(baseline.excludedFeedCount, 0);
  });

  it('identifies and excludes snack/top-off/bridge feeds while keeping overnight and low-appetite meals', () => {
    const baseRaw: FeedRecord[] = [
      // Normal daytime meals (120 mL bottle, 110–120 mL PO, >= 3h gaps)
      makeFeed('00000000-0000-4000-8000-000000001001', '2026-12-18T14:00:00.000Z', 120, 0),  // 8 AM CST
      makeFeed('00000000-0000-4000-8000-000000001002', '2026-12-18T17:00:00.000Z', 120, 5),  // 11 AM CST
      makeFeed('00000000-0000-4000-8000-000000001003', '2026-12-18T20:00:00.000Z', 120, 10), // 2 PM CST
      makeFeed('00000000-0000-4000-8000-000000001004', '2026-12-19T14:00:00.000Z', 120, 0),  // 8 AM CST
      makeFeed('00000000-0000-4000-8000-000000001005', '2026-12-19T17:00:00.000Z', 120, 0),  // 11 AM CST
      makeFeed('00000000-0000-4000-8000-000000001006', '2026-12-19T20:00:00.000Z', 120, 10), // 2 PM CST
      // Non-snacks that MUST stay included:
      // 1) Smaller overnight bottle (80 mL bottle, 80 mL PO, 4h+ gap)
      makeFeed('00000000-0000-4000-8000-000000001010', '2026-12-19T08:00:00.000Z', 80, 0),   // 2 AM CST
      // 2) Low-appetite regular-gap feed (120 mL bottle, 70 mL PO, 3h gap)
      makeFeed('00000000-0000-4000-8000-000000001011', '2026-12-19T23:00:00.000Z', 120, 50), // 5 PM CST
      // 3) Short-gap full meal (120 mL bottle, 110 mL PO, 90m after 1004)
      makeFeed('00000000-0000-4000-8000-000000001012', '2026-12-20T14:00:00.000Z', 120, 0),  // 8 AM CST
      makeFeed('00000000-0000-4000-8000-000000001013', '2026-12-20T15:30:00.000Z', 120, 10), // 9:30 AM CST (90m gap, 110 PO)
      // 4) Negated snack note (must stay included)
      {
        ...makeFeed('00000000-0000-4000-8000-000000001014', '2026-12-20T19:00:00.000Z', 120, 30), // 1 PM CST (3.5h gap, 90 PO)
        note: 'Not a snack, just sleepy',
      },
      // 5) Full-volume feed mentioning snack (must stay included)
      {
        ...makeFeed('00000000-0000-4000-8000-000000001015', '2026-12-20T22:30:00.000Z', 120, 0), // 4:30 PM CST (3.5h gap, 120 PO)
        note: 'Ate full bottle after earlier snack',
      },
    ];

    const baselineMetrics = computeFeedAndDailyMetrics(baseRaw);
    const baseline = computeHourlyIntakeProfile(
      baselineMetrics.feeds,
      baselineMetrics.daily,
      TEST_CHILD.timezone,
      { days: 7 }
    );
    assert.equal(baseline.excludedSnackCount, 0);

    const withSnacks: FeedRecord[] = [
      ...baseRaw,
      // Snack 1: Small intentional pour (45 mL bottle, 45 mL PO, long gap)
      makeFeed('00000000-0000-4000-8000-000000001021', '2026-12-19T02:00:00.000Z', 45, 0),   // 8 PM CST (6h after 2 PM)
      // Snack 2: Short-gap snack from full-sized bottle (120 mL bottle, 50 mL PO, 75m after 1002)
      makeFeed('00000000-0000-4000-8000-000000001022', '2026-12-18T18:15:00.000Z', 120, 70), // 12:15 PM CST
      // Snack 3: Borderline bridge bottle (80 mL bottle, 75 mL PO, 125m after 1005)
      makeFeed('00000000-0000-4000-8000-000000001023', '2026-12-19T19:05:00.000Z', 80, 5),   // 1:05 PM CST (125m after 11 AM)
      // Snack 4: Explicit note ('bedtime top off', 80 mL PO, regular gap)
      {
        ...makeFeed('00000000-0000-4000-8000-000000001024', '2026-12-21T02:00:00.000Z', 90, 10), // 8 PM CST
        note: 'bedtime top off',
      },
    ];

    const { feeds, daily } = computeFeedAndDailyMetrics(withSnacks);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone, { days: 7 });

    assert.equal(profile.feedCount, baseline.feedCount);
    assert.equal(profile.excludedCarryOverCount, 0);
    assert.equal(profile.excludedSnackCount, 4);
    assert.equal(profile.excludedFeedCount, 4);

    const excludedIds = new Set(profile.excludedSamples.map((s) => s.id));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000001021'));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000001022'));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000001023'));
    assert.ok(excludedIds.has('00000000-0000-4000-8000-000000001024'));
    assert.ok(profile.excludedSamples.every((s) => s.isSnack && !s.isCarryOverContinuation && s.exclusionReason === 'snack'));

    const sampleIds = new Set(profile.samples.map((s) => s.id));
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000001010')); // overnight
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000001011')); // low-appetite regular gap
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000001013')); // short-gap full meal
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000001014')); // negated snack note
    assert.ok(sampleIds.has('00000000-0000-4000-8000-000000001015')); // full bottle mentioning snack

    // Curve, ranges, and suggested bottle sizes match baseline identically
    for (let i = 0; i < 24; i++) {
      assert.equal(profile.buckets[i].smoothMl, baseline.buckets[i].smoothMl);
      assert.equal(profile.buckets[i].nearbyCount, baseline.buckets[i].nearbyCount);
      assert.equal(profile.buckets[i].nearbyMinMl, baseline.buckets[i].nearbyMinMl);
      assert.equal(profile.buckets[i].nearbyMaxMl, baseline.buckets[i].nearbyMaxMl);
      assert.equal(profile.buckets[i].nearbyP80Ml, baseline.buckets[i].nearbyP80Ml);
      assert.equal(profile.buckets[i].suggestedPourMl, baseline.buckets[i].suggestedPourMl);
    }
  });

  it('returns empty buckets with excludedSamples when all feeds are carryover continuations', () => {
    const raw: FeedRecord[] = [
      {
        ...makeFeed('00000000-0000-4000-8000-000000000801', '2026-12-20T17:00:00.000Z', 30, 0),
        parentFeedId: '00000000-0000-4000-8000-000000000800',
        usedCarryover: true,
        carryoverUsedMl: 30,
      },
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const profile = computeHourlyIntakeProfile(feeds, daily, TEST_CHILD.timezone, { days: 7 });

    assert.equal(profile.feedCount, 0);
    assert.equal(profile.excludedFeedCount, 1);
    assert.equal(profile.excludedCarryOverCount, 1);
    assert.equal(profile.excludedSnackCount, 0);
    assert.equal(profile.overallAvgMl, null);
    assert.equal(profile.buckets.length, 0);
    assert.equal(profile.samples.length, 0);
    assert.equal(profile.excludedSamples.length, 1);
    assert.equal(profile.excludedSamples[0].isCarryOverContinuation, true);
    assert.equal(profile.excludedSamples[0].isSnack, false);
    assert.equal(profile.excludedSamples[0].exclusionReason, 'carryover');
  });

  it('returns clean empty profile when there are no feeds', () => {
    const empty = computeHourlyIntakeProfile([], [], TEST_CHILD.timezone);
    assert.equal(empty.feedCount, 0);
    assert.equal(empty.excludedFeedCount, 0);
    assert.equal(empty.excludedCarryOverCount, 0);
    assert.equal(empty.excludedSnackCount, 0);
    assert.equal(empty.buckets.length, 0);
    assert.equal(empty.overallAvgMl, null);
    assert.deepEqual(empty.samples, []);
    assert.deepEqual(empty.excludedSamples, []);
  });
});
