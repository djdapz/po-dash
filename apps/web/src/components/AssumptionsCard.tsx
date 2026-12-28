import { useState } from 'react';
import '../styles/hero-charts.css';
import {
  gramsToLbsOz,
  type ChildProfile,
  type IntakeGuideline,
  type WeightLog,
} from '@po/shared';
import { formatShortDate } from '../lib/format';
import { useCreateWeight, useDeleteWeight, useUpdateSettings } from '../features/profile/queries';

interface AssumptionsCardProps {
  child: ChildProfile;
  weights: WeightLog[];
  guideline: IntakeGuideline;
}

export function AssumptionsCard({ child, weights, guideline }: AssumptionsCardProps) {
  const [open, setOpen] = useState(false);
  const latestWeightGrams = weights[0]?.weightGrams ?? 4624;
  const [draftGrams, setDraftGrams] = useState<string>(String(latestWeightGrams));

  const createWeightMut = useCreateWeight();
  const deleteWeightMut = useDeleteWeight();
  const updateSettingsMut = useUpdateSettings();

  const weightDisplay = gramsToLbsOz(latestWeightGrams);
  const planLabel =
    child.overnightFeedsPlanned === 0
      ? '0 night feeds'
      : child.overnightFeedsPlanned === 1
        ? '1 night feed'
        : '2 night feeds';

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
                    setOpen(false);
                    document
                      .getElementById('growth-chart-card')
                      ?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  View growth chart ↑
                </button>
              </div>
            )}
          </div>

          <div className="assumptions-section" aria-label="Overnight feeding plan">
            <div className="hero-weight-info">
              <span className="hero-weight-title">Overnight Feeding Plan (synced)</span>
              <span className="hero-weight-meta">
                Used for Next Feed overnight slots and goal pacing
              </span>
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
