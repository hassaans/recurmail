import { nextOccurrence, presets, type Weekday } from "@recurmail/core";
import {
  describeRepeat,
  formatWallTime,
  parseRule,
  type RuleFields,
  WEEKDAY_ORDER,
} from "./describe-rule";
import {
  anchorFromStart,
  buildCustomRule,
  type CustomRule,
  customFromRule,
  defaultCustomRule,
  describeCustomRule,
  isClockTime,
  PICK_A_DAY,
  parseClock,
  ruleLines,
} from "./editor/custom-rule";
import { canonicalTimeZoneId, timeZoneRegionName } from "./editor/time-zones";

export {
  formatWallTime,
  MONTH_NAMES,
  ORDINAL_POSITIONS,
  type OrdinalPosition,
  ordinal,
  parseRule,
  sortWeekdays,
  WEEKDAYS,
} from "./describe-rule";

export {
  buildCustomRule,
  type CustomRule,
  customFromRule,
  defaultCustomRule,
  describeCustomRule,
  describeRuleText,
  type EndsMode,
  formatDateWords,
  INTERVAL_UNITS,
  type IntervalUnit,
  isClockTime,
  type MonthlyMode,
} from "./editor/custom-rule";
export { isValidAddress, splitAddresses } from "./editor/recipients";
export {
  canonicalTimeZoneId,
  ensureTimeZoneOption,
  filterTimeZones,
  findTimeZoneOption,
  formatUtcOffset,
  groupTimeZones,
  isKnownTimeZone,
  type ScheduleDefaults,
  type SendTimeParts,
  scheduleDefaults,
  sendTimeParts,
  type TimeZoneGroup,
  type TimeZoneOption,
  timeZoneLabel,
  timeZoneOffsetMinutes,
  timeZoneOptions,
  timeZoneRegionName,
  zoneDate,
} from "./editor/time-zones";

// Pure helpers for the schedule editor. Nothing here touches the DOM, so the
// editor can render on the server and the helpers can run under vitest.

export type Repeat = "daily" | "weekly" | "monthly" | "custom";

/** Which editor mode an existing RRULE maps to. Weekday-only rules load as weekly. */
export function repeatFromRule(rule: string): Repeat {
  const fields = parseRule(rule);
  const extra = Object.keys(fields).filter(
    (key) =>
      ![
        "FREQ",
        "BYDAY",
        "BYMONTHDAY",
        "BYHOUR",
        "BYMINUTE",
        "BYSECOND",
      ].includes(key),
  );
  if (extra.length > 0 || /DTSTART/i.test(rule)) return "custom";
  // Several send times a day cannot be shown in one time field.
  if (
    [fields.BYHOUR, fields.BYMINUTE, fields.BYSECOND].some((value) =>
      value?.includes(","),
    )
  )
    return "custom";
  // The time field has no seconds, so a rule that names them is not a preset.
  if (fields.BYSECOND !== undefined && !/^0+$/.test(fields.BYSECOND))
    return "custom";
  if (fields.FREQ === "DAILY" && !fields.BYDAY && !fields.BYMONTHDAY)
    return "daily";
  // The date picker holds one day, 1-31. "The last day" (-1) and lists such as
  // 1,15 must not be squeezed into it.
  if (
    fields.FREQ === "MONTHLY" &&
    !fields.BYDAY &&
    singleMonthDay(fields.BYMONTHDAY) !== null
  )
    return "monthly";
  if (fields.FREQ === "WEEKLY" && fields.BYDAY && !fields.BYMONTHDAY) {
    const days = fields.BYDAY.split(",");
    if (days.every((day) => WEEKDAY_ORDER.includes(day as Weekday)))
      return "weekly";
  }
  return "custom";
}

/** The day for a BYMONTHDAY that is one plain day, 1-31; otherwise null. */
function singleMonthDay(value: string | undefined): number | null {
  if (!value || !/^\d{1,2}$/.test(value)) return null;
  const day = Number(value);
  return day >= 1 && day <= 31 ? day : null;
}

