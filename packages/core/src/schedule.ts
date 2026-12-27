import { DateTime, IANAZone } from "luxon";
import type { RRule as RecurrenceRule } from "rrule";
import * as rrule from "rrule";

// Bundlers resolve rrule's ESM entry; native Node/Deno expose its CJS exports
// through default because the CJS bundle does not support named imports.
const rruleExports = rrule as typeof rrule & { default?: typeof rrule };
const { RRule } = rruleExports.default ?? rruleExports;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const LAST_WALL_MS = Date.UTC(9999, 11, 31, 23, 59, 59);
const MAX_RULE_LENGTH = 1000;
/** New rules only; the web editor stops at 999 sends. */
const MAX_COUNT = 1000;
/**
 * Work allowed per evaluation, in periods, candidate times or calendar days
 * scanned. It fits a minutely rule over the 30-day forecast (43,200) and
 * over 130 years of a daily rule that never matches.
 */
const MAX_WORK = 50_000;
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

export type Weekday = (typeof WEEKDAYS)[number];

/** Local wall-clock time; omitted minutes and seconds default to zero. */
export interface PresetTime {
  hour: number;
  minute?: number;
  second?: number;
}

function integer(value: number, min: number, max: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
}

function timeParts(time: PresetTime): string {
  integer(time.hour, 0, 23, "hour");
  integer(time.minute ?? 0, 0, 59, "minute");
  integer(time.second ?? 0, 0, 59, "second");
  return `BYHOUR=${time.hour};BYMINUTE=${time.minute ?? 0};BYSECOND=${time.second ?? 0}`;
}

/** Presets return RRULE strings with explicit local time, usable in any IANA zone. */
export const presets = {
  daily(time: PresetTime): string {
    return `FREQ=DAILY;${timeParts(time)}`;
  },
  weekdays(time: PresetTime): string {
    return `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;${timeParts(time)}`;
  },
  weekly(days: readonly Weekday[], time: PresetTime): string {
    if (days.length === 0 || days.some((day) => !WEEKDAYS.includes(day))) {
      throw new RangeError("weekly requires at least one valid weekday");
    }
    const chosen = WEEKDAYS.filter((day) => days.includes(day));
    return `FREQ=WEEKLY;BYDAY=${chosen.join(",")};${timeParts(time)}`;
  },
  /** Dates absent from a month (e.g. February 31) are skipped. */
  monthly(day: number, time: PresetTime): string {
    integer(day, 1, 31, "day of month");
    return `FREQ=MONTHLY;BYMONTHDAY=${day};${timeParts(time)}`;
  },
  /**
   * Checks a rule before it is saved. Evaluation accepts more than this, so
   * rules stored before these limits existed keep sending.
   */
  custom(value: string): string {
    const { start, count, interval } = parse(value);
    if (count !== undefined) integer(count, 1, MAX_COUNT, "COUNT");
    if (!start && (count !== undefined || interval > 1)) {
      throw new RangeError("COUNT and INTERVAL above 1 require DTSTART");
    }
    return value.trim().replace(/\r\n/g, "\n");
  },
};

interface ParsedRule {
  body: string;
  start?: { wall: Date; utc: boolean; timezone?: string };
  until?: { wall: Date; utc: boolean };
  count?: number;
  interval: number;
}

function calendarDate(value: string): { wall: Date; utc: boolean } {
  const normalized = value.toUpperCase();
  if (!/^\d{8}(?:T\d{6}Z?)?$/.test(normalized)) {
    throw new RangeError("RRULE dates must be YYYYMMDD or YYYYMMDDTHHMMSS[Z]");
  }
  const utc = normalized.endsWith("Z");
  const text = utc ? normalized.slice(0, -1) : normalized;
  const date = DateTime.fromFormat(
    text,
    text.includes("T") ? "yyyyMMdd'T'HHmmss" : "yyyyMMdd",
    { zone: "UTC" },
  );
  if (!date.isValid) throw new RangeError("Invalid RRULE calendar date");
  return { wall: date.toJSDate(), utc };
}

