import { useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { DailySummary, IntakeGuideline } from '@po/shared';
import { getChartPalette } from '../lib/dashboardMath';
import {
  formatShortDate,
  formatVolNum,
  formatVolRange,
  formatVolUnitLabel,
  toDashboardVol,
  type VolUnit,
} from '../lib/format';
import { ChartCanvas, type TargetBandOptions } from './ChartCanvas';

interface DailyChartsProps {
  daily: DailySummary[];
  range: '7' | '14' | 'all';
  onChangeRange: (r: '7' | '14' | 'all') => void;
  volUnit: VolUnit;
  isDark: boolean;
  guideline: IntakeGuideline;
  latestFortKcal: number | null;
}

export function DailyCharts({
  daily,
  range,
  onChangeRange,
  volUnit,
  isDark,
  guideline,
  latestFortKcal,
}: DailyChartsProps) {
  const [intakeMode, setIntakeMode] = useState<'vol' | 'kcal'>('vol');
  const palette = getChartPalette(isDark);

  const visibleDays = useMemo(() => {
    if (range === 'all') return daily;
    return daily.slice(-Number(range));
  }, [daily, range]);

  const labels = useMemo(() => visibleDays.map((d) => formatShortDate(d.cycleDate)), [visibleDays]);
  const hasTubed = useMemo(() => visibleDays.some((d) => d.totalDigestedTubed > 0.1), [visibleDays]);

  const intakeConfig = useMemo<ChartConfiguration>(() => {
    const isKcal = intakeMode === 'kcal';
    const fortMlMin =
      latestFortKcal !== null
        ? Math.round(guideline.kcalMin / (latestFortKcal / 29.5735))
        : guideline.mlMin;
    const fortMlMax =
      latestFortKcal !== null
        ? Math.round(guideline.kcalMax / (latestFortKcal / 29.5735))
        : guideline.mlMax;
    const bandMin = isKcal ? guideline.kcalMin : toDashboardVol(fortMlMin, volUnit);
    const bandMax = isKcal ? guideline.kcalMax : toDashboardVol(fortMlMax, volUnit);
    const bandLabel = isKcal
      ? `Goal: ${guideline.kcalMin}–${guideline.kcalMax} kcal`
      : latestFortKcal !== null
        ? `Goal @ ${latestFortKcal} cal: ${formatVolRange(fortMlMin, fortMlMax, volUnit)} (${guideline.kcalMin}–${guideline.kcalMax} kcal)`
        : `Goal: ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)} (${guideline.kcalMin}–${guideline.kcalMax} kcal)`;

    const digestedData = visibleDays.map((d) =>
      isKcal ? Math.round(d.totalDigestedPOKcal ?? 0) : Number(toDashboardVol(d.totalDigestedPO, volUnit).toFixed(1))
    );
    const tubedData = visibleDays.map((d) =>
      isKcal
        ? Math.round(d.totalDigestedTubedKcal ?? 0)
        : Number(toDashboardVol(d.totalDigestedTubed, volUnit).toFixed(1))
    );
    const emesisData = visibleDays.map((d) =>
      isKcal ? Math.round(d.totalEmesisKcal ?? 0) : Number(toDashboardVol(d.emesis, volUnit).toFixed(1))
    );

    const maxStack = visibleDays.reduce((m, d, i) => {
      const total = digestedData[i] + tubedData[i] + emesisData[i];
      return Math.max(m, total);
    }, bandMax);

    const datasets = [
      {
        label: hasTubed ? 'Digested (PO)' : 'Digested',
        data: digestedData,
        backgroundColor: palette.digested,
        stack: 'intake',
        borderRadius: 4,
      },
      ...(hasTubed
        ? [
            {
              label: 'Digested (Tubed)',
              data: tubedData,
              backgroundColor: palette.tubed,
              stack: 'intake',
              borderRadius: 4,
            },
          ]
        : []),
      {
        label: 'Emesis',
        data: emesisData,
        backgroundColor: palette.emesis,
        stack: 'intake',
        borderRadius: 4,
      },
    ];

    const targetBand: TargetBandOptions = {
      enabled: true,
      min: bandMin,
      max: bandMax,
      label: bandLabel,
      fillColor: palette.bandFill,
      strokeColor: palette.bandStroke,
      textColor: palette.bandText,
      pillBgColor: isDark ? 'rgba(24, 27, 31, 0.92)' : 'rgba(255, 255, 255, 0.92)',
    };

    return {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: palette.muted, boxWidth: 12, font: { size: 11 } },
          },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
                `${ctx.dataset.label ?? ''}: ${ctx.parsed.y ?? 0} ${isKcal ? 'kcal' : formatVolUnitLabel(volUnit)}`,
              afterBody: (items: Array<{ dataIndex: number }>) => {
                if (!items.length) return [];
                const day = visibleDays[items[0].dataIndex];
                if (!day) return [];
                const levels = Array.from(
                  new Set(
                    day.feeds
                      .map((f) => f.fortificationKcal)
                      .filter((v): v is number => v !== null)
                  )
                ).sort((a, b) => a - b);
                const fortTag =
                  levels.length > 1
                    ? ` (mixed ${levels.join('/')} cal)`
                    : levels.length === 1
                      ? ` (${levels[0]} cal)`
                      : '';
                const lines: string[] = [];
                if (isKcal) {
                  lines.push(
                    `Digested vol: ${formatVolNum(day.totalDigested, volUnit)} ${formatVolUnitLabel(volUnit)}${fortTag}`
                  );
                } else if (day.totalDigestedKcal !== null) {
                  lines.push(`Digested kcal: ${Math.round(day.totalDigestedKcal)} kcal${fortTag}`);
                }
                return lines;
              },
            },
          },
          targetRangeBand: targetBand,
        } as Record<string, unknown>,
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: palette.muted, font: { size: 11 } },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            suggestedMax: Math.ceil(maxStack * 1.12),
            grid: { color: palette.grid },
            ticks: { color: palette.muted, font: { size: 11 } },
          },
        },
      },
    };
  }, [visibleDays, labels, hasTubed, intakeMode, volUnit, guideline, latestFortKcal, palette, isDark]);

  const emesisHeldConfig = useMemo<ChartConfiguration>(() => {
    const emesisData = visibleDays.map((d) => Number(formatVolNum(d.emesis, volUnit)));
    const heldData = visibleDays.map((d) =>
      d.pctHeldDown !== null ? Number((d.pctHeldDown * 100).toFixed(1)) : null
    );

    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: `Emesis (${formatVolUnitLabel(volUnit)})`,
            data: emesisData,
            backgroundColor: palette.emesis,
            borderRadius: 4,
            yAxisID: 'y',
          },
          {
            type: 'line',
            label: '% Held Down',
            data: heldData,
            borderColor: palette.heldLine,
            backgroundColor: palette.heldLine,
            borderWidth: 2,
            tension: 0.25,
            pointRadius: 3,
            yAxisID: 'y1',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: palette.muted, boxWidth: 12, font: { size: 11 } },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: palette.muted, font: { size: 11 } },
          },
          y: {
            beginAtZero: true,
            grid: { color: palette.grid },
            ticks: { color: palette.muted, font: { size: 11 } },
            title: { display: true, text: formatVolUnitLabel(volUnit), color: palette.muted, font: { size: 11 } },
          },
          y1: {
            position: 'right',
            min: 0,
            max: 100,
            grid: { drawOnChartArea: false },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    };
  }, [visibleDays, labels, volUnit, palette]);

  return (
    <>
      <div className="section-bar" aria-label="Daily trends range">
        <h2 className="section-bar-title">Daily Trends</h2>
        <div className="segmented" role="group" aria-label="Chart date range">
          {(['7', '14', 'all'] as const).map((r) => (
            <button
              key={r}
              type="button"
              className={range === r ? 'seg-btn active' : 'seg-btn'}
              aria-pressed={range === r}
              onClick={() => onChangeRange(r)}
            >
              {r === 'all' ? 'All' : `${r}D`}
            </button>
          ))}
        </div>
      </div>

      <section className="charts-grid" aria-label="Daily feeding trends">
        <article className="card card-full card-highlight">
          <div className="card-header">
            <div>
              <h2>Daily Intake vs. Goal</h2>
              <p className="card-sub">
                {intakeMode === 'kcal'
                  ? 'Daily digested calories (per-feed fortification) vs. shaded AAP goal range'
                  : latestFortKcal !== null
                    ? `Daily digested volume vs. AAP calorie goal at ${latestFortKcal} kcal/oz`
                    : 'Daily digested volume vs. shaded AAP goal range'}
              </p>
            </div>
            <div className="chart-header-controls">
              <div className="mini-segmented" role="group" aria-label="Daily intake chart unit">
                <button
                  type="button"
                  className={intakeMode === 'vol' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                  aria-pressed={intakeMode === 'vol'}
                  onClick={() => setIntakeMode('vol')}
                >
                  {formatVolUnitLabel(volUnit)}
                </button>
                <button
                  type="button"
                  className={intakeMode === 'kcal' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                  aria-pressed={intakeMode === 'kcal'}
                  onClick={() => setIntakeMode('kcal')}
                >
                  kcal
                </button>
              </div>
            </div>
          </div>
          <div className="chart-wrap chart-wrap-tall">
            {visibleDays.length === 0 ? (
              <div className="web-empty-state">Log a feed to see daily intake trends.</div>
            ) : (
              <ChartCanvas
                config={intakeConfig}
                ariaLabel="Daily Intake vs Goal chart"
                minWidth={Math.max(visibleDays.length * 52, 0)}
                scrollToEnd
              />
            )}
          </div>
        </article>

        <article className="card card-full">
          <div className="card-header">
            <div>
              <h2>Emesis &amp; % Held Down</h2>
              <p className="card-sub">Daily emesis volume and share kept down</p>
            </div>
          </div>
          <div className="chart-wrap chart-wrap-tall">
            {visibleDays.length === 0 ? (
              <div className="web-empty-state">No emesis history yet.</div>
            ) : (
              <ChartCanvas
                config={emesisHeldConfig}
                ariaLabel="Emesis and % Held Down chart"
                minWidth={Math.max(visibleDays.length * 52, 0)}
                scrollToEnd
              />
            )}
          </div>
        </article>
      </section>
    </>
  );
}