export function weekdaysFromRule(rule: string): Weekday[] {
  const byDay = parseRule(rule).BYDAY;
  if (!byDay) return [];
  return WEEKDAY_ORDER.filter((day) => byDay.split(",").includes(day));
}

/**
 * The send time as "HH:MM" in `timeZone`. Parts the rule leaves out come from
 * DTSTART, as they do when the schedule sends. Null when neither gives a single
 * time, so the caller never has to guess one.
 */
export function localTimeFromRule(
  rule: string,
  timeZone: string,
): string | null {
  const lines = ruleLines(rule);
  if (!lines) return null;
  const fields = parseRule(lines.body);
  const anchor = lines.start ? anchorFromStart(lines.start, timeZone) : null;
  const hour = fields.BYHOUR ?? anchor?.slice(9, 11);
  const minute = fields.BYMINUTE ?? anchor?.slice(11, 13);
  if (!hour || !minute) return null;
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  return isClockTime(time) ? time : null;
}

export interface SummaryInput {
  repeat: Repeat;
  days: readonly Weekday[];
  monthDay: number;
  time: string;
  timeZone: string;
  at?: Date;
  /** Builder state when `repeat` is "custom". */
  custom?: CustomRule;
}

/** What the repeat controls hold, whichever mode is selected. */
export interface RepeatState {
  repeat: Repeat;
  days: Weekday[];
  monthDay: number;
  time: string;
  custom: CustomRule;
}

/** A saved rule as the editor opened it. */
export interface LoadedRule {
  /** The stored rule, verbatim. */
  rule: string;
  /** The stored zone, verbatim; may be a legacy name. */
  storedTimeZone: string;
  /** The zone the form opens with: the same one under its canonical name. */
  timeZone: string;
  loadedAt: Date;
  /** The controls cannot reproduce the rule, so it is shown read-only. */
  locked: boolean;
  state: RepeatState;
  /** What the untouched controls build; "" when locked. */
  rebuilt: string;
}

/** The rule the repeat controls describe, or "" while they are incomplete. */
export function buildRepeatRule(
  state: RepeatState,
  timeZone: string,
  now: Date = new Date(),
): string {
  const clock = parseClock(state.time);
  if (!clock) return "";
  try {
    if (state.repeat === "daily") return presets.daily(clock);
    if (state.repeat === "weekly") return presets.weekly(state.days, clock);
    if (state.repeat === "monthly")
      return presets.monthly(state.monthDay, clock);
    return presets.custom(
      buildCustomRule(state.custom, state.time, timeZone, now),
    );
  } catch {
    return "";
  }
}

const COMPARED_SENDS = 10;

/** The next sends after `now`, in whole minutes; null for an invalid rule. */
function upcomingMinutes(
  rule: string,
  timeZone: string,
  now: Date,
): number[] | null {
  try {
    const sends: number[] = [];
    let after = now;
    while (sends.length < COMPARED_SENDS) {
      const next = nextOccurrence(rule, timeZone, after);
      if (!next) break;
      sends.push(Math.floor(next.getTime() / 60_000));
      after = next;
    }
    return sends;
  } catch {
    return null;
  }
}

/**
 * Opens a saved rule in the repeat controls. The controls are only used when
 * the rule they rebuild sends at the same times as the stored one; anything
 * else is locked, so opening a schedule can never change when it sends.
 */
export function loadSavedRule(
  rule: string,
  timeZone: string,
  now: Date = new Date(),
): LoadedRule {
  const zone = canonicalTimeZoneId(timeZone);
  const repeat = repeatFromRule(rule);
  const time = localTimeFromRule(rule, zone);
  const custom = customFromRule(rule, zone, now);
  const days = weekdaysFromRule(rule);
  const state: RepeatState = {
    repeat,
    days: days.length > 0 ? days : ["MO"],
    monthDay: singleMonthDay(parseRule(rule).BYMONTHDAY) ?? 1,
    time: time ?? "",
    custom: custom ?? defaultCustomRule(now, zone),
  };
  const loaded = {
    rule,
    storedTimeZone: timeZone,
    timeZone: zone,
    loadedAt: now,
  };
  if (time !== null && (repeat !== "custom" || custom)) {
    const rebuilt = buildRepeatRule(state, zone, now);
    const stored = upcomingMinutes(rule, zone, now);
    const mine = rebuilt ? upcomingMinutes(rebuilt, zone, now) : null;
    if (stored && mine && stored.join() === mine.join())
      return { ...loaded, locked: false, state, rebuilt };
  }
  return {
    ...loaded,
    locked: true,
    state: { ...state, repeat: "custom" },
    rebuilt: "",
  };
}

