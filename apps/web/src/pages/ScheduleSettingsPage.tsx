import { useEffect, useMemo, useState } from 'react';
import '../styles/schedule.css';
import {
  buildIdealDayPreview,
  formatMinutesClock,
  formatScheduleDuration,
  formatWakeCurveSummary,
  resolveScheduleSettings,
  type ResolvedScheduleSettings,
} from '@po/shared';
import { Topbar } from '../components/Topbar';
import { useBootstrap, useUpdateSettings } from '../features/profile/queries';
import { formatVol, type VolUnit } from '../lib/format';

interface ScheduleSettingsPageProps {
  volUnit: VolUnit;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNavigate: (route: 'dashboard' | 'log' | 'backlog' | 'settings') => void;
  onSaved: (msg: string) => void;
}

export function ScheduleSettingsPage({
  volUnit,
  theme,
  onToggleTheme,
  onNavigate,
  onSaved,
}: ScheduleSettingsPageProps) {
  const bootQuery = useBootstrap();
  const updateMut = useUpdateSettings();
  const child = bootQuery.data?.child;

  const [draft, setDraft] = useState<ResolvedScheduleSettings>(() =>
    resolveScheduleSettings(child ?? {})
  );
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (child && !dirty) {
      setDraft(resolveScheduleSettings(child));
    }
  }, [child, dirty]);

  const patchDraft = <K extends keyof ResolvedScheduleSettings>(
    key: K,
    value: ResolvedScheduleSettings[K]
  ) => {
    setDirty(true);
    setDraft((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'overnightCount' && value === 1 && prev.overnightCount === 2 && prev.nightFeed1Min === 0) {
        next.nightFeed1Min = 120; // Auto-center single overnight feed to 2:00 AM
      }
      if (key === 'lastFeedMin' && next.asleepMin < next.lastFeedMin + 15) {
        next.asleepMin = Math.min(1435, next.lastFeedMin + 15);
      }
      if (key === 'asleepMin' && next.asleepMin < next.lastFeedMin + 15) {
        next.asleepMin = Math.min(1435, next.lastFeedMin + 15);
      }
      return next;
    });
  };

  const previewRows = useMemo(
    () =>
      buildIdealDayPreview(
        {
          defaultBottleMl: child?.defaultBottleMl ?? 120,
          overnightFeedsPlanned: draft.overnightCount,
          scheduleWakeMin: draft.wakeMin,
          scheduleLastFeedMin: draft.lastFeedMin,
          scheduleAsleepMin: draft.asleepMin,
          scheduleNightFeed1Min: draft.nightFeed1Min,
          scheduleNightFeed2Min: draft.nightFeed2Min,
          scheduleBaseWakeWindowMin: draft.baseWakeWindowMin,
          scheduleWakeCurve: draft.wakeCurve,
          scheduleMaxNapMin: draft.maxNapMin,
          scheduleMaxFeedGapMin: draft.maxFeedGapMin,
          scheduleBedtimeFlexMin: draft.bedtimeFlexMin,
        },
        child?.defaultBottleMl ?? 120
      ),
    [draft, child?.defaultBottleMl]
  );

  const handleSave = () => {
    updateMut.mutate(
      {
        overnightFeedsPlanned: draft.overnightCount,
        scheduleWakeMin: draft.wakeMin,
        scheduleLastFeedMin: draft.lastFeedMin,
        scheduleAsleepMin: draft.asleepMin,
        scheduleNightFeed1Min: draft.nightFeed1Min,
        scheduleNightFeed2Min: draft.nightFeed2Min,
        scheduleBaseWakeWindowMin: draft.baseWakeWindowMin,
        scheduleWakeCurve: draft.wakeCurve,
        scheduleMaxNapMin: draft.maxNapMin,
        scheduleMaxFeedGapMin: draft.maxFeedGapMin,
        scheduleBedtimeFlexMin: draft.bedtimeFlexMin,
      },
      {
        onSuccess: () => {
          setDirty(false);
          onSaved('Schedule targets saved');
          onNavigate('dashboard');
        },
      }
    );
  };

  const wrapMin = (m: number) => ((m % 1440) + 1440) % 1440;

  return (
    <div className="app-shell">
      <Topbar
        mode="settings"
        title="Schedule Settings"
        subtitle="Adjust daily anchors, night feeds & wake windows"
        syncStatus={bootQuery.isFetching ? 'syncing' : bootQuery.error ? 'error' : 'live'}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onNavigate={onNavigate}
      />

      <main className="dashboard settings-page">
        {updateMut.error && (
          <div className="error-banner" role="alert">
            <div className="error-content">
              <strong>Couldn&apos;t save settings</strong>
              <span>{updateMut.error instanceof Error ? updateMut.error.message : 'Try again.'}</span>
            </div>
          </div>
        )}

        <section className="card" aria-label="Daily anchors">
          <h2 className="rn-phase-label">Daily Anchors</h2>
          <div className="settings-card-list">
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Morning wake</strong>
                <span>Target start of daytime</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Earlier morning wake"
                  onClick={() => patchDraft('wakeMin', Math.max(240, draft.wakeMin - 15))}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatMinutesClock(draft.wakeMin)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Later morning wake"
                  onClick={() => patchDraft('wakeMin', Math.min(720, draft.wakeMin + 15))}
                >
                  +15
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Last feed</strong>
                <span>Bedtime bottle target</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Earlier last feed"
                  onClick={() => patchDraft('lastFeedMin', Math.max(960, draft.lastFeedMin - 15))}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatMinutesClock(draft.lastFeedMin)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Later last feed"
                  onClick={() => patchDraft('lastFeedMin', Math.min(1380, draft.lastFeedMin + 15))}
                >
                  +15
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Asleep by</strong>
                <span>Bedtime target (±{draft.bedtimeFlexMin}m flex)</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Earlier asleep by"
                  onClick={() => patchDraft('asleepMin', Math.max(1020, draft.asleepMin - 15))}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatMinutesClock(draft.asleepMin)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Later asleep by"
                  onClick={() => patchDraft('asleepMin', Math.min(1435, draft.asleepMin + 15))}
                >
                  +15
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="card" aria-label="Overnight feeds">
          <h2 className="rn-phase-label">Overnight Feeds</h2>
          <div className="settings-card-list">
            <div className="settings-row is-stack">
              <div className="settings-row-info">
                <strong>Planned night feeds</strong>
                <span>Quiet mode — never shifts morning wake</span>
              </div>
              <div className="sched-seg" role="group" aria-label="Planned night feeds">
                {([0, 1, 2] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={`sched-seg-btn${draft.overnightCount === cnt ? ' is-active' : ''}`}
                    aria-pressed={draft.overnightCount === cnt}
                    onClick={() => patchDraft('overnightCount', cnt)}
                  >
                    {cnt} {cnt === 1 ? 'feed' : 'feeds'}
                  </button>
                ))}
              </div>
            </div>

            {draft.overnightCount >= 1 && (
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Overnight feed 1</strong>
                </div>
                <div className="sched-stepper">
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="Earlier overnight feed 1"
                    onClick={() => patchDraft('nightFeed1Min', wrapMin(draft.nightFeed1Min - 30))}
                  >
                    −30
                  </button>
                  <span className="sched-stepper-val">
                    {formatMinutesClock(draft.nightFeed1Min)}
                  </span>
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="Later overnight feed 1"
                    onClick={() => patchDraft('nightFeed1Min', wrapMin(draft.nightFeed1Min + 30))}
                  >
                    +30
                  </button>
                </div>
              </div>
            )}

            {draft.overnightCount >= 2 && (
              <div className="settings-row">
                <div className="settings-row-info">
                  <strong>Overnight feed 2</strong>
                </div>
                <div className="sched-stepper">
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="Earlier overnight feed 2"
                    onClick={() => patchDraft('nightFeed2Min', wrapMin(draft.nightFeed2Min - 30))}
                  >
                    −30
                  </button>
                  <span className="sched-stepper-val">
                    {formatMinutesClock(draft.nightFeed2Min)}
                  </span>
                  <button
                    type="button"
                    className="sched-stepper-btn"
                    aria-label="Later overnight feed 2"
                    onClick={() => patchDraft('nightFeed2Min', wrapMin(draft.nightFeed2Min + 30))}
                  >
                    +30
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        <section className="card" aria-label="Wake windows and safety caps">
          <h2 className="rn-phase-label">Wake Windows &amp; Caps</h2>
          <div className="settings-card-list">
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Base wake window</strong>
                <span>Scale the whole day as she grows</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Shorter wake window"
                  onClick={() =>
                    patchDraft('baseWakeWindowMin', Math.max(45, draft.baseWakeWindowMin - 5))
                  }
                >
                  −5
                </button>
                <span className="sched-stepper-val">{draft.baseWakeWindowMin}m</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Longer wake window"
                  onClick={() =>
                    patchDraft('baseWakeWindowMin', Math.min(240, draft.baseWakeWindowMin + 5))
                  }
                >
                  +5
                </button>
              </div>
            </div>

            <div className="settings-row is-stack">
              <div className="settings-row-info">
                <strong>Wake window curve</strong>
                <span className="sched-num">{formatWakeCurveSummary(draft)}</span>
              </div>
              <div className="sched-seg" role="group" aria-label="Wake window curve">
                <button
                  type="button"
                  className={`sched-seg-btn${draft.wakeCurve === 'progressive' ? ' is-active' : ''}`}
                  aria-pressed={draft.wakeCurve === 'progressive'}
                  onClick={() => patchDraft('wakeCurve', 'progressive')}
                >
                  Progressive (AM→PM)
                </button>
                <button
                  type="button"
                  className={`sched-seg-btn${draft.wakeCurve === 'flat' ? ' is-active' : ''}`}
                  aria-pressed={draft.wakeCurve === 'flat'}
                  onClick={() => patchDraft('wakeCurve', 'flat')}
                >
                  Flat ({draft.baseWakeWindowMin}m)
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Max nap length</strong>
                <span>Protects night sleep</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Shorter max nap"
                  onClick={() => patchDraft('maxNapMin', Math.max(45, draft.maxNapMin - 15))}
                >
                  −15
                </button>
                <span className="sched-stepper-val">{formatScheduleDuration(draft.maxNapMin)}</span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Longer max nap"
                  onClick={() => patchDraft('maxNapMin', Math.min(240, draft.maxNapMin + 15))}
                >
                  +15
                </button>
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Max daytime feed gap</strong>
                <span>Protects daily volume</span>
              </div>
              <div className="sched-stepper">
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Shorter max feed gap"
                  onClick={() =>
                    patchDraft('maxFeedGapMin', Math.max(120, draft.maxFeedGapMin - 15))
                  }
                >
                  −15
                </button>
                <span className="sched-stepper-val">
                  {formatScheduleDuration(draft.maxFeedGapMin)}
                </span>
                <button
                  type="button"
                  className="sched-stepper-btn"
                  aria-label="Longer max feed gap"
                  onClick={() =>
                    patchDraft('maxFeedGapMin', Math.min(270, draft.maxFeedGapMin + 15))
                  }
                >
                  +15
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="card" aria-label="Live ideal day preview">
          <div className="rn-head">
            <h2 className="rn-phase-label">Live Ideal Day Preview</h2>
            <span className="card-sub">Updates as you tweak</span>
          </div>
          <div>
            {previewRows.map((row) => (
              <div key={row.id} className="settings-preview-row">
                <strong>{row.label}</strong>
                <span>
                  <span className="sched-num">
                    {formatMinutesClock(row.startMin)}
                    {row.endMin !== null ? `–${formatMinutesClock(row.endMin)}` : ''}
                  </span>
                  {row.volumeMl !== null && (
                    <span className="sched-num"> · {formatVol(row.volumeMl, volUnit)}</span>
                  )}
                  {row.volumeMl === null && row.note && (
                    <span style={{ color: 'var(--text-muted)' }}> · {row.note}</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>

        <div className={`settings-save-bar${dirty ? ' is-sticky' : ''}`}>
          <button
            type="button"
            className="sched-btn sched-btn-secondary"
            onClick={() => onNavigate('dashboard')}
          >
            Cancel
          </button>
          <button
            type="button"
            className="sched-btn sched-btn-primary"
            disabled={updateMut.isPending}
            onClick={handleSave}
          >
            {updateMut.isPending ? 'Saving…' : 'Save Targets'}
          </button>
        </div>
      </main>
    </div>
  );
}
