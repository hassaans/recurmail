import { describe, expect, it } from "vitest";
import {
  describeRepeat,
  describeTimes,
  formatWallTime,
  parseRule,
} from "../lib/describe-rule";
import {
  buildRepeatRule,
  describeRuleText,
  describeSchedule,
  loadSavedRule,
} from "../lib/schedule-editor";
import { describeCadence, repeatSummary } from "../lib/schedule-time";

// 2026-10-15T04:20Z is Thursday 09:20 in Karachi.
const now = new Date("2026-10-15T04:20:00Z");
const zone = "Asia/Karachi";
const clock = "BYHOUR=9;BYMINUTE=0;BYSECOND=0";

/** What the editor shows after opening a saved rule, as ScheduleEditor does. */
function editorText(rule: string): string {
  const { locked, state } = loadSavedRule(rule, zone, now);
  return locked
    ? describeRuleText(rule, zone, now)
    : describeSchedule({ ...state, timeZone: zone, at: now });
}

describe("one wording for a rule on every surface", () => {
  // Rule, the shared wording, and whether the editor's controls can hold it.
  const cases: [rule: string, words: string, editable: boolean][] = [
    ["FREQ=DAILY", "Every day", true],
    ["FREQ=DAILY;INTERVAL=3", "Every 3 days", true],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday", true],
    ["FREQ=WEEKLY;BYDAY=FR,TH,WE,TU,MO", "Every weekday", true],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU", "Every day", true],
    [
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO",
      "Every 2 weeks on Monday and Friday",
      true,
    ],
    ["FREQ=MONTHLY;BYMONTHDAY=1", "On the 1st of every month", true],
    ["FREQ=MONTHLY;BYMONTHDAY=-1", "On the last day of every month", false],
    ["FREQ=MONTHLY;BYMONTHDAY=1,15", "Every month on the 1st and 15th", false],
    ["FREQ=MONTHLY;BYDAY=-1FR", "On the last Friday of every month", true],
    ["FREQ=MONTHLY;BYDAY=2TU", "On the second Tuesday of every month", true],
    ["FREQ=MONTHLY;BYDAY=5MO", "On the 5th Monday of every month", false],
    [
      "FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO",
      "Every 2 months on the first Monday",
      true,
    ],
    [
      "FREQ=MONTHLY;BYDAY=2TU,-1FR",
      "Every month on the second Tuesday and the last Friday",
      false,
    ],
    [
      "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
      "Every month on Monday, Tuesday, Wednesday, Thursday and Friday keeping only the last match",
      false,
    ],
    ["FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=14", "Every year on March 14", true],
    [
      "FREQ=YEARLY;INTERVAL=2;BYMONTH=3;BYMONTHDAY=14",
      "Every 2 years on March 14",
      true,
    ],
    [
      "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1",
      "Every year in February on the last day",
      false,
    ],
  ];

  it.each(cases)("%s", (rule, words, editable) => {
    // An interval needs a fixed start to count from; a past one is not shown.
    const start = /INTERVAL/.test(rule)
      ? "DTSTART:20261001T090000\nRRULE:"
      : "";
    const saved = `${start}${rule};${clock}`;
    const inZone = `${words} at 9:00 AM, Pakistan Time`;

    expect(repeatSummary(saved)).toBe(words);
    expect(describeCadence(saved, zone, now)).toBe(`${words} at 9:00 AM`);
    expect(loadSavedRule(saved, zone, now).locked).toBe(!editable);
    expect(editorText(saved)).toBe(inZone);
    // The read-only wording agrees too, even for rules the controls can hold.
    expect(describeRuleText(saved, zone, now)).toBe(inZone);
  });

  it("describes a rule the editor builds the same way once it is saved", () => {
    const { state } = loadSavedRule(
      `FREQ=MONTHLY;BYDAY=-1FR;${clock}`,
      zone,
      now,
    );
    const saved = buildRepeatRule(state, zone, now);
    expect(describeCadence(saved, zone)).toBe(
      "On the last Friday of every month at 9:00 AM",
    );
  });

  it("differs only in how named days every week are worded", () => {
    const rule = `FREQ=WEEKLY;BYDAY=FR,MO;${clock}`;
    expect(describeCadence(rule, zone)).toBe(
      "Every week on Monday and Friday at 9:00 AM",
    );
    expect(editorText(rule)).toBe(
      "Every Monday and Friday at 9:00 AM, Pakistan Time",
    );
    expect(describeRuleText(rule, zone, now)).toBe(editorText(rule));
  });

  it("lists every send time on both surfaces", () => {
    const rule = "FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0;BYSECOND=0";
    expect(describeCadence(rule, zone, now)).toBe(
      "Every day at 9:00 AM and 5:00 PM",
    );
    expect(editorText(rule)).toBe(
      "Every day at 9:00 AM and 5:00 PM, Pakistan Time",
    );
  });

  it("does not give an hourly rule a single time of day", () => {
    const rule = "DTSTART:20261001T083000\nRRULE:FREQ=HOURLY;INTERVAL=6";
    expect(describeCadence(rule, zone, now)).toBe("Every 6 hours");
    expect(editorText(rule)).toBe("Every 6 hours, Pakistan Time");
  });
});

describe("rule wording helpers", () => {
  it("reads fields with or without DTSTART and the RRULE prefix", () => {
    const fields = { FREQ: "DAILY", BYHOUR: "9" };
    expect(parseRule("FREQ=DAILY;BYHOUR=9")).toEqual(fields);
    expect(parseRule("RRULE:FREQ=DAILY;BYHOUR=9")).toEqual(fields);
    expect(
      parseRule("DTSTART:20261001T090000Z\r\nRRULE:FREQ=DAILY;BYHOUR=9"),
    ).toEqual(fields);
  });

  it("never shows rule syntax for an unknown frequency", () => {
    expect(describeRepeat(parseRule(""))).toBe("Custom recurring schedule");
    expect(describeRepeat(parseRule("FREQ=FORTNIGHTLY"))).toBe(
      "Custom recurring schedule",
    );
  });

  it("names times only when the rule holds valid ones", () => {
    expect(describeTimes({ BYHOUR: "6", BYMINUTE: "5" })).toBe("6:05 AM");
    expect(describeTimes({ BYHOUR: "0" })).toBe("12:00 AM");
    expect(describeTimes({ BYHOUR: "9", BYMINUTE: "0,30" })).toBe(
      "9:00 AM and 9:30 AM",
    );
    expect(describeTimes({ BYMINUTE: "30" })).toBeNull();
    expect(describeTimes({ BYHOUR: "24" })).toBeNull();
    expect(formatWallTime("24:00")).toBe("24:00");
  });
});
