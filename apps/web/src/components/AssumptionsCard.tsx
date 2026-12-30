import { useState } from 'react';
import '../styles/hero-charts.css';
import {
  formatMinutesClock,
  formatWakeCurveSummary,
  gramsToLbsOz,
  resolveScheduleSettings,
  type ChildProfile,
  type IntakeGuideline,
  type WeightLog,
} from '@po/shared';
import { useCreateWeight } from '../features/profile/queries';

interface AssumptionsCardProps {
  child: ChildProfile;
  weights: WeightLog[];
  guideline: IntakeGuideline;
  onOpenSettings?: () => void;
}

export function AssumptionsCard({
  child,
  weights,
  guideline,
  onOpenSettings,
}: AssumptionsCardProps) {
  const [open, setOpen] = useState(false);
  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const [draftGrams, setDraftGrams] = useState<string>(String(latestWeightGrams));

  const createWeightMut = useCreateWeight();
  const schedSettings = resolveScheduleSettings(child);

  const parsedDraft = Number(draftGrams);
  const draftWeightDisplay = gramsToLbsOz(
    Number.isFinite(parsedDraft) && parsedDraft > 0 ? parsedDraft : latestWeightGrams
  );
  const weightDisplay = gramsToLbsOz(latestWeightGrams);
  const planLabel =
    schedSettings.overnightCount === 0
      ? '0 night feeds'
      : schedSettings.overnightCount === 1
        ? `1 night @ ${formatMinutesClock(schedSettings.nightFeed1Min)}`
        : `2 nights (${formatMinutesClock(schedSettings.nightFeed1Min)} & ${formatMinutesClock(schedSettings.nightFeed2Min)})`;

  const handleToggle = () => {
    if (!open) {
      setDraftGrams(String(latestWeightGrams));
    }
    setOpen((v) => !v);
  };

  const handleSaveWeight = async () => {
    const parsed = Math.round(Number(draftGrams));
    if (!Number.isFinite(parsed) || parsed < 500 || parsed > 30000) return;
    await createWeightMut.mutateAsync({ weightGrams: parsed, source: 'home_scale' });
  };

  return (
    <section
      id="assumptions-card"
      className="card assumptions-card"
      aria-label="Goals and assumptions"
    >
      <button
        type="button"
        className="assumptions-toggle"
        aria-expanded={open}
        onClick={handleToggle}
      >
        <div className="assumptions-toggle-copy">
          <span className="assumptions-title">Goals &amp; Assumptions</span>
          <span className="assumptions-summary">
            {latestWeightGrams} g · {weightDisplay.lbs} lb {weightDisplay.oz.toFixed(1)} oz · {planLabel}
          </span>
        </div>
        <span className="log-settings-chevron" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div className="assumptions-body">
          <div className="assumptions-section" aria-label="Siena weight setting">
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
                      onClick={() =>
                        setDraftGrams((v) =>
                          String(Math.min(30000, (Number(v) || latestWeightGrams) + 10))
                        )
                      }
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="weight-arrow-btn"
                      aria-label="Decrease weight by 10 g"
                      onClick={() =>
                        setDraftGrams((v) =>
                          String(Math.max(500, (Number(v) || latestWeightGrams) - 10))
                        )
                      }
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
                  {draftWeightDisplay.lbs} lb {draftWeightDisplay.oz.toFixed(1)} oz
                </div>
              </div>
            </div>

            <button
              type="button"
              className="log-scale-edit-btn hero-growth-jump"
              onClick={() => {
                setOpen(false);
                document
                  .getElementById('growth-chart-card')
                  ?.scrollIntoView({ behavior: 'smooth' });
              }}
            >
              Manage weigh-ins &amp; growth chart ↑
            </button>
          </div>

          <div className="assumptions-section" aria-label="Schedule targets summary">
            <div className="hero-weight-info">
              <span className="hero-weight-title">Schedule &amp; Overnight Targets (synced)</span>
              <span className="hero-weight-meta">
                Wake {formatMinutesClock(schedSettings.wakeMin)} • Bed {formatMinutesClock(schedSettings.asleepMin)} • {formatWakeCurveSummary(schedSettings)} • {planLabel}
              </span>
            </div>
            {onOpenSettings && (
              <button
                type="button"
                className="sched-btn sched-btn-secondary sched-btn-compact"
                style={{ alignSelf: 'flex-start' }}
                onClick={onOpenSettings}
              >
                Edit Schedule Settings →
              </button>
            )}
          </div>

          <p className="assumptions-formula-note">
            Formula: DOB {child.dob} • {guideline.weightKg.toFixed(2)} kg •{' '}
            {guideline.ageBand === '6+ mo' ? '18–24 oz/d (6+ mo with solids)' : '2–2.5 oz/lb (max 24–30 oz)'}{' '}
            @ 20 cal/oz • 7 AM daily cycle
          </p>
        </div>
      )}
    </section>
  );
}
