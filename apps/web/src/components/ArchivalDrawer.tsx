import { useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { ComputedFeed, DailySummary, IntakeGuideline } from '@po/shared';
import {
  computeBreakdownGroups,
  computeDailyWeightsAndRegression,
  computeEmesisBySlot,
  computeFortificationGroups,
  computeTrialDials,
  DEFAULT_EXTRA_EMESIS,
  loadExtraEmesis,
  sanitizeExtraEmesis,
  saveExtraEmesis,
  type ExtraEmesisConfig,
  type TrialDial,
} from '../lib/archivalMath';
import { addDaysToDateOnly, getChartPalette } from '../lib/dashboardMath';
import { formatShortDate, formatVol, formatVolNum, formatVolRange, toDashboardVol, type VolUnit } from '../lib/format';
import { ChartCanvas, type EmesisEpisodeLabelsOptions, type FortBarLabelsOptions, type GoalLinesOptions, type TargetBandOptions } from './ChartCanvas';

interface ArchivalDrawerProps {
  allFeeds: ComputedFeed[];
  daily: DailySummary[];
  range: '7' | '14' | 'all';
  volUnit: VolUnit;
  isDark: boolean;
  guideline: IntakeGuideline;
  dob: string;
  timeZone: string;
}

const ZONE_COLOR: Record<TrialDial['status'], string> = {
  win: 'var(--status-good)',
  mixed: 'var(--status-warn)',
  danger: 'var(--status-danger)',
  waiting: 'var(--border-strong)',
};

const STATUS_LABELS: Record<TrialDial['status'], string> = {
  win: 'Clear Win',
  mixed: 'Mixed',
  danger: 'Re-evaluate',
  waiting: 'Waiting',
};

function fmtDays(d: number): string {
  return `${d >= 10 ? d.toFixed(0) : d.toFixed(1)}d`;
}

function DialSvg({ dial }: { dial: TrialDial }) {
  const cx = 100;
  const cy = 104;
  const r = 72;
  const sw = 15;
  const gap = 0.008;

  const pt = (t: number, rad = r): [number, number] => {
    const ang = Math.PI * (1 - t);
    return [cx + rad * Math.cos(ang), cy - rad * Math.sin(ang)];
  };

  const arcPath = (t0: number, t1: number) => {
    const [x0, y0] = pt(t0);
    const [x1, y1] = pt(t1);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };

  const p1 = (dial.t1 - dial.min) / (dial.max - dial.min);
  const p2 = (dial.t2 - dial.min) / (dial.max - dial.min);
  const dimOpacity = dial.status === 'waiting' ? 0.32 : 0.92;
  const [sx, sy] = pt(0);
  const [ex, ey] = pt(1);
  const [l1x, l1y] = pt(p1, r + 15);
  const [l2x, l2y] = pt(p2, r + 15);

  let needlePoints = '';
  if (dial.value !== null) {
    const tVal = Math.max(0, Math.min(1, (dial.value - dial.min) / (dial.max - dial.min)));
    const ang = Math.PI * (1 - tVal);
    const tipX = cx + (r - 11) * Math.cos(ang);
    const tipY = cy - (r - 11) * Math.sin(ang);
    const tailX = cx - 9 * Math.cos(ang);
    const tailY = cy + 9 * Math.sin(ang);
    const perpX = Math.sin(ang) * 3.2;
    const perpY = Math.cos(ang) * 3.2;
    needlePoints = `${tipX.toFixed(2)},${tipY.toFixed(2)} ${(tailX + perpX).toFixed(2)},${(tailY + perpY).toFixed(2)} ${(tailX - perpX).toFixed(2)},${(tailY - perpY).toFixed(2)}`;
  }

  return (
    <svg className="dial-svg" viewBox="0 0 200 122" role="img" aria-label={`${dial.title}: ${dial.displayValue}`}>
      <g opacity={dimOpacity}>
        <circle cx={sx.toFixed(2)} cy={sy.toFixed(2)} r={sw / 2} fill={ZONE_COLOR[dial.zones[0]]} />
        <circle cx={ex.toFixed(2)} cy={ey.toFixed(2)} r={sw / 2} fill={ZONE_COLOR[dial.zones[2]]} />
        <path d={arcPath(0, p1 - gap)} fill="none" stroke={ZONE_COLOR[dial.zones[0]]} strokeWidth={sw} strokeLinecap="butt" />
        <path d={arcPath(p1 + gap, p2 - gap)} fill="none" stroke={ZONE_COLOR[dial.zones[1]]} strokeWidth={sw} strokeLinecap="butt" />
        <path d={arcPath(p2 + gap, 1)} fill="none" stroke={ZONE_COLOR[dial.zones[2]]} strokeWidth={sw} strokeLinecap="butt" />
      </g>
      <text x={l1x.toFixed(1)} y={l1y.toFixed(1)} textAnchor="middle" dominantBaseline="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="600">
        {dial.t1Label}
      </text>
      <text x={l2x.toFixed(1)} y={l2y.toFixed(1)} textAnchor="middle" dominantBaseline="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="600">
        {dial.t2Label}
      </text>
      {dial.value !== null ? (
        <>
          <polygon points={needlePoints} fill="var(--text-primary)" opacity="0.92" />
          <circle cx={cx} cy={cy} r={7.5} fill={ZONE_COLOR[dial.status]} stroke="var(--bg-subtle)" strokeWidth={2.5} />
        </>
      ) : (
        <circle cx={cx} cy={cy} r={6} fill="var(--border-strong)" stroke="var(--bg-subtle)" strokeWidth={2} />
      )}
    </svg>
  );
}

export function ArchivalDrawer({
  allFeeds,
  daily,
  range,
  volUnit,
  isDark,
  guideline,
  dob,
  timeZone,
}: ArchivalDrawerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [trialScope, setTrialScope] = useState<'trial' | 'unfort'>('trial');
  const [fortUnit, setFortUnit] = useState<'kcal' | 'pct'>('kcal');
  const [extraEmesis, setExtraEmesis] = useState<ExtraEmesisConfig>(() => loadExtraEmesis());

  const updateExtra = (next: ExtraEmesisConfig) => {
    const clean = {
      unfort: sanitizeExtraEmesis(next.unfort, 0),
      fort: sanitizeExtraEmesis(next.fort, 0),
    };
    setExtraEmesis(clean);
    saveExtraEmesis(clean);
  };

  const palette = getChartPalette(isDark);
  const pillBgColor = isDark ? 'rgba(24, 27, 31, 0.92)' : 'rgba(255, 255, 255, 0.92)';
  const rangeLabel = range === 'all' ? 'All days' : `Last ${range} days`;

  const visibleDays = useMemo(() => (range === 'all' ? daily : daily.slice(-Number(range))), [daily, range]);

  const dialsResult = useMemo(
    () => (isOpen ? computeTrialDials(allFeeds, daily, trialScope, timeZone, volUnit) : null),
    [isOpen, allFeeds, daily, trialScope, timeZone, volUnit]
  );

  const fortGroups = useMemo(
    () => (isOpen ? computeFortificationGroups(allFeeds, daily, extraEmesis) : []),
    [isOpen, allFeeds, daily, extraEmesis]
  );

  const fortConfig = useMemo<ChartConfiguration | null>(() => {
    if (!isOpen || !fortGroups.length) return null;
    const kcalGroups = fortGroups.filter((g) => g.normDailyDigestedKcal !== null);
    const useKcal = fortUnit === 'kcal' && kcalGroups.length > 0;
    const plotted = useKcal ? kcalGroups : fortGroups;
    const refDailyMl = fortGroups[0].refDailyMl;

    const offeredVals = useKcal
      ? plotted.map((g) => Math.round(g.normDailyOfferedKcal ?? 0))
      : plotted.map(() => 100);
    const digVals = useKcal
      ? plotted.map((g) => Math.round(g.normDailyDigestedKcal ?? 0))
      : plotted.map((g) => Number((g.pctDigested * 100).toFixed(1)));
    const discVals = useKcal
      ? plotted.map((g, i) => Math.min(Math.max(0, offeredVals[i] - digVals[i]), Math.round(g.normDailyDiscardedKcal ?? 0)))
      : plotted.map((g, i) => Number(Math.min(Math.max(0, 100 - digVals[i]), Number((g.pctDiscarded * 100).toFixed(1))).toFixed(1)));
    const betweenEmVals = useKcal
      ? plotted.map((g, i) => {
          const rem = Math.max(0, offeredVals[i] - digVals[i] - discVals[i]);
          if (g.extraEmesisStackMl <= 0) return 0;
          if (g.loggedDailyEmesisStackMl <= 0) return rem;
          return Math.min(rem, Math.round(g.extraEmesisStackKcal ?? 0));
        })
      : plotted.map((g, i) => {
          const rem = Number(Math.max(0, 100 - digVals[i] - discVals[i]).toFixed(1));
          if (g.extraEmesisStackMl <= 0) return 0;
          if (g.loggedDailyEmesisStackMl <= 0) return rem;
          return Number(Math.min(rem, Number((g.pctExtraEmesisStack * 100).toFixed(1))).toFixed(1));
        });
    const inFeedEmVals = plotted.map((_, i) =>
      Math.max(0, Number((offeredVals[i] - digVals[i] - discVals[i] - betweenEmVals[i]).toFixed(1)))
    );

    const targetBand: TargetBandOptions = useKcal
      ? {
          enabled: true,
          min: guideline.kcalMin,
          max: guideline.kcalMax,
          label: `Goal: ${guideline.kcalMin}–${guideline.kcalMax} kcal/d (${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)})`,
          fillColor: palette.bandFill,
          strokeColor: palette.bandStroke,
          textColor: palette.bandText,
          pillBgColor,
        }
      : refDailyMl > 0
        ? {
            enabled: true,
            min: Number(((guideline.mlMin / refDailyMl) * 100).toFixed(1)),
            max: Number(((guideline.mlMax / refDailyMl) * 100).toFixed(1)),
            label: `Goal: ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}/d`,
            fillColor: palette.bandFill,
            strokeColor: palette.bandStroke,
            textColor: palette.bandText,
            pillBgColor,
          }
        : {
            enabled: false,
            min: 0,
            max: 0,
            label: '',
            fillColor: '',
            strokeColor: '',
            textColor: '',
          };

    const fortLabels: FortBarLabelsOptions = {
      enabled: true,
      onPrimaryColor: isDark ? '#111315' : '#ffffff',
      mutedColor: palette.muted,
      items: plotted.map((g, i) =>
        useKcal
          ? {
              digLabel: `${digVals[i]} kcal/d`,
              subLabel: `${(g.pctDigested * 100).toFixed(1)}% kept`,
              topLabel: `${offeredVals[i]} kcal offered`,
            }
          : {
              digLabel: `${digVals[i].toFixed(1)}%`,
              subLabel: `${formatVol(g.normDailyDigestedMl, volUnit)}/d`,
              topLabel: `${(g.pctEmesisRaw * 100).toFixed(1)}% emesis`,
            }
      ),
    };

    const yMax = useKcal
      ? Math.ceil((Math.max(...offeredVals, guideline.kcalMax, 400) * 1.18) / 50) * 50
      : Math.max(112, Math.ceil((Math.min(targetBand.max || 100, 140) * 1.1) / 10) * 10);

    return {
      type: 'bar',
      data: {
        labels: plotted.map((g) => [g.label, `${g.count} feeds (~${fmtDays(g.dayEquivalents)})`]),
        datasets: [
          {
            label: 'Digested',
            data: digVals,
            stack: 'fort',
            backgroundColor: palette.digested,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Emesis (In-Feed)',
            data: inFeedEmVals,
            stack: 'fort',
            backgroundColor: palette.emesis,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Emesis (Between-Feed)',
            data: betweenEmVals,
            stack: 'fort',
            backgroundColor: isDark ? '#e2ad4d' : '#b97714',
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
          {
            label: 'Discarded',
            data: discVals,
            stack: 'fort',
            backgroundColor: isDark ? '#4a525c' : '#cbd1d8',
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 84,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { top: 8 } },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            position: 'top',
            align: 'start',
            labels: { color: palette.muted, boxWidth: 10, font: { size: 11 } },
          },
          targetRangeBand: targetBand,
          fortBarLabels: fortLabels,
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
            max: yMax,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
              callback: (v) => (useKcal ? `${v} kcal` : Number(v) <= 100 ? `${v}%` : ''),
            },
          },
        },
      },
    };
  }, [isOpen, fortGroups, fortUnit, guideline, volUnit, palette, pillBgColor, isDark]);

  const poRangesConfig = useMemo<ChartConfiguration | null>(() => {
    if (!isOpen || !visibleDays.length) return null;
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
  }, [isOpen, visibleDays, daily, palette, pillBgColor, isDark]);

  const slotStats = useMemo(
    () => (isOpen ? computeEmesisBySlot(visibleDays, timeZone, volUnit) : []),
    [isOpen, visibleDays, timeZone, volUnit]
  );

  const emesisSlotConfig = useMemo<ChartConfiguration | null>(() => {
    if (!isOpen || !slotStats.length) return null;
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
        layout: { padding: { top: 8 } },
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
  }, [isOpen, slotStats, volUnit, palette]);

  const breakdown = useMemo(
    () => (isOpen ? computeBreakdownGroups(visibleDays) : { items: [], unrecordedCount: 0, totalFeeds: 0 }),
    [isOpen, visibleDays]
  );

  const unfortGroup = fortGroups.find((g) => g.isUnfortified);
  const fortifiedGroup = fortGroups
    .filter((g) => g.isRecorded && !g.isUnfortified && g.kcalPerOz !== null)
    .sort((a, b) => b.count - a.count)[0];

  return (
    <details
      className="archive-drawer"
      open={isOpen}
      onToggle={(e) => setIsOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="archive-summary">
        <div className="archive-summary-left">
          <span className="archive-chevron" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 6 15 12 9 18" />
            </svg>
          </span>
          <div>
            <span className="archive-title">Archival &amp; Care Team Analysis</span>
            <span className="archive-sub">
              Trial dials, fortification impact, %PO weaning history, emesis by time &amp; nipple comparison
            </span>
          </div>
        </div>
        <span className="archive-pill">5 tools</span>
      </summary>

      {isOpen && (
        <div className="archive-body">
          {/* 1. Trial Decision Dials */}
          <section className="card dials-card" aria-label="Trial Decision Dials">
            <div className="card-header">
              <div>
                <h2>Trial Decision Dials</h2>
                <p className="card-sub">
                  {dialsResult
                    ? `${dialsResult.label} (${dialsResult.feeds.length} feed${dialsResult.feeds.length === 1 ? '' : 's'} • ~${fmtDays(dialsResult.dayEquivalents)})`
                    : 'Tube-free & unfortified trial'}
                </p>
              </div>
              <div className="mini-segmented" role="group" aria-label="Decision dials scope">
                <button
                  type="button"
                  className={trialScope === 'trial' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                  aria-pressed={trialScope === 'trial'}
                  onClick={() => setTrialScope('trial')}
                >
                  Current Trial
                </button>
                <button
                  type="button"
                  className={trialScope === 'unfort' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                  aria-pressed={trialScope === 'unfort'}
                  onClick={() => setTrialScope('unfort')}
                >
                  All Unfort.
                </button>
              </div>
            </div>

            <div className="dials-grid">
              {dialsResult?.dials.map((d) => (
                <div key={d.id} className={`dial-tile zone-${d.status}`}>
                  <div className="dial-title">{d.title}</div>
                  <DialSvg dial={d} />
                  <div className="dial-val-row">
                    <span className="dial-value">{d.displayValue}</span>
                    <span className={`dial-pill ${d.status}`}>{STATUS_LABELS[d.status]}</span>
                  </div>
                  <div className="dial-detail">{d.detail}</div>
                  <div className="dial-goal">{d.goal}</div>
                </div>
              ))}
            </div>

            <div className="clinical-callout">
              <strong>Between-feed emesis estimate:</strong>{' '}
              <strong>~{formatVol(extraEmesis.fort, volUnit)}/day</strong> fortified vs.{' '}
              <strong>~{formatVol(extraEmesis.unfort, volUnit)}/day</strong> unfortified (adjustable in Fortification Impact below).
            </div>
          </section>

          <section className="charts-grid" aria-label="Archival charts">
            {/* 2. Fortification Impact */}
            <article className="card card-full">
              <div className="card-header">
                <div>
                  <h2>Fortification Impact: Emesis vs. Digested Intake</h2>
                  <p className="card-sub">
                    {fortGroups.length
                      ? `Normalized to ${formatVol(fortGroups[0].refDailyMl, volUnit)}/day (weighted by each feed's share of its day)`
                      : 'No feeds yet'}
                  </p>
                </div>
                <div className="mini-segmented" role="group" aria-label="Fortification chart unit">
                  <button
                    type="button"
                    className={fortUnit === 'kcal' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                    aria-pressed={fortUnit === 'kcal'}
                    onClick={() => setFortUnit('kcal')}
                  >
                    kcal/day
                  </button>
                  <button
                    type="button"
                    className={fortUnit === 'pct' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                    aria-pressed={fortUnit === 'pct'}
                    onClick={() => setFortUnit('pct')}
                  >
                    % Offered
                  </button>
                </div>
              </div>

              <div className="chart-wrap">
                {fortConfig ? (
                  <ChartCanvas
                    config={fortConfig}
                    ariaLabel="Fortification comparison chart"
                    minWidth={Math.max(fortGroups.length * 115, 0)}
                  />
                ) : (
                  <div className="web-empty-state">No fortification data yet.</div>
                )}
              </div>

              <div className="fort-goal-bar">
                <div className="fort-goal-info">
                  <div className="fort-goal-title-row">
                    <span className="fort-goal-swatch" aria-hidden="true" />
                    <span className="fort-goal-title">Daily Goal Range</span>
                    <span className="fort-goal-badge">{guideline.ageLabel} ({guideline.ageBand})</span>
                  </div>
                  <div className="fort-goal-range">
                    {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}/day • {guideline.kcalMin}–{guideline.kcalMax} kcal/day
                  </div>
                  <div className="fort-goal-meta">
                    DOB {dob} • {guideline.weightKg.toFixed(2)} kg • AAP {guideline.kcalPerKgMin}–{guideline.kcalPerKgMax} kcal/kg/d
                  </div>
                </div>
              </div>

              <div className="fort-adjust" aria-label="Between-feed emesis adjustment">
                <div className="fort-adjust-head">
                  <div>
                    <div className="fort-adjust-title">Between-Feed Emesis Estimate</div>
                    <div className="fort-adjust-sub">Avg unlogged emesis outside feed windows (mL/day)</div>
                  </div>
                  <div className="fort-adjust-actions">
                    <button type="button" className="fort-adjust-btn" onClick={() => updateExtra({ unfort: 0, fort: 0 })}>
                      Logged only
                    </button>
                    <button type="button" className="fort-adjust-btn" onClick={() => updateExtra(DEFAULT_EXTRA_EMESIS)}>
                      Reset
                    </button>
                  </div>
                </div>
                <div className="fort-adjust-grid">
                  <div className="fort-slider-field">
                    <div className="fort-slider-top">
                      <label className="fort-slider-label" htmlFor="arch-extra-unfort">Unfortified (20 kcal)</label>
                      <div className="fort-num-wrap">
                        <input
                          id="arch-extra-unfort"
                          type="number"
                          className="fort-num"
                          min={0}
                          max={300}
                          value={extraEmesis.unfort}
                          onChange={(e) => updateExtra({ ...extraEmesis, unfort: Number(e.target.value) })}
                        />
                        <span className="fort-num-unit">mL/d</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      className="fort-range"
                      min={0}
                      max={120}
                      value={Math.min(120, extraEmesis.unfort)}
                      onChange={(e) => updateExtra({ ...extraEmesis, unfort: Number(e.target.value) })}
                    />
                  </div>
                  <div className="fort-slider-field">
                    <div className="fort-slider-top">
                      <label className="fort-slider-label" htmlFor="arch-extra-fort">Fortified (24 kcal)</label>
                      <div className="fort-num-wrap">
                        <input
                          id="arch-extra-fort"
                          type="number"
                          className="fort-num"
                          min={0}
                          max={300}
                          value={extraEmesis.fort}
                          onChange={(e) => updateExtra({ ...extraEmesis, fort: Number(e.target.value) })}
                        />
                        <span className="fort-num-unit">mL/d</span>
                      </div>
                    </div>
                    <input
                      type="range"
                      className="fort-range"
                      min={0}
                      max={120}
                      value={Math.min(120, extraEmesis.fort)}
                      onChange={(e) => updateExtra({ ...extraEmesis, fort: Number(e.target.value) })}
                    />
                  </div>
                </div>
              </div>

              <div className="fort-summary">
                {fortGroups.map((g) => (
                  <div
                    key={g.key}
                    className={`fort-card${g.isUnfortified ? ' is-unfort' : !g.isRecorded ? ' is-unrecorded' : ''}`}
                  >
                    <div className="fort-card-head">
                      <span className="fort-title">{g.label}</span>
                      <span className="fort-n">{g.count} feeds (~{fmtDays(g.dayEquivalents)})</span>
                    </div>
                    <div className="fort-stats">
                      <div className="fort-stat">
                        <span className="fort-stat-label">Kept / Digested</span>
                        <span className="fort-stat-val">{(g.pctDigested * 100).toFixed(1)}%</span>
                        <span className="fort-stat-sub">
                          {formatVolNum(g.normDailyDigestedMl, volUnit)} / {formatVol(g.refDailyMl, volUnit)}
                        </span>
                      </div>
                      <div className="fort-stat">
                        <span className="fort-stat-label">Emesis Loss</span>
                        <span className={`fort-stat-val ${g.pctEmesisRaw * 100 <= 5 ? 'good' : g.pctEmesisRaw * 100 >= 8 ? 'warn' : ''}`}>
                          {(g.pctEmesisRaw * 100).toFixed(1)}%
                        </span>
                        <span className="fort-stat-sub">
                          {formatVol(g.normDailyEmesisMl, volUnit)}/d ({g.episodes}/{g.count})
                        </span>
                      </div>
                      {g.normDailyDigestedKcal !== null ? (
                        <div className="fort-stat">
                          <span className="fort-stat-label">Net kcal / day</span>
                          <span className="fort-stat-val kcal">{Math.round(g.normDailyDigestedKcal)}</span>
                          <span className="fort-stat-sub">of {Math.round(g.normDailyOfferedKcal ?? 0)} offered</span>
                        </div>
                      ) : (
                        <div className="fort-stat">
                          <span className="fort-stat-label">Avg %PO</span>
                          <span className="fort-stat-val">{g.avgPctPO !== null ? `${(g.avgPctPO * 100).toFixed(1)}%` : '—'}</span>
                          <span className="fort-stat-sub">{g.pctHeldDown !== null ? `${(g.pctHeldDown * 100).toFixed(1)}% held` : '—'}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {unfortGroup && fortifiedGroup && unfortGroup.normDailyDigestedKcal !== null && fortifiedGroup.normDailyDigestedKcal !== null && (
                  <div className="fort-verdict">
                    <strong>Unfortified vs. {fortifiedGroup.shortLabel}:</strong>{' '}
                    {Math.round(unfortGroup.normDailyDigestedKcal)} vs. {Math.round(fortifiedGroup.normDailyDigestedKcal)} kcal/day net and{' '}
                    {(unfortGroup.pctEmesisRaw * 100).toFixed(1)}% vs. {(fortifiedGroup.pctEmesisRaw * 100).toFixed(1)}% emesis.
                  </div>
                )}
              </div>
            </article>

            {/* 3. %PO Ranges by Day */}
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

            {/* 4. Emesis by Feed Window */}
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

            {/* 5. Bottle & Nipple Comparison */}
            <article className="card breakdown-card">
              <div className="card-header">
                <div>
                  <h2>Bottle &amp; Nipple Comparison</h2>
                  <p className="card-sub">Avg %PO vs. emesis by bottle &amp; nipple flow</p>
                </div>
                <span className="range-tag">{rangeLabel}</span>
              </div>
              <div className="breakdown-list">
                {breakdown.items.length === 0 ? (
                  <div className="breakdown-empty">No bottle/nipple types recorded in this range.</div>
                ) : (
                  breakdown.items.map((item) => (
                    <div key={item.label} className="breakdown-row">
                      <div className="breakdown-top">
                        <div>
                          <span className="breakdown-label">{item.label}</span>
                          <span className="breakdown-count"> {item.count} feed{item.count === 1 ? '' : 's'}</span>
                        </div>
                        <span className="breakdown-po">{(item.avgPctPO * 100).toFixed(1)}% PO</span>
                      </div>
                      <div className="breakdown-bar-track">
                        <div className="breakdown-bar-fill" style={{ width: `${Math.max(0, Math.min(100, item.avgPctPO * 100)).toFixed(1)}%` }} />
                      </div>
                      <div className="breakdown-metrics">
                        <span>
                          Avg {formatVol(item.avgPOml, volUnit)} PO • {item.pctHeldDown !== null ? `${(item.pctHeldDown * 100).toFixed(1)}%` : '—'} held
                        </span>
                        <span className={`breakdown-emesis${item.avgEmesis <= 6 ? ' low' : ''}`}>
                          Emesis: {formatVol(item.avgEmesis, volUnit)}/feed ({item.episodes}/{item.count})
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {breakdown.totalFeeds > 0 && (
                <p className="breakdown-footnote">
                  {breakdown.unrecordedCount > 0
                    ? `${breakdown.unrecordedCount} of ${breakdown.totalFeeds} feeds in this range did not have nipple recorded.`
                    : `Based on ${breakdown.totalFeeds} feeds in selected range.`}
                </p>
              )}
            </article>
          </section>
        </div>
      )}
    </details>
  );
}
