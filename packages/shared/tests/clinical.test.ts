import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCycleDate,
  computeFeedAndDailyMetrics,
  computeIntakeGuideline,
  CreateFeedInputSchema,
  gramsToLbsOz,
  localWallClockToUtcDate,
  parseFortificationKcal,
  ReplaceBottleTaresInputSchema,
  splitAdditionsAndNote,
  VOLUMETRIC_ML_PER_OZ,
  type FeedRecord,
} from '../src/index.js';

const CHILD_ID = '11111111-1111-4111-8111-111111111111';

function makeFeed(overrides: Partial<FeedRecord> & { id: string }): FeedRecord {
  return {
    childId: CHILD_ID,
    startedAt: '2026-12-18T14:00:00.000Z',
    startedAtInferred: false,
    cycleDate: '2026-12-18',
    legacySlotCode: null,
    bottleMl: 100,
    notFinishedMl: 0,
    leftoverAction: 'discarded',
    emesisMl: 0,
    parentFeedId: null,
    usedCarryover: null,
    carryoverUsedMl: 0,
    carryoverExpiredOverride: false,
    fortificationKcal: 20,
    bottleType: 'Wide',
    nippleType: 'P',
    additions: [],
    note: null,
    loggedAt: '2026-12-18T14:45:00.000Z',
    updatedAt: '2026-12-18T14:45:00.000Z',
    deletedAt: null,
    legacySheetRow: null,
    createdBy: null,
    updatedBy: null,
    ...overrides,
  };
}

describe('@po/shared time & cycle helpers', () => {
  it('converts Chicago winter (CST) and summer (CDT) wall-clock times accurately', () => {
    const winter = localWallClockToUtcDate(
      { year: 2026, month: 12, day: 18, hour: 8, minute: 30 },
      'America/Chicago'
    );
    assert.equal(winter.toISOString(), '2026-12-18T14:30:00.000Z'); // UTC-6

    const summer = localWallClockToUtcDate(
      { year: 2026, month: 7, day: 4, hour: 8, minute: 30 },
      'America/Chicago'
    );
    assert.equal(summer.toISOString(), '2026-07-04T13:30:00.000Z'); // UTC-5
  });

  it('assigns feeds before 7:00 AM local time to the previous cycle date', () => {
    const am659 = localWallClockToUtcDate(
      { year: 2026, month: 12, day: 19, hour: 6, minute: 59 },
      'America/Chicago'
    );
    assert.equal(computeCycleDate(am659, 'America/Chicago', 7), '2026-12-18');

    const am700 = localWallClockToUtcDate(
      { year: 2026, month: 12, day: 19, hour: 7, minute: 0 },
      'America/Chicago'
    );
    assert.equal(computeCycleDate(am700, 'America/Chicago', 7), '2026-12-19');
  });
});

describe('@po/shared parsing helpers', () => {
  it('parses fortification values strictly without hardcoded defaults', () => {
    assert.equal(parseFortificationKcal(''), null);
    assert.equal(parseFortificationKcal(null), null);
    assert.equal(parseFortificationKcal('None'), 20);
    assert.equal(parseFortificationKcal('Unfortified'), 20);
    assert.equal(parseFortificationKcal('0'), 20);
    assert.equal(parseFortificationKcal('22cal'), 22);
    assert.equal(parseFortificationKcal('24 kcal/oz'), 24);
    assert.equal(parseFortificationKcal('custom blend'), null);
    assert.equal(parseFortificationKcal('40'), null);
  });

  it('splits short comma tag lists into additions and longer prose into note', () => {
    assert.deepEqual(splitAdditionsAndNote('Reflux Meds, Veg Oil', ''), {
      additions: ['Reflux Meds', 'Veg Oil'],
      note: null,
    });
    assert.deepEqual(splitAdditionsAndNote('Baby seemed sleepy. Took a break halfway.', 'Called RN'), {
      additions: [],
      note: 'Baby seemed sleepy. Took a break halfway.\nCalled RN',
    });
    assert.deepEqual(splitAdditionsAndNote('', null), { additions: [], note: null });
  });
});

