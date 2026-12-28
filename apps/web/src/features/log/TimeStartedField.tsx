import { TIME_PRESETS, type TimeMode } from './logMath';

interface TimeStartedFieldProps {
  timeMode: TimeMode;
  minutesAgo: number;
  customTime: string;
  customDate: string;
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
  timePreviewLabel,
  onChangeTimeMode,
  onChangeMinutesAgo,
  onChangeCustomTime,
  onChangeCustomDate,
}: TimeStartedFieldProps) {
  return (
    <div className="log-field">
      <div className="log-field-head">
        <span className="log-label">Time Started</span>
        <span className="log-time-preview">{timePreviewLabel}</span>
      </div>

      <div className="log-chips log-chips-tight">
        {TIME_PRESETS.map((p) => {
          const active = p.auto ? timeMode === 'auto45' : timeMode === 'slider' && minutesAgo === p.min;
          return (
            <button
              key={p.label}
              type="button"
              className={active ? 'log-chip active' : 'log-chip'}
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
          className={timeMode === 'custom' ? 'log-chip active' : 'log-chip'}
          onClick={() => onChangeTimeMode('custom')}
        >
          Custom
        </button>
      </div>

      {timeMode !== 'custom' ? (
        <div className="log-time-slider-wrap">
          <input
            type="range"
            className="log-time-slider"
            min={5}
            max={120}
            step={5}
            value={minutesAgo}
            aria-label="Minutes since feed started"
            onChange={(e) => {
              onChangeMinutesAgo(Number(e.target.value));
              onChangeTimeMode('slider');
            }}
          />
          <div className="log-time-slider-ticks" aria-hidden="true">
            <span style={{ left: '0%' }}>5m</span>
            <span style={{ left: '21.74%', transform: 'translateX(-50%)' }}>30m</span>
            <span style={{ left: '47.83%', transform: 'translateX(-50%)' }}>1h</span>
            <span style={{ left: '73.91%', transform: 'translateX(-50%)' }}>1h 30m</span>
            <span style={{ right: '0%' }}>2h</span>
          </div>
        </div>
      ) : (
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
      )}
    </div>
  );
}
