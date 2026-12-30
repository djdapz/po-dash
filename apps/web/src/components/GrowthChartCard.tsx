import { useMemo, useRef, useState } from 'react';
import '../styles/hero-charts.css';
import type { ChartConfiguration, LegendItem, TooltipItem } from 'chart.js';
import {
  WHO_CURVE_PERCENTILES,
  computeCycleDate,
  computeIntakeGuideline,
  computeWeightTrendStats,
  formatPercentileOrdinal,
  gramsToLbsDecimal,
  gramsToLbsOz,
  lbsOzToGrams,
  whoGirlsWeightGramsAtPercentile,
  type ChildProfile,
  type GrowthPoint,
  type IntakeGuideline,
  type WeightLog,
} from '@po/shared';
import { getNow } from '../lib/clock';
import { getChartPalette } from '../lib/dashboardMath';
import {
  formatShortDate,
  formatVolRange,
  safeLocalStorageGet,
  safeLocalStorageSet,
  toLocalDateInputValue,
  type VolUnit,
} from '../lib/format';
import { useCreateWeight, useDeleteWeight, useUpdateWeight } from '../features/profile/queries';
import { ChartCanvas, type WhoCurveLabelsOptions } from './ChartCanvas';

interface GrowthChartCardProps {
  child: ChildProfile;
  weights: WeightLog[];
  volUnit: VolUnit;
  isDark: boolean;
  guideline: IntakeGuideline;
}

type WeightDisplayUnit = 'g' | 'lb';
type ZoomMode = 'zoom' | '6m' | '12m';
type WeightSource = 'home_scale' | 'clinic' | 'nicu';

const WEIGHT_UNIT_KEY = 'po-weight-unit';

const SOURCE_OPTIONS: Array<{ value: WeightSource; label: string }> = [
  { value: 'home_scale', label: 'Home Scale' },
  { value: 'clinic', label: 'Doctor / Clinic' },
  { value: 'nicu', label: 'NICU' },
];

function formatSourceLabel(source: string | null): string {
  if (!source) return '';
  if (source === 'home_scale') return 'Home';
  if (source === 'clinic') return 'Clinic';
  if (source === 'nicu') return 'NICU';
  return source.replace(/_/g, ' ');
}

function formatWeightPrimary(grams: number, unit: WeightDisplayUnit): string {
  if (unit === 'lb') {
    const { lbs, oz } = gramsToLbsOz(grams);
    return `${lbs} lb ${oz.toFixed(1)} oz`;
  }
  return `${grams.toLocaleString('en-US')} g`;
}

function formatWeightSecondary(grams: number, unit: WeightDisplayUnit): string {
  if (unit === 'lb') {
    return `${grams.toLocaleString('en-US')} g`;
  }
  const { lbs, oz } = gramsToLbsOz(grams);
  return `${lbs} lb ${oz.toFixed(1)} oz`;
}

