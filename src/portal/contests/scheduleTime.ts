import type { ContestDraft } from "./types";

export type SchedulePatch = Pick<ContestDraft, "opensAt" | "closesAt" | "durationMinutes">;

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Return the current local wall-clock time rounded down to the start of the minute. */
export function currentMinute(): Date {
  const now = new Date();
  now.setSeconds(0, 0);
  return now;
}

/** Format a local Date as `YYYY-MM-DDTHH:MM` for contest schedule inputs. */
export function toLocalDateTimeValue(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Parse `YYYY-MM-DDTHH:MM` (or ISO timestamps) strictly in local time. */
export function parseLocalDateTimeValue(value: string): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (match) {
    const [, y, m, d, hh, mm, ss] = match;
    const parsed = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      ss ? Number(ss) : 0,
      0,
    );
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const fallback = new Date(value);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

/** Default new contest schedule: opens in 5 minutes, 2-hour availability window, 60-minute attempt. */
export function defaultContestSchedule(now = currentMinute()): SchedulePatch {
  const start = new Date(now.getTime() + 5 * 60_000);
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + 2 * 3_600_000);
  return {
    opensAt: toLocalDateTimeValue(start),
    closesAt: toLocalDateTimeValue(end),
    durationMinutes: 60,
  };
}
