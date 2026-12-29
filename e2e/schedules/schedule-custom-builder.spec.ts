import { expect } from "@playwright/test";
import type { ScheduleRow } from "../../apps/web/lib/schedules";
import { test } from "../fixtures/auth";
import {
  browserRequest,
  type ForecastResponse,
  openEmptyDashboard,
  pickTimeZone,
  repeatSegment,
  setDay,
  signInForSchedules,
  WEEKDAY_NAMES,
} from "../fixtures/schedules-helpers";

/** Last Fridays at 17:00 UTC between now and `end`, capped at the 5 preview rows. */
function lastFridaysUntil(end: Date): number {
  const now = new Date();
  let count = 0;
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  while (cursor <= end) {
    const lastDay = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0, 17),
    );
    const back = (lastDay.getUTCDay() - 5 + 7) % 7;
    const lastFriday = new Date(lastDay.getTime() - back * 86400000);
    if (lastFriday > now && lastFriday <= end) count += 1;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return Math.min(5, count);
}

test.beforeEach(async ({ context, request, scenario }) => {
  await signInForSchedules({ context, request, scenario });
});

test("custom builder: every 2 weeks on two days, ending after a number of sends, round-trips through edit", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("custom@example.test");
  await page.getByLabel("Subject").fill("Fortnightly digest");
  await page.getByRole("textbox", { name: "Message" }).fill("Digest body");
  await repeatSegment(page, "Custom").click();
  await expect(page.getByRole("radio", { name: "Custom" })).toBeChecked();
  const builder = page.getByTestId("custom-builder");
  await expect(builder).toBeVisible();
  await page.getByLabel("Repeat every", { exact: true }).fill("2");
  await page.getByLabel("Repeat unit", { exact: true }).selectOption("weeks");
  for (const day of WEEKDAY_NAMES)
    await setDay(page, day, day === "Monday" || day === "Friday");
  await page.getByLabel("Ends", { exact: true }).selectOption("after");
  await page.getByLabel("Number of sends", { exact: true }).fill("5");
  await page.getByLabel("Time", { exact: true }).fill("09:30");
  await pickTimeZone(page, "UTC", /Coordinated Universal Time/);
  await expect(page.getByTestId("schedule-summary")).toContainText(
    "Every 2 weeks on Monday and Friday at 9:30 AM, Coordinated Universal Time, for 5 sends",
  );
  await expect(
    page.getByTestId("next-send-preview").getByRole("listitem"),
  ).toHaveCount(5);
  // The rule syntax never reaches the screen.
  await expect(page.locator("main")).not.toContainText(
    /RRULE|FREQ=|BYDAY|COUNT=|DTSTART/,
  );
  // Years and months expose their own controls.
  await page.getByLabel("Repeat unit", { exact: true }).selectOption("years");
  await expect(page.getByLabel("Month", { exact: true })).toBeVisible();
  await page.getByLabel("Repeat unit", { exact: true }).selectOption("weeks");

  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
    page,
    "/api/schedules",
  );
  expect(saved.body.schedules).toHaveLength(1);
  const rule = saved.body.schedules[0].rrule;
  expect(rule).toMatch(/^DTSTART:\d{8}T093000\nRRULE:/);
  expect(rule).toContain(
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;BYHOUR=9;BYMINUTE=30;BYSECOND=0;COUNT=5",
  );
  const anchor = rule.slice(0, "DTSTART:20261015T093000".length);

  await page.goto(`/schedules/${saved.body.schedules[0].id}/edit`);
  await expect(page.getByRole("radio", { name: "Custom" })).toBeChecked();
  await expect(page.getByLabel("Repeat every", { exact: true })).toHaveValue(
    "2",
  );
  await expect(page.getByLabel("Repeat unit", { exact: true })).toHaveValue(
    "weeks",
  );
  await expect(page.getByRole("checkbox", { name: "Monday" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Friday" })).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Tuesday" }),
  ).not.toBeChecked();
  await expect(page.getByLabel("Ends", { exact: true })).toHaveValue("after");
  await expect(page.getByLabel("Number of sends", { exact: true })).toHaveValue(
    "5",
  );
  await expect(page.getByTestId("schedule-summary")).toContainText(
    "Every 2 weeks on Monday and Friday at 9:30 AM, Coordinated Universal Time, for 5 sends",
  );
  await page.getByLabel("Number of sends", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const reread = await browserRequest<{ schedule: ScheduleRow }>(
    page,
    `/api/schedules/${saved.body.schedules[0].id}`,
  );
  expect(reread.body.schedule.rrule).toBe(
    `${anchor}\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;BYHOUR=9;BYMINUTE=30;BYSECOND=0;COUNT=3`,
  );
});