export function GrowthChartCard({
  child,
  weights,
  volUnit,
  isDark,
  guideline,
}: GrowthChartCardProps) {
  const [weightUnit, setWeightUnit] = useState<WeightDisplayUnit>(() =>
    safeLocalStorageGet(WEIGHT_UNIT_KEY) === 'lb' ? 'lb' : 'g'
  );
  const [zoomMode, setZoomMode] = useState<ZoomMode>('zoom');
  const [loggerOpen, setLoggerOpen] = useState(false);
  const [editingWeightId, setEditingWeightId] = useState<string | null>(null);
  const [editingOrigDateKey, setEditingOrigDateKey] = useState<string | null>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const loggerRef = useRef<HTMLFormElement | null>(null);

  // Logger form state
  const [inputUnit, setInputUnit] = useState<WeightDisplayUnit>(weightUnit);
  const [gramsStr, setGramsStr] = useState('');
  const [lbsStr, setLbsStr] = useState('');
  const [ozStr, setOzStr] = useState('');
  const [dateStr, setDateStr] = useState(() => toLocalDateInputValue(getNow()));
  const [source, setSource] = useState<WeightSource>('home_scale');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const createWeightMut = useCreateWeight();
  const updateWeightMut = useUpdateWeight();
  const deleteWeightMut = useDeleteWeight();
  const isSaving = createWeightMut.isPending || updateWeightMut.isPending;

  const palette = getChartPalette(isDark);
  const trend = useMemo(
    () => computeWeightTrendStats(weights, child.dob, child.timezone),
    [weights, child.dob, child.timezone]
  );

  const latest = trend.latest;
  const currentCycleDate = computeCycleDate(getNow(), child.timezone, child.dayStartHour);

  const handleChangeDisplayUnit = (next: WeightDisplayUnit) => {
    setWeightUnit(next);
    safeLocalStorageSet(WEIGHT_UNIT_KEY, next);
  };

  const openLogger = () => {
    if (loggerOpen && !editingWeightId) {
      setLoggerOpen(false);
      return;
    }
    const baseGrams = latest?.weightGrams ?? 4624;
    const { lbs, oz } = gramsToLbsOz(baseGrams);
    setEditingWeightId(null);
    setEditingOrigDateKey(null);
    setInputUnit(weightUnit);
    setGramsStr(String(baseGrams));
    setLbsStr(String(lbs));
    setOzStr(oz.toFixed(1));
    setDateStr(toLocalDateInputValue(getNow()));
    setSource('home_scale');
    setNote('');
    setFormError(null);
    setLoggerOpen(true);
  };

  const openEditWeight = (pt: GrowthPoint) => {
    const { lbs, oz } = gramsToLbsOz(pt.weightGrams);
    const normalizedSource: WeightSource =
      pt.source === 'clinic' || pt.source === 'nicu' ? pt.source : 'home_scale';
    setEditingWeightId(pt.id);
    setEditingOrigDateKey(pt.dateKey);
    setInputUnit(weightUnit);
    setGramsStr(String(pt.weightGrams));
    setLbsStr(String(lbs));
    setOzStr(oz.toFixed(1));
    setDateStr(pt.dateKey);
    setSource(normalizedSource);
    setNote(pt.note ?? '');
    setFormError(null);
    setLoggerOpen(true);
    window.requestAnimationFrame(() => {
      loggerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleSwitchInputUnit = (next: WeightDisplayUnit) => {
    if (next === inputUnit) return;
    if (next === 'lb') {
      const g = Number(gramsStr);
      if (Number.isFinite(g) && g > 0) {
        const { lbs, oz } = gramsToLbsOz(g);
        setLbsStr(String(lbs));
        setOzStr(oz.toFixed(1));
      }
    } else {
      const lbs = Number(lbsStr);
      const oz = Number(ozStr);
      if (Number.isFinite(lbs) && Number.isFinite(oz) && (lbs > 0 || oz > 0)) {
        setGramsStr(String(lbsOzToGrams(lbs, oz)));
      }
    }
    setInputUnit(next);
    setFormError(null);
  };

  const previewGrams = useMemo(() => {
    if (inputUnit === 'g') {
      const g = Number(gramsStr);
      return Number.isFinite(g) ? Math.round(g) : null;
    }
    const lbs = Number(lbsStr);
    const oz = Number(ozStr || '0');
    if (!Number.isFinite(lbs) || !Number.isFinite(oz)) return null;
    return lbsOzToGrams(lbs, oz);
  }, [inputUnit, gramsStr, lbsStr, ozStr]);

  const previewGuideline = useMemo(() => {
    if (previewGrams === null || previewGrams < 500 || previewGrams > 30000) return null;
    return computeIntakeGuideline(previewGrams, child.dob, currentCycleDate);
  }, [previewGrams, child.dob, currentCycleDate]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (previewGrams === null || previewGrams < 500 || previewGrams > 30000) {
      setFormError('Enter a valid weight between 500 g and 30,000 g (1.1 – 66 lb).');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      setFormError('Pick a valid weigh-in date.');
      return;
    }

    const todayKey = toLocalDateInputValue(getNow());
    const measuredAt =
      dateStr === todayKey
        ? getNow().toISOString()
        : new Date(`${dateStr}T12:00:00`).toISOString();

    try {
      if (editingWeightId) {
        const patch = {
          weightGrams: previewGrams,
          source,
          note: note.trim() || null,
          ...(dateStr !== editingOrigDateKey ? { measuredAt } : {}),
        };
        await updateWeightMut.mutateAsync({ id: editingWeightId, patch });
        setEditingWeightId(null);
        setEditingOrigDateKey(null);
      } else {
        await createWeightMut.mutateAsync({
          weightGrams: previewGrams,
          measuredAt,
          source,
          note: note.trim() || null,
        });
      }
      setNote('');
      setLoggerOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save weigh-in.');
    }
  };

  const growthConfig = useMemo<ChartConfiguration>(() => {
    const toPlotY = (grams: number) =>
      weightUnit === 'lb'
        ? Number(gramsToLbsDecimal(grams).toFixed(2))
        : Math.round(grams);

    const ages = trend.points.map((p) => p.ageMonths);
    const minAge = ages.length ? Math.min(...ages) : 0;
    const maxAge = ages.length ? Math.max(...ages) : 3;

    let xMin = 0;
    let xMax = 6;
    if (zoomMode === 'zoom') {
      xMin = Math.max(0, Math.floor((minAge - 0.5) * 2) / 2);
      xMax = Math.min(24, Math.ceil(Math.max(maxAge + 0.75, xMin + 1.5) * 2) / 2);
    } else if (zoomMode === '6m') {
      xMin = 0;
      xMax = Math.min(24, Math.max(6, Math.ceil(maxAge + 0.5)));
    } else {
      xMin = 0;
      xMax = Math.min(24, Math.max(12, Math.ceil(maxAge + 0.5)));
    }

    const sampleAges: number[] = [];
    const step = 0.25;
    for (let a = xMin; a < xMax - 0.001; a += step) {
      sampleAges.push(Number(a.toFixed(3)));
    }
    sampleAges.push(xMax);

    const childPoints = trend.points.map((p) => ({
      x: Number(p.ageMonths.toFixed(3)),
      y: toPlotY(p.weightGrams),
    }));

    const curveColor = (pct: number) => {
      if (pct === 50) return isDark ? 'rgba(226, 232, 240, 0.85)' : 'rgba(51, 65, 85, 0.78)';
      if (pct === 25 || pct === 75) {
        return isDark ? 'rgba(203, 213, 225, 0.65)' : 'rgba(71, 85, 105, 0.58)';
      }
      return isDark ? 'rgba(186, 198, 214, 0.52)' : 'rgba(100, 116, 139, 0.48)';
    };

    const whoDatasets = WHO_CURVE_PERCENTILES.map((pct) => {
      const fill: number | false = pct === 75 ? 2 : pct === 95 ? 1 : false;
      const backgroundColor =
        pct === 75
          ? isDark
            ? 'rgba(148, 163, 184, 0.12)'
            : 'rgba(100, 116, 139, 0.09)'
          : pct === 95
            ? isDark
              ? 'rgba(148, 163, 184, 0.06)'
              : 'rgba(100, 116, 139, 0.045)'
            : 'transparent';

      return {
        label: `WHO ${pct}th`,
        whoLabel: `${pct}th`,
        data: sampleAges.map((a) => ({
          x: a,
          y: toPlotY(whoGirlsWeightGramsAtPercentile(a, pct)),
        })),
        borderColor: curveColor(pct),
        backgroundColor,
        borderWidth: pct === 50 ? 2 : pct === 25 || pct === 75 ? 1.5 : 1.4,
        borderDash: pct === 50 ? [7, 4] : pct === 25 || pct === 75 ? [4, 3] : [2, 3],
        pointRadius: 0,
        pointHoverRadius: 0,
        pointHitRadius: 0,
        tension: 0.3,
        fill,
        order: 2,
      };
    });

    const childDataset = {
      label: `${child.name}'s Weight`,
      data: childPoints,
      borderColor: palette.digested,
      backgroundColor: palette.digested,
      borderWidth: 3,
      pointRadius: 5,
      pointHoverRadius: 7,
      pointBackgroundColor: palette.digested,
      pointBorderColor: isDark ? '#181b1f' : '#ffffff',
      pointBorderWidth: 2,
      tension: 0.15,
      fill: false,
      order: 1,
    };

    const yValues = [
      ...childPoints.map((p) => p.y),
      toPlotY(whoGirlsWeightGramsAtPercentile(xMin, 5)),
      toPlotY(whoGirlsWeightGramsAtPercentile(xMax, 95)),
    ];
    const rawMin = Math.min(...yValues);
    const rawMax = Math.max(...yValues);
    const yMin =
      weightUnit === 'lb'
        ? Math.max(0, Math.floor((rawMin - 0.5) * 2) / 2)
        : Math.max(0, Math.floor((rawMin - 250) / 500) * 500);
    const yMax =
      weightUnit === 'lb'
        ? Math.ceil((rawMax + 0.5) * 2) / 2
        : Math.ceil((rawMax + 250) / 500) * 500;

    const whoPluginOpts: WhoCurveLabelsOptions = {
      enabled: true,
      textColor: isDark ? '#cbd5e1' : '#334155',
      highlightColor: palette.text,
    };

    return {
      type: 'line',
      data: {
        datasets: [childDataset, ...whoDatasets] as ChartConfiguration['data']['datasets'],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: {
          padding: { right: 42, top: 6 },
        },
        interaction: {
          mode: 'nearest',
          intersect: false,
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: palette.muted,
              boxWidth: 14,
              font: { size: 11 },
              filter: (item: LegendItem) => !item.text.startsWith('WHO '),
            },
          },
          tooltip: {
            filter: (item: TooltipItem<'line'>) => item.datasetIndex === 0,
            callbacks: {
              title: (items: TooltipItem<'line'>[]) => {
                const pt = trend.points[items[0]?.dataIndex ?? -1];
                if (!pt) return '';
                return `${formatShortDate(pt.dateKey)} (${pt.ageMonths.toFixed(2)} mo)`;
              },
              label: (item: TooltipItem<'line'>) => {
                const pt = trend.points[item.dataIndex];
                if (!pt) return '';
                const { lbs, oz } = gramsToLbsOz(pt.weightGrams);
                return `${pt.weightGrams.toLocaleString('en-US')} g (${lbs} lb ${oz.toFixed(1)} oz · ${(pt.weightGrams / 1000).toFixed(2)} kg)`;
              },
              afterLabel: (item: TooltipItem<'line'>) => {
                const pt = trend.points[item.dataIndex];
                if (!pt) return [];
                const lines = [
                  `WHO Girls: ${formatPercentileOrdinal(pt.percentile)} %ile (Z = ${pt.zScore >= 0 ? '+' : ''}${pt.zScore.toFixed(2)})`,
                ];
                if (pt.deltaGrams !== null) {
                  const sign = pt.deltaGrams >= 0 ? '+' : '';
                  const rate =
                    pt.gainGPerDay !== null
                      ? ` (${pt.gainGPerDay >= 0 ? '+' : ''}${Math.round(pt.gainGPerDay)} g/day)`
                      : '';
                  lines.push(`Change: ${sign}${pt.deltaGrams} g${rate}`);
                }
                if (pt.source) {
                  lines.push(`Source: ${formatSourceLabel(pt.source)}`);
                }
                if (pt.note) {
                  lines.push(`Note: ${pt.note}`);
                }
                return lines;
              },
            },
          },
          whoCurveLabels: whoPluginOpts,
        } as Record<string, unknown>,
        scales: {
          x: {
            type: 'linear',
            min: xMin,
            max: xMax,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
              callback: (v) => `${Number(v)}m`,
            },
            title: {
              display: true,
              text: 'Age (months)',
              color: palette.muted,
              font: { size: 11 },
            },
          },
          y: {
            min: yMin,
            max: yMax,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { size: 11 },
              callback: (v) =>
                weightUnit === 'lb'
                  ? `${Number(v).toFixed(1)} lb`
                  : `${Math.round(Number(v)).toLocaleString('en-US')}`,
            },
            title: {
              display: true,
              text: weightUnit === 'lb' ? 'lb' : 'grams',
              color: palette.muted,
              font: { size: 11 },
            },
          },
        },
      },
    };
  }, [trend.points, weightUnit, zoomMode, child.name, palette, isDark]);

  const historyPoints = useMemo(() => [...trend.points].reverse(), [trend.points]);
  const visibleHistory = showAllHistory ? historyPoints : historyPoints.slice(0, 5);

  return (
    <article
      id="growth-chart-card"
      className="card card-full growth-card"
      aria-label="Weight and growth tracking"
    >
      <div className="card-header growth-header">
        <div>
          <h2>Weight &amp; Growth</h2>
          <p className="card-sub">
            WHO Girls Weight-for-Age (chronological from DOB {child.dob})
          </p>
        </div>
        <div className="growth-header-controls">
          <div className="mini-segmented" role="group" aria-label="Weight display unit">
            <button
              type="button"
              className={weightUnit === 'g' ? 'mini-seg-btn active' : 'mini-seg-btn'}
              aria-pressed={weightUnit === 'g'}
              onClick={() => handleChangeDisplayUnit('g')}
            >
              g
            </button>
            <button
              type="button"
              className={weightUnit === 'lb' ? 'mini-seg-btn active' : 'mini-seg-btn'}
              aria-pressed={weightUnit === 'lb'}
              onClick={() => handleChangeDisplayUnit('lb')}
            >
              lb
            </button>
          </div>
          <button
            type="button"
            className="btn-primary growth-log-btn"
            aria-expanded={loggerOpen}
            onClick={openLogger}
          >
            {loggerOpen ? 'Close' : '+ Log Weight'}
          </button>
        </div>
      </div>

      {loggerOpen && (
        <form
          ref={loggerRef}
          className="growth-logger"
          aria-label={editingWeightId ? 'Edit weigh-in' : 'Log daily weight'}
          onSubmit={(e) => void handleSave(e)}
        >
          <div className="growth-logger-top">
            <span className="growth-logger-title">
              {editingWeightId ? 'Edit Weigh-in' : 'Record Weigh-in'}
            </span>
            <div className="mini-segmented" role="group" aria-label="Weight input unit">
              <button
                type="button"
                className={inputUnit === 'g' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                aria-pressed={inputUnit === 'g'}
                onClick={() => handleSwitchInputUnit('g')}
              >
                g
              </button>
              <button
                type="button"
                className={inputUnit === 'lb' ? 'mini-seg-btn active' : 'mini-seg-btn'}
                aria-pressed={inputUnit === 'lb'}
                onClick={() => handleSwitchInputUnit('lb')}
              >
                lb &amp; oz
              </button>
            </div>
          </div>

          {formError && (
            <div className="web-error-text" role="alert">
              {formError}
            </div>
          )}

          <div className="growth-logger-grid">
            {inputUnit === 'g' ? (
              <div className="modal-field">
                <label htmlFor="growth-input-grams">Weight (g)</label>
                <div className="growth-grams-row">
                  <button
                    type="button"
                    className="feed-action-btn"
                    aria-label="Subtract 10 grams"
                    onClick={() =>
                      setGramsStr((v) =>
                        String(Math.max(500, (Number(v) || latest?.weightGrams || 4624) - 10))
                      )
                    }
                  >
                    −10
                  </button>
                  <input
                    id="growth-input-grams"
                    type="number"
                    className="modal-input"
                    inputMode="numeric"
                    min={500}
                    max={30000}
                    step={1}
                    aria-label="Log weight in grams"
                    value={gramsStr}
                    onChange={(e) => setGramsStr(e.target.value)}
                  />
                  <button
                    type="button"
                    className="feed-action-btn"
                    aria-label="Add 10 grams"
                    onClick={() =>
                      setGramsStr((v) =>
                        String(Math.min(30000, (Number(v) || latest?.weightGrams || 4624) + 10))
                      )
                    }
                  >
                    +10
                  </button>
                </div>
              </div>
            ) : (
              <div className="modal-grid-2">
                <div className="modal-field">
                  <label htmlFor="growth-input-lbs">Pounds (lb)</label>
                  <input
                    id="growth-input-lbs"
                    type="number"
                    className="modal-input"
                    inputMode="numeric"
                    min={1}
                    max={66}
                    step={1}
                    aria-label="Weight pounds"
                    value={lbsStr}
                    onChange={(e) => setLbsStr(e.target.value)}
                  />
                </div>
                <div className="modal-field">
                  <label htmlFor="growth-input-oz">Ounces (oz)</label>
                  <input
                    id="growth-input-oz"
                    type="number"
                    className="modal-input"
                    inputMode="decimal"
                    min={0}
                    max={15.9}
                    step="0.1"
                    aria-label="Weight ounces"
                    value={ozStr}
                    onChange={(e) => setOzStr(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="modal-field">
              <label htmlFor="growth-input-date">Date</label>
              <input
                id="growth-input-date"
                type="date"
                className="modal-input"
                aria-label="Weigh-in date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
              />
            </div>
          </div>

          <div className="growth-source-row">
            <div className="log-chips" role="group" aria-label="Weight source">
              {SOURCE_OPTIONS.map((opt) => {
                const active = source === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={active ? 'log-chip active' : 'log-chip'}
                    aria-pressed={active}
                    onClick={() => setSource(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              className="modal-input growth-note-input"
              maxLength={500}
              placeholder="Optional note (e.g. morning weigh-in, 2-mo checkup)"
              aria-label="Weight note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {previewGuideline && previewGrams !== null && (
            <div className="growth-goal-preview" aria-live="polite">
              <span>
                <strong>{previewGrams.toLocaleString('en-US')} g</strong> (
                {gramsToLbsOz(previewGrams).lbs} lb {gramsToLbsOz(previewGrams).oz.toFixed(1)} oz)
                {' · '}Sets daily goal to{' '}
                <strong>
                  {formatVolRange(previewGuideline.mlMin, previewGuideline.mlMax, volUnit)}
                </strong>{' '}
                ({previewGuideline.kcalMin}–{previewGuideline.kcalMax} kcal)
              </span>
            </div>
          )}

          <div className="growth-logger-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setEditingWeightId(null);
                setEditingOrigDateKey(null);
                setLoggerOpen(false);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={isSaving}
            >
              {isSaving ? 'Saving…' : editingWeightId ? 'Save Changes' : 'Save Weigh-in'}
            </button>
          </div>
        </form>
      )}

      <div className="growth-stats-row">
        <div className="growth-stat">
          <span className="growth-stat-label">Latest Weight</span>
          <span className="growth-stat-val">
            {latest ? formatWeightPrimary(latest.weightGrams, weightUnit) : '—'}
          </span>
          <span className="growth-stat-sub">
            {latest
              ? `${formatWeightSecondary(latest.weightGrams, weightUnit)} · ${formatShortDate(latest.dateKey)}`
              : 'No weigh-ins yet'}
          </span>
        </div>

        <div className="growth-stat">
          <span className="growth-stat-label">WHO Percentile</span>
          <span className="growth-stat-val">
            {latest ? `${formatPercentileOrdinal(latest.percentile)} %ile` : '—'}
          </span>
          <span className="growth-stat-sub">
            {latest
              ? `Age ${latest.ageMonths.toFixed(1)} mo · Z = ${latest.zScore >= 0 ? '+' : ''}${latest.zScore.toFixed(2)}`
              : 'WHO Girls 0–24m'}
          </span>
        </div>

        <div className="growth-stat">
          <span className="growth-stat-label">Gain Velocity</span>
          <span className="growth-stat-val">
            {trend.recentGainGPerDay !== null
              ? `${trend.recentGainGPerDay >= 0 ? '+' : ''}${Math.round(trend.recentGainGPerDay)} g/day`
              : '—'}
          </span>
          <span className="growth-stat-sub">
            {trend.recentSpanDays !== null
              ? `over ${trend.recentSpanDays}d · Goal ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}`
              : `Log 2nd weigh-in · Goal ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}`}
          </span>
        </div>
      </div>

      <div className="growth-chart-toolbar">
        <span className="growth-chart-legend-note">
          Dashed curves: WHO Girls 5th / 25th / 50th / 75th / 95th
        </span>
        <div className="mini-segmented" role="group" aria-label="Growth chart age range">
          {([
            { value: 'zoom' as const, label: 'Zoom' },
            { value: '6m' as const, label: '0–6m' },
            { value: '12m' as const, label: '0–12m' },
          ]).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={zoomMode === opt.value ? 'mini-seg-btn active' : 'mini-seg-btn'}
              aria-pressed={zoomMode === opt.value}
              onClick={() => setZoomMode(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="chart-wrap chart-wrap-tall">
        <ChartCanvas
          config={growthConfig}
          ariaLabel="WHO Girls Weight-for-Age growth chart"
        />
      </div>

      {historyPoints.length > 0 && (
        <div className="growth-history" aria-label="Weigh-in history">
          <div className="growth-history-head">
            <span>Weigh-in History ({historyPoints.length})</span>
            {historyPoints.length > 5 && (
              <button
                type="button"
                className="log-scale-edit-btn"
                onClick={() => setShowAllHistory((v) => !v)}
              >
                {showAllHistory ? 'Show latest 5' : `Show all (${historyPoints.length})`}
              </button>
            )}
          </div>
          <div className="growth-history-list">
            {visibleHistory.map((pt) => (
              <div
                key={pt.id}
                className={
                  editingWeightId === pt.id
                    ? 'growth-history-item is-editing'
                    : 'growth-history-item'
                }
              >
                <div className="growth-history-top">
                  <div className="growth-history-main">
                    <span className="growth-history-date">{formatShortDate(pt.dateKey)}</span>
                    <strong className="growth-history-wt">
                      {formatWeightPrimary(pt.weightGrams, weightUnit)}
                    </strong>
                    <span className="growth-history-meta">
                      ({formatWeightSecondary(pt.weightGrams, weightUnit)})
                    </span>
                    <span className="growth-history-meta">
                      {formatPercentileOrdinal(pt.percentile)}
                      {pt.source ? ` · ${formatSourceLabel(pt.source)}` : ''}
                    </span>
                    {pt.deltaGrams !== null && (
                      <span
                        className={
                          pt.deltaGrams >= 0 ? 'growth-history-delta' : 'growth-history-delta is-neg'
                        }
                      >
                        {pt.deltaGrams >= 0 ? '+' : ''}
                        {pt.deltaGrams} g
                      </span>
                    )}
                  </div>
                  <div className="growth-history-right">
                    {confirmDeleteId === pt.id ? (
                      <>
                        <button
                          type="button"
                          className="feed-action-btn"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="feed-action-btn feed-action-confirm"
                          disabled={deleteWeightMut.isPending}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            deleteWeightMut.mutate(pt.id);
                          }}
                        >
                          Confirm delete
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="feed-action-btn"
                          aria-label={`Edit weigh-in on ${formatShortDate(pt.dateKey)}`}
                          onClick={() => openEditWeight(pt)}
                        >
                          Edit
                        </button>
                        {weights.length > 1 && (
                          <button
                            type="button"
                            className="feed-action-btn feed-action-danger"
                            aria-label={`Delete weigh-in on ${formatShortDate(pt.dateKey)}`}
                            disabled={deleteWeightMut.isPending}
                            onClick={() => setConfirmDeleteId(pt.id)}
                          >
                            Delete
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {pt.note && <div className="growth-history-note">{pt.note}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}