describe('@po/shared clinical formulas', () => {
  it('computes Amount Digested = Effective - Discarded - Emesis (tubed never subtracted)', () => {
    const f1 = makeFeed({
      id: '00000000-0000-4000-8000-000000000001',
      bottleMl: 100,
      notFinishedMl: 20,
      leftoverAction: 'tubed',
      emesisMl: 10,
      fortificationKcal: 24,
    });
    const f2 = makeFeed({
      id: '00000000-0000-4000-8000-000000000002',
      startedAt: '2026-12-18T17:00:00.000Z',
      bottleMl: 100,
      notFinishedMl: 25,
      leftoverAction: 'discarded',
      emesisMl: 5,
      fortificationKcal: 20,
    });
    const deleted = makeFeed({
      id: '00000000-0000-4000-8000-000000000003',
      bottleMl: 500,
      deletedAt: '2026-12-18T18:00:00.000Z',
    });

    const { feeds, daily } = computeFeedAndDailyMetrics([f2, f1, deleted]);
    assert.equal(feeds.length, 2);
    assert.equal(feeds[0].amountPO, 80);
    assert.equal(feeds[0].amountTubed, 20);
    assert.equal(feeds[0].amountDiscarded, 0);
    assert.equal(feeds[0].amountDigested, 90);
    assert.ok(Math.abs((feeds[0].digestedKcal ?? 0) - 90 * (24 / VOLUMETRIC_ML_PER_OZ)) < 1e-6);
    assert.ok(Math.abs(feeds[0].fortBonusMl - 18) < 1e-6); // 90 * (24 - 20) / 20 = 18

    assert.equal(feeds[1].amountPO, 75);
    assert.equal(feeds[1].amountDiscarded, 25);
    assert.equal(feeds[1].amountDigested, 70);
    assert.equal(feeds[1].fortBonusMl, 0);

    assert.equal(daily.length, 1);
    assert.equal(daily[0].totalFed, 200);
    assert.equal(daily[0].totalDigested, 160);
    assert.ok(Math.abs(daily[0].totalFortBonusMl - 18) < 1e-6);
    assert.ok(Math.abs(daily[0].totalEffectiveMl - 178) < 1e-6);
    assert.equal(daily[0].emesis, 15);
    assert.equal(daily[0].totalDiscarded, 25);
    assert.equal(daily[0].totalTubed, 20);
    assert.ok(!('dreamDigestedMl' in daily[0]));
  });

  it('links explicit parentFeedId carry-over continuations without double-counting', () => {
    const parent = makeFeed({
      id: '00000000-0000-4000-8000-000000000010',
      startedAt: '2026-12-18T14:00:00.000Z',
      bottleMl: 100,
      notFinishedMl: 30,
      leftoverAction: 'carry_over',
    });
    const child = makeFeed({
      id: '00000000-0000-4000-8000-000000000011',
      startedAt: '2026-12-18T15:15:00.000Z',
      bottleMl: 80,
      notFinishedMl: 0,
      leftoverAction: 'discarded',
      parentFeedId: parent.id,
      usedCarryover: true,
      carryoverUsedMl: 30,
    });

    const { feeds, daily } = computeFeedAndDailyMetrics([parent, child]);
    assert.equal(feeds[0].amountCarriedOver, 30);
    assert.equal(feeds[0].amountEffectiveBottle, 70);
    assert.equal(feeds[0].carryOverUnused, false);
    assert.equal(feeds[1].carriedInAmount, 30);
    assert.equal(daily[0].totalFed, 150);
    assert.equal(daily[0].totalDigested, 150);
  });

  it('retroactively reclassifies expired/unused carry-over leftovers as discarded', () => {
    const expired = makeFeed({
      id: '00000000-0000-4000-8000-000000000020',
      startedAt: '2026-12-18T14:00:00.000Z',
      bottleMl: 100,
      notFinishedMl: 30,
      leftoverAction: 'carry_over',
    });
    const freshLater = makeFeed({
      id: '00000000-0000-4000-8000-000000000021',
      startedAt: '2026-12-18T17:00:00.000Z', // 3h later > 2h window
      bottleMl: 100,
      notFinishedMl: 0,
      leftoverAction: 'discarded',
      usedCarryover: null,
    });

    const { feeds, daily } = computeFeedAndDailyMetrics([expired, freshLater]);
    assert.equal(feeds[0].carryOverUnused, true);
    assert.equal(feeds[0].carryOverExpired, true);
    assert.equal(feeds[0].amountCarriedOver, 0);
    assert.equal(feeds[0].amountDiscarded, 30);
    assert.equal(feeds[0].amountEffectiveBottle, 100);
    assert.equal(feeds[0].amountDigested, 70);
    assert.equal(daily[0].totalFed, 200);
    assert.equal(daily[0].totalDigested, 170);
    assert.equal(daily[0].totalDiscarded, 30);
  });

  it('computes weight conversion and 2-2.5 oz/lb breast milk guidelines capped at 24-30 oz', () => {
    assert.deepEqual(gramsToLbsOz(4624), { grams: 4624, lbs: 10, oz: 3.1, totalOz: 163.1 });

    // 4624 g (~10.2 lb), < 6 mo -> 20.4–25.5 oz (612–765 mL -> 414–517 kcal @ 20 cal/oz)
    const guide = computeIntakeGuideline(4624, '2026-10-01', '2026-12-19');
    assert.equal(guide.ageBand, '0–6 mo');
    assert.equal(guide.ozMin, 20.4);
    assert.equal(guide.ozMax, 25.5);
    assert.equal(guide.mlMin, 612);
    assert.equal(guide.mlMax, 765);
    assert.equal(guide.kcalMin, Math.round(612 * (20 / VOLUMETRIC_ML_PER_OZ)));
    assert.equal(guide.kcalMax, Math.round(765 * (20 / VOLUMETRIC_ML_PER_OZ)));

    // 6350 g (~14.0 lb), < 6 mo -> capped at 24–30 oz (720–900 mL -> 487–609 kcal)
    const guideCapped = computeIntakeGuideline(6350, '2026-08-01', '2026-12-19');
    assert.equal(guideCapped.ageBand, '0–6 mo');
    assert.equal(guideCapped.ozMin, 24);
    assert.equal(guideCapped.ozMax, 30);
    assert.equal(guideCapped.mlMin, 720);
    assert.equal(guideCapped.mlMax, 900);
    assert.equal(guideCapped.kcalMin, Math.round(720 * (20 / VOLUMETRIC_ML_PER_OZ)));
    assert.equal(guideCapped.kcalMax, Math.round(900 * (20 / VOLUMETRIC_ML_PER_OZ)));

    // 7500 g, 6+ mo -> 18–24 oz (540–720 mL)
    const guide6p = computeIntakeGuideline(7500, '2026-05-01', '2026-12-19');
    assert.equal(guide6p.ageBand, '6+ mo');
    assert.equal(guide6p.ozMin, 18);
    assert.equal(guide6p.ozMax, 24);
    assert.equal(guide6p.mlMin, 540);
    assert.equal(guide6p.mlMax, 720);
  });
});

describe('@po/shared Zod schemas', () => {
  it('validates CreateFeedInputSchema invariants', () => {
    const ok = CreateFeedInputSchema.safeParse({
      bottleMl: 100,
      carryoverUsedMl: 20,
      leftoverAction: 'discarded',
    });
    assert.equal(ok.success, true);

    const badCarry = CreateFeedInputSchema.safeParse({
      bottleMl: 20,
      carryoverUsedMl: 30,
    });
    assert.equal(badCarry.success, false);

    const dupTare = ReplaceBottleTaresInputSchema.safeParse({
      tares: [
        { label: 'Glass', tareGrams: 160 },
        { label: 'glass', tareGrams: 162 },
      ],
    });
    assert.equal(dupTare.success, false);
  });
});