test("custom builder: on the last Friday of every month until a date", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("monthly@example.test");
  await page.getByLabel("Subject").fill("Month-end report");
  await page.getByRole("textbox", { name: "Message" }).fill("Report body");
  await repeatSegment(page, "Custom").click();
  await page.getByLabel("Repeat every", { exact: true }).fill("1");
  await page.getByLabel("Repeat unit", { exact: true }).selectOption("months");
  await expect(
    page.getByLabel("Week of the month", { exact: true }),
  ).toBeDisabled();
  await page.getByRole("radio", { name: "the", exact: true }).click();
  await page
    .getByLabel("Week of the month", { exact: true })
    .selectOption("-1");
  await page.getByLabel("Weekday", { exact: true }).selectOption("FR");
  await expect(
    page.getByLabel("Day of the month", { exact: true }),
  ).toBeDisabled();
  const end = new Date(Date.now() + 120 * 86400000);
  const endIso = end.toISOString().slice(0, 10);
  await page.getByLabel("Ends", { exact: true }).selectOption("on");
  await page.getByLabel("End date", { exact: true }).fill(endIso);
  await page.getByLabel("Time", { exact: true }).fill("17:00");
  await pickTimeZone(page, "UTC", /Coordinated Universal Time/);
  const endWords = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(end);
  await expect(page.getByTestId("schedule-summary")).toContainText(
    `On the last Friday of every month at 5:00 PM, Coordinated Universal Time, until ${endWords}`,
  );
  await expect(
    page.getByTestId("next-send-preview").getByRole("listitem"),
  ).toHaveCount(lastFridaysUntil(new Date(`${endIso}T23:59:59Z`)));
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
    page,
    "/api/schedules",
  );
  expect(saved.body.schedules[0].rrule).toBe(
    `FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=0;BYSECOND=0;UNTIL=${endIso.replace(/-/g, "")}T235959`,
  );
  await page.goto(`/schedules/${saved.body.schedules[0].id}/edit`);
  await expect(page.getByRole("radio", { name: "Custom" })).toBeChecked();
  await expect(page.getByLabel("Repeat unit", { exact: true })).toHaveValue(
    "months",
  );
  await expect(
    page.getByRole("radio", { name: "the", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByLabel("Week of the month", { exact: true }),
  ).toHaveValue("-1");
  await expect(page.getByLabel("Weekday", { exact: true })).toHaveValue("FR");
  await expect(page.getByLabel("Ends", { exact: true })).toHaveValue("on");
  await expect(page.getByLabel("End date", { exact: true })).toHaveValue(
    endIso,
  );
});

test("custom builder: an end date in the past blocks saving with a plain error", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("past@example.test");
  await page.getByLabel("Subject").fill("Already over");
  await page.getByRole("textbox", { name: "Message" }).fill("Body");
  await repeatSegment(page, "Custom").click();
  await page.getByLabel("Ends", { exact: true }).selectOption("on");
  await page.getByLabel("End date", { exact: true }).fill("2020-01-01");
  await expect(page.getByTestId("next-send-preview")).toContainText(
    "Finish the repeat pattern",
  );
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/schedules\/new$/);
  await expect(
    page.getByText(
      "This schedule has no upcoming sends. Change the end date or count.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Repeat every", { exact: true })).toBeFocused();
});

test("a saved rule the builder cannot show gets a plain-English summary and a Replace action", async ({
  page,
  scenario,
}) => {
  await openEmptyDashboard(page, scenario);
  const created = await browserRequest<ForecastResponse>(
    page,
    "/api/schedules",
    "POST",
    {
      subject: "Last weekday report",
      body_text: "Report body",
      to: ["lastday@example.test"],
      rrule:
        "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;BYHOUR=17;BYMINUTE=0;BYSECOND=0",
      timezone: "UTC",
    },
  );
  expect(created.status).toBe(201);
  const path = `/api/schedules/${created.body.schedule.id}`;
  await page.goto(`/schedules/${created.body.schedule.id}/edit`);
  const locked = page.getByTestId("locked-rule");
  await expect(locked).toBeVisible();
  await expect(locked).toContainText(
    "Every month on Monday, Tuesday, Wednesday, Thursday and Friday keeping only the last match at 5:00 PM, Coordinated Universal Time",
  );
  await expect(page.locator("main")).not.toContainText(
    /RRULE|FREQ=|BYSETPOS|BYDAY/,
  );
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByLabel("Time", { exact: true })).toHaveCount(0);
  await expect(
    page.getByTestId("next-send-preview").getByRole("listitem"),
  ).toHaveCount(5);
  // Saving without touching the pattern keeps the rule verbatim.
  await page.getByLabel("Subject").fill("Last weekday report, renamed");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const kept = await browserRequest<{ schedule: ScheduleRow }>(page, path);
  expect(kept.body.schedule.subject).toBe("Last weekday report, renamed");
  expect(kept.body.schedule.rrule).toBe(created.body.schedule.rrule);

  await page.goto(`/schedules/${created.body.schedule.id}/edit`);
  await page
    .getByRole("button", { name: "Replace with a new schedule" })
    .click();
  await expect(page.getByTestId("locked-rule")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Weekly" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Weekly" })).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(
    "Coordinated Universal Time (UTC), UTC+0",
  );
  for (const day of WEEKDAY_NAMES) await setDay(page, day, day === "Monday");
  await page.getByLabel("Time", { exact: true }).fill("08:00");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const replaced = await browserRequest<{ schedule: ScheduleRow }>(page, path);
  expect(replaced.body.schedule.rrule).toBe(
    "FREQ=WEEKLY;BYDAY=MO;BYHOUR=8;BYMINUTE=0;BYSECOND=0",
  );
});