function validateZone(timezone: string): void {
  if (!IANAZone.isValidZone(timezone)) {
    throw new RangeError(`Invalid IANA timezone: ${timezone}`);
  }
}

function parse(value: string): ParsedRule {
  if (value.length > MAX_RULE_LENGTH) {
    throw new RangeError(`RRULE must be at most ${MAX_RULE_LENGTH} characters`);
  }
  const lines = value
    .trim()
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/);
  let start: ParsedRule["start"];
  if (lines[0]?.toUpperCase().startsWith("DTSTART")) {
    const match = /^DTSTART(?:;TZID=([^:;]+))?:(.+)$/i.exec(
      lines.shift() ?? "",
    );
    if (!match) throw new RangeError("Invalid DTSTART");
    const date = calendarDate(match[2]);
    if (match[1]) {
      validateZone(match[1]);
      if (date.utc) throw new RangeError("DTSTART cannot combine TZID and Z");
    }
    start = { ...date, timezone: match[1] };
  }
  if (lines.length !== 1) {
    throw new RangeError("Expected one RRULE and an optional DTSTART");
  }
  const body = lines[0].toUpperCase().replace(/^RRULE:/, "");
  const fields = new Map<string, string>();
  const ranges: Record<string, readonly [number, number]> = {
    INTERVAL: [1, 2_147_483_647],
    COUNT: [1, 2_147_483_647],
    BYSECOND: [0, 59],
    BYMINUTE: [0, 59],
    BYHOUR: [0, 23],
    BYMONTH: [1, 12],
    BYMONTHDAY: [-31, 31],
    BYYEARDAY: [-366, 366],
    BYWEEKNO: [-53, 53],
    BYSETPOS: [-366, 366],
  };
  let until: ParsedRule["until"];
  for (const field of body.split(";")) {
    const match = /^([A-Z]+)=([^=\s]+)$/.exec(field);
    if (!match || fields.has(match[1])) {
      throw new RangeError("Invalid or duplicate RRULE property");
    }
    const [, key, text] = match;
    fields.set(key, text);
    if (key in ranges) {
      const values = text.split(",");
      if ((key === "COUNT" || key === "INTERVAL") && values.length !== 1) {
        throw new RangeError(`${key} requires a single integer`);
      }
      const [min, max] = ranges[key];
      for (const item of values) {
        if (!/^[+-]?\d+$/.test(item)) throw new RangeError(`Invalid ${key}`);
        integer(Number(item), min, max, key);
        if (min < 0 && Number(item) === 0)
          throw new RangeError(`Invalid ${key}`);
      }
    } else if (key === "FREQ") {
      if (
        !/^(YEARLY|MONTHLY|WEEKLY|DAILY|HOURLY|MINUTELY|SECONDLY)$/.test(text)
      ) {
        throw new RangeError("Invalid FREQ");
      }
    } else if (key === "BYDAY" || key === "WKST") {
      for (const item of text.split(",")) {
        const day = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(item);
        if (!day || (key === "WKST" && (day[1] || text.includes(",")))) {
          throw new RangeError(`Invalid ${key}`);
        }
        if (day[1]) {
          integer(Number(day[1]), -53, 53, "weekday ordinal");
          if (Number(day[1]) === 0)
            throw new RangeError("Invalid weekday ordinal");
        }
      }
    } else if (key === "UNTIL") {
      until = calendarDate(text);
    } else {
      throw new RangeError(`Unsupported RRULE property: ${key}`);
    }
  }
  if (!fields.has("FREQ")) throw new RangeError("RRULE requires FREQ");
  if (fields.has("COUNT") && until) {
    throw new RangeError("COUNT and UNTIL cannot be combined");
  }
  if (
    /[+-]?\d/.test(fields.get("BYDAY") ?? "") &&
    !["MONTHLY", "YEARLY"].includes(fields.get("FREQ") ?? "")
  ) {
    throw new RangeError("Ordinal BYDAY requires MONTHLY or YEARLY");
  }
  if (fields.has("BYWEEKNO") && fields.get("FREQ") !== "YEARLY") {
    throw new RangeError("BYWEEKNO requires YEARLY");
  }
  if (
    fields.has("BYYEARDAY") &&
    ["DAILY", "WEEKLY", "MONTHLY"].includes(fields.get("FREQ") ?? "")
  ) {
    throw new RangeError(
      "BYYEARDAY cannot be used with DAILY, WEEKLY, or MONTHLY",
    );
  }
  if (fields.has("BYMONTHDAY") && fields.get("FREQ") === "WEEKLY") {
    throw new RangeError("BYMONTHDAY cannot be used with WEEKLY");
  }
  if (fields.has("BYWEEKNO") && /\d/.test(fields.get("BYDAY") ?? "")) {
    throw new RangeError("Ordinal BYDAY cannot be combined with BYWEEKNO");
  }
  if (
    fields.has("BYSETPOS") &&
    ![...fields.keys()].some(
      (key) => key.startsWith("BY") && key !== "BYSETPOS",
    )
  ) {
    throw new RangeError("BYSETPOS requires another BY property");
  }
  return {
    body,
    start,
    until,
    count: fields.has("COUNT") ? Number(fields.get("COUNT")) : undefined,
    interval: Number(fields.get("INTERVAL") ?? 1),
  };
}

