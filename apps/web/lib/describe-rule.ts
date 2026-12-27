import type { Weekday } from "@recurmail/core";

// The one place that turns a repeat rule into words. The dashboard and history
// (schedule-time.ts) and the editor (schedule-editor.ts) both read from here
// and only add what each of them shows around it: a zone, an end, a start date.
//
// Keep this module free of time-zone tables: the dashboard list loads it.

export const WEEKDAYS: { key: Weekday; name: string; letter: string }[] = [
  { key: "MO", name: "Monday", letter: "M" },
  { key: "TU", name: "Tuesday", letter: "T" },
  { key: "WE", name: "Wednesday", letter: "W" },
  { key: "TH", name: "Thursday", letter: "T" },
  { key: "FR", name: "Friday", letter: "F" },
  { key: "SA", name: "Saturday", letter: "S" },
  { key: "SU", name: "Sunday", letter: "S" },
];

export const WEEKDAY_ORDER: Weekday[] = WEEKDAYS.map((day) => day.key);

export type OrdinalPosition = 1 | 2 | 3 | 4 | -1;

export const ORDINAL_POSITIONS: { value: OrdinalPosition; name: string }[] = [
  { value: 1, name: "first" },
  { value: 2, name: "second" },
  { value: 3, name: "third" },
  { value: 4, name: "fourth" },
  { value: -1, name: "last" },
];

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const UNIT_NAMES: Record<string, string> = {
  SECONDLY: "second",
  MINUTELY: "minute",
  HOURLY: "hour",
  DAILY: "day",
  WEEKLY: "week",
  MONTHLY: "month",
  YEARLY: "year",
};

/** The parts of a rule that choose dates, in the order they are described. */
const DATE_KEYS = [
  "BYMONTH",
  "BYWEEKNO",
  "BYYEARDAY",
  "BYMONTHDAY",
  "BYDAY",
  "BYSETPOS",
];

/** RRULE fields by upper-case name. */
export type RuleFields = Record<string, string>;

/** The RRULE fields of a rule, with or without DTSTART and the RRULE: prefix. */
export function parseRule(rule: string): RuleFields {
  const line =
    rule.split(/\r?\n/).find((part) => /^RRULE:/i.test(part)) ?? rule;
  return Object.fromEntries(
    line
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((field) => {
        const [key, value] = field.split("=", 2);
        return [key?.toUpperCase(), value ?? ""];
      }),
  );
}

export function sortWeekdays(days: readonly Weekday[]): Weekday[] {
  return WEEKDAY_ORDER.filter((day) => days.includes(day));
}

/** The days of a BYDAY made only of plain weekdays (no "-1FR"), else null. */
function plainWeekdays(byDay: string): Weekday[] | null {
  const days = byDay.split(",") as Weekday[];
  return days.every((day) => WEEKDAY_ORDER.includes(day))
    ? sortWeekdays(days)
    : null;
}

/** Whether a rule is simply every day or every weekday, however it says so. */
export function dailyPattern(fields: RuleFields): "day" | "weekday" | null {
  if (Number(fields.INTERVAL ?? "1") > 1) return null;
  const keys = DATE_KEYS.filter((key) => fields[key]).join();
  if (fields.FREQ === "DAILY" && keys === "") return "day";
  if (fields.FREQ !== "WEEKLY" || keys !== "BYDAY") return null;
  const days = plainWeekdays(fields.BYDAY);
  if (days?.length === 7) return "day";
  return days?.join() === "MO,TU,WE,TH,FR" ? "weekday" : null;
}

