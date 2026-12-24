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
  safeLocalStorageGet,
  safeLocalStorageSet,
  type VolUnit,
} from '../lib/format';
import { useCreateWeight, useDeleteWeight, useUpdateSettings } from '../lib/queries';

interface HeroIntakeCardProps {
  child: ChildProfile;
  weights: WeightLog[];
  daily: DailySummary[];
  volUnit: VolUnit;
}

type HeroPaceMode = 'kcal' | 'vol' | 'both';
const HERO_PACE_MODE_KEY = 'po-hero-pace-mode';

function getInitialPaceMode(): HeroPaceMode {
  const saved = safeLocalStorageGet(HERO_PACE_MODE_KEY);
  if (saved === 'kcal' || saved === 'vol' || saved === 'both') return saved;
  return 'both';
}

export function HeroIntakeCard({ child, weights, daily, volUnit }: HeroIntakeCardProps) {
  const [openDrawer, setOpenDrawer] = useState<'none' | 'weight' | 'plan'>('none');
  const [paceMode, setPaceMode] = useState<HeroPaceMode>(getInitialPaceMode);
  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const [draftGrams, setDraftGrams] = useState<string>(String(latestWeightGrams));

  const createWeightMut = useCreateWeight();
  const deleteWeightMut = useDeleteWeight();
  const updateSettingsMut = useUpdateSettings();

  const pace = computeTodayPace(daily, child, latestWeightGrams);
  const { guideline } = pace;
  const weightDisplay = gramsToLbsOz(latestWeightGrams);

  const effectivePaceMode: HeroPaceMode = pace.hasKcal ? paceMode : 'vol';
  const showVolTrack = effectivePaceMode === 'vol' || effectivePaceMode === 'both';
  const showKcalTrack = pace.hasKcal && (effectivePaceMode === 'kcal' || effectivePaceMode === 'both');

  const handleChangePaceMode = (next: HeroPaceMode) => {
    setPaceMode(next);
    safeLocalStorageSet(HERO_PACE_MODE_KEY, next);
  };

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

  // Volume track geometry (uses fortification-adjusted volume target when recorded)
  const volScaleMax = Math.max(
    pace.targetMlMax * 1.18,
    pace.digestedMl * 1.08,
    child.nicuDailyGoalMl * 1.08,
    pace.yesterdaySameTimeMl !== null ? pace.yesterdaySameTimeMl * 1.08 : 0,
    700
  );
  const volWinLeft = Math.max(0, Math.min(100, (pace.targetMlMin / volScaleMax) * 100));
  const volWinWidth = Math.max(
    2,
    Math.min(100 - volWinLeft, ((pace.targetMlMax - pace.targetMlMin) / volScaleMax) * 100)
  );
  const volActualPct = Math.max(0, Math.min(100, (pace.digestedMl / volScaleMax) * 100));
  const volExpectedPct = Math.max(1.5, Math.min(98.5, (pace.paceTargetMl / volScaleMax) * 100));
  const luriePct = Math.max(1.5, Math.min(98.5, (pace.luriePaceMl / volScaleMax) * 100));
  const volYestPct =
    pace.yesterdaySameTimeMl !== null && pace.yesterdaySameTimeMl > 0
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeMl / volScaleMax) * 100))
      : null;

  // Calorie track geometry
  const kcalScaleMax = Math.max(
    guideline.kcalMax * 1.18,
    pace.digestedKcal * 1.08,
    pace.yesterdaySameTimeKcal !== null ? pace.yesterdaySameTimeKcal * 1.08 : 0,
    500
  );
  const kcalWinLeft = Math.max(0, Math.min(100, (guideline.kcalMin / kcalScaleMax) * 100));
  const kcalWinWidth = Math.max(
    2,
    Math.min(100 - kcalWinLeft, ((guideline.kcalMax - guideline.kcalMin) / kcalScaleMax) * 100)
  );
  const kcalActualPct = Math.max(0, Math.min(100, (pace.digestedKcal / kcalScaleMax) * 100));
  const kcalExpectedPct = Math.max(1.5, Math.min(98.5, (pace.paceTargetKcal / kcalScaleMax) * 100));
  const kcalYestPct =
    pace.yesterdaySameTimeKcal !== null && pace.yesterdaySameTimeKcal > 0
      ? Math.max(1.5, Math.min(98.5, (pace.yesterdaySameTimeKcal / kcalScaleMax) * 100))
      : null;

  const actualMet = pace.neededMl <= 0.5;
  const nowTimeLabel = formatClockTime(new Date(), child.timezone);
  const volClockTickPct = Math.max(10, Math.min(88, volExpectedPct));
  const kcalClockTickPct = Math.max(10, Math.min(88, kcalExpectedPct));
  const lurieTargetNum = formatVolNum(child.nicuDailyGoalMl, volUnit);
  const volUnitLabel = formatVolUnitLabel(volUnit);

  const badgeClass = `kpi-badge ${pace.statusClass}`;
  const timeLeftStr = formatDurationMs(pace.remainingMs);
  const isEveningOrOvernight = pace.elapsedMinutes >= 14 * 60 || pace.digestedMl >= pace.daytimeTargetMl;

  const planLabel =
    child.overnightFeedsPlanned === 0
      ? '0 night feeds'
      : child.overnightFeedsPlanned === 1
        ? '1 night feed'
        : '2 night feeds';

  const fortSuffix = pace.currentKcalPerOz ? ` @ ${pace.currentKcalPerOz} cal` : '';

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

        {pace.hasKcal && (
          <div className="mini-segmented hero-pace-toggle" role="group" aria-label="Today pace view">
            {([
              { value: 'kcal' as const, label: 'kcal' },
              { value: 'vol' as const, label: volUnitLabel },
              { value: 'both' as const, label: 'Both' },
            ]).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={effectivePaceMode === opt.value ? 'mini-seg-btn active' : 'mini-seg-btn'}
                aria-pressed={effectivePaceMode === opt.value}
                onClick={() => handleChangePaceMode(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {openDrawer === 'weight' && (
        <div className="hero-weight-panel" aria-label="Siena weight setting">
          <div className="hero-weight-info">
            <span className="hero-weight-title">Siena&apos;s Weight (synced)</span>
            <span className="hero-weight-meta">
              DOB {child.dob} • {guideline.weightKg.toFixed(2)} kg • AAP {guideline.kcalPerKgMin}–{guideline.kcalPerKgMax} kcal/kg/d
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
              <span className="kpi-value kpi-hero-value-sec">
                {pace.hasKcal ? `${Math.round(pace.digestedKcal)} kcal` : '—'}
              </span>
            </div>
          </div>
          <div className="kpi-meta">
            {pace.isFreshCycleEmpty
              ? 'New 7 AM cycle started'
              : effectivePaceMode === 'kcal' && pace.hasKcal
                ? `${pace.activeFeeds.length} feed${pace.activeFeeds.length === 1 ? '' : 's'} • ${
                    pace.deltaKcal >= 0
                      ? `${Math.round(pace.deltaKcal)} kcal ahead`
                      : `${Math.round(Math.abs(pace.deltaKcal))} kcal behind`
                  } of ${nowTimeLabel} pace (~${Math.round(pace.paceTargetKcal)} kcal)`
                : `${pace.activeFeeds.length} feed${pace.activeFeeds.length === 1 ? '' : 's'} • ${
                    pace.deltaMl >= 0
                      ? `${formatVol(pace.deltaMl, volUnit)} ahead`
                      : `${formatVol(Math.abs(pace.deltaMl), volUnit)} behind`
                  } of ${nowTimeLabel} pace (~${formatVol(pace.paceTargetMl, volUnit)})`}
          </div>
        </div>

        <div className={actualMet ? 'kpi-hero-need is-met' : 'kpi-hero-need is-need'}>
          {actualMet ? (
            <>
              <span className="kpi-need-kicker">Daily Min Reached</span>
              <span className="kpi-need-val">
                {effectivePaceMode === 'kcal' && pace.hasKcal
                  ? `✓ ${guideline.kcalMin}+ kcal met`
                  : `✓ ${formatVolNum(pace.targetMlMin, volUnit)}+ ${volUnitLabel} met`}
              </span>
              <span className="kpi-need-sub">
                {pace.mlToMax > 0
                  ? `${timeLeftStr} to 7 AM reset • +${formatVol(pace.mlToMax, volUnit)} to max (${guideline.kcalMin}–${guideline.kcalMax} kcal)`
                  : `${timeLeftStr} to 7 AM reset • ${Math.round(pace.digestedMl / guideline.weightKg)} mL/kg`}
              </span>
            </>
          ) : (
            <>
              <span className="kpi-need-kicker">Needed Before 7 AM Reset</span>
              <span className="kpi-need-val">
                {effectivePaceMode === 'kcal' && pace.hasKcal ? (
                  <>
                    {Math.ceil(pace.neededKcal)} kcal
                    <span className="kpi-need-ml">
                      {' '}
                      (~{formatVol(Math.ceil(pace.neededMl), volUnit)}{fortSuffix})
                    </span>
                  </>
                ) : (
                  <>
                    {formatVol(Math.ceil(pace.neededMl), volUnit)}
                    {pace.hasKcal && (
                      <span className="kpi-need-ml">
                        {' '}
                        ({Math.ceil(pace.neededKcal)} kcal{fortSuffix})
                      </span>
                    )}
                  </>
                )}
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

      <div className={effectivePaceMode === 'both' ? 'kpi-cal-track-wrap hero-dual-tracks' : 'kpi-cal-track-wrap'}>
        {showVolTrack && (
          <div className="hero-track-block" aria-label="Volume progress">
            {effectivePaceMode === 'both' && (
              <div className="hero-track-head">
                <span className="hero-track-title">
                  Volume{pace.isFortAdjustedTarget && pace.currentKcalPerOz ? ` (@ ${pace.currentKcalPerOz} cal)` : ''}
                </span>
                <span className="hero-track-goal">
                  <strong>{formatVol(pace.digestedMl, volUnit)}</strong> / {formatVolRange(pace.targetMlMin, pace.targetMlMax, volUnit)}
                </span>
              </div>
            )}

            <div className="kpi-cal-track" aria-hidden="true">
              <div
                className="kpi-cal-window"
                style={{ left: `${volWinLeft.toFixed(1)}%`, width: `${volWinWidth.toFixed(1)}%` }}
              />
              <div
                className={actualMet ? 'kpi-cal-actual is-met' : 'kpi-cal-actual'}
                style={{ width: `${volActualPct.toFixed(1)}%` }}
              />
              {volYestPct !== null && (
                <div
                  className="kpi-cal-marker is-yesterday"
                  style={{ left: `${volYestPct.toFixed(1)}%` }}
                  title={`Yesterday by ${nowTimeLabel}: ${formatVol(pace.yesterdaySameTimeMl ?? 0, volUnit)}`}
                />
              )}
              <div
                className="kpi-cal-marker is-clock"
                style={{ left: `${volExpectedPct.toFixed(1)}%` }}
                title={`Weighted ${nowTimeLabel} pace: ~${formatVol(pace.paceTargetMl, volUnit)}`}
              />
              <div
                className="kpi-cal-marker is-lurie"
                style={{ left: `${luriePct.toFixed(1)}%` }}
                title={`Lurie ${nowTimeLabel} pace (${formatVol(child.nicuDailyGoalMl, volUnit)}/day): ~${formatVol(pace.luriePaceMl, volUnit)}`}
              />
            </div>

            <div className="kpi-cal-ticks" aria-hidden="true">
              {Math.abs(volExpectedPct - volWinLeft) > 12 && (
                <span className="kpi-cal-tick is-clock" style={{ left: `${volClockTickPct.toFixed(1)}%` }}>
                  {nowTimeLabel} pace
                </span>
              )}
              <span className="kpi-cal-tick is-goal" style={{ left: `${volWinLeft.toFixed(1)}%` }}>
                {formatVolNum(pace.targetMlMin, volUnit)}
              </span>
              <span className="kpi-cal-tick is-goal" style={{ left: `${(volWinLeft + volWinWidth).toFixed(1)}%` }}>
                {formatVolNum(pace.targetMlMax, volUnit)}
              </span>
            </div>

            <div className="kpi-cal-legend">
              {effectivePaceMode !== 'both' && (
                <div className="kpi-cal-legend-primary">
                  <span className="kpi-cal-leg-item">
                    <span className={actualMet ? 'kpi-cal-swatch is-actual is-met' : 'kpi-cal-swatch is-actual'} />
                    Digested: <strong>{formatVol(pace.digestedMl, volUnit)}</strong>
                  </span>
                  <span className="kpi-cal-leg-item">
                    <span className="kpi-cal-swatch is-goal" />
                    24h goal{fortSuffix}: <strong>{formatVolRange(pace.targetMlMin, pace.targetMlMax, volUnit)}</strong> ({guideline.kcalMin}–{guideline.kcalMax} kcal)
                  </span>
                </div>
              )}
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
        )}

        {showKcalTrack && (
          <div className="hero-track-block" aria-label="Calories progress">
            {effectivePaceMode === 'both' && (
              <div className="hero-track-head">
                <span className="hero-track-title">Calories</span>
                <span className="hero-track-goal">
                  <strong>{Math.round(pace.digestedKcal)} kcal</strong> / {guideline.kcalMin}–{guideline.kcalMax} kcal
                </span>
              </div>
            )}

            <div className="kpi-cal-track" aria-hidden="true">
              <div
                className="kpi-cal-window"
                style={{ left: `${kcalWinLeft.toFixed(1)}%`, width: `${kcalWinWidth.toFixed(1)}%` }}
              />
              <div
                className={actualMet ? 'kpi-cal-actual is-met' : 'kpi-cal-actual'}
                style={{ width: `${kcalActualPct.toFixed(1)}%` }}
              />
              {kcalYestPct !== null && (
                <div
                  className="kpi-cal-marker is-yesterday"
                  style={{ left: `${kcalYestPct.toFixed(1)}%` }}
                  title={`Yesterday by ${nowTimeLabel}: ${Math.round(pace.yesterdaySameTimeKcal ?? 0)} kcal`}
                />
              )}
              <div
                className="kpi-cal-marker is-clock"
                style={{ left: `${kcalExpectedPct.toFixed(1)}%` }}
                title={`Weighted ${nowTimeLabel} pace: ~${Math.round(pace.paceTargetKcal)} kcal`}
              />
            </div>

            <div className="kpi-cal-ticks" aria-hidden="true">
              {Math.abs(kcalExpectedPct - kcalWinLeft) > 12 && (
                <span className="kpi-cal-tick is-clock" style={{ left: `${kcalClockTickPct.toFixed(1)}%` }}>
                  {nowTimeLabel} pace
                </span>
              )}
              <span className="kpi-cal-tick is-goal" style={{ left: `${kcalWinLeft.toFixed(1)}%` }}>
                {guideline.kcalMin}
              </span>
              <span className="kpi-cal-tick is-goal" style={{ left: `${(kcalWinLeft + kcalWinWidth).toFixed(1)}%` }}>
                {guideline.kcalMax}
              </span>
            </div>

            <div className="kpi-cal-legend">
              {effectivePaceMode !== 'both' && (
                <div className="kpi-cal-legend-primary">
                  <span className="kpi-cal-leg-item">
                    <span className={actualMet ? 'kpi-cal-swatch is-actual is-met' : 'kpi-cal-swatch is-actual'} />
                    Digested: <strong>{Math.round(pace.digestedKcal)} kcal</strong>
                  </span>
                  <span className="kpi-cal-leg-item">
                    <span className="kpi-cal-swatch is-goal" />
                    24h goal: <strong>{guideline.kcalMin}–{guideline.kcalMax} kcal</strong> ({formatVolRange(pace.targetMlMin, pace.targetMlMax, volUnit)}{fortSuffix})
                  </span>
                </div>
              )}
              <div className="kpi-cal-legend-paces">
                <span className="kpi-cal-leg-item">
                  <span className="kpi-cal-swatch is-pace" />
                  {nowTimeLabel} pace: <strong>~{Math.round(pace.paceTargetKcal)} kcal</strong>
                </span>
                {pace.yesterdaySameTimeKcal !== null && (
                  <span className="kpi-cal-leg-item">
                    <span className="kpi-cal-swatch is-yesterday" />
                    Yesterday: <strong>{Math.round(pace.yesterdaySameTimeKcal)} kcal</strong>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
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
          <strong>Goal:</strong> {guideline.kcalMin}–{guideline.kcalMax} kcal
          {pace.isFortAdjustedTarget && pace.currentKcalPerOz
            ? ` (${formatVolRange(pace.targetMlMin, pace.targetMlMax, volUnit)} assuming ${pace.currentKcalPerOz} kcal/oz)`
            : ` (${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)})`}
          {pace.densityLabel ? ` • Today: ${pace.densityLabel}` : ''}
          {pace.isFortAdjustedTarget ? ` • Fluid ref: ${formatVolRange(guideline.mlMin, guideline.mlMax, volUnit)}` : ''}
        </span>
      </div>
    </article>
  );
}
