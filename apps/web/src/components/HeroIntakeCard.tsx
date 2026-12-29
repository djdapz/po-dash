import '../styles/hero-charts.css';
import '../styles/hero-intake.css';
import { type ChildProfile, type DailySummary } from '@po/shared';
import { computeTodayPace } from '../lib/dashboardMath';
import {
  formatVol,
  formatVolNum,
  formatVolRange,
  formatVolUnitLabel,
  type VolUnit,
} from '../lib/format';
import { HeroProgressTrack } from './HeroProgressTrack';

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
  const actualMet = pace.neededEqMl <= 0.5;
  const volUnitLabel = formatVolUnitLabel(volUnit);
  const badgeClass = `kpi-badge ${pace.statusClass}`;

  return (
    <article className="kpi-card kpi-hero card-highlight">
      <div className="kpi-header kpi-hero-header">
        <div className="kpi-hero-title-group">
          <h2 className="kpi-label kpi-hero-label">Today&apos;s Intake (7 AM Cycle)</h2>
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
              {pace.fortBonusMl > 0.1 && (
                <span className="kpi-hero-adjusted">
                  <span className="kpi-hero-adjusted-swatch" aria-hidden="true" />
                  <strong className="kpi-hero-adjusted-val">{formatVol(pace.effectiveMl, volUnit)}</strong>{' '}
                  <span className="kpi-hero-adjusted-label">adj (20 cal eq)</span>
                </span>
              )}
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

      <HeroProgressTrack pace={pace} volUnit={volUnit} actualMet={actualMet} />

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