/**
 * The rule the form stands for right now. While the controls still say what
 * they said on load this is the stored rule itself, not an equivalent rewrite.
 */
export function currentRule(
  state: RepeatState,
  timeZone: string,
  saved: LoadedRule | null,
  now: Date = new Date(),
): string {
  if (
    saved &&
    !saved.locked &&
    timeZone === saved.timeZone &&
    buildRepeatRule(state, timeZone, saved.loadedAt) === saved.rebuilt
  )
    return saved.rule;
  return buildRepeatRule(state, timeZone, now);
}

/**
 * The timing fields an edit should send. The API recalculates the next send
 * whenever either field is present, so untouched ones are left out. A zone
 * stored under a legacy name is still saved under its current one.
 */
export function changedRuleFields(
  saved: LoadedRule,
  rrule: string,
  timeZone: string,
): { rrule?: string; timezone?: string } {
  return {
    ...(rrule !== saved.rule ? { rrule } : {}),
    ...(timeZone !== saved.storedTimeZone ? { timezone: timeZone } : {}),
  };
}

/**
 * The daily-limit forecast from a save, as dashboard query values: a status
 * code and two counts, never the sentence itself.
 */
export function limitWarningQuery(check: unknown): Record<string, string> {
  const { status, count, limit } = (check ?? {}) as Record<string, unknown>;
  return { limit: String(status), count: String(count), max: String(limit) };
}

function countParam(value: unknown): number | null {
  return typeof value === "string" && /^[1-9]\d{0,6}$/.test(value)
    ? Number(value)
    : null;
}

/**
 * The daily-limit sentence for the dashboard, worded as the API words it.
 * Query values are untrusted: anything but a known status with counts that
 * agree with it gives null, and no query text is ever repeated.
 */
export function limitWarningText(
  query: { limit?: unknown; count?: unknown; max?: unknown },
  senderEmail: string | null | undefined,
): string | null {
  const count = countParam(query.count);
  const max = countParam(query.max);
  if (!senderEmail || count === null || max === null) return null;
  const status =
    query.limit === "warn" && count <= max
      ? "warn"
      : query.limit === "over" && count > max
        ? "over"
        : null;
  if (!status) return null;
  return `Personal Gmail daily recipient limit forecast for ${senderEmail} is ${status} (${count}/${max}).`;
}

/**
 * Turns what a user typed into the link prompt into a safe absolute URL.
 * Bare domains get https://; only http, https and mailto links are accepted.
 */
export function normalizeLink(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = /^(https?:|mailto:)/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return null;
    if (parsed.protocol !== "mailto:" && !parsed.hostname.includes("."))
      return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** One-line description such as "Every Monday at 9:00 AM, Pakistan Time". */
export function describeSchedule(input: SummaryInput): string {
  const zone = timeZoneRegionName(input.timeZone, input.at ?? new Date());
  const tail = `at ${formatWallTime(input.time)}, ${zone}`;
  if (input.repeat === "custom") {
    return input.custom
      ? describeCustomRule(input.custom, input.time, input.timeZone, input.at)
      : `Custom rule ${tail}`;
  }
  let fields: RuleFields = { FREQ: "DAILY" };
  if (input.repeat === "monthly")
    fields = { FREQ: "MONTHLY", BYMONTHDAY: String(input.monthDay) };
  if (input.repeat === "weekly") {
    if (input.days.length === 0) return PICK_A_DAY;
    fields = { FREQ: "WEEKLY", BYDAY: input.days.join(",") };
  }
  return `${describeRepeat(fields, "every-day-name")} ${tail}`;
}
