import { useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { ComputedFeed, DailySummary, IntakeGuideline } from '@po/shared';
import {
  ChartCanvas,
  type FortBarLabelsOptions,
  type TargetBandOptions,
} from '../../components/ChartCanvas';
import {
  computeFortificationGroups,
  DEFAULT_EXTRA_EMESIS,
  type ExtraEmesisConfig,
} from '../../lib/archivalMath';
import type { ChartPalette } from '../../lib/dashboardMath';
import { formatVol, formatVolNum, formatVolRange, type VolUnit } from '../../lib/format';

interface FortificationCardProps {
  allFeeds: ComputedFeed[];
  daily: DailySummary[];
  extraEmesis: ExtraEmesisConfig;
  onUpdateExtraEmesis: (next: ExtraEmesisConfig) => void;
  guideline: IntakeGuideline;
  dob: string;
  volUnit: VolUnit;
  isDark: boolean;
  palette: ChartPalette;
  pillBgColor: string;
}

function fmtDays(d: number): string {
  return `${d >= 10 ? d.toFixed(0) : d.toFixed(1)}d`;
}

export function FortificationCard({
  allFeeds,
  daily,
  extraEmesis,
  onUpdateExtraEmesis,
  guideline,
  dob,
  volUnit,
  isDark,
  palette,
  pillBgColor,
}: FortificationCardProps) {
  const [fortUnit, setFortUnit] = useState<'kcal' | 'pct'>('kcal');

  const fortGroups = useMemo(
    () => computeFortificationGroups(allFeeds, daily, extraEmesis),
    [allFeeds, daily, extraEmesis]
  );

  const fortConfig = useMemo<ChartConfiguration | null>(() => {
    if (!fortGroups.length) return null;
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
      ? plotted.map((g, i) =>
          Math.min(Math.max(0, offeredVals[i] - digVals[i]), Math.round(g.normDailyDiscardedKcal ?? 0))
        )
      : plotted.map((g, i) =>
          Number(
            Math.min(Math.max(0, 100 - digVals[i]), Number((g.pctDiscarded * 100).toFixed(1))).toFixed(1)
          )
        );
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
      ? Math.ceil((Math.max(...offeredVals, guideline.kcalMax, 400) * 1.26) / 50) * 50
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
            maxBarThickness: 112,
          },
          {
            label: 'Emesis (In-Feed)',
            data: inFeedEmVals,
            stack: 'fort',
            backgroundColor: palette.emesis,
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 112,
          },
          {
            label: 'Emesis (Between-Feed)',
            data: betweenEmVals,
            stack: 'fort',
            backgroundColor: isDark ? '#e2ad4d' : '#b97714',
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 112,
          },
          {
            label: 'Discarded',
            data: discVals,
            stack: 'fort',
            backgroundColor: isDark ? '#4a525c' : '#cbd1d8',
            barPercentage: 0.72,
            categoryPercentage: 0.56,
            maxBarThickness: 112,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: { padding: { top: 24, left: 6, right: 6 } },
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
  }, [fortGroups, fortUnit, guideline, volUnit, palette, pillBgColor, isDark]);

  const unfortGroup = fortGroups.find((g) => g.isUnfortified);
  const fortifiedGroup = fortGroups
    .filter((g) => g.isRecorded && !g.isUnfortified && g.kcalPerOz !== null)
    .sort((a, b) => b.count - a.count)[0];

  return (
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
            minWidth={Math.max(fortGroups.length * 145, 0)}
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
            DOB {dob} • {guideline.weightKg.toFixed(2)} kg • {guideline.sourceLabel} @ 20 cal/oz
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
            <button type="button" className="fort-adjust-btn" onClick={() => onUpdateExtraEmesis({ unfort: 0, fort: 0 })}>
              Logged only
            </button>
            <button type="button" className="fort-adjust-btn" onClick={() => onUpdateExtraEmesis(DEFAULT_EXTRA_EMESIS)}>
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
                  onChange={(e) => onUpdateExtraEmesis({ ...extraEmesis, unfort: Number(e.target.value) })}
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
              onChange={(e) => onUpdateExtraEmesis({ ...extraEmesis, unfort: Number(e.target.value) })}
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
                  onChange={(e) => onUpdateExtraEmesis({ ...extraEmesis, fort: Number(e.target.value) })}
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
              onChange={(e) => onUpdateExtraEmesis({ ...extraEmesis, fort: Number(e.target.value) })}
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
  );
}
