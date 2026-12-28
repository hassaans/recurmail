import type { Weekday } from "@recurmail/core";
import { WEEKDAY_ORDER } from "../describe-rule";
import {
  ABBREVIATIONS,
  CANONICAL_TO_LEGACY,
  CITY_ZONES,
  COMMON_TIME_ZONES,
  COUNTRY_ZONES,
  LEGACY_ZONE_IDS,
} from "../time-zone-aliases";

// Time zones for the schedule editor: checking ids, labels, the picker's
// options and search, and reading an instant in a zone.

const SHORT_TO_KEY: Record<string, Weekday> = {
  Mon: "MO",
  Tue: "TU",
  Wed: "WE",
  Thu: "TH",
  Fri: "FR",
  Sat: "SA",
  Sun: "SU",
};

export function isKnownTimeZone(id: string): boolean {
  if (!id || !/^[A-Za-z0-9_+\-/]+$/.test(id)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: id });
    return true;
  } catch {
    return false;
  }
}

/** Minutes east of UTC for `id` at the instant `at`, or null for unknown zones. */
export function timeZoneOffsetMinutes(id: string, at: Date): number | null {
  if (!isKnownTimeZone(id)) return null;
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "longOffset",
  })
    .formatToParts(at)
    .find((item) => item.type === "timeZoneName")?.value;
  if (!part) return null;
  const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(part);
  if (!match) return null;
  if (!match[1]) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? "0"));
}

/** "UTC+5", "UTC-4", "UTC+5:30", "UTC+0". */
export function formatUtcOffset(minutes: number): string {
  if (minutes === 0) return "UTC+0";
  const sign = minutes < 0 ? "-" : "+";
  const total = Math.abs(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

function cityFromId(id: string): string {
  const last = id.split("/").pop() ?? id;
  return last.replace(/_/g, " ");
}

/**
 * Friendly region name without the Standard/Daylight qualifier, for example
 * "Pakistan Time" or "Eastern Time". Zones that only have a GMT offset name fall
 * back to the city in the IANA id.
 */
export function timeZoneRegionName(id: string, at: Date): string {
  if (!isKnownTimeZone(id)) return id;
  if (id === "UTC" || id === "Etc/UTC") return "Coordinated Universal Time";
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "long",
  })
    .formatToParts(at)
    .find((item) => item.type === "timeZoneName")?.value;
  if (!part || /^GMT[+-]?/.test(part)) return cityFromId(id);
  return part.replace(/\b(Standard|Daylight|Summer) /, "");
}

/** "Pakistan Time (Asia/Karachi), UTC+5". Unknown zones return the raw id. */
export function timeZoneLabel(id: string, at: Date = new Date()): string {
  const offset = timeZoneOffsetMinutes(id, at);
  if (offset === null) return id;
  return `${timeZoneRegionName(id, at)} (${id}), ${formatUtcOffset(offset)}`;
}

export interface TimeZoneOption {
  id: string;
  label: string;
  offsetMinutes: number;
  /**
   * Lower-cased text used for substring search: label, id, city, and every
   * alias (abbreviations, country names, well-known cities, legacy ids).
   */
  search: string;
  /** Lower-cased region name ("pakistan time") and city ("karachi") for ranking. */
  region: string;
  city: string;
  /** Lower-cased aliases this zone matches, for example "pkt" or "lahore". */
  terms: string[];
  /** The subset of `terms` for which this zone is the first answer. */
  primaryTerms: string[];
}

/** The canonical IANA id for `id`, or `id` itself when it is not a legacy name. */
export function canonicalTimeZoneId(id: string): string {
  return LEGACY_ZONE_IDS[id] ?? id;
}

/** Ids that refer to the same zone as `id`: itself plus its legacy or canonical twin. */
function equivalentIds(id: string): string[] {
  const ids = new Set([id]);
  const canonical = LEGACY_ZONE_IDS[id];
  if (canonical) ids.add(canonical);
  const legacy = CANONICAL_TO_LEGACY[id];
  if (legacy) ids.add(legacy);
  return [...ids];
}

interface AliasIndex {
  byName: Map<string, { abbreviation: string; primary: readonly string[] }[]>;
  byZone: Map<string, { term: string; primary: boolean }[]>;
}

let aliasIndex: AliasIndex | null = null;

