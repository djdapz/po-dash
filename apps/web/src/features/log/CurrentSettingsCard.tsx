import type { ChildProfile, StickyLeftoverAction } from '@po/shared';

interface CurrentSettingsCardProps {
  child: ChildProfile | undefined;
  settingsOpen: boolean;
  defaultLeftoverAction: StickyLeftoverAction;
  fortKcal: number | null;
  bottleType: string | null;
  nippleType: string | null;
  effectiveLeftoverMl: number;
  onToggleOpen: () => void;
  onInteract: () => void;
  onChangeDefaultLeftoverAction: (action: StickyLeftoverAction) => void;
  onSyncFeedLeftoverAction: (action: StickyLeftoverAction) => void;
  onChangeFortKcal: (kcal: number | null) => void;
  onChangeBottleType: (bottleType: string | null) => void;
  onChangeNippleType: (nippleType: string | null) => void;
}

export function CurrentSettingsCard({
  child,
  settingsOpen,
  defaultLeftoverAction,
  fortKcal,
  bottleType,
  nippleType,
  effectiveLeftoverMl,
  onToggleOpen,
  onInteract,
  onChangeDefaultLeftoverAction,
  onSyncFeedLeftoverAction,
  onChangeFortKcal,
  onChangeBottleType,
  onChangeNippleType,
}: CurrentSettingsCardProps) {
  return (
    <section
      className="card log-settings-card"
      onChange={onInteract}
      onClick={onInteract}
    >
      <button
        type="button"
        className="log-settings-toggle"
        aria-expanded={settingsOpen}
        onClick={onToggleOpen}
      >
        <div className="log-settings-summary-wrap">
          <div className="log-settings-heading-row">
            <h2 className="log-settings-heading">Current Settings</h2>
          </div>
          <span className="log-settings-summary">
            {defaultLeftoverAction === 'tubed' ? 'Tubed' : 'Discarded'} • {fortKcal ? `${fortKcal} kcal` : 'Unrecorded'} • {bottleType ?? '—'} • Nipple {nippleType ?? '—'}
          </span>
        </div>
        <span className="log-settings-chevron" aria-hidden="true">
          {settingsOpen ? '▴' : '▾'}
        </span>
      </button>

      {settingsOpen && (
        <div className="log-settings-body">
          <p className="log-settings-note">Synced across devices. Changes carry forward automatically.</p>

          <div className="log-setting-row">
            <span className="log-label">Default leftover action</span>
            <div className="log-seg-group">
              {(['discarded', 'tubed'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={defaultLeftoverAction === opt ? 'log-seg-btn active' : 'log-seg-btn'}
                  onClick={() => {
                    onChangeDefaultLeftoverAction(opt);
                    if (opt === 'tubed' || effectiveLeftoverMl === 0) onSyncFeedLeftoverAction(opt);
                  }}
                >
                  {opt === 'discarded' ? 'Discarded' : 'Tubed'}
                </button>
              ))}
            </div>
          </div>

          <div className="log-setting-row">
            <span className="log-label">Milk Fortification</span>
            <div className="log-seg-group">
              {([
                { value: 20, label: 'None (20 cal)' },
                { value: 22, label: '22 cal' },
                { value: 24, label: '24 cal' },
              ]).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={fortKcal === opt.value ? 'log-seg-btn active' : 'log-seg-btn'}
                  onClick={() => onChangeFortKcal(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="log-setting-grid">
            <div className="log-setting-row">
              <span className="log-label">Bottle</span>
              <div className="log-seg-group">
                {['Narrow', 'Wide'].map((bt) => (
                  <button
                    key={bt}
                    type="button"
                    className={bottleType === bt ? 'log-seg-btn active' : 'log-seg-btn'}
                    onClick={() => onChangeBottleType(bt)}
                  >
                    {bt}
                  </button>
                ))}
              </div>
            </div>
            <div className="log-setting-row">
              <span className="log-label">Nipple</span>
              <div className="log-seg-group">
                {['P', 'T', '1'].map((nt) => (
                  <button
                    key={nt}
                    type="button"
                    className={nippleType === nt ? 'log-seg-btn active' : 'log-seg-btn'}
                    onClick={() => onChangeNippleType(nt)}
                  >
                    {nt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {child &&
            (defaultLeftoverAction !== child.defaultLeftoverAction ||
              fortKcal !== child.defaultFortificationKcal ||
              bottleType !== child.defaultBottleType ||
              nippleType !== child.defaultNippleType) && (
              <button
                type="button"
                className="log-reset-settings-btn"
                onClick={() => {
                  onChangeDefaultLeftoverAction(child.defaultLeftoverAction);
                  if (effectiveLeftoverMl === 0) onSyncFeedLeftoverAction(child.defaultLeftoverAction);
                  onChangeFortKcal(child.defaultFortificationKcal);
                  onChangeBottleType(child.defaultBottleType);
                  onChangeNippleType(child.defaultNippleType);
                }}
              >
                Reset to saved defaults
              </button>
            )}
        </div>
      )}
    </section>
  );
}
