import { useMemo } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { DailySummary } from '@po/shared';
import { ChartCanvas, type GoalLinesOptions } from '../../components/ChartCanvas';
import { computeDailyWeightsAndRegression } from '../../lib/archivalMath';
import { addDaysToDateOnly, type ChartPalette } from '../../lib/dashboardMath';
import { formatShortDate } from '../../lib/format';

interface PoRangesCardProps {
  visibleDays: DailySummary[];
  daily: DailySummary[];
  isDark: boolean;
  palette: ChartPalette;
  pillBgColor: string;
}

export function PoRangesCard({
  visibleDays,
  daily,
  isDark,
  palette,
  pillBgColor,
}: PoRangesCardProps) {
  const poRangesConfig = useMemo<ChartConfiguration | null>(() => {
    if (!visibleDays.length) return null;
    const reg = computeDailyWeightsAndRegression(daily);
    const lastDay = visibleDays[visibleDays.length - 1];
    const forecastCount = reg.slope > 0 ? 4 : 0;

    const plotItems: Array<{ day: DailySummary | null; dateOnly: string }> = visibleDays.map((d) => ({
      day: d,
      dateOnly: d.cycleDate,
    }));
    for (let i = 1; i <= forecastCount; i++) {
      plotItems.push({ day: null, dateOnly: addDaysToDateOnly(lastDay.cycleDate, i) });
    }

    const toSerial = (dStr: string) => {
      const [y, m, d] = dStr.split('-').map(Number);
      return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
    };

    const goalLine: GoalLinesOptions = {
      enabled: true,
      value: 80,
      label: '80% goal',
      strokeColor: palette.bandText,
      pillBgColor,
    };

    return {
      type: 'line',
      data: {
        labels: plotItems.map((p) => formatShortDate(p.dateOnly)),
        datasets: [
          {
            label: 'Best %',
            data: plotItems.map((p) => (p.day ? Number((p.day.bestPct * 100).toFixed(1)) : null)),
            borderColor: palette.bandText,
            backgroundColor: palette.bandText,
            borderWidth: 1.75,
            pointRadius: 2.5,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Worst %',
            data: plotItems.map((p) => (p.day ? Number((p.day.worstPct * 100).toFixed(1)) : null)),
            borderColor: isDark ? '#e2786d' : '#c2463a',
            backgroundColor: isDark ? 'rgba(109, 178, 209, 0.12)' : 'rgba(30, 92, 120, 0.08)',
            borderWidth: 1.75,
            pointRadius: 2.5,
            tension: 0.25,
            fill: '-1',
          },
          {
            label: 'Avg %',
            data: plotItems.map((p) => (p.day ? Number((p.day.avgPct * 100).toFixed(1)) : null)),
            borderColor: palette.digested,
            backgroundColor: palette.digested,
            borderWidth: 2,
            pointRadius: 3,
            tension: 0.25,
            fill: false,
          },
          {
            label: 'Trend',
            data: plotItems.map((p) =>
              reg.slope === 0
                ? null
                : Number(Math.max(0, Math.min(100, (reg.slope * toSerial(p.dateOnly) + reg.intercept) * 100)).toFixed(1))
            ),
            borderColor: palette.heldLine,
            backgroundColor: palette.heldLine,
            borderWidth: 1.75,
            borderDash: [5, 5],
            pointRadius: 0,
            tension: 0,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { left: 12, right: 12, top: 8 } },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          goalLines: goalLine,
          legend: {
            position: 'top',
            align: 'start',
            labels: { color: palette.muted, boxWidth: 10, font: { size: 11 } },
          },
        } as Record<string, unknown>,
        scales: {
          x: { grid: { display: false }, ticks: { color: palette.muted, font: { size: 11 } } },
          y: {
            min: 0,
            max: 100,
            grid: { color: palette.grid },
            ticks: { color: palette.muted, stepSize: 20, font: { size: 11 }, callback: (v) => `${v}%` },
          },
        },
      },
    };
  }, [visibleDays, daily, palette, pillBgColor, isDark]);

  return (
    <article className="card card-full">
      <div className="card-header">
        <div>
          <h2>%PO Ranges by Day</h2>
          <p className="card-sub">Best, average, and worst feed %PO with weighted trend</p>
        </div>
      </div>
      <div className="chart-wrap chart-wrap-tall">
        {poRangesConfig ? (
          <ChartCanvas
            config={poRangesConfig}
            ariaLabel="%PO Ranges by Day chart"
            minWidth={Math.max((visibleDays.length + 4) * 48, 0)}
            scrollToEnd
          />
        ) : (
          <div className="web-empty-state">No %PO data yet.</div>
        )}
      </div>
    </article>
  );
}