function validDate(date: Date): void {
  if (!Number.isFinite(date.getTime())) throw new RangeError("Invalid Date");
}

/** Store calendar fields in a UTC Date without applying a host timezone. */
function wallDate(date: Date, timezone: string): Date {
  return DateTime.fromJSDate(date, { zone: timezone })
    .setZone("UTC", { keepLocalTime: true })
    .toJSDate();
}

/** Skip nonexistent times; send once at the earlier instant of a repeated time. */
function instant(wall: Date, timezone: string): Date | null {
  const local = DateTime.fromJSDate(wall, { zone: "UTC" }).setZone(timezone, {
    keepLocalTime: true,
  });
  if (
    !local.isValid ||
    wallDate(local.toJSDate(), timezone).getTime() !== wall.getTime()
  ) {
    return null;
  }
  return new Date(
    Math.min(...local.getPossibleOffsets().map((date) => date.toMillis())),
  );
}

/**
 * `instant` for many local times. Timezone lookups dominate dense rules, so a
 * week (else an hour) whose two edges are exactly that far apart in real time
 * has no clock change inside it, and one offset serves all of it. (Two opposite
 * changes within a week would break this; no zone has had that since 2000.)
 */
function instantReader(timezone: string): (wall: Date) => Date | null {
  const edges = new Map<number, number | null>();
  const edge = (wall: number): number | null => {
    let time = edges.get(wall);
    if (time === undefined) {
      time = instant(new Date(wall), timezone)?.getTime() ?? null;
      edges.set(wall, time);
    }
    return time;
  };
  return (wall) => {
    const time = wall.getTime();
    for (const size of [7 * DAY_MS, HOUR_MS]) {
      const start = Math.floor(time / size) * size;
      const from = edge(start);
      const to = edge(start + size);
      if (from !== null && to !== null && to - from === size) {
        return new Date(from + time - start);
      }
    }
    return instant(wall, timezone);
  };
}

/**
 * Latest local time at or before `bound`. While a clock hour repeats, later
 * local times have already happened, so the repeated span is added.
 */
function lastWall(bound: Date, timezone: string): number {
  const instants = DateTime.fromJSDate(bound, { zone: timezone })
    .getPossibleOffsets()
    .map((date) => date.toMillis());
  return (
    wallDate(bound, timezone).getTime() +
    Math.max(...instants) -
    Math.min(...instants)
  );
}

interface PreparedRule {
  rule: RecurrenceRule;
  start: Date;
  count?: number;
  until?: Date;
}

