import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildIdealDayPreview,
  computeDailySchedule,
  computeEarlyWakeGuidance,
  computeFeedAndDailyMetrics,
  computeIntakeGuideline,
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

  it('keeps full afternoon schedule intact when Nap 1 is active (never collapses to 8h wind-down)', () => {
    const f1 = makeFeed('00000000-0000-4000-8000-000000000101', '2026-12-30T08:00:00-06:00', '2026-12-30', 130);
    const wake = makeSleep('00000000-0000-4000-8000-000000000102', 'day_wake', '2026-12-30', '2026-12-30T08:00:00-06:00');
    const nap1 = makeSleep('00000000-0000-4000-8000-000000000103', 'nap', '2026-12-30', '2026-12-30T09:15:00-06:00', null);
    const { feeds, daily } = computeFeedAndDailyMetrics([f1]);
    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wake, nap1],
      daily,
      now: new Date('2026-12-30T09:30:00-06:00'),
    });
    assert.equal(sched.phase, 'napping');
    const projFeeds = sched.timeline.filter((r) => r.kind === 'eat' && r.status === 'proj');
    const projNaps = sched.timeline.filter((r) => r.kind === 'sleep' && r.status === 'proj' && !r.isBedtime);
    assert.ok(projFeeds.length >= 3, `Expected >=3 projected feeds after Nap 1, got ${projFeeds.length}`);
    assert.ok(projNaps.length >= 2, `Expected >=2 projected afternoon naps, got ${projNaps.length}`);
    assert.equal(sched.nextFeedTargetIso, new Date('2026-12-30T11:00:00-06:00').toISOString());
  });

  it('preserves Assumed Nap 1 when confirming Nap 2 and respects dismissedAssumedStartIso', () => {
    const f1 = makeFeed('00000000-0000-4000-8000-000000000111', '2026-12-30T08:00:00-06:00', '2026-12-30', 130);
    const f2 = makeFeed('00000000-0000-4000-8000-000000000112', '2026-12-30T10:45:00-06:00', '2026-12-30', 125);
    const f3 = makeFeed('00000000-0000-4000-8000-000000000113', '2026-12-30T13:45:00-06:00', '2026-12-30', 120);
    const nap2 = makeSleep(
      '00000000-0000-4000-8000-000000000114',
      'nap',
      '2026-12-30',
      '2026-12-30T12:15:00-06:00',
      '2026-12-30T12:55:00-06:00'
    );
    const { feeds, daily } = computeFeedAndDailyMetrics([f1, f2, f3]);
    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [nap2],
      daily,
      now: new Date('2026-12-30T14:40:00-06:00'),
    });
    const assumedNap1 = sched.timeline.find((r) => r.status === 'assumed' && r.kind === 'sleep');
    const loggedNap2 = sched.timeline.find((r) => r.sleepLog?.id === nap2.id);
    assert.ok(assumedNap1, 'Assumed Nap 1 must remain when Nap 2 is logged');
    assert.equal(loggedNap2?.title, 'Nap');
    // Round 2 regression: Feed 3 (1:45 PM) must NOT overwrite real logged Nap 2 wake anchor (12:55 PM)!
    assert.equal(sched.rightNow.leftLabel, 'Woke 12:55 PM');
    assert.equal(sched.rightNow.awakeMinutes, 105);
    assert.equal(sched.rightNow.headline, 'Put down for nap');

    // Dismissing assumed Night Sleep at 8:40 PM switches cleanly to awake without day_wake
    const dismissed = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [],
      daily,
      now: new Date('2026-12-30T20:40:00-06:00'),
      dismissedAssumedStartIso: new Date('2026-12-30T20:00:00-06:00').toISOString(),
    });
    assert.equal(dismissed.phase, 'awake');
  });

  it('removes multiple past assumed naps via dismissedAssumedStartIsos', () => {
    const wake = makeSleep('00000000-0000-4000-8000-000000000191', 'day_wake', '2026-12-30', '2026-12-30T08:00:00-06:00', '2026-12-30T08:00:00-06:00');
    const f1 = makeFeed('00000000-0000-4000-8000-000000000192', '2026-12-30T10:30:00-06:00', '2026-12-30', 120);
    const { feeds, daily } = computeFeedAndDailyMetrics([f1]);

    const baseline = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wake],
      daily,
      now: new Date('2026-12-30T14:30:00-06:00'),
    });
    const pastAssumed = baseline.timeline.filter((r) => r.status === 'assumed' && r.kind === 'sleep');
    assert.ok(pastAssumed.length >= 2, `Expected at least 2 assumed naps, got ${pastAssumed.length}`);

    // Dismiss both past assumed naps (Step A between feeds and Step B clock-advanced)
    const afterRemove = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wake],
      daily,
      now: new Date('2026-12-30T14:30:00-06:00'),
      dismissedAssumedStartIsos: pastAssumed.map((r) => r.startIso),
    });
    const remaining = afterRemove.timeline.filter((r) => r.status === 'assumed' && r.kind === 'sleep');
    assert.equal(remaining.length, 0);
  });

  it('keeps overdue morning pre-wake bottle Due now (never wraps to +23h) and sorts post-midnight feeds after night sleep', () => {
    // 8:10 AM pre-wake after last night's 8:00 PM open night sleep -> 100% bar, Due now (not tomorrow 8 AM!)
    const prevNight = makeSleep('00000000-0000-4000-8000-000000000131', 'night', '2026-12-29', '2026-12-29T20:00:00-06:00', null);
    const schedAm = computeDailySchedule({
      child: CHILD,
      feeds: [],
      sleepLogs: [prevNight],
      daily: [],
      now: new Date('2026-12-30T08:10:00-06:00'),
    });
    assert.equal(schedAm.rightNow.progressPct, 100);
    assert.equal(schedAm.nextFeedTargetIso, new Date('2026-12-30T08:10:00-06:00').toISOString());

    // 2:30 AM night feed must sort chronologically AFTER 8:15 PM Night Sleep
    const thisNight = makeSleep('00000000-0000-4000-8000-000000000132', 'night', '2026-12-30', '2026-12-30T20:15:00-06:00', null);
    const fNight = makeFeed('00000000-0000-4000-8000-000000000133', '2026-12-31T02:30:00-06:00', '2026-12-30', 100);
    const { feeds, daily } = computeFeedAndDailyMetrics([fNight]);
    const schedNight = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [thisNight],
      daily,
      now: new Date('2026-12-31T02:30:00-06:00'),
    });
    const nightIdx = schedNight.timeline.findIndex((r) => r.id.startsWith('now-night-'));
    const feedIdx = schedNight.timeline.findIndex((r) => r.id === `feed-${fNight.id}`);
    assert.ok(nightIdx >= 0 && feedIdx > nightIdx, `Expected 2:30 AM feed (${feedIdx}) after 8:15 PM night sleep (${nightIdx})`);
  });

  it('clears ghost Overnight 2 after logging 2:30 AM night feed and computes real night progressPct', () => {
    const night = makeSleep('00000000-0000-4000-8000-000000000121', 'night', '2026-12-29', '2026-12-29T20:00:00-06:00', null);
    const on1 = makeFeed('00000000-0000-4000-8000-000000000122', '2026-12-30T00:05:00-06:00', '2026-12-29', 105);
    const on2 = makeFeed('00000000-0000-4000-8000-000000000123', '2026-12-30T02:30:00-06:00', '2026-12-29', 100);
    const { feeds, daily } = computeFeedAndDailyMetrics([on1, on2]);
    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [night],
      daily,
      now: new Date('2026-12-30T02:30:00-06:00'),
    });
    assert.equal(sched.phase, 'night_sleep');
    assert.equal(sched.remainingPlannedOvernightCount, 0);
    assert.equal(sched.timeline.filter((r) => r.id === 'proj-on-2').length, 0);
    assert.ok(sched.rightNow.progressPct > 45 && sched.rightNow.progressPct < 65, `Expected ~54% progressPct, got ${sched.rightNow.progressPct}`);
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
    assert.ok(preview.some((r) => r.label === 'Overnight feed' && r.startMin === 0));
    assert.ok(preview.some((r) => r.label === 'Overnight feed' && r.startMin === 240));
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

  it('derives past Play windows for untracked daytime awake gaps while skipping brief post-nap bottle transitions', () => {
    const f1 = makeFeed('00000000-0000-4000-8000-000000000201', '2026-12-30T08:31:00-06:00', '2026-12-30', 120, 25);
    const f2 = makeFeed('00000000-0000-4000-8000-000000000202', '2026-12-30T11:07:00-06:00', '2026-12-30', 123, 25);
    const f3 = makeFeed('00000000-0000-4000-8000-000000000203', '2026-12-30T14:02:00-06:00', '2026-12-30', 76, 0);
    const n1 = makeSleep('00000000-0000-4000-8000-000000000211', 'nap', '2026-12-30', '2026-12-30T10:00:00-06:00', '2026-12-30T10:57:00-06:00');
    const n2 = makeSleep('00000000-0000-4000-8000-000000000212', 'nap', '2026-12-30', '2026-12-30T12:56:00-06:00', '2026-12-30T13:46:00-06:00');
    const { feeds, daily } = computeFeedAndDailyMetrics([f1, f2, f3]);

    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [n1, n2],
      daily,
      now: new Date('2026-12-30T16:03:00-06:00'),
    });

    const pastPlays = sched.timeline.filter((r) => r.kind === 'play' && r.status === 'past');
    assert.equal(pastPlays.length, 3, `Expected 3 past Play windows, got ${pastPlays.length}`);
    assert.equal(pastPlays[0].durationMin, 64); // 8:56 -> 10:00
    assert.equal(pastPlays[0].detail, '1h 29m wake window');
    assert.equal(pastPlays[1].durationMin, 84); // 11:32 -> 12:56
    assert.equal(pastPlays[1].detail, '1h 59m wake window');
    assert.equal(pastPlays[2].durationMin, 48); // 2:27 -> 3:15
    assert.equal(pastPlays[2].detail, '1h 29m wake window');
  });

  it('leads wake-up with active Feed row before projected Play when >= 135m since last feed', () => {
    const f1 = makeFeed('00000000-0000-4000-8000-000000000301', '2026-12-30T08:00:00-06:00', '2026-12-30', 120, 0);
    const wake = makeSleep('00000000-0000-4000-8000-000000000302', 'day_wake', '2026-12-30', '2026-12-30T08:00:00-06:00');
    const nap1 = makeSleep(
      '00000000-0000-4000-8000-000000000303',
      'nap',
      '2026-12-30',
      '2026-12-30T09:15:00-06:00',
      '2026-12-30T10:30:00-06:00'
    );
    const { feeds, daily } = computeFeedAndDailyMetrics([f1]);

    // 10:30 AM wake: 150m since 8:00 AM feed (>= 135m) -> Feed is active ('now') BEFORE projected Play (+25m)
    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wake, nap1],
      daily,
      now: new Date('2026-12-30T10:30:00-06:00'),
    });

    assert.equal(sched.phase, 'awake');
    assert.equal(sched.timeline.some((r) => r.id === 'now-play'), false, 'Expected no now-play row before due feed');

    const activeFeedIdx = sched.timeline.findIndex((r) => r.kind === 'eat' && r.status === 'now');
    assert.ok(activeFeedIdx >= 0, 'Expected an active eat row with status "now"');
    const activeFeed = sched.timeline[activeFeedIdx];
    assert.equal(activeFeed.id, 'proj-f-init');
    assert.equal(activeFeed.startIso, new Date('2026-12-30T10:30:00-06:00').toISOString());

    const nextPlayIdx = sched.timeline.findIndex((r, i) => i > activeFeedIdx && r.kind === 'play');
    assert.ok(nextPlayIdx > activeFeedIdx, 'Expected a projected Play row after the active Feed');
    assert.equal(sched.timeline[nextPlayIdx].status, 'proj');
    assert.equal(
      sched.timeline[nextPlayIdx].startIso,
      new Date('2026-12-30T10:55:00-06:00').toISOString()
    );
  });

  it('skips fabricating a morning Play row before the first bottle within 25m of day_wake', () => {
    const wake = makeSleep('00000000-0000-4000-8000-000000000311', 'day_wake', '2026-12-30', '2026-12-30T07:45:00-06:00');
    const f1 = makeFeed('00000000-0000-4000-8000-000000000312', '2026-12-30T08:00:00-06:00', '2026-12-30', 120, 0);
    const { feeds, daily } = computeFeedAndDailyMetrics([f1]);

    const sched = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [wake],
      daily,
      now: new Date('2026-12-30T08:30:00-06:00'),
    });

    const pastPlays = sched.timeline.filter((r) => r.kind === 'play' && r.status === 'past');
    assert.equal(pastPlays.length, 0, `Expected no spurious 7:45 AM Play row, got ${pastPlays.length}`);
    assert.equal(sched.timeline[0].id, `feed-${f1.id}`);
  });

  it('caps final-stretch bedtime to wwLast and offers clean early_bed vs 20m catnap evening bridge', () => {
    // Live scenario: 5:44 PM wake + 5:46 PM feed, checked at 6:39 PM
    const f1 = makeFeed('00000000-0000-4000-8000-000000000401', '2026-12-31T08:29:00-06:00', '2026-12-31', 120, 22);
    const f2 = makeFeed('00000000-0000-4000-8000-000000000402', '2026-12-31T11:40:00-06:00', '2026-12-31', 125, 16);
    const f3 = makeFeed('00000000-0000-4000-8000-000000000403', '2026-12-31T14:58:00-06:00', '2026-12-31', 148, 15);
    const f4 = makeFeed('00000000-0000-4000-8000-000000000404', '2026-12-31T17:46:00-06:00', '2026-12-31', 148, 33);
    const n1 = makeSleep('00000000-0000-4000-8000-000000000411', 'nap', '2026-12-31', '2026-12-31T10:30:00-06:00', '2026-12-31T11:20:00-06:00');
    const n2 = makeSleep('00000000-0000-4000-8000-000000000412', 'nap', '2026-12-31', '2026-12-31T13:05:00-06:00', '2026-12-31T14:08:00-06:00');
    const n3 = makeSleep('00000000-0000-4000-8000-000000000413', 'nap', '2026-12-31', '2026-12-31T16:41:00-06:00', '2026-12-31T17:44:00-06:00');
    const { feeds, daily } = computeFeedAndDailyMetrics([f1, f2, f3, f4]);
    const now = new Date('2026-12-31T18:39:00-06:00');

    const early = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [n1, n2, n3],
      daily,
      now,
      eveningPlan: 'early_bed',
    });

    assert.equal(early.phase, 'awake');
    assert.equal(early.rightNow.isFinalStretch, true);
    assert.equal(early.rightNow.targetWakeWindowMin, 105);
    assert.match(early.rightNow.subText, /1h 45m/);
    assert.equal(early.projectedLastFeedIso, new Date('2026-12-31T19:00:00-06:00').toISOString());
    assert.equal(early.projectedAsleepIso, new Date('2026-12-31T19:30:00-06:00').toISOString());
    assert.equal(early.nextFeedNote, 'Bedtime top-off');
    const windDown = early.timeline.find((r) => r.id === 'now-play');
    assert.ok(windDown?.detail.includes('1h 45m'), `Expected Wind-down denominator 1h 45m, got ${windDown?.detail}`);

    assert.ok(early.eveningBridge, 'Expected eveningBridge option in tension zone');
    assert.equal(early.eveningBridge.selected, 'early_bed');
    assert.equal(early.eveningBridge.earlyBed.isTopOff, true);
    assert.equal(early.eveningBridge.earlyBed.asleepIso, new Date('2026-12-31T19:30:00-06:00').toISOString());
    assert.equal(early.eveningBridge.catnap.napDownIso, new Date('2026-12-31T18:45:00-06:00').toISOString());
    assert.equal(early.eveningBridge.catnap.napWakeIso, new Date('2026-12-31T19:05:00-06:00').toISOString());
    assert.equal(early.eveningBridge.catnap.bedFeedIso, new Date('2026-12-31T19:50:00-06:00').toISOString());
    assert.equal(early.eveningBridge.catnap.asleepIso, new Date('2026-12-31T20:20:00-06:00').toISOString());
    assert.ok(
      early.eveningBridge.catnap.bedFeedMl > early.eveningBridge.earlyBed.bedFeedMl,
      'Expected full catnap bedtime bottle to exceed early top-off bottle'
    );

    const catnap = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [n1, n2, n3],
      daily,
      now,
      eveningPlan: 'catnap',
    });

    assert.equal(catnap.eveningBridge?.selected, 'catnap');
    assert.equal(catnap.rightNow.isFinalStretch, false);
    assert.equal(catnap.rightNow.phaseLabel, 'Evening catnap');
    assert.equal(catnap.projectedLastFeedIso, new Date('2026-12-31T19:50:00-06:00').toISOString());
    assert.equal(catnap.projectedAsleepIso, new Date('2026-12-31T20:20:00-06:00').toISOString());
    assert.equal(catnap.nextFeedTargetIso, new Date('2026-12-31T19:50:00-06:00').toISOString());
    assert.equal(catnap.nextFeedTargetMl, catnap.eveningBridge?.catnap.bedFeedMl);
    const projCatnapRow = catnap.timeline.find((r) => r.id === 'proj-n-catnap');
    assert.ok(projCatnapRow, 'Expected projected Catnap row');
    assert.equal(projCatnapRow.durationMin, 20);
    assert.equal(projCatnapRow.startIso, new Date('2026-12-31T18:45:00-06:00').toISOString());
    assert.equal(projCatnapRow.endIso, new Date('2026-12-31T19:05:00-06:00').toISOString());
    assert.equal(projCatnapRow.detail, 'Wake by 7:05 PM for ~8:20 PM bed');
  });

  it('gives late bridge catnap a real 20m wake-by cap and routes post-catnap wake cleanly without chaining', () => {
    const f4 = makeFeed('00000000-0000-4000-8000-000000000421', '2026-12-31T17:46:00-06:00', '2026-12-31', 148, 33);
    const n3 = makeSleep('00000000-0000-4000-8000-000000000422', 'nap', '2026-12-31', '2026-12-31T16:41:00-06:00', '2026-12-31T17:44:00-06:00');
    const openCatnap = makeSleep('00000000-0000-4000-8000-000000000423', 'nap', '2026-12-31', '2026-12-31T18:45:00-06:00', null);
    const { feeds, daily } = computeFeedAndDailyMetrics([f4]);

    const napping = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [n3, openCatnap],
      daily,
      now: new Date('2026-12-31T18:50:00-06:00'),
    });
    assert.equal(napping.phase, 'napping');
    assert.equal(napping.rightNow.wakeCapReason, 'bedtime_buffer');
    assert.equal(napping.rightNow.wakeByIso, new Date('2026-12-31T19:05:00-06:00').toISOString());

    const doneCatnap = { ...openCatnap, endedAt: '2026-12-31T19:05:00-06:00' };
    const afterCatnap = computeDailySchedule({
      child: CHILD,
      feeds,
      sleepLogs: [n3, doneCatnap],
      daily,
      now: new Date('2026-12-31T19:10:00-06:00'),
    });
    assert.equal(afterCatnap.eveningBridge, null);
    assert.equal(afterCatnap.projectedLastFeedIso, new Date('2026-12-31T19:50:00-06:00').toISOString());
    assert.equal(afterCatnap.projectedAsleepIso, new Date('2026-12-31T20:20:00-06:00').toISOString());
  });

  it('hides eveningBridge when too late, on a normal evening, or after the bedtime bottle is logged', () => {
    const f4 = makeFeed('00000000-0000-4000-8000-000000000431', '2026-12-31T17:46:00-06:00', '2026-12-31', 148, 33);
    const n3 = makeSleep('00000000-0000-4000-8000-000000000432', 'nap', '2026-12-31', '2026-12-31T16:41:00-06:00', '2026-12-31T17:44:00-06:00');
    const dataEarly = computeFeedAndDailyMetrics([f4]);

    // Too late (7:15 PM, early bedtime is 7:30 PM -> <= 15m left)
    const tooLate = computeDailySchedule({
      child: CHILD,
      feeds: dataEarly.feeds,
      sleepLogs: [n3],
      daily: dataEarly.daily,
      now: new Date('2026-12-31T19:15:00-06:00'),
    });
    assert.equal(tooLate.eveningBridge, null);

    // Normal evening (6:15 PM wake, 5:00 PM feed -> 7:30 PM full bottle, 8:00 PM bed)
    const fNorm = makeFeed('00000000-0000-4000-8000-000000000433', '2026-12-31T17:00:00-06:00', '2026-12-31', 130, 0);
    const nNorm = makeSleep('00000000-0000-4000-8000-000000000434', 'nap', '2026-12-31', '2026-12-31T17:15:00-06:00', '2026-12-31T18:15:00-06:00');
    const dataNorm = computeFeedAndDailyMetrics([fNorm]);
    const normalEve = computeDailySchedule({
      child: CHILD,
      feeds: dataNorm.feeds,
      sleepLogs: [nNorm],
      daily: dataNorm.daily,
      now: new Date('2026-12-31T18:45:00-06:00'),
    });
    assert.equal(normalEve.eveningBridge, null);
    assert.equal(normalEve.projectedLastFeedIso, new Date('2026-12-31T19:30:00-06:00').toISOString());
    assert.equal(normalEve.projectedAsleepIso, new Date('2026-12-31T20:00:00-06:00').toISOString());

    // Already had bedtime bottle (7:00 PM feed logged after 5:44 PM wake, checked at 7:10 PM)
    const fBed = makeFeed('00000000-0000-4000-8000-000000000435', '2026-12-31T19:00:00-06:00', '2026-12-31', 100, 0);
    const dataFed = computeFeedAndDailyMetrics([f4, fBed]);
    const alreadyFed = computeDailySchedule({
      child: CHILD,
      feeds: dataFed.feeds,
      sleepLogs: [n3],
      daily: dataFed.daily,
      now: new Date('2026-12-31T19:10:00-06:00'),
    });
    assert.equal(alreadyFed.eveningBridge, null);
    assert.equal(alreadyFed.timeline.filter((r) => r.id === 'proj-f-bed').length, 0);
    assert.equal(alreadyFed.projectedAsleepIso, new Date('2026-12-31T19:30:00-06:00').toISOString());
  });

  it('prioritizes sleep on strong volume days and catnap/volume on struggling volume days', () => {
    const guideline = computeIntakeGuideline(4805, CHILD.dob, '2026-12-31');
    const now = new Date('2026-12-31T18:39:00-06:00');
    const n1 = makeSleep('00000000-0000-4000-8000-000000000511', 'nap', '2026-12-31', '2026-12-31T10:30:00-06:00', '2026-12-31T11:20:00-06:00');
    const n2 = makeSleep('00000000-0000-4000-8000-000000000512', 'nap', '2026-12-31', '2026-12-31T13:05:00-06:00', '2026-12-31T14:08:00-06:00');
    const n3 = makeSleep('00000000-0000-4000-8000-000000000513', 'nap', '2026-12-31', '2026-12-31T16:41:00-06:00', '2026-12-31T17:44:00-06:00');

    // Strong volume day (455 mL digested by 6:39 PM) -> prioritizes sleep (early_bed)
    const strongFeeds = [
      makeFeed('00000000-0000-4000-8000-000000000501', '2026-12-31T08:29:00-06:00', '2026-12-31', 120, 22),
      makeFeed('00000000-0000-4000-8000-000000000502', '2026-12-31T11:40:00-06:00', '2026-12-31', 125, 16),
      makeFeed('00000000-0000-4000-8000-000000000503', '2026-12-31T14:58:00-06:00', '2026-12-31', 148, 15),
      makeFeed('00000000-0000-4000-8000-000000000504', '2026-12-31T17:46:00-06:00', '2026-12-31', 148, 33),
    ];
    const strongData = computeFeedAndDailyMetrics(strongFeeds);
    const strongSched = computeDailySchedule({
      child: CHILD,
      feeds: strongData.feeds,
      sleepLogs: [n1, n2, n3],
      daily: strongData.daily,
      guideline,
      now,
      eveningPlan: null,
    });
    assert.ok(strongSched.eveningBridge);
    assert.equal(strongSched.eveningBridge.priority, 'sleep');
    assert.equal(strongSched.eveningBridge.recommended, 'early_bed');
    assert.equal(strongSched.eveningBridge.selected, 'early_bed');
    assert.equal(strongSched.rightNow.isFinalStretch, true);

    // Struggling volume day (275 mL digested across 4 small feeds by 6:39 PM) -> auto-prioritizes volume (catnap)
    const weakFeeds = [
      makeFeed('00000000-0000-4000-8000-000000000521', '2026-12-31T08:29:00-06:00', '2026-12-31', 120, 50),
      makeFeed('00000000-0000-4000-8000-000000000522', '2026-12-31T11:40:00-06:00', '2026-12-31', 120, 55),
      makeFeed('00000000-0000-4000-8000-000000000523', '2026-12-31T14:58:00-06:00', '2026-12-31', 120, 60),
      makeFeed('00000000-0000-4000-8000-000000000524', '2026-12-31T17:46:00-06:00', '2026-12-31', 120, 40),
    ];
    const weakData = computeFeedAndDailyMetrics(weakFeeds);
    const weakAuto = computeDailySchedule({
      child: CHILD,
      feeds: weakData.feeds,
      sleepLogs: [n1, n2, n3],
      daily: weakData.daily,
      guideline,
      now,
      eveningPlan: null,
    });
    assert.ok(weakAuto.eveningBridge);
    assert.equal(weakAuto.eveningBridge.priority, 'volume');
    assert.equal(weakAuto.eveningBridge.recommended, 'catnap');
    assert.equal(weakAuto.eveningBridge.selected, 'catnap');
    assert.ok(weakAuto.eveningBridge.volumeDeltaMl >= 10, `Expected >= 10 mL delta, got ${weakAuto.eveningBridge.volumeDeltaMl}`);
    assert.equal(weakAuto.rightNow.phaseLabel, 'Evening catnap');
    assert.equal(weakAuto.rightNow.isFinalStretch, false);

    // Explicit override still works while keeping the volume recommendation visible
    const weakOverride = computeDailySchedule({
      child: CHILD,
      feeds: weakData.feeds,
      sleepLogs: [n1, n2, n3],
      daily: weakData.daily,
      guideline,
      now,
      eveningPlan: 'early_bed',
    });
    assert.equal(weakOverride.eveningBridge?.priority, 'volume');
    assert.equal(weakOverride.eveningBridge?.recommended, 'catnap');
    assert.equal(weakOverride.eveningBridge?.selected, 'early_bed');
    assert.equal(weakOverride.rightNow.isFinalStretch, true);
  });

  it('keeps Bedtime stretch and active Wind-down timeline wake-window denominators identical', () => {
    const guideline = computeIntakeGuideline(4805, CHILD.dob, '2026-12-31');
    const n1 = makeSleep('00000000-0000-4000-8000-000000000611', 'nap', '2026-12-31', '2026-12-31T10:30:00-06:00', '2026-12-31T11:20:00-06:00');
    const n2 = makeSleep('00000000-0000-4000-8000-000000000612', 'nap', '2026-12-31', '2026-12-31T13:05:00-06:00', '2026-12-31T14:08:00-06:00');
    const n3 = makeSleep('00000000-0000-4000-8000-000000000613', 'nap', '2026-12-31', '2026-12-31T16:41:00-06:00', '2026-12-31T17:44:00-06:00');
    const feeds = [
      makeFeed('00000000-0000-4000-8000-000000000601', '2026-12-31T08:29:00-06:00', '2026-12-31', 120, 22),
      makeFeed('00000000-0000-4000-8000-000000000602', '2026-12-31T11:40:00-06:00', '2026-12-31', 125, 16),
      makeFeed('00000000-0000-4000-8000-000000000603', '2026-12-31T14:58:00-06:00', '2026-12-31', 148, 15),
      makeFeed('00000000-0000-4000-8000-000000000604', '2026-12-31T17:46:00-06:00', '2026-12-31', 148, 33),
    ];
    const data = computeFeedAndDailyMetrics(feeds);
    const sched = computeDailySchedule({
      child: CHILD,
      feeds: data.feeds,
      sleepLogs: [n1, n2, n3],
      daily: data.daily,
      guideline,
      now: new Date('2026-12-31T18:39:00-06:00'),
      eveningPlan: null,
    });
    assert.equal(sched.rightNow.phaseLabel, 'Bedtime stretch');
    const windDownRow = sched.timeline.find((r) => r.id === 'now-play');
    assert.ok(windDownRow);
    const rnDenom = sched.rightNow.subText.split(' / ')[1];
    const rowDenom = windDownRow.detail.split(' / ')[1];
    assert.ok(rnDenom && rowDenom, `Expected both denominators in "${sched.rightNow.subText}" and "${windDownRow.detail}"`);
    assert.equal(rnDenom, rowDenom);
  });
});