/** "Monday", "Monday and Friday", "Monday, Wednesday and Friday". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function ordinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[(day % 10) as 1 | 2 | 3] ?? "th";
  return `${day}${suffix}`;
}

/** "09:05" → "9:05 AM". Invalid input is returned unchanged. */
export function formatWallTime(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const hour = Number(match[1]);
  const minute = match[2];
  if (hour > 23 || Number(minute) > 59) return time;
  const suffix = hour < 12 ? "AM" : "PM";
  const twelveHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelveHour}:${minute} ${suffix}`;
}

function weekdayName(key: string): string {
  return WEEKDAYS.find((day) => day.key === key)?.name ?? key;
}

function monthName(month: string): string {
  return MONTH_NAMES[Number(month) - 1] ?? month;
}

function describeMonthDay(value: string): string {
  const number = Number(value);
  if (Number.isNaN(number)) return value;
  if (number === -1) return "last day";
  if (number < 0) return `${ordinal(-number)}-to-last day`;
  return ordinal(number);
}

function describeByDay(value: string): string {
  const match = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/i.exec(value);
  if (!match) return value;
  const name = weekdayName(match[2].toUpperCase());
  if (!match[1]) return name;
  const position = Number(match[1]);
  const named = ORDINAL_POSITIONS.find((item) => item.value === position);
  if (named) return `the ${named.name} ${name}`;
  if (position < 0) return `the ${ordinal(-position)}-to-last ${name}`;
  return `the ${ordinal(position)} ${name}`;
}

/**
 * When a rule repeats, in plain words and without a time: "Every weekday",
 * "On the last Friday of every month", "Every year on March 14". Reads any rule
 * the API accepts and never returns rule syntax.
 *
 * `weekly` picks the wording for named days every week, the only wording that
 * differs by surface: "Every week on Monday" (dashboard and history) or "Every
 * Monday" (editor).
 */
export function describeRepeat(
  fields: RuleFields,
  weekly: "every-week-on" | "every-day-name" = "every-week-on",
): string {
  const unit = UNIT_NAMES[fields.FREQ ?? ""];
  if (!unit) return "Custom recurring schedule";
  const pattern = dailyPattern(fields);
  if (pattern) return `Every ${pattern}`;

  const interval = Number(fields.INTERVAL ?? "1");
  const every = interval > 1 ? `Every ${interval} ${unit}s` : `Every ${unit}`;
  const keys = DATE_KEYS.filter((key) => fields[key]).join();

  if (fields.FREQ === "WEEKLY" && keys === "BYDAY") {
    const days = plainWeekdays(fields.BYDAY);
    if (days) {
      const names = listNames(days.map(weekdayName));
      return weekly === "every-day-name" && !(interval > 1)
        ? `Every ${names}`
        : `${every} on ${names}`;
    }
  }
  if (fields.FREQ === "MONTHLY") {
    let on: string | null = null;
    if (keys === "BYMONTHDAY" && !fields.BYMONTHDAY.includes(","))
      on = `the ${describeMonthDay(fields.BYMONTHDAY)}`;
    else if (keys === "BYDAY" && /^[+-]?\d+[A-Z]{2}$/i.test(fields.BYDAY))
      on = describeByDay(fields.BYDAY);
    if (on)
      return interval > 1 ? `${every} on ${on}` : `On ${on} of every month`;
  }
  if (
    fields.FREQ === "YEARLY" &&
    keys === "BYMONTH,BYMONTHDAY" &&
    /^\d+$/.test(fields.BYMONTH) &&
    /^\d+$/.test(fields.BYMONTHDAY)
  )
    return `${every} on ${monthName(fields.BYMONTH)} ${Number(fields.BYMONTHDAY)}`;

  const parts = [every];
  const list = (key: string) => fields[key].split(",");
  if (fields.BYMONTH)
    parts.push(`in ${listNames(list("BYMONTH").map(monthName))}`);
  if (fields.BYWEEKNO) parts.push(`in week ${listNames(list("BYWEEKNO"))}`);
  if (fields.BYYEARDAY)
    parts.push(`on day ${listNames(list("BYYEARDAY"))} of the year`);
  if (fields.BYMONTHDAY)
    parts.push(`on the ${listNames(list("BYMONTHDAY").map(describeMonthDay))}`);
  if (fields.BYDAY)
    parts.push(`on ${listNames(list("BYDAY").map(describeByDay))}`);
  if (fields.BYSETPOS) {
    const positions = list("BYSETPOS").map((position) =>
      position === "-1" ? "last" : ordinal(Number(position)),
    );
    parts.push(`keeping only the ${listNames(positions)} match`);
  }
  return parts.join(" ");
}

/**
 * The times a rule names itself: "9:00 AM", "9:00 AM and 5:00 PM". Null when it
 * names none, so the caller can take the time from the start or next send.
 */
export function describeTimes(fields: RuleFields): string | null {
  if (!fields.BYHOUR) return null;
  const times: string[] = [];
  for (const hour of fields.BYHOUR.split(",")) {
    for (const minute of (fields.BYMINUTE || "0").split(",")) {
      const time = `${hour}:${minute.padStart(2, "0")}`;
      const words = formatWallTime(time);
      if (words === time) return null;
      times.push(words);
    }
  }
  return listNames(times);
}

/** Hourly and faster rules have no single time of day to fall back to. */
export function repeatsWithinDay(fields: RuleFields): boolean {
  return ["HOURLY", "MINUTELY", "SECONDLY"].includes(fields.FREQ ?? "");
}
