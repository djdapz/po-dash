import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeFeedAndDailyMetrics,
  computeIntakeGuideline,
  computeNextFeedRecommendation,
  type ChildProfile,
  type FeedRecord,
} from '../src/index.js';

const CHILD: ChildProfile = {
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

function makeFeed(
  id: string,
  startedAt: string,
  cycleDate: string,
  bottleMl: number,
  notFinishedMl = 0,
  parentFeedId: string | null = null
): FeedRecord {
  return {
    id,
    childId: CHILD.id,
    startedAt,
    startedAtInferred: false,
    cycleDate,
    legacySlotCode: null,
    bottleMl,
    notFinishedMl,
    leftoverAction: notFinishedMl > 0 ? 'discarded' : null,
    emesisMl: 0,
    parentFeedId,
    usedCarryover: parentFeedId ? true : null,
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

describe('@po/shared next feed recommendation', () => {
  it('spaces daytime feeds dynamically toward 7:30 PM as feed 5 of 5', () => {
    // Feed 1 at 8:00 AM, Feed 2 at 10:50 AM, Feed 3 at 1:45 PM CST (2026-12-28)
    // Remaining daytime feeds: 2 (Feed 4 + Feed 5 at 7:30 PM) -> (7:30 - 1:45) / 2 = 2h 52.5m -> ~4:40 PM
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000001', '2026-12-28T08:00:00-06:00', '2026-12-28', 120, 20),
      makeFeed('00000000-0000-4000-8000-000000000002', '2026-12-28T10:50:00-06:00', '2026-12-28', 120, 20),
      makeFeed('00000000-0000-4000-8000-000000000003', '2026-12-28T13:45:00-06:00', '2026-12-28', 120, 20),
      // Continuation carry-over should NOT count as feed #4
      makeFeed('00000000-0000-4000-8000-000000000004', '2026-12-28T14:15:00-06:00', '2026-12-28', 40, 0, '00000000-0000-4000-8000-000000000003'),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const now = new Date('2026-12-28T14:30:00-06:00');
    const guideline = computeIntakeGuideline(4624, CHILD.dob, '2026-12-28');
    const rec = computeNextFeedRecommendation({ child: CHILD, feeds, daily, guideline, now });

    assert.equal(rec.phase, 'daytime');
    assert.equal(rec.daytimeFeedsCompleted, 3);
    assert.equal(rec.slotTitle, 'Feed 4 of 5');
    assert.equal(rec.remainingPlannedFeeds, 4); // feeds 4, 5 + 12 AM + 4 AM
    assert.equal(rec.scheduleNote, 'On pace for 7:30 PM 5th feed');
    assert.equal(rec.usuallyFinishesBottle, false);
    assert.equal(rec.offerExtraOzMl, null);
  });

  it('transitions from 5th daytime feed to 12 AM overnight, then 4 AM, then 7:30 AM', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000011', '2026-12-28T07:30:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000012', '2026-12-28T10:30:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000013', '2026-12-28T13:30:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000014', '2026-12-28T16:30:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000015', '2026-12-28T19:30:00-06:00', '2026-12-28', 120, 0),
    ];
    let m = computeFeedAndDailyMetrics(raw);
    let rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: m.feeds,
      daily: m.daily,
      now: new Date('2026-12-28T20:30:00-06:00'),
    });
    assert.equal(rec.phase, 'overnight_1');
    assert.equal(rec.slotTitle, 'Overnight #1 (12 AM)');
    assert.equal(rec.remainingPlannedFeeds, 2);

    raw.push(makeFeed('00000000-0000-4000-8000-000000000016', '2026-12-29T00:05:00-06:00', '2026-12-28', 95, 0));
    m = computeFeedAndDailyMetrics(raw);
    rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: m.feeds,
      daily: m.daily,
      now: new Date('2026-12-29T01:00:00-06:00'),
    });
    assert.equal(rec.phase, 'overnight_2');
    assert.equal(rec.slotTitle, 'Overnight #2 (4 AM)');

    raw.push(makeFeed('00000000-0000-4000-8000-000000000017', '2026-12-29T04:00:00-06:00', '2026-12-28', 90, 0));
    m = computeFeedAndDailyMetrics(raw);
    rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: m.feeds,
      daily: m.daily,
      now: new Date('2026-12-29T04:45:00-06:00'),
    });
    assert.equal(rec.phase, 'next_morning');
    assert.equal(rec.slotTitle, 'Morning Feed #1 (7:30 AM)');
  });

  it('suggests +1 oz when she usually finishes bottles at that time and nudges up on long gaps', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000101', '2026-12-25T16:30:00-06:00', '2026-12-25', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000102', '2026-12-26T16:45:00-06:00', '2026-12-26', 120, 2),
      makeFeed('00000000-0000-4000-8000-000000000103', '2026-12-27T16:15:00-06:00', '2026-12-27', 120, 0),
      // Today's last feed was 3h 45m ago (> 3h max gap)
      makeFeed('00000000-0000-4000-8000-000000000104', '2026-12-28T12:45:00-06:00', '2026-12-28', 120, 0),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T16:30:00-06:00'),
    });

    assert.equal(rec.usuallyFinishesBottle, true);
    assert.equal(rec.finishCount, 3);
    assert.equal(rec.nearbyCount, 3);
    assert.equal(rec.recommendedMl, 150); // p80=120 + 5 -> 135 mL (4.5 oz) + 15 mL long-gap nudge = 150 mL
    assert.equal(rec.gapAdjustmentMl, 15);
    assert.equal(rec.offerExtraOzMl, 180); // +30 mL (+1 oz)
  });

  it('rounds 110 mL usual intake up to a full 120 mL (4 oz) bottle without over-indexing on normal gaps', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000201', '2026-12-26T16:30:00-06:00', '2026-12-26', 130, 20), // 110 mL PO
      makeFeed('00000000-0000-4000-8000-000000000202', '2026-12-27T16:30:00-06:00', '2026-12-27', 130, 20), // 110 mL PO
      // Last feed was 3h 10m ago (within normal 2h–3h 30m window -> 0 gap nudge)
      makeFeed('00000000-0000-4000-8000-000000000203', '2026-12-28T13:20:00-06:00', '2026-12-28', 130, 20),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T16:30:00-06:00'),
    });

    assert.equal(rec.gapAdjustmentMl, 0);
    assert.equal(rec.recommendedMl, 120); // full 4 oz bottle!
    assert.equal(rec.usuallyFinishesBottle, false);
  });

  it('pushes mixed feeds (avg ~110 mL, p80 125 mL) to 135 mL (4.5 oz) to avoid re-warming', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000301', '2026-12-24T16:30:00-06:00', '2026-12-24', 125, 30), // 95
      makeFeed('00000000-0000-4000-8000-000000000302', '2026-12-25T16:30:00-06:00', '2026-12-25', 125, 20), // 105
      makeFeed('00000000-0000-4000-8000-000000000303', '2026-12-26T16:30:00-06:00', '2026-12-26', 125, 0),  // 125
      makeFeed('00000000-0000-4000-8000-000000000304', '2026-12-27T16:30:00-06:00', '2026-12-27', 125, 0),  // 125
      makeFeed('00000000-0000-4000-8000-000000000305', '2026-12-28T13:30:00-06:00', '2026-12-28', 125, 20), // 105, 3h gap
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T16:30:00-06:00'),
    });

    assert.equal(rec.gapAdjustmentMl, 0);
    assert.equal(rec.highEndMl, 125);
    assert.equal(rec.recommendedMl, 135); // 4.5 oz push bottle!
  });

  it('handles empty feed history cleanly', () => {
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: [],
      daily: [],
      now: new Date('2026-12-28T07:00:00-06:00'),
    });
    assert.equal(rec.usedHistory, false);
    assert.equal(rec.baseUsualMl, CHILD.defaultBottleMl);
    assert.equal(rec.usuallyFinishesBottle, false);
    assert.equal(rec.earlyFeed, null);
  });

  it('sizes down early pour after a recent full feed to avoid waste', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000401', '2026-12-28T08:00:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000402', '2026-12-28T11:00:00-06:00', '2026-12-28', 120, 0),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const guideline = computeIntakeGuideline(4624, CHILD.dob, '2026-12-28'); // mlMax = 765 < 800
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      guideline,
      now: new Date('2026-12-28T12:30:00-06:00'), // 1h 30m after 120 mL full feed
    });

    assert.ok(rec.earlyFeed);
    assert.equal(rec.earlyFeed.minutesSinceLastFeed, 90);
    assert.equal(rec.earlyFeed.lastFeedDigestedMl, 120);
    assert.equal(rec.earlyFeed.stretchDailyTargetMl, 800); // max(765, 800)
    assert.ok(rec.earlyFeed.recommendedNowMl < rec.recommendedMl);
    assert.equal(rec.earlyFeed.recommendedNowMl, 75);
    assert.equal(rec.earlyFeed.activeCarryOverMl, 0);
    assert.equal(rec.earlyFeed.freshTopUpMl, 75);
  });

  it('recommends a larger catch-up pour after a small prior feed', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000501', '2026-12-26T11:00:00-06:00', '2026-12-26', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000502', '2026-12-27T11:00:00-06:00', '2026-12-27', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000503', '2026-12-28T11:00:00-06:00', '2026-12-28', 120, 55), // 65 mL digested
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T12:15:00-06:00'), // 1h 15m after small 65 mL feed
    });

    assert.ok(rec.earlyFeed);
    assert.equal(rec.earlyFeed.lastFeedDigestedMl, 65);
    assert.ok(rec.earlyFeed.recommendedNowMl >= 75);
    assert.ok(rec.earlyFeed.reason.includes('smaller 65 mL feed'));
  });

  it('sums linked carry-over chains into lastFeedDigestedMl and detects active carryover', () => {
    const root: FeedRecord = {
      ...makeFeed('00000000-0000-4000-8000-000000000601', '2026-12-28T11:00:00-06:00', '2026-12-28', 120, 40),
      leftoverAction: 'carry_over',
    };
    const cont: FeedRecord = {
      ...makeFeed('00000000-0000-4000-8000-000000000602', '2026-12-28T11:25:00-06:00', '2026-12-28', 40, 20, root.id),
      leftoverAction: 'carry_over',
      usedCarryover: true,
      carryoverUsedMl: 40,
    };
    const { feeds, daily } = computeFeedAndDailyMetrics([root, cont]);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T12:15:00-06:00'), // within 2h of 11:00 AM origin
    });

    assert.ok(rec.earlyFeed);
    assert.equal(rec.earlyFeed.lastFeedDigestedMl, 100); // 80 + 20 chained
    assert.equal(rec.earlyFeed.activeCarryOverMl, 20);
    assert.equal(rec.earlyFeed.freshTopUpMl, Math.max(0, rec.earlyFeed.recommendedNowMl - 20));
  });

  it('uses guideline mlMax when higher than NICU goal and blends 14-day early-feed history', () => {
    const raw = [
      // Prior day early feed #1 (90m gap, took 90 mL)
      makeFeed('00000000-0000-4000-8000-000000000701', '2026-12-25T08:00:00-06:00', '2026-12-25', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000702', '2026-12-25T09:30:00-06:00', '2026-12-25', 120, 30), // 90 PO
      // Prior day early feed #2 (100m gap, took 100 mL)
      makeFeed('00000000-0000-4000-8000-000000000703', '2026-12-26T08:00:00-06:00', '2026-12-26', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000704', '2026-12-26T09:40:00-06:00', '2026-12-26', 120, 20), // 100 PO
      // Today's feed
      makeFeed('00000000-0000-4000-8000-000000000705', '2026-12-28T08:00:00-06:00', '2026-12-28', 120, 0),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const heavierGuideline = computeIntakeGuideline(4990, CHILD.dob, '2026-12-28'); // mlMax = 825 > 800
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      guideline: heavierGuideline,
      now: new Date('2026-12-28T09:35:00-06:00'), // 95m gap
    });

    assert.ok(rec.earlyFeed);
    assert.equal(rec.earlyFeed.stretchDailyTargetMl, 825);
    assert.equal(rec.earlyFeed.historySampleCount, 2);
    assert.equal(rec.earlyFeed.historyAvgMl, 95);
    assert.equal(rec.earlyFeed.historyP75Ml, 97.5);
  });

  it('ignores carryover finishes when computing usual intake, bottle size, and finish rate', () => {
    const baseRaw: FeedRecord[] = [
      // Two normal feeds near 11 AM that are NOT finished (100 mL PO of 125 mL, discarded)
      // Marked usedCarryover: false so baseline doesn't legacy-link them to 0911/0912
      {
        ...makeFeed('00000000-0000-4000-8000-000000000901', '2026-12-26T11:00:00-06:00', '2026-12-26', 125, 25),
        usedCarryover: false,
      },
      {
        ...makeFeed('00000000-0000-4000-8000-000000000902', '2026-12-27T11:00:00-06:00', '2026-12-27', 125, 25),
        usedCarryover: false,
      },
      // Carryover parent bottles at 9:15 AM (outside ±1.5h of 11 AM)
      {
        ...makeFeed('00000000-0000-4000-8000-000000000911', '2026-12-26T09:15:00-06:00', '2026-12-26', 125, 25),
        leftoverAction: 'carry_over',
      },
      {
        ...makeFeed('00000000-0000-4000-8000-000000000912', '2026-12-27T09:15:00-06:00', '2026-12-27', 125, 25),
        leftoverAction: 'carry_over',
      },
      // Today's earlier feed at 8:00 AM (3h gap to 11:00 AM -> 0 gap nudge)
      makeFeed('00000000-0000-4000-8000-000000000905', '2026-12-28T08:00:00-06:00', '2026-12-28', 125, 25),
    ];

    const rawWithContinuations: FeedRecord[] = [
      ...baseRaw,
      // Carryover finishes at 10:45 AM (inside ±1.5h of 11 AM) — MUST NOT affect volume or finish rate
      {
        ...makeFeed('00000000-0000-4000-8000-000000000903', '2026-12-26T10:45:00-06:00', '2026-12-26', 25, 0, '00000000-0000-4000-8000-000000000911'),
        usedCarryover: true,
        carryoverUsedMl: 25,
      },
      {
        ...makeFeed('00000000-0000-4000-8000-000000000904', '2026-12-27T10:45:00-06:00', '2026-12-27', 25, 0, '00000000-0000-4000-8000-000000000912'),
        usedCarryover: true,
        carryoverUsedMl: 25,
      },
    ];

    const baselineMetrics = computeFeedAndDailyMetrics(baseRaw);
    const baseline = computeNextFeedRecommendation({
      child: CHILD,
      feeds: baselineMetrics.feeds,
      daily: baselineMetrics.daily,
      now: new Date('2026-12-28T11:00:00-06:00'),
    });

    const withCarryoversMetrics = computeFeedAndDailyMetrics(rawWithContinuations);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: withCarryoversMetrics.feeds,
      daily: withCarryoversMetrics.daily,
      now: new Date('2026-12-28T11:00:00-06:00'),
    });

    assert.equal(rec.baseUsualMl, baseline.baseUsualMl);
    assert.equal(rec.recommendedMl, baseline.recommendedMl);
    assert.equal(rec.nearbyCount, baseline.nearbyCount);
    assert.equal(rec.finishCount, baseline.finishCount);
    assert.equal(rec.finishCount, 0);
    assert.equal(rec.usuallyFinishesBottle, false);
    assert.equal(rec.offerExtraOzMl, null);
  });

  it('ignores finished snack bottles when computing usual intake, bottle size, and finish rate', () => {
    const baseRaw: FeedRecord[] = [
      // Two unfinished regular feeds near 11 AM (100 mL PO of 125 mL)
      makeFeed('00000000-0000-4000-8000-000000001101', '2026-12-26T11:00:00-06:00', '2026-12-26', 125, 25),
      makeFeed('00000000-0000-4000-8000-000000001102', '2026-12-27T11:00:00-06:00', '2026-12-27', 125, 25),
      // Today's earlier feed at 8:00 AM (3h gap to 11:00 AM -> 0 gap nudge)
      makeFeed('00000000-0000-4000-8000-000000001103', '2026-12-28T08:00:00-06:00', '2026-12-28', 125, 25),
    ];

    const withSnacks: FeedRecord[] = [
      ...baseRaw,
      // Finished small snack bottles near 11 AM — MUST NOT inflate finishCount or lower recommendedMl
      makeFeed('00000000-0000-4000-8000-000000001111', '2026-12-26T10:00:00-06:00', '2026-12-26', 45, 0),
      makeFeed('00000000-0000-4000-8000-000000001112', '2026-12-27T10:05:00-06:00', '2026-12-27', 50, 0),
    ];

    const baselineMetrics = computeFeedAndDailyMetrics(baseRaw);
    const baseline = computeNextFeedRecommendation({
      child: CHILD,
      feeds: baselineMetrics.feeds,
      daily: baselineMetrics.daily,
      now: new Date('2026-12-28T11:00:00-06:00'),
    });

    const snackMetrics = computeFeedAndDailyMetrics(withSnacks);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds: snackMetrics.feeds,
      daily: snackMetrics.daily,
      now: new Date('2026-12-28T11:00:00-06:00'),
    });

    assert.equal(rec.baseUsualMl, baseline.baseUsualMl);
    assert.equal(rec.recommendedMl, baseline.recommendedMl);
    assert.equal(rec.nearbyCount, baseline.nearbyCount);
    assert.equal(rec.finishCount, baseline.finishCount);
    assert.equal(rec.finishCount, 0);
    assert.equal(rec.usuallyFinishesBottle, false);
    assert.equal(rec.offerExtraOzMl, null);
  });

  it('returns earlyFeed: null when the next feed is already due', () => {
    const raw = [
      makeFeed('00000000-0000-4000-8000-000000000801', '2026-12-28T08:00:00-06:00', '2026-12-28', 120, 0),
    ];
    const { feeds, daily } = computeFeedAndDailyMetrics(raw);
    const rec = computeNextFeedRecommendation({
      child: CHILD,
      feeds,
      daily,
      now: new Date('2026-12-28T11:30:00-06:00'), // 3h 30m later — due now
    });

    assert.equal(rec.isDueNow, true);
    assert.equal(rec.earlyFeed, null);
  });
});
