import { describe, expect, it } from "vitest";
import {
  dailyLimitCheck,
  nextOccurrence,
  presets,
  type Weekday,
} from "../src/index.js";
import { occurrencesBetween } from "../src/schedule.js";

const date = (value: string) => new Date(value);
const next = (rule: string, zone: string, after: string) =>
  nextOccurrence(rule, zone, date(after))?.toISOString() ?? null;

describe("nextOccurrence", () => {
  it("preserves Monday 09:00 London over spring-forward", () => {
    const rule =
      "DTSTART;TZID=Europe/London:20260323T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO";
    expect(next(rule, "Europe/London", "2026-03-22T12:00:00Z")).toBe(
      "2026-03-23T09:00:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-03-23T09:00:00Z")).toBe(
      "2026-03-30T08:00:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-03-30T08:00:00Z")).toBe(
      "2026-04-06T08:00:00.000Z",
    );
  });

  it("preserves London wall-clock time over fall-back", () => {
    const rule = presets.weekly(["MO"], { hour: 9 });
    expect(next(rule, "Europe/London", "2026-10-19T08:00:00Z")).toBe(
      "2026-10-26T09:00:00.000Z",
    );
  });

  it("handles daily DST and non-hour UTC offsets", () => {
    expect(
      next(
        presets.daily({ hour: 9 }),
        "America/New_York",
        "2026-03-07T14:00:00Z",
      ),
    ).toBe("2026-03-08T13:00:00.000Z");
    expect(
      next(
        presets.daily({ hour: 9, minute: 15 }),
        "Asia/Kathmandu",
        "2026-07-01T00:00:00Z",
      ),
    ).toBe("2026-07-01T03:30:00.000Z");
  });

  it("returns a strictly later occurrence and preserves second precision", () => {
    const rule = presets.daily({ hour: 9, minute: 15, second: 30 });
    expect(next(rule, "UTC", "2026-07-01T09:15:29.999Z")).toBe(
      "2026-07-01T09:15:30.000Z",
    );
    expect(next(rule, "UTC", "2026-07-01T09:15:30Z")).toBe(
      "2026-07-02T09:15:30.000Z",
    );
  });

  it.each([
    ["HOURLY", "2026-07-01T10:00:00.000Z"],
    ["MINUTELY", "2026-07-01T09:01:00.000Z"],
    ["SECONDLY", "2026-07-01T09:00:01.000Z"],
  ])("supports unbounded %s custom recurrences", (frequency, expected) => {
    const rule = `DTSTART:20260701T080000Z\nRRULE:FREQ=${frequency}`;
    expect(next(rule, "UTC", "2026-07-01T09:00:00Z")).toBe(expected);
  });

  it("uses UTC DTSTART as an instant that establishes local time", () => {
    const rule = "DTSTART:20260323T090000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO";
    expect(next(rule, "Europe/London", "2026-03-23T09:00:00Z")).toBe(
      "2026-03-30T08:00:00.000Z",
    );
    const summer = "DTSTART:20260706T080000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO";
    expect(next(summer, "Europe/London", "2026-10-19T08:00:00Z")).toBe(
      "2026-10-26T09:00:00.000Z",
    );
  });

  it("supports floating DTSTART, INTERVAL, and finite COUNT without resetting", () => {
    const rule = "DTSTART:20260701T090000\nRRULE:FREQ=DAILY;INTERVAL=2;COUNT=2";
    expect(next(rule, "UTC", "2026-07-01T09:00:00Z")).toBe(
      "2026-07-03T09:00:00.000Z",
    );
    expect(next(rule, "UTC", "2026-07-03T09:00:00Z")).toBeNull();
  });

  it("honors inclusive UNTIL as a UTC instant across DST", () => {
    const rule =
      "DTSTART;TZID=Europe/London:20260323T090000\nRRULE:FREQ=WEEKLY;UNTIL=20260330T080000Z";
    expect(next(rule, "Europe/London", "2026-03-23T09:00:00Z")).toBe(
      "2026-03-30T08:00:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-03-30T08:00:00Z")).toBeNull();
    expect(
      next(
        rule.replace("080000Z", "075959Z"),
        "Europe/London",
        "2026-03-23T09:00:00Z",
      ),
    ).toBeNull();
  });

  it("skips nonexistent local times without consuming COUNT", () => {
    const rule =
      "DTSTART;TZID=Europe/London:20260328T013000\nRRULE:FREQ=DAILY;COUNT=2";
    expect(next(rule, "Europe/London", "2026-03-28T01:30:00Z")).toBe(
      "2026-03-30T00:30:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-03-30T00:30:00Z")).toBeNull();
  });

  it("sends once at the earlier instant of an ambiguous time", () => {
    const rule = "DTSTART;TZID=Europe/London:20261024T013000\nRRULE:FREQ=DAILY";
    expect(next(rule, "Europe/London", "2026-10-25T00:00:00Z")).toBe(
      "2026-10-25T00:30:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-10-25T00:45:00Z")).toBe(
      "2026-10-26T01:30:00.000Z",
    );
    expect(next(rule, "Europe/London", "2026-10-25T01:00:00Z")).toBe(
      "2026-10-26T01:30:00.000Z",
    );
  });

  it("skips months without the selected date and supports leap days", () => {
    expect(
      next(presets.monthly(31, { hour: 9 }), "UTC", "2026-01-31T09:00:00Z"),
    ).toBe("2026-03-31T09:00:00.000Z");
    expect(
      next(
        "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
        "UTC",
        "2026-01-01T00:00:00Z",
      ),
    ).toBe("2028-02-29T09:00:00.000Z");
  });

  it("supports ordinal weekdays in a custom rule", () => {
    expect(
      next(
        presets.custom(
          "FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
        ),
        "UTC",
        "2026-07-01T00:00:00Z",
      ),
    ).toBe("2026-07-31T09:00:00.000Z");
  });

  it("accepts case-insensitive RRULE fields and folded iCalendar lines", () => {
    const rule =
      "dtstart;TZID=Europe/London:20260323T090000\r\nrrule:freq=weekly;\r\n byday=mo";
    expect(
      next(presets.custom(rule), "Europe/London", "2026-03-23T09:00:00Z"),
    ).toBe("2026-03-30T08:00:00.000Z");
  });

  it("rejects invalid dates, zones, and conflicting TZIDs", () => {
    expect(() =>
      nextOccurrence("FREQ=DAILY", "Mars/Olympus", date("2026-07-01")),
    ).toThrow(/timezone/);
    expect(() =>
      nextOccurrence("FREQ=DAILY", "UTC", new Date(Number.NaN)),
    ).toThrow(/Date/);
    expect(() =>
      next(
        "DTSTART;TZID=Europe/London:20260701T090000\nRRULE:FREQ=DAILY",
        "America/New_York",
        "2026-07-01Z",
      ),
    ).toThrow(/TZID/);
  });
});