/** Lazily inverted alias tables keyed by zone id and by Intl long name. */
function getAliasIndex(): AliasIndex {
  if (aliasIndex) return aliasIndex;
  const byName: AliasIndex["byName"] = new Map();
  const byZone: AliasIndex["byZone"] = new Map();
  const add = (zone: string, term: string, primary: boolean) => {
    const list = byZone.get(zone) ?? [];
    list.push({ term: term.toLowerCase(), primary });
    byZone.set(zone, list);
  };
  for (const [abbreviation, entry] of Object.entries(ABBREVIATIONS)) {
    for (const name of entry.names) {
      const list = byName.get(name) ?? [];
      list.push({ abbreviation, primary: entry.primary });
      byName.set(name, list);
    }
    // The first answer for an abbreviation must not depend on how the runtime
    // names the zone: Chromium's ICU calls Europe/London "GMT+00:00" in winter
    // rather than "Greenwich Mean Time", which would otherwise drop "GMT".
    for (const zone of entry.primary) add(zone, abbreviation, true);
  }
  for (const [names, zones] of COUNTRY_ZONES) {
    zones.forEach((zone, index) => {
      for (const name of names) add(zone, name, index === 0);
    });
  }
  for (const [names, zones] of CITY_ZONES) {
    zones.forEach((zone, index) => {
      for (const name of names) add(zone, name, index === 0);
    });
  }
  aliasIndex = { byName, byZone };
  return aliasIndex;
}

function longZoneName(id: string, at: Date): string | null {
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "long",
  })
    .formatToParts(at)
    .find((item) => item.type === "timeZoneName")?.value;
  return part && !/^GMT[+-]?/.test(part) ? part : null;
}

function buildOption(id: string, at: Date): TimeZoneOption | null {
  const offsetMinutes = timeZoneOffsetMinutes(id, at);
  if (offsetMinutes === null) return null;
  const label = timeZoneLabel(id, at);
  const city = cityFromId(id);
  const index = getAliasIndex();
  const ids = equivalentIds(id);
  const terms = new Map<string, boolean>();
  const addTerm = (term: string, primary: boolean) => {
    terms.set(term, (terms.get(term) ?? false) || primary);
  };
  for (const twin of ids) {
    if (twin !== id) addTerm(twin.toLowerCase(), true);
    for (const alias of index.byZone.get(twin) ?? []) {
      addTerm(alias.term, alias.primary);
    }
  }
  const year = at.getUTCFullYear();
  const names = new Set<string>();
  for (const month of [0, 6]) {
    const name = longZoneName(id, new Date(Date.UTC(year, month, 15, 12)));
    if (name) names.add(name);
  }
  for (const name of names) {
    for (const entry of index.byName.get(name) ?? []) {
      addTerm(
        entry.abbreviation.toLowerCase(),
        entry.primary.some((zone) => ids.includes(zone)),
      );
    }
  }
  const allTerms = [...terms.keys()];
  return {
    id,
    label,
    offsetMinutes,
    search: [label, id, city, ...allTerms].join(" ").toLowerCase(),
    region: timeZoneRegionName(id, at).toLowerCase(),
    city: city.toLowerCase(),
    terms: allTerms,
    primaryTerms: allTerms.filter((term) => terms.get(term)),
  };
}

function sortOptions(options: TimeZoneOption[]): TimeZoneOption[] {
  return options.sort(
    (a, b) => a.offsetMinutes - b.offsetMinutes || a.id.localeCompare(b.id),
  );
}

/**
 * Every zone the runtime lists, under its canonical IANA id. Chromium and Node
 * still list legacy names such as Asia/Calcutta, Asia/Saigon and Europe/Kiev,
 * so each id is mapped and the list deduplicated before any option is built.
 * Ids the runtime cannot format are dropped.
 */
function supportedTimeZoneIds(): string[] {
  const intl = Intl as unknown as {
    supportedValuesOf?: (key: string) => string[];
  };
  const ids = intl.supportedValuesOf ? intl.supportedValuesOf("timeZone") : [];
  const set = new Set(ids.map(canonicalTimeZoneId).filter(isKnownTimeZone));
  set.add("UTC");
  return [...set];
}

/** Every zone the runtime knows, sorted west to east then by name. */
export function timeZoneOptions(at: Date = new Date()): TimeZoneOption[] {
  const options: TimeZoneOption[] = [];
  for (const id of supportedTimeZoneIds()) {
    const option = buildOption(id, at);
    if (option) options.push(option);
  }
  return sortOptions(options);
}

/**
 * Add `id` to the list when the runtime knows the zone but did not list it, for
 * example a schedule saved as Asia/Kolkata viewed in a browser that lists
 * Asia/Calcutta. Returns the same array when nothing is missing.
 */
export function ensureTimeZoneOption(
  options: readonly TimeZoneOption[],
  id: string,
  at: Date = new Date(),
): TimeZoneOption[] {
  if (options.some((option) => option.id === id)) return [...options];
  const added = buildOption(id, at);
  if (!added) return [...options];
  return sortOptions([...options, added]);
}

/**
 * Case-insensitive match over every word the user typed, against the label,
 * id, city and aliases (abbreviations such as PKT, country names, well-known
 * cities such as Lahore). Ranking, best first: the exact id; the zone an alias
 * names first ("PKT" → Asia/Karachi, "United States" → America/New_York);
 * region, city or alias prefixes; ids containing the text; everything else.
 */
