import { useMemo, useState } from 'react';
import '../styles/hero-charts.css';
import type { ChartConfiguration, LegendItem } from 'chart.js';
import {
  computeHourlyIntakeProfile,
  formatHourLabel,
  getLocalTimeParts,
  hourToSlotIndex,
  slotIndexToHour,
  type ChildProfile,
  type ComputedFeed,
  type DailySummary,
} from '@po/shared';
import { getNow } from '../lib/clock';
import { getChartPalette } from '../lib/dashboardMath';
import {
  formatVol,
  formatVolRange,
  formatVolUnitLabel,
  toDashboardVol,
  type VolUnit,
} from '../lib/format';
import { ChartCanvas, type ActiveHourMarkerOptions } from './ChartCanvas';

interface UsualIntakeByHourCardProps {
  child: ChildProfile;
  feeds: ComputedFeed[];
  daily: DailySummary[];
  volUnit: VolUnit;
  isDark: boolean;
}

export function UsualIntakeByHourCard({
  child,
  feeds,
  daily,
  volUnit,
  isDark,
}: UsualIntakeByHourCardProps) {
  const currentHour = getLocalTimeParts(getNow(), child.timezone).hour;
  const currentSlotIdx = hourToSlotIndex(currentHour, child.dayStartHour);
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(currentSlotIdx);

  const palette = useMemo(() => getChartPalette(isDark), [isDark]);
  const volUnitLabel = formatVolUnitLabel(volUnit);

  const handleScrubX = (rawX: number) => {
    const clamped = Math.max(0, Math.min(23, Math.round(rawX)));
    setSelectedSlotIdx((prev) => (prev === clamped ? prev : clamped));
  };

  const profile = useMemo(
    () =>
      computeHourlyIntakeProfile(feeds, daily, child.timezone, {
        days: 7,
        dayStartHour: child.dayStartHour,
      }),
    [feeds, daily, child.timezone, child.dayStartHour]
  );

  const activeBucket = profile.buckets[selectedSlotIdx] ?? null;

  const chartConfig = useMemo<ChartConfiguration>(() => {
    const highPts = profile.buckets.map((b) => ({
      x: b.slotIndex,
      y: Number(toDashboardVol(b.smoothHighMl, volUnit).toFixed(1)),
    }));
    const lowPts = profile.buckets.map((b) => ({
      x: b.slotIndex,
      y: Number(toDashboardVol(b.smoothLowMl, volUnit).toFixed(1)),
    }));
    const meanPts = profile.buckets.map((b) => ({
      x: b.slotIndex,
      y: Number(toDashboardVol(b.smoothMl, volUnit).toFixed(1)),
    }));
    const samplePts = profile.samples.map((s) => ({
      x: Number(s.slotX.toFixed(2)),
      y: Number(toDashboardVol(s.amountPO, volUnit).toFixed(1)),
    }));
    const excludedPts = profile.excludedSamples.map((s) => ({
      x: Number(s.slotX.toFixed(2)),
      y: Number(toDashboardVol(s.amountPO, volUnit).toFixed(1)),
    }));

    const excludedLabel =
      profile.excludedSnackCount > 0 && profile.excludedCarryOverCount > 0
        ? 'Snacks & carryovers (excl.)'
        : profile.excludedSnackCount > 0
          ? 'Snacks (excl.)'
          : 'Carryover finishes (excl.)';

    const maxYRaw = Math.max(
      ...highPts.map((p) => p.y),
      ...samplePts.map((p) => p.y),
      ...excludedPts.map((p) => p.y),
      volUnit === 'oz' ? 4 : 120
    );
    const yMax =
      volUnit === 'oz'
        ? Math.ceil((maxYRaw * 1.18) / 1) * 1
        : Math.ceil((maxYRaw * 1.18) / 20) * 20;

    return {
      type: 'line',
      data: {
        datasets: [
          {
            label: 'Typical High',
            data: highPts,
            borderColor: 'transparent',
            backgroundColor: isDark ? 'rgba(45, 212, 191, 0.16)' : 'rgba(15, 118, 110, 0.12)',
            borderWidth: 0,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: 0,
            tension: 0.4,
            fill: '+1',
            order: 4,
          },
          {
            label: 'Typical Low',
            data: lowPts,
            borderColor: 'transparent',
            backgroundColor: 'transparent',
            borderWidth: 0,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: 0,
            tension: 0.4,
            fill: false,
            order: 4,
          },
          {
            label: 'Usual PO Intake',
            data: meanPts,
            borderColor: palette.digested,
            backgroundColor: palette.digested,
            borderWidth: 2.75,
            pointRadius: 0,
            pointHoverRadius: 0,
            pointHitRadius: 0,
            tension: 0.4,
            fill: false,
            order: 1,
          },
          {
            label: 'Last 7d Feeds',
            data: samplePts,
            showLine: false,
            borderColor: 'transparent',
            backgroundColor: isDark ? 'rgba(94, 234, 212, 0.42)' : 'rgba(15, 118, 110, 0.34)',
            pointRadius: 3.25,
            pointHoverRadius: 3.25,
            pointHitRadius: 0,
            order: 2,
          },
          ...(excludedPts.length > 0
            ? [
                {
                  label: excludedLabel,
                  data: excludedPts,
                  showLine: false,
                  borderColor: palette.heldLine,
                  backgroundColor: isDark
                    ? 'rgba(227, 175, 84, 0.24)'
                    : 'rgba(154, 104, 20, 0.16)',
                  borderWidth: 1.5,
                  pointRadius: 3.5,
                  pointHoverRadius: 3.5,
                  pointHitRadius: 0,
                  order: 3,
                },
              ]
            : []),
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: {
          padding: { top: 26, right: 6 },
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: palette.muted,
              boxWidth: 12,
              font: { size: 11 },
              filter: (item: LegendItem) => !item.text.startsWith('Typical '),
            },
          },
          tooltip: {
            enabled: false,
          },
        },
        scales: {
          x: {
            type: 'linear',
            min: 0,
            max: 23,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
              stepSize: 4,
              callback: (v) =>
                formatHourLabel(slotIndexToHour(Math.round(Number(v)), child.dayStartHour), true),
            },
          },
          y: {
            min: 0,
            max: yMax,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
            },
            title: {
              display: true,
              text: volUnitLabel,
              color: palette.muted,
              font: { size: 11 },
            },
          },
        },
      },
    };
  }, [profile, volUnit, volUnitLabel, child.dayStartHour, palette, isDark]);

  const activeMarker = useMemo<ActiveHourMarkerOptions | undefined>(() => {
    if (!activeBucket) return undefined;
    return {
      enabled: true,
      xValue: activeBucket.slotIndex,
      yValue: Number(toDashboardVol(activeBucket.smoothMl, volUnit).toFixed(1)),
      lineColor: isDark ? '#5eead4' : '#0f766e',
      dotColor: isDark ? '#5eead4' : '#0f766e',
      dotBorderColor: isDark ? '#181b1f' : '#ffffff',
      pillBgColor: isDark ? '#f1f5f9' : '#0f172a',
      pillTextColor: isDark ? '#0f172a' : '#f8fafc',
      label: `${activeBucket.shortLabel} · ${formatVol(activeBucket.smoothMl, volUnit)}`,
    };
  }, [activeBucket, volUnit, isDark]);

  const isNow = selectedSlotIdx === currentSlotIdx;
  const hideNowBtn = !activeBucket || isNow;

  const excludedParts: string[] = [];
  if (profile.excludedSnackCount > 0) {
    excludedParts.push(
      `${profile.excludedSnackCount} snack${profile.excludedSnackCount === 1 ? '' : 's'}`
    );
  }
  if (profile.excludedCarryOverCount > 0) {
    excludedParts.push(`${profile.excludedCarryOverCount} carryover`);
  }

  return (
    <article
      id="usual-intake-card"
      className="card card-full hourly-card"
      aria-label="Usual intake by time of day"
    >
      <div className="card-header">
        <div>
          <h2>Usual Intake by Time of Day</h2>
          <p className="card-sub">
            Last 7 days ({profile.feedCount} feed{profile.feedCount === 1 ? '' : 's'}
            {excludedParts.length > 0 ? `, ${excludedParts.join(', ')} excl.` : ''}
            ) • Drag or tap chart to check any time
          </p>
        </div>
        <button
          type="button"
          className={hideNowBtn ? 'hourly-now-btn is-hidden' : 'hourly-now-btn'}
          aria-hidden={hideNowBtn}
          tabIndex={hideNowBtn ? -1 : 0}
          disabled={hideNowBtn}
          onClick={() => setSelectedSlotIdx(currentSlotIdx)}
        >
          Back to now ({formatHourLabel(currentHour)})
        </button>
      </div>

      {!activeBucket ? (
        <div className="web-empty-state">
          Log a few feeds over the last 7 days to see usual intake by time of day.
        </div>
      ) : (
        <>
          <div className="hourly-readout" aria-live="polite">
            <div className="hourly-readout-main">
              <div className="hourly-readout-kicker-row">
                <span className="hourly-readout-kicker">Around {activeBucket.label}</span>
                {isNow && <span className="web-chip web-chip-accent">Now</span>}
              </div>
              <div className="hourly-readout-val">
                ~{formatVol(activeBucket.smoothMl, volUnit)}{' '}
                <span className="hourly-readout-unit">usually drinks</span>
              </div>
            </div>
            <div className="hourly-readout-meta">
              <div className="hourly-readout-suggest">
                Suggested bottle: <strong>~{formatVol(activeBucket.suggestedPourMl, volUnit)}</strong>
              </div>
              <div className="hourly-readout-sub">
                {activeBucket.nearbyCount > 0 &&
                activeBucket.nearbyMinMl !== null &&
                activeBucket.nearbyMaxMl !== null
                  ? `Range ${formatVolRange(activeBucket.nearbyMinMl, activeBucket.nearbyMaxMl, volUnit)} • ${activeBucket.nearbyCount} feed${activeBucket.nearbyCount === 1 ? '' : 's'} near ${activeBucket.label} (7d)`
                  : 'Smoothed from neighboring hours (no feeds within ±1.5h)'}
              </div>
            </div>
          </div>

          <div className="chart-wrap">
            <ChartCanvas
              config={chartConfig}
              activeMarker={activeMarker}
              onScrubX={handleScrubX}
              ariaLabel="Usual intake by time of day chart"
            />
          </div>
        </>
      )}
    </article>
  );
}