describe("evaluation far from DTSTART", () => {
  it.each([
    // 2016-01-04 is a Monday; 2026-06-29 is 547 weeks later, an odd number.
    [
      "20160104T090000",
      "WEEKLY;INTERVAL=2;BYDAY=MO",
      "2026-06-28T00:00:00Z",
      "2026-07-06T09:00:00.000Z",
    ],
    // Every fifth month from January 2016 next has a 31st in month 150.
    [
      "20160131T090000",
      "MONTHLY;INTERVAL=5",
      "2026-07-01T00:00:00Z",
      "2028-07-31T09:00:00.000Z",
    ],
    [
      "20160229T090000",
      "YEARLY;INTERVAL=2",
      "2026-07-01T00:00:00Z",
      "2028-02-29T09:00:00.000Z",
    ],
    [
      "20260101T000000",
      "DAILY;INTERVAL=7;BYDAY=TH",
      "2026-07-01T00:00:00Z",
      "2026-07-02T00:00:00.000Z",
    ],
    // 09:01 on July 2 is minute 1981, a multiple of 7.
    [
      "20260701T000000",
      "MINUTELY;INTERVAL=7;BYHOUR=9",
      "2026-07-01T10:00:00Z",
      "2026-07-02T09:01:00.000Z",
    ],
  ])("keeps the alignment of %s %s", (start, rule, after, expected) => {
    expect(next(`DTSTART:${start}\nRRULE:FREQ=${rule}`, "UTC", after)).toBe(
      expected,
    );
  });

  it("keeps local time across DST for an old anchor", () => {
    const rule =
      "DTSTART;TZID=Europe/London:20170102T090000\nRRULE:FREQ=DAILY;INTERVAL=2";
    const zone = "Europe/London";
    expect(next(rule, zone, "2026-03-28T12:00:00Z")).toBe(
      "2026-03-30T08:00:00.000Z",
    );
    expect(next(rule, zone, "2026-10-23T12:00:00Z")).toBe(
      "2026-10-24T08:00:00.000Z",
    );
    expect(next(rule, zone, "2026-10-24T12:00:00Z")).toBe(
      "2026-10-26T09:00:00.000Z",
    );
  });

  it("returns the earliest time whatever order BYHOUR lists them in", () => {
    const rule = "FREQ=DAILY;BYHOUR=17,9,17;BYMINUTE=0;BYSECOND=0";
    expect(next(rule, "UTC", "2026-07-01T00:00:00Z")).toBe(
      "2026-07-01T09:00:00.000Z",
    );
    expect(next(rule, "UTC", "2026-07-01T09:00:00Z")).toBe(
      "2026-07-01T17:00:00.000Z",
    );
  });

  it("expands a minutely rule across the repeated DST hour", () => {
    const dates = occurrencesBetween(
      "DTSTART:20261001T000000Z\nRRULE:FREQ=MINUTELY",
      "Europe/London",
      date("2026-10-25T00:58:00Z"),
      date("2026-10-25T02:01:00Z"),
    ).map((value) => value.toISOString());
    // 01:00 to 01:59 local happens twice and is sent only the first time.
    expect(dates).toEqual([
      "2026-10-25T00:58:00.000Z",
      "2026-10-25T00:59:00.000Z",
      "2026-10-25T02:00:00.000Z",
      "2026-10-25T02:01:00.000Z",
    ]);
  });
});

