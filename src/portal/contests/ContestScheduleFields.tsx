import { useId } from "react";
import {
  currentMinute,
  pad2,
  parseLocalDateTimeValue,
  toLocalDateTimeValue,
} from "./scheduleTime";
import type { ContestDraft } from "./types";

type Props = {
  opensAt: string;
  closesAt: string;
  durationMinutes: number;
  disabled?: boolean;
  onChange: (values: Partial<ContestDraft>) => void;
};

const STANDARD_MINUTES = Array.from({ length: 12 }, (_, idx) => idx * 5);
const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DURATION_PRESETS = [15, 30, 60, 90, 120];
const CLOSE_WINDOW_PRESETS = [
  { label: "+30 min", minutes: 30 },
  { label: "+1 hr", minutes: 60 },
  { label: "+2 hrs", minutes: 120 },
  { label: "+24 hrs", minutes: 24 * 60 },
  { label: "+7 days", minutes: 7 * 24 * 60 },
];

function splitParts(value: string): {
  datePart: string;
  hour12: number;
  minute: number;
  period: "AM" | "PM";
} {
  const parsed = parseLocalDateTimeValue(value) ?? new Date();
  const h24 = parsed.getHours();
  return {
    datePart: `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`,
    hour12: h24 % 12 === 0 ? 12 : h24 % 12,
    minute: parsed.getMinutes(),
    period: h24 >= 12 ? "PM" : "AM",
  };
}

function combineParts(datePart: string, hour12: number, minute: number, period: "AM" | "PM"): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return null;
  const [, y, m, d] = match;
  let hour24 = hour12 % 12;
  if (period === "PM") hour24 += 12;
  const combined = new Date(Number(y), Number(m) - 1, Number(d), hour24, minute, 0, 0);
  return Number.isNaN(combined.getTime()) ? null : combined;
}

function formatWindowDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const days = Math.floor(minutes / (24 * 60));
  const remHours = Math.floor((minutes % (24 * 60)) / 60);
  const remMinutes = minutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (remHours > 0) parts.push(`${remHours}h`);
  if (remMinutes > 0) parts.push(`${remMinutes}m`);
  return parts.join(" ");
}

type DateTimeRowProps = {
  label: string;
  value: string;
  disabled?: boolean;
  onChangeDate: (next: Date) => void;
};

function DateTimeRow({ label, value, disabled, onChangeDate }: DateTimeRowProps) {
  const dateId = useId();
  const { datePart, hour12, minute, period } = splitParts(value);
  const minuteOptions = STANDARD_MINUTES.includes(minute)
    ? STANDARD_MINUTES
    : [...STANDARD_MINUTES, minute].sort((a, b) => a - b);

  const emit = (nextDate: string, nextHour: number, nextMinute: number, nextPeriod: "AM" | "PM") => {
    const combined = combineParts(nextDate, nextHour, nextMinute, nextPeriod);
    if (combined) onChangeDate(combined);
  };

  return (
    <div className="contest-datetime-row">
      <div className="contest-date-cell">
        <span className="contest-field-hint">Date</span>
        <input
          id={dateId}
          type="date"
          aria-label={`${label} date`}
          disabled={disabled}
          value={datePart}
          onChange={(e) => emit(e.target.value, hour12, minute, period)}
        />
      </div>
      <div className="contest-time-group" role="group" aria-label={`${label} time`}>
        <div className="contest-time-cell">
          <span className="contest-field-hint">Hour</span>
          <select
            aria-label={`${label} hour`}
            disabled={disabled}
            value={hour12}
            onChange={(e) => emit(datePart, Number(e.target.value), minute, period)}
          >
            {HOURS_12.map((h) => (
              <option key={h} value={h}>{h}</option>
            ))}
          </select>
        </div>
        <div className="contest-time-cell">
          <span className="contest-field-hint">Min</span>
          <select
            aria-label={`${label} minute`}
            disabled={disabled}
            value={minute}
            onChange={(e) => emit(datePart, hour12, Number(e.target.value), period)}
          >
            {minuteOptions.map((m) => (
              <option key={m} value={m}>{pad2(m)}</option>
            ))}
          </select>
        </div>
        <div className="contest-time-cell">
          <span className="contest-field-hint">AM/PM</span>
          <select
            aria-label={`${label} period`}
            disabled={disabled}
            value={period}
            onChange={(e) => emit(datePart, hour12, minute, e.target.value as "AM" | "PM")}
          >
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        </div>
      </div>
    </div>
  );
}

