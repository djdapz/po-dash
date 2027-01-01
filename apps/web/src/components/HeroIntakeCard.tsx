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
          <h2 className="kpi-label kpi-hero-label">Today&apos;s Intake</h2>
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
            pace.eqMlToMax > 0 ? (
              <>
                <span className="kpi-need-kicker">Room to Daily Max</span>
                <span className="kpi-need-val">
                  +{formatVol(Math.ceil(pace.pourMlToMax), volUnit)}
                  {pace.meanFortKcal > 20.05 ? ` @ ${pace.meanFortLabel}` : ''}
                </span>
                <span className="kpi-need-sub">
                  ✓ Min {formatVolNum(guideline.mlMin, volUnit)} {volUnitLabel} ({guideline.kcalMin} kcal) met
                </span>
              </>
            ) : (
              <>
                <span className="kpi-need-kicker">Daily Max Reached</span>
                <span className="kpi-need-val">
                  ✓ {formatVolNum(guideline.mlMax, volUnit)}+ {volUnitLabel}
                </span>
                <span className="kpi-need-sub">
                  ✓ Min {formatVolNum(guideline.mlMin, volUnit)} {volUnitLabel} ({guideline.kcalMin} kcal) met
                </span>
              </>
            )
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
          <span className="kpi-hero-goal-label">Goal</span>
          <strong className="kpi-hero-goal-range">
            {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}
          </strong>
          <span className="kpi-hero-goal-kcal">
            ({guideline.kcalMin}–{guideline.kcalMax} kcal)
            {pace.densityLabel ? ` · ${pace.densityLabel}` : ''}
          </span>
        </div>
        {pace.meanFortKcal > 20.05 && (
          <div className="kpi-hero-goal-sub">
            ~{formatVol(Math.round(guideline.mlMin * (20 / pace.meanFortKcal)), volUnit)} actual @ {pace.meanFortLabel} reaches min
          </div>
        )}
      </div>
    </article>
  );
}