/** Sorted and unique, because rrule emits times in list order, repeats included. */
function sortedUnique(value: number | number[]): number[] {
  return [...new Set([value].flat())].sort((a, b) => a - b);
}

function prepare(value: string, timezone: string, anchor: Date): PreparedRule {
  validDate(anchor);
  validateZone(timezone);
  const parsed = parse(value);
  if (parsed.start?.timezone) {
    const canonical = (zone: string) =>
      new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions()
        .timeZone;
    if (canonical(parsed.start.timezone) !== canonical(timezone)) {
      throw new RangeError("DTSTART TZID must match timezone");
    }
  }
  const start = parsed.start
    ? parsed.start.utc
      ? wallDate(parsed.start.wall, timezone)
      : parsed.start.wall
    : wallDate(new Date(Math.floor(anchor.getTime() / 1000) * 1000), timezone);
  const until = parsed.until
    ? parsed.until.utc
      ? parsed.until.wall
      : instant(parsed.until.wall, timezone)
    : undefined;
  if (parsed.until && !until)
    throw new RangeError("UNTIL is a nonexistent local time");
  const options = RRule.parseString(parsed.body);
  for (const key of ["byhour", "byminute", "bysecond", "bysetpos"] as const) {
    const list = options[key];
    if (list !== undefined && list !== null) options[key] = sortedUnique(list);
  }
  const rule = new RRule(
    { ...options, dtstart: start, tzid: null, count: null, until: null },
    true,
  );
  return { rule, start, count: parsed.count, until: until ?? undefined };
}

type RuleOptions = RecurrenceRule["options"];
/** Receives ascending local times; returns false to stop. */
type Visit = (wall: Date) => boolean;
type Spend = (work?: number) => void;

function workBudget(): Spend {
  let left = MAX_WORK;
  return (work = 1) => {
    left -= work;
    if (left < 0) {
      throw new RangeError("Recurrence rule takes too much work to evaluate");
    }
  };
}

