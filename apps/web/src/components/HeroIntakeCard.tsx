import { useState } from 'react';
import { gramsToLbsOz, type ChildProfile, type DailySummary, type WeightLog } from '@po/shared';
import { computeTodayPace } from '../lib/dashboardMath';
import { formatClockTime, formatShortDate, formatVol, formatVolNum, formatVolRange, type VolUnit } from '../lib/format';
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

  const scaleMax = Math.max(
    guideline.mlMax * 1.22,
    pace.digestedMl * 1.08,
    child.nicuDailyGoalMl * 1.08,
    pace.yesterdaySameTimeMl !== null ? pace.yesterdaySameTimeMl * 1.08 : 0,
    700
  );
  const winLeft = Math.max(0, Math.min(100, (guideline.mlMin / scaleMax) * 100));
  const winWidth = Math.max(2, Math.min(100 - winLeft, ((guideline.mlMax - guideline.mlMin) / scaleMax) * 100));
  const actualPct = Math.max(0, Math.min(100, (pace.digestedMl / scaleMax) * 100));
  const expectedPct = Math.max(1.5, Math.min(98.5, (pace.paceTargetMl / scaleMax) * 100));
  const luriePct = Math.max(1.5, Math.min(98.5, (pace.luriePaceMl / scaleMax) * 100));
  const yestPct =
    pace.yesterdaySameTimeMl !== null && pace.yesterdaySameTimeMl > 0
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeMl / scaleMax) * 100))
      : null;
  const actualMet = pace.neededMl <= 0;
  const nowTimeLabel = formatClockTime(new Date(), child.timezone);
  const clockTickPct = Math.max(10, Math.min(88, expectedPct));
  const lurieTargetNum = formatVolNum(child.nicuDailyGoalMl, volUnit);

  const badgeClass =
    pace.statusKind === 'good'
      ? 'kpi-badge is-good'
      : pace.statusKind === 'warn'
        ? 'kpi-badge is-warn'
        : pace.statusKind === 'danger'
          ? 'kpi-badge is-danger'
          : 'kpi-badge';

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
          <span>{latestWeightGrams} g</span>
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
              DOB {child.dob} • {guideline.weightKg.toFixed(2)} kg • AAP {guideline.mlPerKgMin}–{guideline.mlPerKgMax} mL/kg/d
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
              <span className="kpi-hero-stat-label">Digested Today</span>
              <span className="kpi-value kpi-hero-value">{formatVol(pace.digestedMl, volUnit)}</span>
            </div>
            <div className="kpi-hero-divider" aria-hidden="true" />
            <div className="kpi-hero-stat">
              <span className="kpi-hero-stat-label">Calories</span>
              <span className="kpi-value kpi-hero-value-sec">{Math.round(pace.digestedKcal)} kcal</span>
            </div>
          </div>
          <div className="kpi-meta">
            {pace.deltaMl >= 0
              ? `${formatVol(pace.deltaMl, volUnit)} ahead of weighted pace`
              : `${formatVol(Math.abs(pace.deltaMl), volUnit)} behind weighted pace`}
          </div>
        </div>

        <div className="kpi-hero-need">
          {pace.neededMl <= 0 ? (
            <div className="kpi-submeta"><strong>Daily min goal reached!</strong></div>
          ) : (
            <div className="kpi-submeta">
              <strong>{formatVol(pace.neededMl, volUnit)}</strong> needed before 7 AM
              {pace.neededKcal > 0 ? ` (~${Math.round(pace.neededKcal)} kcal)` : ''}
            </div>
          )}
        </div>
      </div>

      <div className="kpi-cal-track-wrap">
        <div className="kpi-cal-track" aria-hidden="true">
          <div
            className="kpi-cal-window"
            style={{ left: `${winLeft.toFixed(1)}%`, width: `${winWidth.toFixed(1)}%` }}
          />
          <div
            className={actualMet ? 'kpi-cal-actual is-met' : 'kpi-cal-actual'}
            style={{ width: `${actualPct.toFixed(1)}%` }}
          />
          {yestPct !== null && (
            <div
              className="kpi-cal-marker is-yesterday"
              style={{ left: `${yestPct.toFixed(1)}%` }}
              title={`Yesterday by ${nowTimeLabel}: ${formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}`}
            />
          )}
          <div
            className="kpi-cal-marker is-clock"
            style={{ left: `${expectedPct.toFixed(1)}%` }}
            title={`Weighted ${nowTimeLabel} pace: ~${formatVol(pace.paceTargetMl, volUnit)}`}
          />
          <div
            className="kpi-cal-marker is-lurie"
            style={{ left: `${luriePct.toFixed(1)}%` }}
            title={`Lurie ${nowTimeLabel} pace (${formatVol(child.nicuDailyGoalMl, volUnit)}/day): ~${formatVol(pace.luriePaceMl, volUnit)}`}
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
              Digested: <strong>{formatVol(pace.digestedMl, volUnit)}</strong>
            </span>
            <span className="kpi-cal-leg-item">
              <span className="kpi-cal-swatch is-goal" />
              24h goal: <strong>{formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}</strong> ({guideline.kcalMin}–{guideline.kcalMax} kcal)
            </span>
          </div>
          <div className="kpi-cal-legend-paces">
            <span className="kpi-cal-leg-item">
              <span className="kpi-cal-swatch is-pace" />
              {nowTimeLabel} pace: <strong>~{formatVol(pace.paceTargetMl, volUnit)}</strong>
            </span>
            <span className="kpi-cal-leg-item">
              <span className="kpi-cal-swatch is-lurie" />
              Lurie ({lurieTargetNum}): <strong>~{formatVol(pace.luriePaceMl, volUnit)}</strong>
            </span>
            {pace.yesterdaySameTimeMl !== null && (
              <span className="kpi-cal-leg-item">
                <span className="kpi-cal-swatch is-yesterday" />
                Yesterday: <strong>{formatVol(pace.yesterdaySameTimeMl, volUnit)}</strong>
              </span>
            )}
          </div>
        </div>
      </div>

      {pace.overnight.slots.length > 0 && (
        <div className="overnight-pills" aria-label="Overnight plan status">
          {pace.overnight.slots.map((slot) => (
            <span key={slot.id} className={slot.done ? 'overnight-pill is-done' : 'overnight-pill'}>
              <span>{slot.done ? '✓' : '○'}</span>
              <span>{slot.label}</span>
              {slot.done && slot.timeIso && <span>· {formatClockTime(slot.timeIso, child.timezone)}</span>}
            </span>
          ))}
        </div>
      )}

      <div className="kpi-submeta kpi-hero-footer">
        24h goal: {formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)} ({guideline.kcalMin}–{guideline.kcalMax} kcal) • {pace.activeFeeds.length} feed{pace.activeFeeds.length === 1 ? '' : 's'} logged
      </div>
    </article>
  );
}
