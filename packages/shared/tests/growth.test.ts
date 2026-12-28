import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ageMonthsFromDob,
  computeWeightTrendStats,
  computeWhoGirlsWeightPercentile,
  formatPercentileOrdinal,
  gramsToLbsOz,
  lbsOzToGrams,
  whoGirlsWeightGramsAtPercentile,
  type WeightLog,
} from '../src/index.js';

describe('@po/shared WHO Girls growth standards', () => {
  it('matches published WHO/CDC Girls Weight-for-Age 5th, 50th, and 95th percentiles within ±2 g', () => {
    const published: Array<[number, number, number, number]> = [
      // [month, p5 (g), p50 (g), p95 (g)] from WHO-Girls-Weight-for-age Percentiles.csv
      [0, 2532.145, 3232.2, 4040.959],
      [3, 4745.935, 5845.8, 7188.096],
      [6, 5978.88, 7297.0, 8932.89],
      [12, 7342.376, 8948.1, 10995.31],
      [24, 9416.516, 11477.5, 14161.81],
    ];

    for (const [month, p5, p50, p95] of published) {
      assert.ok(
        Math.abs(whoGirlsWeightGramsAtPercentile(month, 5) - p5) <= 2,
        `Month ${month} 5th percentile mismatch`
      );
      assert.ok(
        Math.abs(whoGirlsWeightGramsAtPercentile(month, 50) - p50) <= 2,
        `Month ${month} 50th percentile mismatch`
      );
      assert.ok(
        Math.abs(whoGirlsWeightGramsAtPercentile(month, 95) - p95) <= 2,
        `Month ${month} 95th percentile mismatch`
      );
    }
  });

  it('computes interpolated Z-score and percentile for Siena at 4624 g (~2.6 mo)', () => {
    const age = ageMonthsFromDob('2026-10-01', '2026-12-19', 'America/Chicago');
    assert.ok(age > 2.55 && age < 2.65, `Expected ~2.6 mo, got ${age}`);

    const res = computeWhoGirlsWeightPercentile(4624, age);
    assert.ok(res.zScore > -1.7 && res.zScore < -1.1, `Expected Z near -1.4, got ${res.zScore}`);
    assert.ok(
      res.percentile > 5 && res.percentile < 14,
      `Expected percentile near 7-10%, got ${res.percentile}`
    );

    assert.equal(formatPercentileOrdinal(8.2), '8th');
    assert.equal(formatPercentileOrdinal(21), '21st');
    assert.equal(formatPercentileOrdinal(12), '12th');
    assert.equal(formatPercentileOrdinal(0.4), '<1st');
    assert.equal(formatPercentileOrdinal(99.6), '>99th');
  });

  it('round-trips lbs/oz and grams accurately', () => {
    const grams = lbsOzToGrams(10, 3.1);
    assert.ok(Math.abs(grams - 4624) <= 2);
    const back = gramsToLbsOz(4624);
    assert.equal(back.lbs, 10);
    assert.ok(Math.abs(back.oz - 3.1) <= 0.1);
    assert.equal(lbsOzToGrams(11, 0), 4990);
  });

  it('sorts weigh-ins chronologically and computes deltas and g/day gain velocity', () => {
    const makeWeight = (id: string, measuredAt: string, weightGrams: number): WeightLog => ({
      id,
      childId: '00000000-0000-0000-0000-000000000001',
      measuredAt,
      weightGrams,
      source: 'home_scale',
      note: null,
      createdAt: measuredAt,
      deletedAt: null,
      createdBy: null,
    });

    // Deliberately pass out of chronological order
    const stats = computeWeightTrendStats(
      [
        makeWeight('w2', '2026-12-19T12:00:00Z', 4624),
        makeWeight('w1', '2026-12-12T12:00:00Z', 4450),
        makeWeight('w3', '2026-12-26T12:00:00Z', 4806),
      ],
      '2026-10-01',
      'America/Chicago'
    );

    assert.equal(stats.points.length, 3);
    assert.equal(stats.points[0].id, 'w1');
    assert.equal(stats.points[1].id, 'w2');
    assert.equal(stats.points[2].id, 'w3');
    assert.equal(stats.points[0].deltaGrams, null);
    assert.equal(stats.points[1].deltaGrams, 174);
    assert.equal(stats.points[2].deltaGrams, 182);
    assert.equal(stats.totalGainGrams, 356);
    assert.equal(stats.totalSpanDays, 14);
    assert.equal(stats.recentSpanDays, 14);
    assert.ok(Math.abs((stats.recentGainGPerDay ?? 0) - 356 / 14) < 0.01);
  });
});