/** Day filters that apply to DAILY and shorter frequencies. */
function matchesDay(day: Date, options: RuleOptions): boolean {
  const { bymonth, bymonthday, bynmonthday, byweekday, byyearday } = options;
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth();
  const date = day.getUTCDate();
  if (bymonth?.length && !bymonth.includes(month + 1)) return false;
  // JavaScript weeks start on Sunday; rrule numbers Monday as 0.
  const weekday = (day.getUTCDay() + 6) % 7;
  if (byweekday?.length && !(byweekday as number[]).includes(weekday)) {
    return false;
  }
  if (bymonthday?.length || bynmonthday?.length) {
    const monthDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    if (
      !bymonthday.includes(date) &&
      !bynmonthday.includes(date - monthDays - 1)
    ) {
      return false;
    }
  }
  if (byyearday?.length) {
    const yearDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
    const yearDay =
      Math.floor((day.getTime() - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
    if (
      !byyearday.includes(yearDay) &&
      !byyearday.includes(yearDay - yearDays - 1)
    ) {
      return false;
    }
  }
  return true;
}

/** `base` if its period passes every filter, else the next time worth trying. */
function nextCandidate(
  base: number,
  unit: number,
  options: RuleOptions,
): number {
  const day = Math.floor(base / DAY_MS) * DAY_MS;
  if (!matchesDay(new Date(day), options)) return day + DAY_MS;
  const clock = [
    [options.byhour, HOUR_MS, DAY_MS],
    [options.byminute, MINUTE_MS, HOUR_MS],
    [options.bysecond, SECOND_MS, MINUTE_MS],
  ] as const;
  for (const [allowed, size, parent] of clock) {
    // Shorter fields expand the period instead of filtering it.
    if (size < unit || unit === DAY_MS) break;
    if (!allowed?.length) continue;
    const parentStart = Math.floor(base / parent) * parent;
    const current = Math.floor((base - parentStart) / size);
    if (allowed.includes(current)) continue;
    const later = allowed.find((value) => value > current);
    return parentStart + (later === undefined ? parent : later * size);
  }
  return base;
}

/** Offsets of the sends within one matching period, after BYSETPOS. */
function periodOffsets(unit: number, options: RuleOptions): number[] {
  const { byhour, byminute, bysecond, bysetpos } = options;
  let offsets = [0];
  for (const [list, size] of [
    [byhour, HOUR_MS],
    [byminute, MINUTE_MS],
    [bysecond, SECOND_MS],
  ] as const) {
    if (size >= unit) continue;
    offsets = offsets.flatMap((offset) =>
      list.map((value) => offset + value * size),
    );
  }
  const positions = [bysetpos ?? []].flat();
  if (positions.length === 0) return offsets;
  return offsets.filter(
    (_, index) =>
      positions.includes(index + 1) ||
      positions.includes(index - offsets.length),
  );
}

/**
 * DAILY to SECONDLY periods have a fixed local length, so any period can be
 * reached by arithmetic. rrule is not used here: it replays every period, loops
 * forever when INTERVAL never reaches BYHOUR, and loses the INTERVAL alignment
 * when it skips to an allowed hour.
 */
function walkFixed(
  options: RuleOptions,
  unit: number,
  start: number,
  from: number,
  to: number,
  spend: Spend,
  visit: Visit,
): void {
  const step = options.interval * unit;
  const offsets = periodOffsets(unit, options);
  if (offsets.length === 0) return;
  const first = Math.floor(start / unit) * unit;
  const lowest = Math.max(start, from);
  let base = first + Math.floor((lowest - first) / step) * step;
  while (base <= to) {
    const candidate = nextCandidate(base, unit, options);
    if (candidate > base) {
      spend();
      base += Math.ceil((candidate - base) / step) * step;
      continue;
    }
    for (const offset of offsets) {
      const wall = base + offset;
      if (wall < lowest) continue;
      if (wall > to) return;
      spend();
      if (!visit(new Date(wall))) return;
    }
    base += step;
  }
}

/** First day of the last WEEKLY, MONTHLY or YEARLY period at or before `from`. */
function alignedStart(options: RuleOptions, start: Date, from: Date): Date {
  const { freq, interval, wkst } = options;
  const aligned = new Date(start);
  aligned.setUTCHours(0, 0, 0, 0);
  const wholeSteps = (periods: number) =>
    Math.max(0, Math.floor(periods / interval)) * interval;
  if (freq === RRule.WEEKLY) {
    const intoWeek = (aligned.getUTCDay() + 6 - Number(wkst) + 7) % 7;
    const week = aligned.getTime() - intoWeek * DAY_MS;
    const weeks = wholeSteps(
      Math.floor((from.getTime() - week) / (7 * DAY_MS)),
    );
    // rrule counts BYSETPOS in the first week from the start day, not from WKST.
    return weeks === 0 ? aligned : new Date(week + weeks * 7 * DAY_MS);
  }
  const years = from.getUTCFullYear() - aligned.getUTCFullYear();
  if (freq === RRule.YEARLY) {
    aligned.setUTCFullYear(aligned.getUTCFullYear() + wholeSteps(years), 0, 1);
    return aligned;
  }
  const months = years * 12 + from.getUTCMonth() - aligned.getUTCMonth();
  aligned.setUTCMonth(aligned.getUTCMonth() + wholeSteps(months), 1);
  return aligned;
}

/** WEEKLY, MONTHLY and YEARLY periods come from rrule, started near `from`. */
function walkCalendar(
  rule: RecurrenceRule,
  start: Date,
  from: Date,
  to: number,
  spend: Spend,
  visit: Visit,
): void {
  const { options } = rule;
  const { freq, interval } = options;
  // Defaults such as BYMONTHDAY were already taken from the original start.
  options.dtstart = alignedStart(options, start, from);
  options.until = new Date(to);
  const days = freq === RRule.YEARLY ? 366 : freq === RRule.MONTHLY ? 31 : 7;
  // rrule only calls back for a match, so a rule that never matches could run
  // to the year 9999. It reads `interval` once per period, which is the one
  // place to charge for empty periods.
  Object.defineProperty(options, "interval", {
    get: () => {
      spend(days);
      return interval;
    },
  });
  rule.all((wall) => {
    spend();
    return wall < start || wall < from || visit(wall);
  });
}

/** Visits local occurrences in [from, to], or from the start if `from` is unset. */
function walk(
  prepared: PreparedRule,
  timezone: string,
  from: Date | undefined,
  to: Date | undefined,
  visit: Visit,
): void {
  const { rule, start, until } = prepared;
  // Callers apply the actual instants; this only stops the scan.
  const last = Math.min(
    LAST_WALL_MS,
    ...[to, until].flatMap((bound) =>
      bound ? [lastWall(bound, timezone)] : [],
    ),
  );
  const lowest = from && from > start ? from : start;
  const spend = workBudget();
  const units: Partial<Record<number, number>> = {
    [RRule.DAILY]: DAY_MS,
    [RRule.HOURLY]: HOUR_MS,
    [RRule.MINUTELY]: MINUTE_MS,
    [RRule.SECONDLY]: SECOND_MS,
  };
  const unit = units[rule.options.freq];
  if (unit === undefined) {
    walkCalendar(rule, start, lowest, last, spend, visit);
  } else {
    walkFixed(
      rule.options,
      unit,
      start.getTime(),
      lowest.getTime(),
      last,
      spend,
      visit,
    );
  }
}

/**
 * First occurrence strictly after `after`, returned as a real UTC instant.
 * DTSTART may be local, TZID-qualified, or UTC. Without DTSTART, `after` supplies
 * the start and unspecified local time fields, so COUNT restarts on every call;
 * presets.custom rejects such rules before they are saved. Gaps are skipped and
 * repeated local times use the earlier instant, once. Throws a RangeError when
 * the rule is invalid or needs more than MAX_WORK to evaluate.
 */
export function nextOccurrence(
  value: string,
  timezone: string,
  after: Date,
): Date | null {
  const prepared = prepare(value, timezone, after);
  const { count, until } = prepared;
  // Earlier local times cannot be future sends because repeated times always
  // select their first instant. COUNT still has to replay from the start.
  const from = count === undefined ? wallDate(after, timezone) : undefined;
  const toInstant = instantReader(timezone);
  let left = count ?? Number.POSITIVE_INFINITY;
  let result: Date | null = null;
  walk(prepared, timezone, from, undefined, (wall) => {
    const date = toInstant(wall);
    if (!date) return true;
    if (until && date > until) return false;
    if (date > after) {
      result = date;
      return false;
    }
    return --left > 0;
  });
  return result;
}

/** Internal shared expansion; both real-time endpoints are inclusive. */
export function occurrencesBetween(
  value: string,
  timezone: string,
  from: Date,
  to: Date,
  anchor: Date = from,
): Date[] {
  validDate(from);
  validDate(to);
  const prepared = prepare(value, timezone, anchor);
  if (from > to) return [];
  const { count, until } = prepared;
  // Without COUNT, collect local times first: the budget then rejects a dense
  // rule before any of the slower timezone conversions run.
  const walls: Date[] = [];
  const dates: Date[] = [];
  const toInstant = instantReader(timezone);
  let left = count ?? Number.POSITIVE_INFINITY;
  const add = (wall: Date): boolean => {
    const date = toInstant(wall);
    if (!date) return true;
    if (date > to || (until && date > until)) return false;
    if (date >= from) dates.push(date);
    return --left > 0;
  };
  if (count !== undefined) {
    walk(prepared, timezone, undefined, to, add);
    return dates;
  }
  walk(prepared, timezone, wallDate(from, timezone), to, (wall) => {
    walls.push(wall);
    return true;
  });
  for (const wall of walls) if (!add(wall)) break;
  return dates;
}
