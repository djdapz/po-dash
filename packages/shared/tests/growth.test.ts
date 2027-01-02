import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GROWTH_MAX_X,
  GROWTH_MAX_Y_KG,
  GROWTH_MIN_X_SPAN,
  GROWTH_MIN_Y_SPAN_KG,
  ageMonthsFromDob,
  canZoomInGrowthViewport,
  canZoomOutGrowthViewport,
  computeBaseGrowthViewport,
  computeWeightTrendStats,
  computeWhoGirlsWeightPercentile,
  formatPercentileOrdinal,
  gramsToLbsOz,
  kgToLbs,
  lbsOzToGrams,
  lbsToKg,
  panGrowthViewport,
  whoGirlsWeightGramsAtPercentile,
  zoomGrowthViewport,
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

  it('round-trips kg and lb helpers accurately', () => {
    assert.ok(Math.abs(lbsToKg(kgToLbs(4.624)) - 4.624) < 1e-6);
    assert.ok(Math.abs(kgToLbs(4.5359237) - 10) < 1e-6);
  });

  it('computes tight data-fit viewports for zoom mode and WHO-covering viewports for 6m/12m', () => {
    // 0 points
    const empty = computeBaseGrowthViewport([], 'zoom');
    assert.equal(empty.xMin, 0);
    assert.equal(empty.xMax, 6);
    assert.ok(empty.yMinKg >= 0 && empty.yMinKg <= whoGirlsWeightGramsAtPercentile(0, 5) / 1000);
    assert.ok(empty.yMaxKg >= whoGirlsWeightGramsAtPercentile(6, 95) / 1000);

    // 1 point
    const single = computeBaseGrowthViewport([{ ageMonths: 2.5, weightGrams: 4600 }], 'zoom');
    assert.ok(single.xMin < 2.5 && single.xMax > 2.5);
    assert.ok(single.xMax - single.xMin <= 1.05);
    assert.ok(single.yMinKg < 4.6 && single.yMaxKg > 4.6);
    assert.ok(single.yMaxKg - single.yMinKg < 1.5);

    // Multi-point tight data-fit (should NOT blow out to WHO 95th at ~6.8 kg)
    const pts = [
      { ageMonths: 2.2, weightGrams: 4450 },
      { ageMonths: 2.6, weightGrams: 4624 },
      { ageMonths: 3.0, weightGrams: 4850 },
    ];
    const zoom = computeBaseGrowthViewport(pts, 'zoom');
    assert.ok(zoom.xMin > 1.8 && zoom.xMin < 2.2);
    assert.ok(zoom.xMax > 3.0 && zoom.xMax < 3.4);
    assert.ok(zoom.yMinKg <= 4.2 && zoom.yMaxKg >= 5.1);
    assert.ok(zoom.yMaxKg < 6.0, `Expected tight yMaxKg < 6.0, got ${zoom.yMaxKg}`);

    // 6m and 12m cover WHO 5th–95th
    const v6 = computeBaseGrowthViewport(pts, '6m');
    assert.equal(v6.xMin, 0);
    assert.equal(v6.xMax, 6);
    assert.ok(v6.yMinKg <= whoGirlsWeightGramsAtPercentile(0, 5) / 1000);
    assert.ok(v6.yMaxKg >= whoGirlsWeightGramsAtPercentile(6, 95) / 1000);

    const v12 = computeBaseGrowthViewport(pts, '12m');
    assert.equal(v12.xMin, 0);
    assert.equal(v12.xMax, 12);
    assert.ok(v12.yMinKg <= whoGirlsWeightGramsAtPercentile(0, 5) / 1000);
    assert.ok(v12.yMaxKg >= whoGirlsWeightGramsAtPercentile(12, 95) / 1000);
  });

  it('zooms around anchor and clamps strictly at min/max bounds without going negative', () => {
    const base = { xMin: 1, xMax: 5, yMinKg: 3, yMaxKg: 7 };
    const zoomed = zoomGrowthViewport(base, 0.5, { x: 4, yKg: 6, xFrac: 0.75, yFrac: 0.75 });
    assert.ok(Math.abs(zoomed.xMax - zoomed.xMin - 2) < 1e-6);
    assert.ok(Math.abs(zoomed.yMaxKg - zoomed.yMinKg - 2) < 1e-6);
    assert.ok(Math.abs(zoomed.xMin + 0.75 * 2 - 4) < 1e-6);
    assert.ok(Math.abs(zoomed.yMinKg + 0.75 * 2 - 6) < 1e-6);
    assert.equal(canZoomInGrowthViewport(zoomed), true);
    assert.equal(canZoomOutGrowthViewport(zoomed), true);

    // Clamp at minimum spans
    const minClamped = zoomGrowthViewport(base, 0.001);
    assert.ok(Math.abs(minClamped.xMax - minClamped.xMin - GROWTH_MIN_X_SPAN) < 1e-3);
    assert.ok(Math.abs(minClamped.yMaxKg - minClamped.yMinKg - GROWTH_MIN_Y_SPAN_KG) < 1e-3);
    assert.equal(canZoomInGrowthViewport(minClamped), false);

    // Clamp at max bounds without going negative
    const maxClamped = zoomGrowthViewport(base, 100);
    assert.equal(maxClamped.xMin, 0);
    assert.equal(maxClamped.xMax, GROWTH_MAX_X);
    assert.equal(maxClamped.yMinKg, 0);
    assert.equal(maxClamped.yMaxKg, GROWTH_MAX_Y_KG);
    assert.equal(canZoomOutGrowthViewport(maxClamped), false);

    // Anchor near 0 shifts instead of going negative
    const nearZero = zoomGrowthViewport({ xMin: 0, xMax: 2, yMinKg: 0, yMaxKg: 2 }, 0.5, {
      x: 0.1,
      yKg: 0.1,
      xFrac: 0.9,
      yFrac: 0.9,
    });
    assert.equal(nearZero.xMin, 0);
    assert.ok(Math.abs(nearZero.xMax - 1) < 1e-6);
    assert.equal(nearZero.yMinKg, 0);
    assert.ok(Math.abs(nearZero.yMaxKg - 1) < 1e-6);
  });

  it('pans cleanly and preserves span when clamped at boundaries', () => {
    const base = { xMin: 2, xMax: 4, yMinKg: 4, yMaxKg: 6 };
    const shifted = panGrowthViewport(base, 1, -0.5);
    assert.deepEqual(shifted, { xMin: 3, xMax: 5, yMinKg: 3.5, yMaxKg: 5.5 });

    const clampedLo = panGrowthViewport(base, -10, -10);
    assert.deepEqual(clampedLo, { xMin: 0, xMax: 2, yMinKg: 0, yMaxKg: 2 });

    const clampedHi = panGrowthViewport(base, 30, 30);
    assert.deepEqual(clampedHi, {
      xMin: GROWTH_MAX_X - 2,
      xMax: GROWTH_MAX_X,
      yMinKg: GROWTH_MAX_Y_KG - 2,
      yMaxKg: GROWTH_MAX_Y_KG,
    });
  });
});
