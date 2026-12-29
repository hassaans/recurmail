import { expect } from "@playwright/test";
import { scheduleDefaults } from "../../apps/web/lib/schedule-editor";
import type { ScheduleRow } from "../../apps/web/lib/schedules";
import { test } from "../fixtures/auth";
import {
  browserRequest,
  type ForecastResponse,
  signInForSchedules,
  WEEKDAY_NAMES,
} from "../fixtures/schedules-helpers";

test.beforeEach(async ({ context, request, scenario }) => {
  await signInForSchedules({ context, request, scenario });
});

test.describe("browser time zone", () => {
  test.use({ timezoneId: "Asia/Karachi" });

  test("new schedules default to the browser zone, today's weekday and the next whole hour", async ({
    page,
  }) => {
    const before = scheduleDefaults(new Date(), "Asia/Karachi");
    await page.goto("/schedules/new");
    await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(
      "Pakistan Time (Asia/Karachi), UTC+5",
    );
    await expect(page.getByRole("radio", { name: "Weekly" })).toBeChecked();
    const after = scheduleDefaults(new Date(), "Asia/Karachi");
    const timeValue = await page
      .getByLabel("Time", { exact: true })
      .inputValue();
    expect([before.time, after.time]).toContain(timeValue);
    const checked = await Promise.all(
      WEEKDAY_NAMES.map((day) =>
        page.getByRole("checkbox", { name: day }).isChecked(),
      ),
    );
    const checkedNames = WEEKDAY_NAMES.filter((_, index) => checked[index]);
    const expectedWeekday = timeValue === before.time ? before : after;
    const weekdayNameByKey: Record<string, string> = {
      MO: "Monday",
      TU: "Tuesday",
      WE: "Wednesday",
      TH: "Thursday",
      FR: "Friday",
      SA: "Saturday",
      SU: "Sunday",
    };
    expect(checkedNames).toEqual([weekdayNameByKey[expectedWeekday.weekday]]);
    await expect(page.getByTestId("schedule-summary")).toContainText(
      "Pakistan Time",
    );
    await page.getByRole("textbox", { name: "To" }).fill("pk@example.test");
    await page.getByLabel("Subject").fill("Karachi default");
    await page.getByRole("textbox", { name: "Message" }).fill("Salaam");
    await page.getByRole("button", { name: "Save schedule" }).click();
    await expect(page).toHaveURL(/\/dashboard\?saved=1/);
    const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
      page,
      "/api/schedules",
    );
    expect(saved.body.schedules).toHaveLength(1);
    expect(saved.body.schedules[0].timezone).toBe("Asia/Karachi");
    expect(saved.body.schedules[0].rrule).toContain(
      "BYDAY=" + expectedWeekday.weekday,
    );
    expect(saved.body.schedules[0].rrule).toContain(
      "BYHOUR=" + Number(expectedWeekday.time.slice(0, 2)),
    );
  });
});

test.describe("browser with a legacy time zone id", () => {
  // Chromium still reports some zones under their old names. The picker shows
  // and saves the current IANA id instead.
  test.use({ timezoneId: "Asia/Calcutta" });

  test("new schedules default to the canonical id and saved legacy ids load as canonical", async ({
    page,
  }) => {
    await page.goto("/schedules/new");
    const picker = page.getByRole("combobox", { name: "Time zone" });
    await expect(picker).toHaveValue("India Time (Asia/Kolkata), UTC+5:30");
    await expect(page.getByTestId("schedule-summary")).toContainText(
      "India Time",
    );
    await expect(page.locator("main")).not.toContainText("Calcutta");
    await page.getByRole("textbox", { name: "To" }).fill("in@example.test");
    await page.getByLabel("Subject").fill("Kolkata default");
    await page.getByRole("textbox", { name: "Message" }).fill("Namaste");
    await page.getByRole("button", { name: "Save schedule" }).click();
    await expect(page).toHaveURL(/\/dashboard\?saved=1/);
    const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
      page,
      "/api/schedules",
    );
    expect(saved.body.schedules).toHaveLength(1);
    expect(saved.body.schedules[0].timezone).toBe("Asia/Kolkata");

    // The saved notice has the success look and closes on its own.
    const notice = page
      .getByRole("main")
      .getByRole("status")
      .filter({ hasText: "Schedule saved." });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Dismiss" })).toBeVisible();
    await expect(notice).toHaveCount(0, { timeout: 10000 });

    // A schedule saved under the old id (the API still accepts it) opens and
    // saves under the current one.
    const legacy = await browserRequest<ForecastResponse>(
      page,
      "/api/schedules",
      "POST",
      {
        subject: "Saigon standup",
        body_text: "Legacy zone",
        to: ["vn@example.test"],
        rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
        timezone: "Asia/Saigon",
      },
    );
    expect(legacy.status).toBe(201);
    expect(legacy.body.schedule.timezone).toBe("Asia/Saigon");
    await page.goto(`/schedules/${legacy.body.schedule.id}/edit`);
    await expect(picker).toHaveValue(/\(Asia\/Ho_Chi_Minh\), UTC\+7$/);
    await expect(page.locator("main")).not.toContainText("Asia/Saigon");
    await page.getByLabel("Subject").fill("Ho Chi Minh City standup");
    await page.getByRole("button", { name: "Save schedule" }).click();
    await expect(page).toHaveURL(/\/dashboard\?saved=1/);
    const reread = await browserRequest<{ schedule: ScheduleRow }>(
      page,
      `/api/schedules/${legacy.body.schedule.id}`,
    );
    expect(reread.body.schedule.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(reread.body.schedule.subject).toBe("Ho Chi Minh City standup");
  });
});