// Ratchet: one evaluation must stay cheap for any rule, because the sender
// evaluates stored rules for every customer within a 2 s CPU limit.
describe("evaluation budget", () => {
  const now = date("2026-12-27T10:00:30Z");
  const zone = "America/New_York";
  const BUDGET_MS = 100;
  /** Best of three, so a busy CI machine does not fail the budget. */
  const timed = (work: () => unknown) => {
    let best = Number.POSITIVE_INFINITY;
    let result: unknown;
    for (let run = 0; run < 3; run++) {
      const started = performance.now();
      try {
        result = work();
      } catch (error) {
        result = error;
      }
      best = Math.min(best, performance.now() - started);
    }
    expect(best).toBeLessThan(BUDGET_MS);
    return result;
  };
  const upTo = (end: number) =>
    Array.from({ length: end }, (_, value) => value).join(",");

  it.each([
    "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30",
    "FREQ=SECONDLY;BYMONTH=2;BYMONTHDAY=30",
    "FREQ=WEEKLY;BYDAY=MO;BYSETPOS=5",
    "FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30",
    "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
    // INTERVAL never reaches BYHOUR; rrule loops forever on both of these.
    "DTSTART:20260701T080000Z\nRRULE:FREQ=HOURLY;INTERVAL=2;BYHOUR=9",
    "DTSTART:20260701T080000Z\nRRULE:FREQ=MINUTELY;INTERVAL=1440;BYHOUR=9",
    "DTSTART:20200101T000000Z\nRRULE:FREQ=SECONDLY;COUNT=2147483647",
    `FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;BYHOUR=${upTo(24)};BYMINUTE=${upTo(60)};BYSECOND=${upTo(60)}`,
    `FREQ=DAILY;BYHOUR=${"9,".repeat(600)}9`,
  ])("nextOccurrence rejects %s quickly", (rule) => {
    expect(timed(() => nextOccurrence(rule, zone, now))).toBeInstanceOf(
      RangeError,
    );
  });

  it.each([
    ["DTSTART:19700101T000000Z\nRRULE:FREQ=SECONDLY", "2026-12-27T10:00:31Z"],
    ["DTSTART:20200101T000000Z\nRRULE:FREQ=SECONDLY", "2026-12-27T10:00:31Z"],
    ["DTSTART:20200101T000000Z\nRRULE:FREQ=MINUTELY", "2026-12-27T10:01:00Z"],
    ["DTSTART:20200101T000000Z\nRRULE:FREQ=MINUTELY;COUNT=1000", null],
    ["FREQ=DAILY;INTERVAL=2147483647", null],
  ])("nextOccurrence answers %s quickly", (rule, expected) => {
    expect(timed(() => nextOccurrence(rule, zone, now))).toEqual(
      expected === null ? null : date(expected),
    );
  });

  it("forecasts a minutely rule for 30 days but rejects a secondly one", () => {
    const forecast = (rrule: string) =>
      timed(() =>
        dailyLimitCheck(
          [{ status: "active", rrule, timezone: zone, to: ["a@example.test"] }],
          "gmail.com",
          now,
        ),
      );
    expect(
      forecast("DTSTART:20200101T000000Z\nRRULE:FREQ=MINUTELY"),
    ).toMatchObject({ occurrenceCount: 43_200 });
    expect(
      forecast("DTSTART:20200101T000000Z\nRRULE:FREQ=SECONDLY"),
    ).toBeInstanceOf(RangeError);
  });

  it("forecasts a short secondly rule", () => {
    const end = new Date(now.getTime() + 30 * 86_400_000);
    for (const bound of ["COUNT=600", "UNTIL=20261227T101030Z"]) {
      const rule = `DTSTART:20261227T100031Z\nRRULE:FREQ=SECONDLY;${bound}`;
      expect(
        timed(() => occurrencesBetween(rule, zone, now, end)),
      ).toHaveLength(600);
    }
  });
});

