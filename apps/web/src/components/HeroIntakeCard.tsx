import { useState } from 'react';
import { gramsToLbsOz, type ChildProfile, type DailySummary, type WeightLog } from '@po/shared';
import { computeTodayPace } from '../lib/dashboardMath';
import {
  formatClockTime,
  formatDurationMs,
  formatShortDate,
  formatVol,
  formatVolNum,
  formatVolRange,
  formatVolUnitLabel,
  type VolUnit,
} from '../lib/format';
import { useCreateWeight, useDeleteWeight, useUpdateSettings } from '../lib/queries';

interface HeroIntakeCardProps {
  child: ChildProfile;
  weights: WeightLog[];
  daily: DailySummary[];
  volUnit: VolUnit;
}

export function HeroIntakeCard({ child, weights, daily, volUnit }: HeroIntakeCardProps) {
  const [openDrawer, setOpenDrawer] = useState<'none' | 'weight' | 'plan'>('none');
  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const [draftGrams, setDraftGrams] = useState<string>(String(latestWeightGrams));

  const createWeightMut = useCreateWeight();
  const deleteWeightMut = useDeleteWeight();
  const updateSettingsMut = useUpdateSettings();

  const pace = computeTodayPace(daily, child, latestWeightGrams);
  const { guideline } = pace;
  const weightDisplay = gramsToLbsOz(latestWeightGrams);

  const toggleDrawer = (which: 'weight' | 'plan') => {
    if (which === 'weight' && openDrawer !== 'weight') {
      setDraftGrams(String(latestWeightGrams));
    }
    setOpenDrawer((cur) => (cur === which ? 'none' : which));
  };

  const handleSaveWeight = async () => {
    const parsed = Math.round(Number(draftGrams));
    if (!Number.isFinite(parsed) || parsed < 500 || parsed > 30000) return;
    await createWeightMut.mutateAsync({ weightGrams: parsed, source: 'home_scale' });
  };

  // Constant Cleveland Clinic volume goal bar (base fluid + fortification bonus in 20-cal equivalents)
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
  const expectedPct = Math.max(1.5, Math.min(98.5, (pace.paceTargetEqMl / scaleMax) * 100));
  const yestVolPct =
    pace.yesterdaySameTimeMl !== null && pace.yesterdaySameTimeMl > 0
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeMl / scaleMax) * 100))
      : null;
  const yestCalPct =
    pace.yesterdayHasDistinctCal && pace.yesterdaySameTimeEffectiveMl !== null
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeEffectiveMl / scaleMax) * 100))
      : null;

  const actualMet = pace.neededEqMl <= 0.5;
  const nowTimeLabel = formatClockTime(new Date(), child.timezone);
  const clockTickPct = Math.max(10, Math.min(88, expectedPct));
  const volUnitLabel = formatVolUnitLabel(volUnit);
  const bonusKcal = Math.round(pace.fortBonusMl * (20 / 29.5735));

  const badgeClass = `kpi-badge ${pace.statusClass}`;
  const timeLeftStr = formatDurationMs(pace.remainingMs);
  const isEveningOrOvernight = pace.elapsedMinutes >= 14 * 60 || pace.effectiveMl >= guideline.mlMin * (1 - child.overnightFeedsPlanned * 0.125);

  const planLabel =
    child.overnightFeedsPlanned === 0
      ? '0 night feeds'
      : child.overnightFeedsPlanned === 1
        ? '1 night feed'
        : '2 night feeds';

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

      <div className="hero-settings-row" aria-label="Goal settings">
        <button
          type="button"
          className="hero-setting-link"
          aria-expanded={openDrawer === 'weight'}
          onClick={() => toggleDrawer('weight')}
        >
          <span>{latestWeightGrams} g · {weightDisplay.lbs} lb {weightDisplay.oz.toFixed(1)} oz</span>
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="4 6 8 10 12 6" />
          </svg>
        </button>
        <span className="hero-settings-sep" aria-hidden="true">·</span>
        <button
          type="button"
          className="hero-setting-link"
          aria-expanded={openDrawer === 'plan'}
          onClick={() => toggleDrawer('plan')}
        >
          <span>{planLabel}</span>
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="4 6 8 10 12 6" />
          </svg>
        </button>
      </div>

      {openDrawer === 'weight' && (
        <div className="hero-weight-panel" aria-label="Siena weight setting">
          <div className="hero-weight-info">
            <span className="hero-weight-title">Siena&apos;s Weight (synced)</span>
            <span className="hero-weight-meta">
              DOB {child.dob} • {guideline.weightKg.toFixed(2)} kg • {guideline.mlPerKgMin}–{guideline.mlPerKgMax} mL/kg/d
            </span>
          </div>
          <div className="weight-control">
            <div className="weight-input-stack">
              <div className="weight-inputs">
                <div className="weight-field">
                  <input
                    type="number"
                    className="fort-num weight-num"
                    min={500}
                    max={30000}
                    step={1}
                    value={draftGrams}
                    onChange={(e) => setDraftGrams(e.target.value)}
                    inputMode="numeric"
                    aria-label="Weight in grams"
                  />
                  <span className="fort-num-unit">g</span>
                </div>
                <div className="weight-arrows" role="group" aria-label="Adjust weight by 10 grams">
                  <button
                    type="button"
                    className="weight-arrow-btn"
                    aria-label="Increase weight by 10 g"
                    onClick={() => setDraftGrams((v) => String(Math.min(30000, (Number(v) || latestWeightGrams) + 10)))}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="weight-arrow-btn"
                    aria-label="Decrease weight by 10 g"
                    onClick={() => setDraftGrams((v) => String(Math.max(500, (Number(v) || latestWeightGrams) - 10)))}
                  >
                    ▼
                  </button>
                </div>
                <button
                  type="button"
                  className="weight-save-btn"
                  disabled={createWeightMut.isPending}
                  onClick={() => void handleSaveWeight()}
                >
                  {createWeightMut.isPending ? 'Saving…' : 'Save Weight'}
                </button>
              </div>
              <div className="weight-equiv">
                {weightDisplay.lbs} lb {weightDisplay.oz} oz
              </div>
            </div>
          </div>

          {weights.length > 0 && (
            <div className="weight-history-list" aria-label="Weight history">
              {weights.slice(0, 5).map((w) => (
                <div key={w.id} className="weight-history-row">
                  <span>
                    <strong>{w.weightGrams} g</strong> · {formatShortDate(w.measuredAt.slice(0, 10))}
                    {w.source ? ` · ${w.source.replace(/_/g, ' ')}` : ''}
                  </span>
                  {weights.length > 1 && (
                    <button
                      type="button"
                      className="feed-action-btn feed-action-danger"
                      onClick={() => deleteWeightMut.mutate(w.id)}
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="log-scale-edit-btn hero-growth-jump"
                onClick={() => {
                  setOpenDrawer('none');
                  document.getElementById('growth-chart-card')?.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                View growth chart ↓
              </button>
            </div>
          )}
        </div>
      )}

      {openDrawer === 'plan' && (
        <div className="hero-weight-panel" aria-label="Overnight feeding plan">
          <div className="hero-weight-info">
            <span className="hero-weight-title">Overnight Feeding Plan (synced)</span>
            <span className="hero-weight-meta">Weights daytime (7 AM–11 PM) vs. planned overnight feeds</span>
          </div>
          <div className="segmented" role="group" aria-label="Planned overnight feeds">
            {([
              { value: 2 as const, label: '2 (11/12 + 4a)' },
              { value: 1 as const, label: '1 night' },
              { value: 0 as const, label: '0 (day only)' },
            ]).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={child.overnightFeedsPlanned === opt.value ? 'seg-btn active' : 'seg-btn'}
                aria-pressed={child.overnightFeedsPlanned === opt.value}
                onClick={() => updateSettingsMut.mutate({ overnightFeedsPlanned: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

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
            {pace.isFreshCycleEmpty
              ? 'New 7 AM cycle started'
              : `${pace.activeFeeds.length} feed${pace.activeFeeds.length === 1 ? '' : 's'} • ${
                  pace.deltaEqMl >= 0
                    ? `${formatVol(pace.deltaEqMl, volUnit)} eq ahead`
                    : `${formatVol(Math.abs(pace.deltaEqMl), volUnit)} eq behind`
                } of ${nowTimeLabel} pace (~${formatVol(pace.paceTargetEqMl, volUnit)} eq)`}
          </div>
        </div>

        <div className={actualMet ? 'kpi-hero-need is-met' : 'kpi-hero-need is-need'}>
          {actualMet ? (
            <>
              <span className="kpi-need-kicker">Daily Min Reached</span>
              <span className="kpi-need-val">
                ✓ {formatVolNum(guideline.mlMin, volUnit)}+ {volUnitLabel} eq ({guideline.kcalMin}+ kcal) met
              </span>
              <span className="kpi-need-sub">
                {pace.eqMlToMax > 0
                  ? `${timeLeftStr} to 7 AM reset • +${formatVol(Math.ceil(pace.pourMlToMax), volUnit)}${
                      pace.meanFortKcal > 20.05 ? ` @ ${pace.meanFortLabel}` : ''
                    } to max`
                  : `${timeLeftStr} to 7 AM reset • ${Math.round(pace.digestedMl / guideline.weightKg)} mL/kg fluid`}
              </span>
            </>
          ) : (
            <>
              <span className="kpi-need-kicker">Needed Before 7 AM Reset</span>
              <span className="kpi-need-val">
                {pace.meanFortKcal > 20.05
                  ? `~${formatVol(Math.ceil(pace.neededPourMl), volUnit)} @ ${pace.meanFortLabel}`
                  : formatVol(Math.ceil(pace.neededPourMl), volUnit)}
                <span className="kpi-need-ml"> ({Math.ceil(pace.neededKcal)} kcal)</span>
              </span>
              <span className="kpi-need-sub">
                {pace.overnight.remainingCount > 0 && isEveningOrOvernight
                  ? `~${formatVol(Math.ceil(pace.mlPerRemainingNightFeed), volUnit)}/feed • ${
                      pace.overnight.remainingCount === 1
                        ? `1 night feed left (${pace.overnight.remainingSlots[0]?.label ?? ''})`
                        : `${pace.overnight.remainingCount} night feeds left`
                    }`
                  : `${timeLeftStr} left${
                      pace.mlPerHourForVolMin > 0
                        ? ` • ~${formatVol(Math.ceil(pace.mlPerHourForVolMin), volUnit)}/hr`
                        : ''
                    }`}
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
              title={`${pace.yesterdayHasDistinctCal ? 'Yesterday fluid' : 'Yesterday'} by ${nowTimeLabel}: ${formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}`}
            />
          )}
          {yestCalPct !== null && (
            <div
              className="kpi-cal-marker is-yesterday-cal"
              style={{ left: `${yestCalPct.toFixed(1)}%` }}
              title={`Yesterday calories by ${nowTimeLabel}: ${Math.round(pace.yesterdaySameTimeKcal ?? 0)} kcal (${formatVol(pace.yesterdaySameTimeEffectiveMl ?? 0, volUnit)} eq)`}
            />
          )}
          <div
            className="kpi-cal-marker is-clock"
            style={{ left: `${expectedPct.toFixed(1)}%` }}
            title={`Weighted ${nowTimeLabel} pace: ~${formatVol(pace.paceTargetEqMl, volUnit)} eq`}
          />
        </div>

        <div className="kpi-cal-ticks" aria-hidden="true">
          {Math.abs(expectedPct - winLeft) > 12 && (
            <span className="kpi-cal-tick is-clock" style={{ left: `${clockTickPct.toFixed(1)}%` }}>
              {nowTimeLabel} pace
            </span>
          )}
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
            <span className="kpi-cal-leg-item">
              <span className="kpi-cal-swatch is-goal" />
              24h goal: <strong>{formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}</strong> ({guideline.kcalMin}–{guideline.kcalMax} kcal)
            </span>
          </div>
          <div className="kpi-cal-legend-paces">
            <span className="kpi-cal-leg-item">
              <span className="kpi-cal-swatch is-pace" />
              {nowTimeLabel} pace: <strong>~{formatVol(pace.paceTargetEqMl, volUnit)} eq</strong>
            </span>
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
            ) : pace.yesterdaySameTimeMl !== null ? (
              <span className="kpi-cal-leg-item">
                <span className="kpi-cal-swatch is-yesterday" />
                Yesterday: <strong>{formatVol(pace.yesterdaySameTimeMl, volUnit)}</strong>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {pace.overnight.slots.length > 0 && (
        <div className="kpi-dream-box is-plan" aria-label="Overnight plan status">
          <div className="hero-plan-top">
            <div className="hero-plan-left">
              <span className="hero-plan-title">
                Overnight Plan · <strong>{pace.overnight.summaryLabel}</strong>
              </span>
              <div className="hero-plan-slots">
                {pace.overnight.slots.map((slot) => (
                  <span
                    key={slot.id}
                    className={`hero-plan-slot${slot.done ? ' is-done' : slot.missed ? ' is-missed' : ''}`}
                  >
                    {slot.done ? '✓' : slot.missed ? '—' : '○'} {slot.label}
                    {slot.done && slot.timeIso && (
                      <span className="hero-plan-slot-meta">
                        {' '}
                        {formatClockTime(slot.timeIso, child.timezone)} · {formatVol(slot.digestedMl, volUnit)}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
            <div className="hero-plan-right">
              {actualMet ? (
                <>
                  <span className="hero-plan-status">✓ Daily min reached</span>
                  <span className="hero-plan-sub">
                    {pace.overnight.remainingCount > 0
                      ? `${pace.overnight.remainingCount} planned night feed${pace.overnight.remainingCount === 1 ? '' : 's'} ahead`
                      : 'Overnight feeds complete'}
                  </span>
                </>
              ) : pace.overnight.remainingCount > 0 && isEveningOrOvernight ? (
                <>
                  <span className="hero-plan-status">
                    ~{formatVol(Math.ceil(pace.mlPerRemainingNightFeed), volUnit)}/feed needed
                  </span>
                  <span className="hero-plan-sub">
                    {pace.overnight.remainingCount} planned night feed{pace.overnight.remainingCount === 1 ? '' : 's'} left
                  </span>
                </>
              ) : (
                <>
                  <span className="hero-plan-status">
                    {pace.daytimePctLabel} by 11 PM (~{formatVol(pace.daytimeTargetMl, volUnit)})
                  </span>
                  <span className="hero-plan-sub">
                    Leaves ~{formatVol(pace.perNightFeedMl, volUnit)} × {child.overnightFeedsPlanned} overnight
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="kpi-submeta kpi-hero-footer">
        <span>
          <strong>Goal ({guideline.ageBand === '6+ mo' ? '6+ mo with solids' : '2–2.5 oz/lb, max 24–30 oz'}):</strong>{' '}
          {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)} ({guideline.kcalMin}–{guideline.kcalMax} kcal @ 20 cal/oz)
          {pace.densityLabel ? ` • Today: ${pace.densityLabel}` : ''}
        </span>
      </div>
    </article>
  );
}