/** Intuitive contest schedule editor with quick presets and split date/hour/minute/AM-PM pickers. */
export function ContestScheduleFields({
  opensAt,
  closesAt,
  durationMinutes,
  disabled,
  onChange,
}: Props) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const openDate = parseLocalDateTimeValue(opensAt);
  const closeDate = parseLocalDateTimeValue(closesAt);

  const safeDuration = Number.isFinite(durationMinutes) && durationMinutes >= 1
    ? Math.min(720, Math.round(durationMinutes))
    : 60;

  const existingWindowMs = openDate && closeDate && closeDate.getTime() > openDate.getTime()
    ? Math.max(closeDate.getTime() - openDate.getTime(), safeDuration * 60_000)
    : Math.max(safeDuration, 120) * 60_000;

  const updateOpens = (nextOpen: Date, preserveWindow: boolean) => {
    nextOpen.setSeconds(0, 0);
    const nextOpensAt = toLocalDateTimeValue(nextOpen);
    const minCloseMs = nextOpen.getTime() + safeDuration * 60_000;
    if (preserveWindow || !closeDate || closeDate.getTime() < minCloseMs) {
      const nextClose = new Date(nextOpen.getTime() + Math.max(existingWindowMs, safeDuration * 60_000));
      onChange({ opensAt: nextOpensAt, closesAt: toLocalDateTimeValue(nextClose) });
      return;
    }
    onChange({ opensAt: nextOpensAt });
  };

  const applyStartPreset = (offsetMinutes: number | "tomorrow9") => {
    const base = currentMinute();
    if (offsetMinutes === "tomorrow9") {
      base.setDate(base.getDate() + 1);
      base.setHours(9, 0, 0, 0);
    } else {
      base.setTime(base.getTime() + offsetMinutes * 60_000);
    }
    updateOpens(base, true);
  };

  const applyWindowPreset = (minutes: number) => {
    const anchor = openDate ? new Date(openDate.getTime()) : currentMinute();
    anchor.setSeconds(0, 0);
    const nextClose = new Date(anchor.getTime() + minutes * 60_000);
    const patchValues: Partial<ContestDraft> = {
      opensAt: openDate ? opensAt : toLocalDateTimeValue(anchor),
      closesAt: toLocalDateTimeValue(nextClose),
    };
    if (minutes < safeDuration) {
      patchValues.durationMinutes = Math.max(1, minutes);
    }
    onChange(patchValues);
  };

  const updateDuration = (nextMinutes: number) => {
    const validMinutes = Number.isFinite(nextMinutes)
      ? Math.max(1, Math.min(720, Math.round(nextMinutes)))
      : 1;
    const patchValues: Partial<ContestDraft> = { durationMinutes: validMinutes };
    if (openDate) {
      const minCloseMs = openDate.getTime() + validMinutes * 60_000;
      if (!closeDate || closeDate.getTime() < minCloseMs) {
        patchValues.closesAt = toLocalDateTimeValue(new Date(minCloseMs));
      }
    }
    onChange(patchValues);
  };

  const windowMinutes = openDate && closeDate
    ? Math.round((closeDate.getTime() - openDate.getTime()) / 60_000)
    : 0;
  const scheduleValid = Boolean(openDate && closeDate && windowMinutes >= safeDuration);

  const rangeFormatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <div className="contest-schedule">
      <div className="contest-schedule-block">
        <div className="contest-schedule-header">
          <span className="contest-schedule-title">Opens</span>
          {!disabled && (
            <div className="contest-preset-row">
              <button type="button" className="contest-preset-chip" onClick={() => applyStartPreset(2)}>+2 min</button>
              <button type="button" className="contest-preset-chip" onClick={() => applyStartPreset(5)}>+5 min</button>
              <button type="button" className="contest-preset-chip" onClick={() => applyStartPreset(15)}>+15 min</button>
              <button type="button" className="contest-preset-chip" onClick={() => applyStartPreset(60)}>+1 hr</button>
              <button type="button" className="contest-preset-chip" onClick={() => applyStartPreset("tomorrow9")}>Tomorrow 9 AM</button>
            </div>
          )}
        </div>
        <DateTimeRow
          label="Opens"
          value={opensAt}
          disabled={disabled}
          onChangeDate={(next) => updateOpens(next, false)}
        />
      </div>

      <div className="contest-schedule-block">
        <div className="contest-schedule-header">
          <span className="contest-schedule-title">Closes</span>
          {!disabled && (
            <div className="contest-preset-row">
              {CLOSE_WINDOW_PRESETS.map((preset) => (
                <button
                  key={preset.minutes}
                  type="button"
                  className={`contest-preset-chip${windowMinutes === preset.minutes ? " is-active" : ""}`}
                  onClick={() => applyWindowPreset(preset.minutes)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <DateTimeRow
          label="Closes"
          value={closesAt}
          disabled={disabled}
          onChangeDate={(next) => onChange({ closesAt: toLocalDateTimeValue(next) })}
        />
      </div>

      <div className="contest-schedule-block">
        <div className="contest-schedule-header">
          <span className="contest-schedule-title">Attempt duration (minutes)</span>
          {!disabled && (
            <div className="contest-preset-row">
              {DURATION_PRESETS.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  className={`contest-preset-chip${safeDuration === minutes ? " is-active" : ""}`}
                  onClick={() => updateDuration(minutes)}
                >
                  {minutes}m
                </button>
              ))}
            </div>
          )}
        </div>
        <input
          type="number"
          aria-label="Attempt duration (minutes)"
          required
          min={1}
          max={720}
          disabled={disabled}
          value={durationMinutes || ""}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") {
              onChange({ durationMinutes: 0 });
              return;
            }
            updateDuration(Number(raw));
          }}
        />
      </div>

      <p className={`contest-schedule-summary${!scheduleValid ? " is-invalid" : ""}`}>
        {openDate && closeDate ? (
          scheduleValid ? (
            <>
              <strong>{rangeFormatter.format(openDate)}</strong>
              {" → "}
              <strong>{rangeFormatter.format(closeDate)}</strong>
              {` · ${formatWindowDuration(windowMinutes)} window · ${safeDuration}m attempt (${timeZone})`}
            </>
          ) : (
            `Close time must be at least ${safeDuration} min after open time (${timeZone}).`
          )
        ) : (
          `Times in ${timeZone}.`
        )}
      </p>
    </div>
  );
}
