import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIdealDayPreview,
  computeDailySchedule,
  computeEarlyWakeGuidance,
  computeFeedAndDailyMetrics,
  computeWakeWindowMin,
  resolveScheduleSettings,
  type ChildProfile,
  type FeedRecord,
  type SleepLog,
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
  scheduleWakeMin: 480, // 8:00 AM
  scheduleLastFeedMin: 1170, // 7:30 PM
  scheduleAsleepMin: 1200, // 8:00 PM
  scheduleNightFeed1Min: 0, // 12:00 AM
  scheduleNightFeed2Min: 240, // 4:00 AM
  scheduleBaseWakeWindowMin: 90,
  scheduleWakeCurve: 'progressive',
  scheduleMaxNapMin: 120,
  scheduleMaxFeedGapMin: 180,
  scheduleBedtimeFlexMin: 30,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function makeFeed(
  id: string,
  startedAt: string,
  cycleDate: string,
  bottleMl: number,
  notFinishedMl = 0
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
    parentFeedId: null,
    usedCarryover: null,
    carryoverUsedMl: 0,
    carryoverExpiredOverride: false,
    fortificationKcal: 22,
    bottleType: 'Narrow',
    nippleType: 'T',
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

function makeSleep(
  id: string,
  kind: 'nap' | 'night' | 'day_wake',
  cycleDate: string,
  startedAt: string,
  endedAt: string | null = null
): SleepLog {
  return {
    id,
    childId: CHILD.id,
    kind,
    cycleDate,
    startedAt,
    endedAt: kind === 'day_wake' ? startedAt : endedAt,
    note: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    deletedAt: null,
  };
}

describe('@po/shared daily schedule GPS', () => {
  it('applies progressive vs flat wake window curves from one base knob', () => {
    const prog = resolveScheduleSettings(CHILD);
    assert.equal(computeWakeWindowMin(prog, 0, false), 75);
    assert.equal(computeWakeWindowMin(prog, 1, false), 90);
    assert.equal(computeWakeWindowMin(prog, 3, true), 105);

    const flat = resolveScheduleSettings({ ...CHILD, scheduleWakeCurve: 'flat' });
    assert.equal(computeWakeWindowMin(flat, 0, false), 90);
    assert.equal(computeWakeWindowMin(flat, 1, false), 90);
    assert.equal(computeWakeWindowMin(flat, 3, true), 90);
  });

  it('classifies early wake into too_soon, borderline, and safe tiers accurately', () => {
    const nowMs = Date.parse('2026-12-29T12:50:00-06:00');
    const tooSoon = computeEarlyWakeGuidance({
      lastFeedStartMs: Date.parse('2026-12-29T11:25:00-06:00'),
      lastFeedDigestedMl: 135,
      usualBottleMl: 125,
      nowMs,
      asleepTargetClock: '8 PM',
    });
    assert.equal(tooSoon.tier, 'too_soon');
    assert.equal(tooSoon.minutesSinceLastFeed, 85);

    const borderline = computeEarlyWakeGuidance({
      lastFeedStartMs: Date.parse('2026-12-29T10:55:00-06:00'),
      lastFeedDigestedMl: 130,
      usualBottleMl: 125,
      nowMs,
      asleepTargetClock: '8 PM',
    });
    assert.equal(borderline.tier, 'borderline');
    assert.ok(borderline.bridgeBottleMl < borderline.fullBottleMl);

    const safeTime = computeEarlyWakeGuidance({
      lastFeedStartMs: Date.parse('2026-12-29T10:35:00-06:00'),
      lastFeedDigestedMl: 120,
      usualBottleMl: 125,
      nowMs,
      asleepTargetClock: '8 PM',
    });
    assert.equal(safeTime.tier, 'safe');

    const safeSmall = computeEarlyWakeGuidance({
      lastFeedStartMs: Date.parse('2026-12-29T11:30:00-06:00'),
      lastFeedDigestedMl: 60,
      usualBottleMl: 120,
      nowMs,
      asleepTargetClock: '8 PM',
    });
    assert.equal(safeSmall.tier, 'safe');
    assert.equal(safeSmall.isLastFeedSmall, true);
  });

  it('selects binding wake-by cap across feed_cap, max_nap, and bedtime_buffer', () => {
    const feed = makeFeed(
      '00000000-0000-4000-8000-000000000010',
      '2026-12-29T10:45:00-06:00',
      '2026-12-29',
      125
    );
    const { feeds, daily } = computeFeedAndDailyMetrics([feed]);
    const openNap = makeSleep(
      '00000000-0000-4000-8000-000000000020',
      'nap',
      '2026-12-29',
      '2026-12-29T12:15:00-06:00',
      null
    );
    const feedCapSched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [openNap],
      daily,
      now: new Date('2026-12-29T13:00:00-06:00'),
    });
    assert.equal(feedCapSched.phase, 'napping');
    assert.equal(feedCapSched.rightNow.wakeCapReason, 'feed_cap');
    assert.equal(feedCapSched.rightNow.wakeByIso, new Date('2026-12-29T13:45:00-06:00').toISOString());

    const lateNap = makeSleep(
      '00000000-0000-4000-8000-000000000021',
      'nap',
      '2026-12-29',
      '2026-12-29T17:10:00-06:00',
      null
    );
    const recentFeed = makeFeed(
      '00000000-0000-4000-8000-000000000011',
      '2026-12-29T16:00:00-06:00',
      '2026-12-29',
      120
    );
    const lateData = computeFeedAndDailyMetrics([recentFeed]);
    const bedCapSched = computeDailySchedule({
      child: CHILD,
      feeds: lateData.feeds,
      sleepLogs: [lateNap],
      daily: lateData.daily,
      now: new Date('2026-12-29T17:30:00-06:00'),
    });
    assert.equal(bedCapSched.rightNow.wakeCapReason, 'bedtime_buffer');
    assert.equal(bedCapSched.rightNow.wakeByIso, new Date('2026-12-29T17:45:00-06:00').toISOString());

    const closeFeed = makeFeed(
      '00000000-0000-4000-8000-000000000012',
      '2026-12-29T12:10:00-06:00',
      '2026-12-29',
      120
    );
    const closeData = computeFeedAndDailyMetrics([closeFeed]);
    const maxNapSched = computeDailySchedule({
      child: CHILD,
      feeds: closeData.feeds,
      sleepLogs: [openNap],
      daily: closeData.daily,
      now: new Date('2026-12-29T13:15:00-06:00'),
    });
    assert.equal(maxNapSched.rightNow.wakeCapReason, 'max_nap');
    assert.equal(maxNapSched.rightNow.wakeByIso, new Date('2026-12-29T14:15:00-06:00').toISOString());
  });

  it('reroutes 6 AM snooze feed -> 9:30 AM day_wake cleanly to 7:30 PM last feed / 8:00 PM asleep', () => {
    const snooze = makeFeed(
      '00000000-0000-4000-8000-000000000030',
      '2026-12-29T06:00:00-06:00',
      '2026-12-28',
      115
    );
    const wokeForDay = makeSleep(
      '00000000-0000-4000-8000-000000000031',
      'day_wake',
      '2026-12-29',
      '2026-12-29T09:30:00-06:00'
    );
    const { feeds, daily } = computeFeedAndDailyMetrics([snooze]);
    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wokeForDay],
      daily,
      now: new Date('2026-12-29T09:35:00-06:00'),
    });
    assert.equal(sched.phase, 'awake');
    assert.equal(sched.rightNow.nextNapNumber, 1);
    const lastBed = sched.timeline.find((r) => r.isBedtime);
    assert.ok(lastBed, 'Expected projected bedtime row');
    assert.ok(sched.projectedTotalMl >= 500, 'Expected full projected day volume');
  });

  it('enters quiet night_sleep mode and generates live ideal day preview', () => {
    const night = makeSleep(
      '00000000-0000-4000-8000-000000000040',
      'night',
      '2026-12-29',
      '2026-12-29T20:00:00-06:00',
      null
    );
    const sched = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [night],
      daily: [],
      now: new Date('2026-12-29T20:15:00-06:00'),
    });
    assert.equal(sched.phase, 'night_sleep');
    assert.equal(sched.rightNow.headline, 'Asleep for the night');

    const preview = buildIdealDayPreview(CHILD, 120);
    assert.ok(preview.some((r) => r.label === 'Overnight 1' && r.startMin === 0));
    assert.ok(preview.some((r) => r.label === 'Overnight 2' && r.startMin === 240));
    assert.ok(preview.some((r) => r.label === 'Wake for day' && r.startMin === 480));
    assert.ok(preview.some((r) => r.label === 'Asleep for the night' && r.startMin === 1200));
  });

  it('auto-enters quiet night_sleep at 10:02 PM, 8:05 PM after bed feed, 1:30 AM, and 7:15 AM with zero sleep logs', () => {
    // 10:02 PM with zero sleep logs -> assumed night_sleep, next feed 12:00 AM
    const lateNight = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [],
      daily: [],
      now: new Date('2026-12-29T22:02:00-06:00'),
    });
    assert.equal(lateNight.phase, 'night_sleep');
    assert.equal(lateNight.rightNow.isAssumed, true);
    assert.equal(lateNight.rightNow.headline, 'Asleep for the night');
    assert.equal(
      lateNight.nextFeedTargetIso,
      new Date('2026-12-30T00:00:00-06:00').toISOString()
    );

    // 8:05 PM after 7:30 PM bedtime feed -> assumed night_sleep
    const bedFeed = makeFeed(
      '00000000-0000-4000-8000-000000000050',
      '2026-12-29T19:30:00-06:00',
      '2026-12-29',
      135
    );
    const bedData = computeFeedAndDailyMetrics([bedFeed]);
    const afterBedFeed = computeDailySchedule({
      child: CHILD,
      feeds: bedData.feeds,
      sleepLogs: [],
      daily: bedData.daily,
      now: new Date('2026-12-29T20:05:00-06:00'),
    });
    assert.equal(afterBedFeed.phase, 'night_sleep');
    assert.equal(afterBedFeed.rightNow.isAssumed, true);

    // 1:30 AM overnight -> stays in assumed night_sleep, advances next feed to 4:00 AM
    const midNight = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [],
      daily: [],
      now: new Date('2026-12-30T01:30:00-06:00'),
    });
    assert.equal(midNight.phase, 'night_sleep');
    assert.equal(midNight.rightNow.isAssumed, true);
    assert.equal(
      midNight.nextFeedTargetIso,
      new Date('2026-12-30T04:00:00-06:00').toISOString()
    );

    // 7:15 AM before 8:00 AM target wake -> stays in assumed night_sleep
    const preWake = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [],
      daily: [],
      now: new Date('2026-12-30T07:15:00-06:00'),
    });
    assert.equal(preWake.phase, 'night_sleep');
    assert.equal(preWake.rightNow.isAssumed, true);
  });

  it('auto-advances daytime schedule from logged feeds and clock without requiring nap taps', () => {
    const f1 = makeFeed('00000000-0000-4000-8000-000000000060', '2026-12-29T08:00:00-06:00', '2026-12-29', 130);
    const f2 = makeFeed('00000000-0000-4000-8000-000000000061', '2026-12-29T10:45:00-06:00', '2026-12-29', 125);
    const f3 = makeFeed('00000000-0000-4000-8000-000000000062', '2026-12-29T13:45:00-06:00', '2026-12-29', 120);
    const feedData = computeFeedAndDailyMetrics([f1, f2, f3]);

    // 2:30 PM: inserts Assumed Nap 1 & Nap 2 between feeds, awake after 1:45 PM Feed 3 -> predicts Nap 3 at 3:15 PM
    const at230 = computeDailySchedule({
      child: CHILD,
      feeds: feedData.feeds,
      sleepLogs: [],
      daily: feedData.daily,
      now: new Date('2026-12-29T14:30:00-06:00'),
    });
    assert.equal(at230.phase, 'awake');
    assert.equal(at230.rightNow.nextNapNumber, 3);
    assert.equal(at230.rightNow.isFinalStretch, false);
    assert.equal(at230.timeline.filter((r) => r.status === 'assumed' && r.kind === 'sleep').length, 2);

    // 3:50 PM: auto-assumes Nap 3 is in progress on schedule with 4:45 PM feed_cap
    const at350 = computeDailySchedule({
      child: CHILD,
      feeds: feedData.feeds,
      sleepLogs: [],
      daily: feedData.daily,
      now: new Date('2026-12-29T15:50:00-06:00'),
    });
    assert.equal(at350.phase, 'napping');
    assert.equal(at350.rightNow.isAssumed, true);
    assert.equal(at350.rightNow.nextNapNumber, 3);
    assert.equal(at350.rightNow.wakeCapReason, 'feed_cap');
    assert.equal(at350.rightNow.wakeByIso, new Date('2026-12-29T16:45:00-06:00').toISOString());

    // 6:45 PM with zero logs -> bedtime stretch, never stuck on Nap 2
    const at645 = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [],
      daily: [],
      now: new Date('2026-12-29T18:45:00-06:00'),
    });
    assert.equal(at645.phase, 'awake');
    assert.equal(at645.rightNow.isFinalStretch, true);
  });

  it('excludes logged snack bottles from 7-day daily schedule volume projections', () => {
    const baseRaw: FeedRecord[] = [
      makeFeed('00000000-0000-4000-8000-000000000070', '2026-12-27T08:00:00-06:00', '2026-12-27', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000071', '2026-12-27T11:00:00-06:00', '2026-12-27', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000072', '2026-12-28T08:00:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000073', '2026-12-28T11:00:00-06:00', '2026-12-28', 120, 0),
      makeFeed('00000000-0000-4000-8000-000000000074', '2026-12-29T08:00:00-06:00', '2026-12-29', 120, 0),
    ];

    const withSnacks: FeedRecord[] = [
      ...baseRaw,
      // Two small snacks that must NOT lower projected bottles in Daily Schedule GPS
      makeFeed('00000000-0000-4000-8000-000000000080', '2026-12-27T12:30:00-06:00', '2026-12-27', 45, 0),
      makeFeed('00000000-0000-4000-8000-000000000081', '2026-12-28T12:15:00-06:00', '2026-12-28', 50, 0),
    ];

    const baseData = computeFeedAndDailyMetrics(baseRaw);
    const snackData = computeFeedAndDailyMetrics(withSnacks);
    const now = new Date('2026-12-29T10:30:00-06:00');

    const baseSched = computeDailySchedule({
      child: CHILD,
      feeds: baseData.feeds,
      sleepLogs: [],
      daily: baseData.daily,
      now,
    });
    const snackSched = computeDailySchedule({
      child: CHILD,
      feeds: snackData.feeds,
      sleepLogs: [],
      daily: snackData.daily,
      now,
    });

    assert.equal(snackSched.nextFeedTargetMl, baseSched.nextFeedTargetMl);
    assert.equal(snackSched.projectedTotalMl, baseSched.projectedTotalMl);
  });
});
