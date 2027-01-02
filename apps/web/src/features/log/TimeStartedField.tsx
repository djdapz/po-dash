import { computeCycleDate, getLocalTimeParts } from '@po/shared';
import { formatShortDate } from '../../lib/format';
import { TIME_PRESETS, type TimeMode } from './logMath';

interface TimeStartedFieldProps {
  timeMode: TimeMode;
  minutesAgo: number;
  customTime: string;
  customDate: string;
  resolvedDate: Date;
  timeZone?: string;
  dayStartHour?: number;
  timePreviewLabel: string;
  onChangeTimeMode: (mode: TimeMode) => void;
  onChangeMinutesAgo: (minutes: number) => void;
  onChangeCustomTime: (time: string) => void;
  onChangeCustomDate: (date: string) => void;
}

export function TimeStartedField({
  timeMode,
  minutesAgo,
  customTime,
  customDate,
  resolvedDate,
  timeZone = 'America/Chicago',
  dayStartHour = 7,
  timePreviewLabel,
  onChangeTimeMode,
  onChangeMinutesAgo,
  onChangeCustomTime,
  onChangeCustomDate,
}: TimeStartedFieldProps) {
  const showCycleCue =
    timeMode === 'custom' && getLocalTimeParts(resolvedDate, timeZone).hour < dayStartHour;
  const cycleDateLabel = showCycleCue
    ? formatShortDate(computeCycleDate(resolvedDate, timeZone, dayStartHour))
    : '';

  return (
    <div className="log-field">
      <div className="log-field-head">
        <span className="log-label">Time Started</span>
        <span className="log-time-preview">{timePreviewLabel}</span>
      </div>

      <div className="log-seg-group log-time-seg" role="group" aria-label="Time started presets">
        {TIME_PRESETS.map((p) => {
          const active = p.auto ? timeMode === 'auto45' : timeMode === 'slider' && minutesAgo === p.min;
          return (
            <button
              key={p.label}
              type="button"
              className={active ? 'log-seg-btn active' : 'log-seg-btn'}
              aria-pressed={active}
              onClick={() => {
                onChangeMinutesAgo(p.min);
                onChangeTimeMode(p.auto ? 'auto45' : 'slider');
              }}
            >
              {p.label}
            </button>
          );
        })}
        <button
          type="button"
          className={timeMode === 'custom' ? 'log-seg-btn active' : 'log-seg-btn'}
          aria-pressed={timeMode === 'custom'}
          onClick={() => onChangeTimeMode('custom')}
        >
          Custom
        </button>
      </div>

      {timeMode === 'custom' && (
        <>
          <div className="log-custom-time">
            <div className="log-custom-field">
              <label htmlFor="input-custom-time">Start time</label>
              <input
                id="input-custom-time"
                type="time"
                className="log-text-input"
                value={customTime}
                onChange={(e) => onChangeCustomTime(e.target.value)}
              />
            </div>
            <div className="log-custom-field">
              <label htmlFor="input-custom-date">Feed date</label>
              <input
                id="input-custom-date"
                type="date"
                className="log-text-input"
                value={customDate}
                onChange={(e) => onChangeCustomDate(e.target.value)}
              />
            </div>
          </div>
          {showCycleCue && (
            <p className="log-cycle-cue" role="status">
              Before {dayStartHour}:00 AM — counts toward {cycleDateLabel} feeding cycle.
            </p>
          )}
        </>
      )}
    </div>
  );
}