test.describe("time zone picker", () => {
  test.use({ timezoneId: "Asia/Karachi" });

  test("opens on the current zone with Suggested, Common and All groups and reaches every zone", async ({
    page,
  }) => {
    await page.goto("/schedules/new");
    const picker = page.getByRole("combobox", { name: "Time zone" });
    await picker.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await picker.click();
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("time-zone-group")).toHaveText([
      "Suggested",
      "Common",
      "All",
    ]);
    const options = page.getByRole("listbox").getByRole("option");
    const first = options.first();
    await expect(first).toContainText("Asia/Karachi");
    await expect(first).toHaveAttribute("aria-selected", "true");
    await expect(first).toBeInViewport();
    const activeId = await picker.getAttribute("aria-activedescendant");
    expect(activeId).toBeTruthy();
    expect(await first.getAttribute("id")).toBe(activeId);
    const zoneCount = await page.evaluate(
      () => Intl.supportedValuesOf("timeZone").length,
    );
    expect(zoneCount).toBeGreaterThan(300);
    // Suggested + Common + All: every runtime zone is in the list, none capped.
    expect(await options.count()).toBeGreaterThanOrEqual(zoneCount);
    await expect(options.filter({ hasText: "Pacific/Tongatapu" })).toHaveCount(
      1,
    );
    await expect(options.filter({ hasText: "Pacific/Pago_Pago" })).toHaveCount(
      1,
    );
    // Keyboard: Escape closes, ArrowDown reopens on the current zone.
    await picker.press("Escape");
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await picker.press("ArrowDown");
    await expect(picker).toHaveAttribute("aria-expanded", "true");
    await expect(options.first()).toContainText("Asia/Karachi");
  });

  test("search matches abbreviations, countries and non-IANA cities", async ({
    page,
  }) => {
    await page.goto("/schedules/new");
    const picker = page.getByRole("combobox", { name: "Time zone" });
    const firstOption = page.getByRole("listbox").getByRole("option").first();
    const cases: [string, RegExp][] = [
      ["PKT", /Asia\/Karachi/],
      ["Lahore", /Asia\/Karachi/],
      ["Islamabad", /Asia\/Karachi/],
      ["Pakistan", /Asia\/Karachi/],
      ["IST", /Asia\/Kolkata/],
      ["Mumbai", /Asia\/Kolkata/],
      ["Delhi", /Asia\/Kolkata/],
      ["Bangalore", /Asia\/Kolkata/],
      ["India", /Asia\/Kolkata/],
      ["EST", /America\/New_York/],
      ["EDT", /America\/New_York/],
      ["PST", /America\/Los_Angeles/],
      ["PDT", /America\/Los_Angeles/],
      ["San Francisco", /America\/Los_Angeles/],
      ["Seattle", /America\/Los_Angeles/],
      ["United States", /America\/New_York/],
      ["Toronto", /America\/Toronto/],
      ["GMT", /Europe\/London/],
      ["BST", /Europe\/London/],
      ["United Kingdom", /Europe\/London/],
      ["Germany", /Europe\/Berlin/],
      ["CET", /Europe\/(Berlin|Paris)/],
      ["UAE", /Asia\/Dubai/],
      ["JST", /Asia\/Tokyo/],
      ["AEST", /Australia\/Sydney/],
      ["Sydney", /Australia\/Sydney/],
    ];
    for (const [query, expected] of cases) {
      await picker.fill(query);
      await expect(firstOption, `query ${query}`).toContainText(expected);
    }
    await picker.fill("Lahore");
    await firstOption.click();
    await expect(picker).toHaveValue("Pakistan Time (Asia/Karachi), UTC+5");
    await picker.fill("no such place");
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(0);
    await expect(
      page.getByText("No time zone matches “no such place”"),
    ).toBeVisible();
  });
});
