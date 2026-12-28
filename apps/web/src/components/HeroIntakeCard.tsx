import '../styles/hero-charts.css';
import { type ChildProfile, type DailySummary } from '@po/shared';
import { computeTodayPace } from '../lib/dashboardMath';
import {
  formatVol,
  formatVolNum,
  formatVolRange,
  formatVolUnitLabel,
  type VolUnit,
} from '../lib/format';

interface HeroIntakeCardProps {
  child: ChildProfile;
  latestWeightGrams: number;
  daily: DailySummary[];
  volUnit: VolUnit;
}

export function HeroIntakeCard({
  child,
  latestWeightGrams,
  daily,
  volUnit,
}: HeroIntakeCardProps) {
  const pace = computeTodayPace(daily, child, latestWeightGrams);
  const { guideline } = pace;

  // Constant breast-milk volume goal bar (base fluid + fortification bonus in 20-cal equivalents)
  const scaleMax = Math.max(
    guideline.mlMax * 1.15,
    pace.effectiveMl * 1.08,
    pace.yesterdaySameTimeEffectiveMl !== null ? pace.yesterdaySameTimeEffectiveMl * 1.08 : 0,
    700
  );
  const winLeft = Math.max(0, Math.min(100, (guideline.mlMin / scaleMax) * 100));
  const winWidth = Math.max(
    2,
    Math.min(100 - winLeft, ((guideline.mlMax - guideline.mlMin) / scaleMax) * 100)
  );
  const fluidPct = Math.max(0, Math.min(100, (pace.digestedMl / scaleMax) * 100));
  const bonusPct =
    pace.fortBonusMl > 0.1
      ? Math.max(0, Math.min(100 - fluidPct, (pace.fortBonusMl / scaleMax) * 100))
      : 0;
  const yestVolPct =
    pace.yesterdaySameTimeMl !== null && pace.yesterdaySameTimeMl > 0
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeMl / scaleMax) * 100))
      : null;
  const yestCalPct =
    pace.yesterdayHasDistinctCal && pace.yesterdaySameTimeEffectiveMl !== null
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeEffectiveMl / scaleMax) * 100))
      : null;

  const actualMet = pace.neededEqMl <= 0.5;
  const volUnitLabel = formatVolUnitLabel(volUnit);
  const bonusKcal = Math.round(pace.fortBonusMl * (20 / 29.5735));
  const hasYesterday = pace.yesterdayHasDistinctCal || pace.yesterdaySameTimeMl !== null;

  const badgeClass = `kpi-badge ${pace.statusClass}`;

  return (
    <article className="kpi-card kpi-hero card-highlight">
      <div className="kpi-header kpi-hero-header">
        <div className="kpi-hero-title-group">
          <span className="kpi-label kpi-hero-label">Today&apos;s Intake (7 AM Cycle)</span>
        </div>
        <div className="kpi-hero-markers">
          <span className={badgeClass}>{pace.statusLabel}</span>
        </div>
      </div>

      <div className="kpi-hero-body">
        <div className="kpi-hero-main">
          <div className="kpi-hero-numbers">
            <div className="kpi-hero-stat">
              <span className="kpi-hero-stat-label">Fluid Digested</span>
              <span className="kpi-value kpi-hero-value">{formatVol(pace.digestedMl, volUnit)}</span>
            </div>
            <div className="kpi-hero-divider" aria-hidden="true" />
            <div className="kpi-hero-stat">
              <span className="kpi-hero-stat-label">Calories</span>
              <span className="kpi-value kpi-hero-value-sec">
                {pace.hasKcal ? `${Math.round(pace.digestedKcal)} kcal` : '—'}
              </span>
            </div>
          </div>
          <div className="kpi-meta">
            {pace.activeFeeds.length} feed{pace.activeFeeds.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className={actualMet ? 'kpi-hero-need is-met' : 'kpi-hero-need is-need'}>
          {actualMet ? (
            <>
              <span className="kpi-need-kicker">Daily Min Reached</span>
              <span className="kpi-need-val">
                ✓ {formatVolNum(guideline.mlMin, volUnit)}+ {volUnitLabel} ({guideline.kcalMin}+ kcal)
              </span>
              {pace.eqMlToMax > 0 && (
                <span className="kpi-need-sub">
                  +{formatVol(Math.ceil(pace.pourMlToMax), volUnit)}
                  {pace.meanFortKcal > 20.05 ? ` @ ${pace.meanFortLabel}` : ''} to max
                </span>
              )}
            </>
          ) : (
            <>
              <span className="kpi-need-kicker">Left to Daily Min</span>
              <span className="kpi-need-val">
                {pace.meanFortKcal > 20.05
                  ? `~${formatVol(Math.ceil(pace.neededPourMl), volUnit)} @ ${pace.meanFortLabel}`
                  : formatVol(Math.ceil(pace.neededPourMl), volUnit)}
                <span className="kpi-need-ml"> ({Math.ceil(pace.neededKcal)} kcal)</span>
              </span>
            </>
          )}
        </div>
      </div>

      <div className="kpi-cal-track-wrap">
        <div className="kpi-cal-track" aria-label="Daily intake progress">
          <div
            className="kpi-cal-window"
            style={{ left: `${winLeft.toFixed(1)}%`, width: `${winWidth.toFixed(1)}%` }}
          />
          <div
            className={actualMet ? 'kpi-cal-actual is-met' : 'kpi-cal-actual'}
            style={{
              width: `${fluidPct.toFixed(1)}%`,
              borderRadius: bonusPct > 0.2 ? 'var(--radius-pill) 0 0 var(--radius-pill)' : undefined,
            }}
            title={`Fluid digested: ${formatVol(pace.digestedMl, volUnit)}`}
          />
          {bonusPct > 0.1 && (
            <div
              className="kpi-cal-bonus"
              style={{ left: `${fluidPct.toFixed(1)}%`, width: `${bonusPct.toFixed(1)}%` }}
              title={`Fortification bonus: +${formatVol(pace.fortBonusMl, volUnit)} eq (+${bonusKcal} kcal)`}
            />
          )}
          {yestVolPct !== null && (
            <div
              className="kpi-cal-marker is-yesterday"
              style={{ left: `${yestVolPct.toFixed(1)}%` }}
              title={`${pace.yesterdayHasDistinctCal ? 'Yesterday fluid' : 'Yesterday'}: ${formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}`}
            />
          )}
          {yestCalPct !== null && (
            <div
              className="kpi-cal-marker is-yesterday-cal"
              style={{ left: `${yestCalPct.toFixed(1)}%` }}
              title={`Yesterday calories: ${Math.round(pace.yesterdaySameTimeKcal ?? 0)} kcal (${formatVol(pace.yesterdaySameTimeEffectiveMl ?? 0, volUnit)} eq)`}
            />
          )}
        </div>

        <div className="kpi-cal-ticks" aria-hidden="true">
          <span className="kpi-cal-tick is-goal" style={{ left: `${winLeft.toFixed(1)}%` }}>
            {formatVolNum(guideline.mlMin, volUnit)}
          </span>
          <span className="kpi-cal-tick is-goal" style={{ left: `${(winLeft + winWidth).toFixed(1)}%` }}>
            {formatVolNum(guideline.mlMax, volUnit)}
          </span>
        </div>

        <div className="kpi-cal-legend">
          <div className="kpi-cal-legend-primary">
            <span className="kpi-cal-leg-item">
              <span className={actualMet ? 'kpi-cal-swatch is-actual is-met' : 'kpi-cal-swatch is-actual'} />
              Fluid: <strong>{formatVol(pace.digestedMl, volUnit)}</strong>
            </span>
            {pace.fortBonusMl > 0.1 && (
              <span className="kpi-cal-leg-item">
                <span className="kpi-cal-swatch is-bonus" />
                Fort. bonus: <strong>+{formatVol(pace.fortBonusMl, volUnit)} eq</strong>
              </span>
            )}
          </div>
          {hasYesterday && (
            <div className="kpi-cal-legend-paces is-stacked">
              {pace.yesterdayHasDistinctCal ? (
                <>
                  <span className="kpi-cal-leg-item">
                    <span className="kpi-cal-swatch is-yesterday" />
                    Yest. vol: <strong>{formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}</strong>
                  </span>
                  <span className="kpi-cal-leg-item">
                    <span className="kpi-cal-swatch is-yesterday-cal" />
                    Yest. cal: <strong>{Math.round(pace.yesterdaySameTimeKcal ?? 0)} kcal</strong> ({formatVol(pace.yesterdaySameTimeEffectiveMl ?? 0, volUnit)} eq)
                  </span>
                </>
              ) : (
                <span className="kpi-cal-leg-item">
                  <span className="kpi-cal-swatch is-yesterday" />
                  Yesterday: <strong>{formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}</strong>
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="kpi-hero-goal-box">
        <div className="kpi-hero-goal-main">
          <span className="kpi-hero-goal-label">Daily Goal</span>
          <strong className="kpi-hero-goal-range">
            {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}
          </strong>
          <span className="kpi-hero-goal-kcal">
            ({guideline.kcalMin}–{guideline.kcalMax} kcal)
          </span>
        </div>
        <div className="kpi-hero-goal-sub">
          {guideline.ageBand === '6+ mo' ? '6+ mo with solids' : '2–2.5 oz/lb, max 24–30 oz'} @ 20 cal/oz
          {pace.densityLabel ? ` • Today: ${pace.densityLabel}` : ''}
        </div>
      </div>
    </article>
  );
}
