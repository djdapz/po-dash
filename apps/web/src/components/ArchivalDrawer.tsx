import { useMemo, useState } from 'react';
import type { ComputedFeed, DailySummary, IntakeGuideline } from '@po/shared';
import { BreakdownCard } from '../features/archival/BreakdownCard';
import { EmesisBySlotCard } from '../features/archival/EmesisBySlotCard';
import { FortificationCard } from '../features/archival/FortificationCard';
import { PoRangesCard } from '../features/archival/PoRangesCard';
import { TrialDialsCard } from '../features/archival/TrialDialsCard';
import {
  loadExtraEmesis,
  sanitizeExtraEmesis,
  saveExtraEmesis,
  type ExtraEmesisConfig,
} from '../lib/archivalMath';
import { getChartPalette } from '../lib/dashboardMath';
import type { VolUnit } from '../lib/format';

interface ArchivalDrawerProps {
  allFeeds: ComputedFeed[];
  daily: DailySummary[];
  range: '7' | '14' | 'all';
  volUnit: VolUnit;
  isDark: boolean;
  guideline: IntakeGuideline;
  dob: string;
  timeZone: string;
}

export function ArchivalDrawer({
  allFeeds,
  daily,
  range,
  volUnit,
  isDark,
  guideline,
  dob,
  timeZone,
}: ArchivalDrawerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [extraEmesis, setExtraEmesis] = useState<ExtraEmesisConfig>(() => loadExtraEmesis());

  const updateExtra = (next: ExtraEmesisConfig) => {
    const clean = {
      unfort: sanitizeExtraEmesis(next.unfort, 0),
      fort: sanitizeExtraEmesis(next.fort, 0),
    };
    setExtraEmesis(clean);
    saveExtraEmesis(clean);
  };

  const palette = getChartPalette(isDark);
  const pillBgColor = isDark ? 'rgba(24, 27, 31, 0.92)' : 'rgba(255, 255, 255, 0.92)';
  const rangeLabel = range === 'all' ? 'All days' : `Last ${range} days`;
  const visibleDays = useMemo(() => (range === 'all' ? daily : daily.slice(-Number(range))), [daily, range]);

  return (
    <details
      className="archive-drawer"
      open={isOpen}
      onToggle={(e) => setIsOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="archive-summary">
        <div className="archive-summary-left">
          <span className="archive-chevron" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 6 15 12 9 18" />
            </svg>
          </span>
          <div>
            <span className="archive-title">Archival &amp; Care Team Analysis</span>
            <span className="archive-sub">
              Trial dials, fortification impact, %PO weaning history, emesis by time &amp; nipple comparison
            </span>
          </div>
        </div>
        <span className="archive-pill">5 tools</span>
      </summary>

      {isOpen && (
        <div className="archive-body">
          <TrialDialsCard
            allFeeds={allFeeds}
            daily={daily}
            timeZone={timeZone}
            volUnit={volUnit}
            extraEmesis={extraEmesis}
          />

          <section className="charts-grid" aria-label="Archival charts">
            <FortificationCard
              allFeeds={allFeeds}
              daily={daily}
              extraEmesis={extraEmesis}
              onUpdateExtraEmesis={updateExtra}
              guideline={guideline}
              dob={dob}
              volUnit={volUnit}
              isDark={isDark}
              palette={palette}
              pillBgColor={pillBgColor}
            />

            <PoRangesCard
              visibleDays={visibleDays}
              daily={daily}
              isDark={isDark}
              palette={palette}
              pillBgColor={pillBgColor}
            />

            <EmesisBySlotCard
              visibleDays={visibleDays}
              timeZone={timeZone}
              volUnit={volUnit}
              rangeLabel={rangeLabel}
              palette={palette}
            />

            <BreakdownCard
              visibleDays={visibleDays}
              volUnit={volUnit}
              rangeLabel={rangeLabel}
            />
          </section>
        </div>
      )}
    </details>
  );
}
