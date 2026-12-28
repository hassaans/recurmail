import type { Weekday } from "@recurmail/core";
import {
  describeRepeat,
  describeTimes,
  formatWallTime,
  type OrdinalPosition,
  parseRule,
  type RuleFields,
  repeatsWithinDay,
  sortWeekdays,
  WEEKDAY_ORDER,
} from "../describe-rule";
import {
  canonicalTimeZoneId,
  isKnownTimeZone,
  timeZoneRegionName,
  zoneDate,
} from "./time-zones";

// Custom repeat builder: "Every [N] [days|weeks|months|years]" with an optional
// end. The builder owns a small structured state and converts to and from the
// iCalendar rule the API stores; the rule text itself never reaches the UI.

export type IntervalUnit = "days" | "weeks" | "months" | "years";
export type MonthlyMode = "day" | "weekday";
export type EndsMode = "never" | "on" | "after";

export const INTERVAL_UNITS: {
  key: IntervalUnit;
  singular: string;
  plural: string;
}[] = [
  { key: "days", singular: "day", plural: "days" },
  { key: "weeks", singular: "week", plural: "weeks" },
  { key: "months", singular: "month", plural: "months" },
  { key: "years", singular: "year", plural: "years" },
];

export interface CustomRule {
  /** Repeat every `interval` units; 1 or more. */
  interval: number;
  unit: IntervalUnit;
  /** Weeks: which days. */
  days: Weekday[];
  /** Months: a fixed day of the month, or an ordinal weekday. */
  monthlyMode: MonthlyMode;
  /** Months (day mode) and years: day of the month, 1–31. */
  monthDay: number;
  /** Months (weekday mode): first … fourth or last. */
  ordinal: OrdinalPosition;
  /** Months (weekday mode): which weekday. */
  weekday: Weekday;
  /** Years: month, 1–12. */
  month: number;
  ends: EndsMode;
  /** Ends "on": YYYY-MM-DD in the schedule's zone. */
  endDate: string;
  /** Ends "after": number of sends, 1 or more. */
  endCount: number;
  /**
   * Floating start (YYYYMMDDTHHMMSS, wall time in the schedule's zone) kept
   * from a saved rule so the interval cycle and send count stay anchored.
   */
  anchor?: string;
}

const FREQ_BY_UNIT: Record<IntervalUnit, string> = {
  days: "DAILY",
  weeks: "WEEKLY",
  months: "MONTHLY",
  years: "YEARLY",
};

