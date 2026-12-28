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

  it('returns clean empty profile when there are no feeds', () => {
    const empty = computeHourlyIntakeProfile([], [], TEST_CHILD.timezone);
    assert.equal(empty.feedCount, 0);
    assert.equal(empty.buckets.length, 0);
    assert.equal(empty.overallAvgMl, null);
  });
});
