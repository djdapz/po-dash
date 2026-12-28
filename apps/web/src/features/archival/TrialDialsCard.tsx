import { useMemo, useState } from 'react';
import type { ComputedFeed, DailySummary } from '@po/shared';
import {
  computeTrialDials,
  type ExtraEmesisConfig,
  type TrialDial,
} from '../../lib/archivalMath';
import { formatVol, type VolUnit } from '../../lib/format';

interface TrialDialsCardProps {
  allFeeds: ComputedFeed[];
  daily: DailySummary[];
  timeZone: string;
  volUnit: VolUnit;
  extraEmesis: ExtraEmesisConfig;
}

const ZONE_COLOR: Record<TrialDial['status'], string> = {
  win: 'var(--status-good)',
  mixed: 'var(--status-warn)',
  danger: 'var(--status-danger)',
  waiting: 'var(--border-strong)',
};

const STATUS_LABELS: Record<TrialDial['status'], string> = {
  win: 'Clear Win',
  mixed: 'Mixed',
  danger: 'Re-evaluate',
  waiting: 'Waiting',
};

function fmtDays(d: number): string {
  return `${d >= 10 ? d.toFixed(0) : d.toFixed(1)}d`;
}

function DialSvg({ dial }: { dial: TrialDial }) {
  const cx = 100;
  const cy = 104;
  const r = 72;
  const sw = 15;
  const gap = 0.008;

  const pt = (t: number, rad = r): [number, number] => {
    const ang = Math.PI * (1 - t);
    return [cx + rad * Math.cos(ang), cy - rad * Math.sin(ang)];
  };

  const arcPath = (t0: number, t1: number) => {
    const [x0, y0] = pt(t0);
    const [x1, y1] = pt(t1);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };

  const p1 = (dial.t1 - dial.min) / (dial.max - dial.min);
  const p2 = (dial.t2 - dial.min) / (dial.max - dial.min);
  const dimOpacity = dial.status === 'waiting' ? 0.32 : 0.92;
  const [sx, sy] = pt(0);
  const [ex, ey] = pt(1);
  const [l1x, l1y] = pt(p1, r + 15);
  const [l2x, l2y] = pt(p2, r + 15);

  let needlePoints = '';
  if (dial.value !== null) {
    const tVal = Math.max(0, Math.min(1, (dial.value - dial.min) / (dial.max - dial.min)));
    const ang = Math.PI * (1 - tVal);
    const tipX = cx + (r - 11) * Math.cos(ang);
    const tipY = cy - (r - 11) * Math.sin(ang);
    const tailX = cx - 9 * Math.cos(ang);
    const tailY = cy + 9 * Math.sin(ang);
    const perpX = Math.sin(ang) * 3.2;
    const perpY = Math.cos(ang) * 3.2;
    needlePoints = `${tipX.toFixed(2)},${tipY.toFixed(2)} ${(tailX + perpX).toFixed(2)},${(tailY + perpY).toFixed(2)} ${(tailX - perpX).toFixed(2)},${(tailY - perpY).toFixed(2)}`;
  }

  return (
    <svg className="dial-svg" viewBox="0 0 200 122" role="img" aria-label={`${dial.title}: ${dial.displayValue}`}>
      <g opacity={dimOpacity}>
        <circle cx={sx.toFixed(2)} cy={sy.toFixed(2)} r={sw / 2} fill={ZONE_COLOR[dial.zones[0]]} />
        <circle cx={ex.toFixed(2)} cy={ey.toFixed(2)} r={sw / 2} fill={ZONE_COLOR[dial.zones[2]]} />
        <path d={arcPath(0, p1 - gap)} fill="none" stroke={ZONE_COLOR[dial.zones[0]]} strokeWidth={sw} strokeLinecap="butt" />
        <path d={arcPath(p1 + gap, p2 - gap)} fill="none" stroke={ZONE_COLOR[dial.zones[1]]} strokeWidth={sw} strokeLinecap="butt" />
        <path d={arcPath(p2 + gap, 1)} fill="none" stroke={ZONE_COLOR[dial.zones[2]]} strokeWidth={sw} strokeLinecap="butt" />
      </g>
      <text x={l1x.toFixed(1)} y={l1y.toFixed(1)} textAnchor="middle" dominantBaseline="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="600">
        {dial.t1Label}
      </text>
      <text x={l2x.toFixed(1)} y={l2y.toFixed(1)} textAnchor="middle" dominantBaseline="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="600">
        {dial.t2Label}
      </text>
      {dial.value !== null ? (
        <>
          <polygon points={needlePoints} fill="var(--text-primary)" opacity="0.92" />
          <circle cx={cx} cy={cy} r={7.5} fill={ZONE_COLOR[dial.status]} stroke="var(--bg-subtle)" strokeWidth={2.5} />
        </>
      ) : (
        <circle cx={cx} cy={cy} r={6} fill="var(--border-strong)" stroke="var(--bg-subtle)" strokeWidth={2} />
      )}
    </svg>
  );
}

export function TrialDialsCard({
  allFeeds,
  daily,
  timeZone,
  volUnit,
  extraEmesis,
}: TrialDialsCardProps) {
  const [trialScope, setTrialScope] = useState<'trial' | 'unfort'>('trial');
  const dialsResult = useMemo(
    () => computeTrialDials(allFeeds, daily, trialScope, timeZone, volUnit),
    [allFeeds, daily, trialScope, timeZone, volUnit]
  );

  return (
    <section className="card dials-card" aria-label="Trial Decision Dials">
      <div className="card-header">
        <div>
          <h2>Trial Decision Dials</h2>
          <p className="card-sub">
            {dialsResult
              ? `${dialsResult.label} (${dialsResult.feeds.length} feed${dialsResult.feeds.length === 1 ? '' : 's'} • ~${fmtDays(dialsResult.dayEquivalents)})`
              : 'Tube-free & unfortified trial'}
          </p>
        </div>
        <div className="mini-segmented" role="group" aria-label="Decision dials scope">
          <button
            type="button"
            className={trialScope === 'trial' ? 'mini-seg-btn active' : 'mini-seg-btn'}
            aria-pressed={trialScope === 'trial'}
            onClick={() => setTrialScope('trial')}
          >
            Current Trial
          </button>
          <button
            type="button"
            className={trialScope === 'unfort' ? 'mini-seg-btn active' : 'mini-seg-btn'}
            aria-pressed={trialScope === 'unfort'}
            onClick={() => setTrialScope('unfort')}
          >
            All Unfort.
          </button>
        </div>
      </div>

      <div className="dials-grid">
        {dialsResult?.dials.map((d) => (
          <div key={d.id} className={`dial-tile zone-${d.status}`}>
            <div className="dial-title">{d.title}</div>
            <DialSvg dial={d} />
            <div className="dial-val-row">
              <span className="dial-value">{d.displayValue}</span>
              <span className={`dial-pill ${d.status}`}>{STATUS_LABELS[d.status]}</span>
            </div>
            <div className="dial-detail">{d.detail}</div>
            <div className="dial-goal">{d.goal}</div>
          </div>
        ))}
      </div>

      <div className="clinical-callout">
        <strong>Between-feed emesis estimate:</strong>{' '}
        <strong>~{formatVol(extraEmesis.fort, volUnit)}/day</strong> fortified vs.{' '}
        <strong>~{formatVol(extraEmesis.unfort, volUnit)}/day</strong> unfortified (adjustable in Fortification Impact below).
      </div>
    </section>
  );
}