const UNIT_BY_FREQ: Record<string, IntervalUnit> = {
  DAILY: "days",
  WEEKLY: "weeks",
  MONTHLY: "months",
  YEARLY: "years",
};

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** "YYYY-MM-DD" for a UTC calendar date built from year, month (1–12) and day. */
function isoDate(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Parses "HH:MM"; invalid text returns null. */
export function parseClock(
  time: string,
): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** Whether `time` is a complete "HH:MM" value. */
export function isClockTime(time: string): boolean {
  return parseClock(time) !== null;
}

/** "2026-10-31" → "Oct 31, 2026". Invalid text is returned unchanged. */
export function formatDateWords(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

/** A sensible starting point when the user switches to Custom. */
export function defaultCustomRule(now: Date, timeZone: string): CustomRule {
  const today = zoneDate(now, timeZone);
  return {
    interval: 2,
    unit: "weeks",
    days: [today.weekday],
    monthlyMode: "day",
    monthDay: today.day,
    ordinal: 1,
    weekday: today.weekday,
    month: today.month,
    ends: "never",
    endDate: isoDate(today.year, today.month + 1, today.day),
    endCount: 10,
  };
}

/**
 * The date part of a fresh anchor: today in `timeZone` when the chosen time is
 * still ahead, otherwise tomorrow, so a send count only covers future sends.
 */
function freshAnchorDate(
  now: Date,
  timeZone: string,
  clock: { hour: number; minute: number },
): string {
  const today = zoneDate(now, timeZone);
  const ahead =
    clock.hour > today.hour ||
    (clock.hour === today.hour && clock.minute > today.minute);
  const date = new Date(
    Date.UTC(today.year, today.month - 1, today.day + (ahead ? 0 : 1)),
  );
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

/** The fields that say how often and on which dates the builder state repeats. */
function customRepeatFields(custom: CustomRule): RuleFields {
  const interval = Math.max(1, Math.floor(custom.interval || 1));
  const fields: RuleFields = { FREQ: FREQ_BY_UNIT[custom.unit] };
  if (interval > 1) fields.INTERVAL = String(interval);
  if (custom.unit === "weeks") {
    const days = sortWeekdays(custom.days);
    if (days.length > 0) fields.BYDAY = days.join(",");
  } else if (custom.unit === "months") {
    if (custom.monthlyMode === "weekday")
      fields.BYDAY = `${custom.ordinal}${custom.weekday}`;
    else fields.BYMONTHDAY = String(custom.monthDay);
  } else if (custom.unit === "years") {
    fields.BYMONTH = String(custom.month);
    fields.BYMONTHDAY = String(custom.monthDay);
  }
  return fields;
}

/**
 * The rule text for the builder state, or "" when the state cannot form a rule
 * (an invalid time). A floating DTSTART line is included whenever the interval
 * or send count depends on a stable anchor.
 */
export function buildCustomRule(
  custom: CustomRule,
  time: string,
  timeZone: string,
  now: Date = new Date(),
): string {
  const clock = parseClock(time);
  if (!clock) return "";
  const repeat = customRepeatFields(custom);
  const fields = Object.entries(repeat).map(
    ([key, value]) => `${key}=${value}`,
  );
  fields.push(`BYHOUR=${clock.hour}`, `BYMINUTE=${clock.minute}`, "BYSECOND=0");
  if (custom.ends === "on" && /^\d{4}-\d{2}-\d{2}$/.test(custom.endDate)) {
    fields.push(`UNTIL=${custom.endDate.replace(/-/g, "")}T235959`);
  } else if (custom.ends === "after") {
    fields.push(`COUNT=${Math.max(1, Math.floor(custom.endCount || 1))}`);
  }
  const body = fields.join(";");
  if (!repeat.INTERVAL && custom.ends !== "after") return body;
  const anchorDate =
    custom.anchor?.slice(0, 8) ?? freshAnchorDate(now, timeZone, clock);
  const anchor = `${anchorDate}T${pad(clock.hour)}${pad(clock.minute)}00`;
  return `DTSTART:${anchor}\nRRULE:${body}`;
}

/** Splits a saved rule into its optional DTSTART line and the RRULE body. */
export function ruleLines(
  rule: string,
): { start: string | null; body: string } | null {
  const lines = rule
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > 2) return null;
  const start = /^DTSTART/i.test(lines[0]) ? lines[0] : null;
  const rest = start ? lines.slice(1) : lines;
  if (rest.length !== 1) return null;
  return { start, body: rest[0].replace(/^RRULE:/i, "") };
}

/** A floating "YYYYMMDDTHHMMSS" anchor in `timeZone` for a DTSTART line, or null. */
export function anchorFromStart(
  start: string,
  timeZone: string,
): string | null {
  const match = /^DTSTART(?:;TZID=([^:;]+))?:(\d{8})(?:T(\d{6})(Z?))?$/i.exec(
    start,
  );
  if (!match) return null;
  const [, tzid, date, clock, utc] = match;
  if (tzid && utc) return null;
  if (tzid) {
    if (!isKnownTimeZone(tzid)) return null;
    if (canonicalTimeZoneId(tzid) !== canonicalTimeZoneId(timeZone))
      return null;
  }
  if (utc) {
    const instant = new Date(
      Date.UTC(
        Number(date.slice(0, 4)),
        Number(date.slice(4, 6)) - 1,
        Number(date.slice(6, 8)),
        Number(clock.slice(0, 2)),
        Number(clock.slice(2, 4)),
        Number(clock.slice(4, 6)),
      ),
    );
    const wall = zoneDate(instant, timeZone);
    return `${pad(wall.year, 4)}${pad(wall.month)}${pad(wall.day)}T${pad(wall.hour)}${pad(wall.minute)}00`;
  }
  return `${date}T${clock ?? "000000"}`;
}

/** "YYYY-MM-DD" for an UNTIL value, converting UTC instants to the zone's date. */
function endDateFromUntil(until: string, timeZone: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/i.exec(
    until,
  );
  if (!match) return null;
  const [, year, month, day, hour, minute, second, utc] = match;
  if (utc) {
    const wall = zoneDate(
      new Date(
        Date.UTC(
          Number(year),
          Number(month) - 1,
          Number(day),
          Number(hour),
          Number(minute),
          Number(second),
        ),
      ),
      timeZone,
    );
    return isoDate(wall.year, wall.month, wall.day);
  }
  return `${year}-${month}-${day}`;
}

const BUILDER_KEYS = new Set([
  "FREQ",
  "INTERVAL",
  "BYDAY",
  "BYMONTHDAY",
  "BYMONTH",
  "BYHOUR",
  "BYMINUTE",
  "BYSECOND",
  "COUNT",
  "UNTIL",
  "WKST",
]);

function singleInteger(
  value: string | undefined,
  min: number,
  max: number,
): number | null | undefined {
  if (value === undefined) return undefined;
  if (!/^-?\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/**
 * Builder state for a saved rule, or null when the builder cannot represent it
 * (several times a day, BYSETPOS, mixed day lists, hourly rules and so on).
 * The send time is read separately with localTimeFromRule.
 */
export function customFromRule(
  rule: string,
  timeZone: string,
  now: Date = new Date(),
): CustomRule | null {
  const lines = ruleLines(rule);
  if (!lines) return null;
  const fields = parseRule(lines.body);
  if (Object.keys(fields).some((key) => !BUILDER_KEYS.has(key))) return null;
  if (fields.WKST !== undefined && fields.WKST !== "MO") return null;
  const unit = UNIT_BY_FREQ[fields.FREQ ?? ""];
  if (!unit) return null;
  const interval = singleInteger(fields.INTERVAL, 1, 999);
  if (interval === null) return null;
  for (const key of ["BYHOUR", "BYMINUTE", "BYSECOND"]) {
    if (fields[key] !== undefined && !/^\d+$/.test(fields[key])) return null;
  }
  if (fields.BYSECOND !== undefined && Number(fields.BYSECOND) !== 0)
    return null;
  if (fields.COUNT !== undefined && fields.UNTIL !== undefined) return null;
  const count = singleInteger(fields.COUNT, 1, 999);
  if (count === null) return null;
  let endDate: string | null = null;
  if (fields.UNTIL !== undefined) {
    endDate = endDateFromUntil(fields.UNTIL, timeZone);
    if (!endDate) return null;
  }
  let anchor: string | undefined;
  if (lines.start) {
    const parsed = anchorFromStart(lines.start, timeZone);
    if (!parsed) return null;
    anchor = parsed;
  }
  const custom: CustomRule = {
    ...defaultCustomRule(now, timeZone),
    interval: interval ?? 1,
    unit,
    anchor,
    ends: count !== undefined ? "after" : endDate ? "on" : "never",
  };
  if (count !== undefined) custom.endCount = count;
  if (endDate) custom.endDate = endDate;
  const byDay = fields.BYDAY?.split(",") ?? [];
  const monthDay = singleInteger(fields.BYMONTHDAY, 1, 31);
  const month = singleInteger(fields.BYMONTH, 1, 12);
  if (monthDay === null || month === null) return null;
  if (unit === "days") {
    if (byDay.length > 0 || monthDay !== undefined || month !== undefined)
      return null;
    return custom;
  }
  if (unit === "weeks") {
    if (byDay.length === 0 || monthDay !== undefined || month !== undefined)
      return null;
    if (!byDay.every((day) => WEEKDAY_ORDER.includes(day as Weekday)))
      return null;
    custom.days = sortWeekdays(byDay as Weekday[]);
    return custom;
  }
  if (unit === "months") {
    if (month !== undefined) return null;
    if (monthDay !== undefined) {
      if (byDay.length > 0) return null;
      custom.monthlyMode = "day";
      custom.monthDay = monthDay;
      return custom;
    }
    if (byDay.length !== 1) return null;
    const match = /^(-?\d)(MO|TU|WE|TH|FR|SA|SU)$/.exec(byDay[0]);
    if (!match) return null;
    const position = Number(match[1]);
    if (![1, 2, 3, 4, -1].includes(position)) return null;
    custom.monthlyMode = "weekday";
    custom.ordinal = position as OrdinalPosition;
    custom.weekday = match[2] as Weekday;
    return custom;
  }
  if (byDay.length > 0 || monthDay === undefined || month === undefined)
    return null;
  custom.monthDay = monthDay;
  custom.month = month;
  return custom;
}

function endsText(custom: Pick<CustomRule, "ends" | "endDate" | "endCount">) {
  if (custom.ends === "on" && custom.endDate)
    return `, until ${formatDateWords(custom.endDate)}`;
  if (custom.ends === "after")
    return `, for ${custom.endCount} send${custom.endCount === 1 ? "" : "s"}`;
  return "";
}

export const PICK_A_DAY = "Pick at least one day";

/** "Every 2 weeks on Monday and Friday at 9:00 AM, Pakistan Time, for 10 sends". */
export function describeCustomRule(
  custom: CustomRule,
  time: string,
  timeZone: string,
  at: Date = new Date(),
): string {
  if (custom.unit === "weeks" && custom.days.length === 0) return PICK_A_DAY;
  const head = describeRepeat(customRepeatFields(custom), "every-day-name");
  const zone = timeZoneRegionName(timeZone, at);
  return `${head} at ${formatWallTime(time)}, ${zone}${endsText(custom)}`;
}

/**
 * Plain-English reading of any rule the API accepts, for schedules the builder
 * cannot edit. Never returns rule syntax.
 */
export function describeRuleText(
  rule: string,
  timeZone: string,
  at: Date = new Date(),
): string {
  const fields = parseRule(rule);
  const lines = ruleLines(rule);
  const anchor = lines?.start ? anchorFromStart(lines.start, timeZone) : null;
  const times =
    describeTimes(fields) ??
    (anchor && !repeatsWithinDay(fields)
      ? formatWallTime(`${anchor.slice(9, 11)}:${anchor.slice(11, 13)}`)
      : null);
  const repeat = describeRepeat(fields, "every-day-name");
  let text = `${repeat}${times ? ` at ${times}` : ""}, ${timeZoneRegionName(timeZone, at)}`;
  if (anchor) {
    const startDate = `${anchor.slice(0, 4)}-${anchor.slice(4, 6)}-${anchor.slice(6, 8)}`;
    const today = zoneDate(at, timeZone);
    if (startDate > isoDate(today.year, today.month, today.day))
      text += `, starting ${formatDateWords(startDate)}`;
  }
  if (fields.COUNT) {
    text += endsText({
      ends: "after",
      endDate: "",
      endCount: Number(fields.COUNT),
    });
  } else if (fields.UNTIL) {
    const endDate = endDateFromUntil(fields.UNTIL, timeZone);
    if (endDate) text += endsText({ ends: "on", endDate, endCount: 0 });
  }
  return text;
}
