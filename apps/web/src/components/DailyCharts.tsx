import { useMemo, type ReactNode } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { DailySummary, IntakeGuideline } from '@po/shared';
import { getChartPalette } from '../lib/dashboardMath';
import {
  formatShortDate,
  formatVol,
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
  aboveCharts?: ReactNode;
  betweenCharts?: ReactNode;
}

export function DailyCharts({
  daily,
  range,
  onChangeRange,
  volUnit,
  isDark,
  guideline,
  aboveCharts,
  betweenCharts,
}: DailyChartsProps) {
  const palette = getChartPalette(isDark);

  const visibleDays = useMemo(() => {
    if (range === 'all') return daily;
    return daily.slice(-Number(range));
  }, [daily, range]);

  const labels = useMemo(() => visibleDays.map((d) => formatShortDate(d.cycleDate)), [visibleDays]);
  const hasTubed = useMemo(() => visibleDays.some((d) => d.totalDigestedTubed > 0.1), [visibleDays]);
  const hasFortBonus = useMemo(() => visibleDays.some((d) => d.totalFortBonusMl > 0.1), [visibleDays]);
  const volUnitLabel = formatVolUnitLabel(volUnit);

  const intakeConfig = useMemo<ChartConfiguration>(() => {
    const bandMin = toDashboardVol(guideline.mlMin, volUnit);
    const bandMax = toDashboardVol(guideline.mlMax, volUnit);
    const bandLabel = `Goal: ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)} (${guideline.kcalMin}–${guideline.kcalMax} kcal)`;

    const digestedData = visibleDays.map((d) =>
      Number(toDashboardVol(d.totalDigestedPO, volUnit).toFixed(1))
    );
    const tubedData = visibleDays.map((d) =>
      Number(toDashboardVol(d.totalDigestedTubed, volUnit).toFixed(1))
    );
    const fortBonusData = visibleDays.map((d) =>
      Number(toDashboardVol(d.totalFortBonusMl, volUnit).toFixed(1))
    );
    const emesisData = visibleDays.map((d) =>
      Number(toDashboardVol(d.emesis, volUnit).toFixed(1))
    );

    const maxStack = visibleDays.reduce((m, _d, i) => {
      const total = digestedData[i] + tubedData[i] + fortBonusData[i] + emesisData[i];
      return Math.max(m, total);
    }, bandMax);

    const yMaxVol =
      volUnit === 'oz'
        ? Math.ceil((maxStack * 1.12) / 5) * 5
        : Math.ceil((maxStack * 1.12) / 100) * 100;
    const yMaxKcal = yMaxVol * (volUnit === 'oz' ? 30 : 1) * (20 / 29.5735);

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
      ...(hasFortBonus
        ? [
            {
              label: 'Fortification Bonus',
              data: fortBonusData,
              backgroundColor: isDark ? '#E3AF54' : '#9A6814',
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
            labels: { color: palette.muted, boxWidth: 12, font: { size: 12 } },
          },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) => {
                const suffix =
                  ctx.dataset.label === 'Fortification Bonus'
                    ? `${volUnitLabel} eq`
                    : volUnitLabel;
                return `${ctx.dataset.label ?? ''}: ${ctx.parsed.y ?? 0} ${suffix}`;
              },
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
                if (day.totalFortBonusMl > 0.1) {
                  lines.push(
                    `Kept: ${formatVol(day.totalDigested, volUnit)} fluid (+${formatVol(day.totalFortBonusMl, volUnit)} eq)`
                  );
                }
                if (day.totalDigestedKcal !== null) {
                  lines.push(`Total kcal: ${Math.round(day.totalDigestedKcal)} kcal${fortTag}`);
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
            ticks: { color: palette.muted, font: { size: 12 } },
          },
          y: {
            stacked: true,
            min: 0,
            max: yMaxVol,
            grid: { color: palette.grid },
            ticks: { color: palette.muted, font: { size: 12 } },
            title: { display: true, text: volUnitLabel, color: palette.muted, font: { size: 12 } },
          },
          yKcal: {
            position: 'right',
            min: 0,
            max: yMaxKcal,
            grid: { drawOnChartArea: false },
            ticks: {
              color: palette.muted,
              font: { size: 12 },
              stepSize: 100,
              includeBounds: false,
              callback: (v) => `${Math.round(Number(v))}`,
            },
            title: { display: true, text: 'kcal', color: palette.muted, font: { size: 12 } },
          },
        },
      },
    };
  }, [visibleDays, labels, hasTubed, hasFortBonus, volUnit, volUnitLabel, guideline, palette, isDark]);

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
            label: `Emesis (${volUnitLabel})`,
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
            labels: { color: palette.muted, boxWidth: 12, font: { size: 12 } },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: palette.muted, font: { size: 12 } },
          },
          y: {
            beginAtZero: true,
            grid: { color: palette.grid },
            ticks: { color: palette.muted, font: { size: 12 } },
            title: { display: true, text: volUnitLabel, color: palette.muted, font: { size: 12 } },
          },
          y1: {
            position: 'right',
            min: 0,
            max: 106,
            grid: { drawOnChartArea: false },
            ticks: {
              stepSize: 20,
              color: palette.muted,
              font: { size: 12 },
              callback: (v) => (Number(v) <= 100 ? `${v}%` : ''),
            },
          },
        },
      },
    };
  }, [visibleDays, labels, volUnit, volUnitLabel, palette]);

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
        {aboveCharts}

        <article className="card card-full card-highlight">
          <div className="card-header">
            <div>
              <h2>Daily Intake vs. Goal</h2>
              <p className="card-sub">
                Digested fluid + fortification bonus vs. daily goal (left: {volUnitLabel}, right: kcal)
              </p>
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

        {betweenCharts}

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
