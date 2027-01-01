import { useMemo } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { DailySummary } from '@po/shared';
import { ChartCanvas, type EmesisEpisodeLabelsOptions } from '../../components/ChartCanvas';
import { computeEmesisBySlot } from '../../lib/archivalMath';
import type { ChartPalette } from '../../lib/dashboardMath';
import { formatVol, toDashboardVol, type VolUnit } from '../../lib/format';

interface EmesisBySlotCardProps {
  visibleDays: DailySummary[];
  timeZone: string;
  volUnit: VolUnit;
  rangeLabel: string;
  palette: ChartPalette;
}

export function EmesisBySlotCard({
  visibleDays,
  timeZone,
  volUnit,
  rangeLabel,
  palette,
}: EmesisBySlotCardProps) {
  const slotStats = useMemo(
    () => computeEmesisBySlot(visibleDays, timeZone, volUnit),
    [visibleDays, timeZone, volUnit]
  );

  const emesisSlotConfig = useMemo<ChartConfiguration | null>(() => {
    if (!slotStats.length) return null;
    const epLabels: EmesisEpisodeLabelsOptions = {
      enabled: true,
      labels: slotStats.map((s) => s.labelText),
      textColor: palette.muted,
    };
    const vals = slotStats.map((s) => Number(toDashboardVol(s.totalMl, volUnit).toFixed(1)));
    const maxVal = Math.max(...vals, volUnit === 'oz' ? 1 : 25);
    const yMax = volUnit === 'oz' ? Math.max(2, Math.ceil(maxVal * 1.28)) : Math.ceil((maxVal * 1.28) / 10) * 10;

    return {
      type: 'bar',
      data: {
        labels: slotStats.map((s) => s.shortLabel),
        datasets: [
          {
            label: `Total Emesis (${volUnit === 'ml' ? 'mL' : 'oz'})`,
            data: vals,
            backgroundColor: palette.emesis,
            borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
            borderSkipped: false,
            maxBarThickness: 38,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 18, left: 6, right: 6 } },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          emesisEpisodeLabels: epLabels,
          tooltip: {
            callbacks: {
              title: (items: Array<{ dataIndex: number }>) =>
                items.length ? slotStats[items[0].dataIndex].slot : '',
              afterLabel: (ctx: { dataIndex: number }) => {
                const st = slotStats[ctx.dataIndex];
                const lines = [
                  `Avg/feed: ${formatVol(st.avgMl, volUnit)}`,
                  `Episodes: ${st.episodeCount} of ${st.feedCount} feeds`,
                ];
                if (st.episodeDetails.length) lines.push(`Days: ${st.episodeDetails.slice(-4).join(' • ')}`);
                return lines;
              },
            },
          },
        } as Record<string, unknown>,
        scales: {
          x: { grid: { display: false }, ticks: { color: palette.muted, font: { size: 10.5 } } },
          y: {
            beginAtZero: true,
            max: yMax,
            grid: { color: palette.grid },
            ticks: { color: palette.muted, font: { size: 11 } },
          },
        },
      },
    };
  }, [slotStats, volUnit, palette]);

  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h2>Emesis by Feed Window</h2>
          <p className="card-sub">Total volume &amp; episode rate by time of day</p>
        </div>
        <span className="range-tag">{rangeLabel}</span>
      </div>
      <div className="chart-wrap">
        {emesisSlotConfig ? (
          <ChartCanvas
            config={emesisSlotConfig}
            ariaLabel="Emesis by Feed Window chart"
            minWidth={Math.max(slotStats.length * 56, 0)}
          />
        ) : (
          <div className="web-empty-state">No slot data in this range.</div>
        )}
      </div>
    </article>
  );
}