export function filterTimeZones(
  options: readonly TimeZoneOption[],
  query: string,
): TimeZoneOption[] {
  const trimmed = query.trim().toLowerCase().replace(/\s+/g, " ");
  const words = trimmed.split(" ").filter(Boolean);
  if (words.length === 0) return [...options];
  const rank = (option: TimeZoneOption): number => {
    const id = option.id.toLowerCase();
    if (id === trimmed || option.terms.includes(trimmed)) {
      if (id === trimmed) return 0;
      if (option.primaryTerms.includes(trimmed)) return 1;
      return 2;
    }
    if (
      option.region.startsWith(trimmed) ||
      option.city.startsWith(trimmed) ||
      option.terms.some((term) => term.startsWith(trimmed))
    )
      return 2;
    if (id.includes(trimmed)) return 3;
    return 4;
  };
  return options
    .filter((option) => words.every((word) => option.search.includes(word)))
    .map((option, index) => ({ option, index, rank: rank(option) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.option);
}

/** The option for `id`, accepting a legacy or canonical twin of the id. */
export function findTimeZoneOption(
  options: readonly TimeZoneOption[],
  id: string,
): TimeZoneOption | undefined {
  const ids = equivalentIds(id);
  return (
    options.find((option) => option.id === id) ??
    options.find((option) => ids.includes(option.id))
  );
}

export interface TimeZoneGroup {
  name: "Suggested" | "Common" | "All";
  options: TimeZoneOption[];
}

/**
 * Groups for the opened picker: the current selection and the browser zone,
 * then common zones, then every zone. The current selection is always the
 * first option of the first group.
 */
export function groupTimeZones(
  options: readonly TimeZoneOption[],
  current: string,
  browserZone: string | null,
): TimeZoneGroup[] {
  const suggested: TimeZoneOption[] = [];
  for (const id of [current, browserZone ?? ""]) {
    const option = id ? findTimeZoneOption(options, id) : undefined;
    if (option && !suggested.includes(option)) suggested.push(option);
  }
  const common: TimeZoneOption[] = [];
  for (const id of COMMON_TIME_ZONES) {
    const option = findTimeZoneOption(options, id);
    if (option && !suggested.includes(option) && !common.includes(option))
      common.push(option);
  }
  common.sort(
    (a, b) => a.offsetMinutes - b.offsetMinutes || a.id.localeCompare(b.id),
  );
  const groups: TimeZoneGroup[] = [];
  if (suggested.length > 0)
    groups.push({ name: "Suggested", options: suggested });
  if (common.length > 0) groups.push({ name: "Common", options: common });
  groups.push({ name: "All", options: [...options] });
  return groups;
}

export interface ScheduleDefaults {
  weekday: Weekday;
  time: string;
}

/**
 * The next whole hour in `timeZone` after `now`, and the weekday that hour
 * falls on. 23:xx rolls over to 00:00 the next day.
 */
export function scheduleDefaults(
  now: Date,
  timeZone: string,
): ScheduleDefaults {
  const zone = isKnownTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const hourText = parts.find((part) => part.type === "hour")?.value ?? "0";
  const weekdayText = parts.find((part) => part.type === "weekday")?.value;
  const hour = Number(hourText) % 24;
  let weekday = SHORT_TO_KEY[weekdayText ?? ""] ?? "MO";
  let nextHour = hour + 1;
  if (nextHour === 24) {
    nextHour = 0;
    const index = WEEKDAY_ORDER.indexOf(weekday);
    weekday = WEEKDAY_ORDER[(index + 1) % 7];
  }
  return { weekday, time: `${String(nextHour).padStart(2, "0")}:00` };
}

interface ZoneDate {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: Weekday;
}

/** Calendar fields of the instant `at` as seen in `timeZone` (UTC for unknown zones). */
export function zoneDate(at: Date, timeZone: string): ZoneDate {
  const zone = isKnownTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(at);
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const weekdayText = parts.find((part) => part.type === "weekday")?.value;
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    weekday: SHORT_TO_KEY[weekdayText ?? ""] ?? "MO",
  };
}

export interface SendTimeParts {
  weekday: string;
  day: string;
  month: string;
  time: string;
  year: string;
}

/** Parts of an instant in the schedule's zone for the next-sends list. */
export function sendTimeParts(date: Date, timeZone: string): SendTimeParts {
  const zone = isKnownTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(date);
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const dayPeriod = read("dayPeriod");
  return {
    weekday: read("weekday"),
    day: read("day"),
    month: read("month"),
    year: read("year"),
    time: `${read("hour")}:${read("minute")}${dayPeriod ? ` ${dayPeriod}` : ""}`,
  };
}