describe("presets", () => {
  it("generates each preset with explicit time fields", () => {
    expect(presets.daily({ hour: 9 })).toBe(
      "FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
    );
    expect(presets.weekdays({ hour: 9, minute: 30 })).toBe(
      "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=30;BYSECOND=0",
    );
    expect(presets.weekly(["FR", "MO", "MO"], { hour: 8 })).toBe(
      "FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=8;BYMINUTE=0;BYSECOND=0",
    );
    expect(presets.monthly(15, { hour: 12 })).toBe(
      "FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=12;BYMINUTE=0;BYSECOND=0",
    );
    expect(presets.custom(" RRULE:FREQ=DAILY;INTERVAL=1 ")).toBe(
      "RRULE:FREQ=DAILY;INTERVAL=1",
    );
  });

  it("weekdays skip weekends and chosen weekdays are honored", () => {
    expect(
      next(presets.weekdays({ hour: 9 }), "UTC", "2026-07-03T09:00:00Z"),
    ).toBe("2026-07-06T09:00:00.000Z");
    expect(
      next(
        presets.weekly(["WE", "FR"], { hour: 9 }),
        "UTC",
        "2026-07-01T09:00:00Z",
      ),
    ).toBe("2026-07-03T09:00:00.000Z");
  });

  it("rejects invalid preset arguments", () => {
    for (const time of [
      { hour: -1 },
      { hour: 24 },
      { hour: 1.5 },
      { hour: Number.NaN },
      { hour: 9, minute: 60 },
      { hour: 9, second: -1 },
    ]) {
      expect(() => presets.daily(time)).toThrow(RangeError);
    }
    for (const day of [0, 32, 1.5])
      expect(() => presets.monthly(day, { hour: 9 })).toThrow(RangeError);
    expect(() => presets.weekly([], { hour: 9 })).toThrow(RangeError);
    expect(() => presets.weekly(["XX" as Weekday], { hour: 9 })).toThrow(
      RangeError,
    );
  });

  it.each([
    "",
    "BYHOUR=9",
    "FREQ=INVALID",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;COUNT=-1",
    "FREQ=DAILY;COUNT=1,2",
    "FREQ=DAILY;COUNT=1;UNTIL=20260701T090000Z",
    "FREQ=DAILY;BYHOUR=24",
    "FREQ=DAILY;BYMINUTE=60",
    "FREQ=DAILY;BYSECOND=60",
    "FREQ=DAILY;BYMONTH=13",
    "FREQ=MONTHLY;BYMONTHDAY=0",
    "FREQ=DAILY;BYDAY=XX",
    "FREQ=DAILY;BYDAY=1MO",
    "FREQ=MONTHLY;BYDAY=0MO",
    "FREQ=YEARLY;BYYEARDAY=367",
    "FREQ=WEEKLY;WKST=XX",
    "FREQ=WEEKLY;WKST=MO,TU",
    "FREQ=DAILY;FREQ=WEEKLY",
    "FREQ=DAILY;BYHOUR=NaN",
    "FREQ=DAILY;BYHOUR=1.5",
    "FREQ=DAILY;INTERVAL=9007199254740992",
    "FREQ=DAILY;UNTIL=20260230T090000Z",
    "FREQ=DAILY;BYYEARDAY=1",
    "FREQ=WEEKLY;BYMONTHDAY=1",
    "FREQ=YEARLY;BYWEEKNO=1;BYDAY=1MO",
    "FREQ=DAILY;BYWEEKNO=1",
    "FREQ=MONTHLY;BYSETPOS=1",
    "DTSTART:20260230T090000\nRRULE:FREQ=DAILY",
    "DTSTART;TZID=Invalid/Zone:20260701T090000\nRRULE:FREQ=DAILY",
    "DTSTART;TZID=Europe/London:20260701T090000Z\nRRULE:FREQ=DAILY",
    "FREQ=DAILY\nRRULE:FREQ=WEEKLY",
    "RRULE:FREQ=DAILY\nEXDATE:20260701T090000Z",
    `FREQ=DAILY;BYHOUR=${"9,".repeat(500)}9`,
  ])("rejects invalid custom RRULE %s", (rule) => {
    expect(() => presets.custom(rule)).toThrow(RangeError);
    expect(() => nextOccurrence(rule, "UTC", date("2026-07-01"))).toThrow(
      RangeError,
    );
  });

  it.each([
    "FREQ=DAILY;COUNT=3",
    "FREQ=DAILY;INTERVAL=2",
    "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=4",
  ])("requires DTSTART to save %s", (rule) => {
    const body = rule.replace(/^RRULE:/, "");
    expect(() => presets.custom(rule)).toThrow(/DTSTART/);
    expect(() =>
      presets.custom(`DTSTART:20260701T090000\nRRULE:${body}`),
    ).not.toThrow();
    // Rules stored before this limit still evaluate.
    expect(nextOccurrence(rule, "UTC", date("2026-07-01"))).not.toBeNull();
  });

  it("caps COUNT when saving", () => {
    const rule = (count: number) =>
      `DTSTART:20260701T090000\nRRULE:FREQ=DAILY;COUNT=${count}`;
    expect(presets.custom(rule(1000))).toBe(rule(1000));
    expect(() => presets.custom(rule(1001))).toThrow(/COUNT/);
  });
});
