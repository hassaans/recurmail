import { expect } from "@playwright/test";
import type { ScheduleRow } from "../../apps/web/lib/schedules";
import { test } from "../fixtures/auth";
import {
  browserRequest,
  dayChip,
  type ForecastResponse,
  openEmptyDashboard,
  pickTimeZone,
  repeatSegment,
  setDay,
  signInForSchedules,
  WEEKDAY_NAMES,
} from "../fixtures/schedules-helpers";

test.beforeEach(async ({ context, request, scenario }) => {
  await signInForSchedules({ context, request, scenario });
});

test("weekly Monday editor saves and dashboard shows the next Monday", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("weekly@example.test");
  await page.getByLabel("Subject").fill("Monday check-in");
  await page
    .getByRole("textbox", { name: "Message" })
    .fill("The weekly update.");
  await repeatSegment(page, "Weekly").click();
  await expect(page.getByRole("radio", { name: "Weekly" })).toBeChecked();
  for (const day of WEEKDAY_NAMES) await setDay(page, day, day === "Monday");
  await page.getByLabel("Time", { exact: true }).fill("09:15");
  await pickTimeZone(page, "UTC", /Coordinated Universal Time/);
  await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(
    "Coordinated Universal Time (UTC), UTC+0",
  );
  await expect(page.getByTestId("schedule-summary")).toContainText(
    "Every Monday at 9:15 AM, Coordinated Universal Time",
  );
  await expect(page.getByTestId("next-send-preview")).toContainText("Monday");
  await expect(
    page.getByTestId("next-send-preview").getByRole("listitem"),
  ).toHaveCount(5);
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  await expect(
    page.getByRole("status").filter({ hasText: "Schedule saved." }),
  ).toBeVisible();
  await expect(page.getByText("Monday check-in")).toBeVisible();
  const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
    page,
    "/api/schedules",
  );
  expect(saved.body.schedules).toHaveLength(1);
  const nextMonday = new Date(saved.body.schedules[0].next_send_at);
  expect(nextMonday.getUTCDay()).toBe(1);
  const card = page
    .getByRole("listitem")
    .filter({ hasText: "Monday check-in" });
  await expect(card).toContainText("Next send");
  await expect(card.locator("time")).toHaveText(/^Mon, .* at 9:15 AM /);
});

test("schedule editor fits a 375px viewport without horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/schedules/new");
  await page
    .getByRole("textbox", { name: "To" })
    .fill("first@example.test, second@example.test, third@example.test ");
  await page.getByRole("button", { name: "Add Cc" }).click();
  await expect(page.getByRole("textbox", { name: "Cc" })).toBeFocused();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
  const dayRows = new Set<number>();
  for (const day of WEEKDAY_NAMES) {
    const box = await dayChip(page, day).boundingBox();
    expect(box).not.toBeNull();
    dayRows.add(Math.round(box?.y ?? -1));
  }
  expect(dayRows.size).toBe(1);
  const actions = page.getByRole("button", { name: "Save schedule" });
  await expect(actions).toBeInViewport();
  await expect(page.getByRole("link", { name: "Cancel" })).toBeInViewport();

  // Every custom-builder shape must fit too: each unit, both monthly modes
  // and each "Ends" choice.
  const noOverflow = async (label: string) => {
    const widths = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(widths.document, `${label} overflows 375px`).toBeLessThanOrEqual(
      widths.viewport,
    );
  };
  await repeatSegment(page, "Custom").click();
  await expect(page.getByTestId("custom-builder")).toBeVisible();
  for (const unit of ["days", "weeks", "months", "years"] as const) {
    await page.getByLabel("Repeat unit", { exact: true }).selectOption(unit);
    await noOverflow(`custom ${unit}`);
    if (unit === "months") {
      await page.locator("label[for='custom-month-mode-weekday']").click();
      await expect(page.locator("#custom-month-mode-weekday")).toBeChecked();
      await noOverflow("custom months on a weekday");
      await page.locator("label[for='custom-month-mode-day']").click();
    }
  }
  for (const ends of ["on", "after"] as const) {
    await page.getByLabel("Ends", { exact: true }).selectOption(ends);
    await expect(
      page.getByLabel(ends === "on" ? "End date" : "Number of sends", {
        exact: true,
      }),
    ).toBeVisible();
    await noOverflow(`ends ${ends}`);
  }

  // The opened time zone list stays inside the viewport.
  const picker = page.getByRole("combobox", { name: "Time zone" });
  await picker.click();
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const listBox = await list.boundingBox();
  expect(listBox).not.toBeNull();
  expect(listBox?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((listBox?.x ?? 0) + (listBox?.width ?? 0)).toBeLessThanOrEqual(375);
  await noOverflow("open time zone list");
});

test("recipient chips commit on comma and Enter, flag bad addresses and remove with Backspace", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  const to = page.getByRole("textbox", { name: "To" });
  const chips = page
    .getByRole("list", { name: "To recipients" })
    .getByRole("listitem");
  await to.pressSequentially("ayesha@example.test, omar@example.test");
  await expect(chips).toHaveText(["ayesha@example.test"]);
  await expect(to).toHaveValue("omar@example.test");
  await to.press("Enter");
  await expect(chips).toHaveText(["ayesha@example.test", "omar@example.test"]);
  await expect(to).toHaveValue("");
  await expect(page.getByText("2 recipients")).toBeVisible();
  await to.pressSequentially("not-an-address");
  await to.press("Enter");
  await expect(chips).toHaveText([
    "ayesha@example.test",
    "omar@example.test",
    "Invalid address: not-an-address",
  ]);
  await expect(
    page.getByText("One address doesn't look right. Fix or remove it."),
  ).toBeVisible();
  await to.press("Backspace");
  await expect(chips).toHaveText(["ayesha@example.test", "omar@example.test"]);
  await page
    .getByRole("button", { name: "Remove ayesha@example.test" })
    .click();
  await expect(chips).toHaveText(["omar@example.test"]);
  await expect(to).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Cc" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add Bcc" }).click();
  await expect(page.getByRole("textbox", { name: "Bcc" })).toBeFocused();
});

test("saving an empty form shows inline errors and focuses the first one", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/schedules\/new$/);
  await expect(page.getByText("Add at least one recipient.")).toBeVisible();
  await expect(page.getByText("Add a subject.")).toBeVisible();
  await expect(page.getByText("Write a message.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "To" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "To" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await page.getByRole("textbox", { name: "To" }).fill("fixed@example.test ");
  await expect(page.getByText("Add at least one recipient.")).toHaveCount(0);
});

test("editor displays the daily-limit warning exactly as returned by the API", async ({
  page,
  scenario,
}) => {
  await page.goto("/schedules/new");
  const recipients = Array.from(
    { length: 400 },
    (_, index) => `daily${index}@example.test`,
  );
  await page.getByRole("textbox", { name: "To" }).fill(recipients.join(", "));
  await page.getByLabel("Subject").fill("Daily limit warning");
  await page.getByRole("textbox", { name: "Message" }).fill("Daily message");
  await repeatSegment(page, "Daily").click();
  await expect(page.getByRole("radio", { name: "Daily" })).toBeChecked();
  await expect(page.getByText("400 recipients")).toBeVisible();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  await expect(
    page.getByText(
      `Personal Gmail daily recipient limit forecast for ${scenario.connected.email} is warn (400/500).`,
      { exact: true },
    ),
  ).toBeVisible();
});

test("edit mode loads and saves an existing schedule", async ({
  page,
  scenario,
}) => {
  await openEmptyDashboard(page, scenario);
  const created = await browserRequest<ForecastResponse>(
    page,
    "/api/schedules",
    "POST",
    {
      subject: "Existing title",
      body_text: "Existing message",
      to: ["existing@example.test"],
      rrule: "FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
      timezone: "UTC",
    },
  );
  await page.goto(`/schedules/${created.body.schedule.id}/edit`);
  await expect(page.getByLabel("Subject")).toHaveValue("Existing title");
  await expect(
    page.getByRole("list", { name: "To recipients" }).getByRole("listitem"),
  ).toHaveText(["existing@example.test"]);
  await expect(page.getByRole("textbox", { name: "Cc" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveText(
    "Existing message",
  );
  await expect(page.getByRole("radio", { name: "Weekly" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Monday" })).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Tuesday" }),
  ).not.toBeChecked();
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("09:00");
  await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(
    "Coordinated Universal Time (UTC), UTC+0",
  );
  await page.getByLabel("Subject").fill("Edited title");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);
  const reread = await browserRequest<{ schedule: ScheduleRow }>(
    page,
    `/api/schedules/${created.body.schedule.id}`,
  );
  expect(reread.body.schedule.subject).toBe("Edited title");
});

test("bold, italic and new lines typed in the editor survive saving and reopening", async ({
  page,
}) => {
  await page.goto("/schedules/new");
  await page.getByRole("textbox", { name: "To" }).fill("format@example.test");
  await page.getByLabel("Subject").fill("Formatted note");
  // Real typing and shortcuts, so the browser writes its own <b>, <i> and <div>.
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.keyboard.type("Line one ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("bold");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Line two ");
  await page.keyboard.press("ControlOrMeta+i");
  await page.keyboard.type("italic");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect(page).toHaveURL(/\/dashboard\?saved=1/);

  const saved = await browserRequest<{ schedules: ScheduleRow[] }>(
    page,
    "/api/schedules",
  );
  const html = saved.body.schedules[0].body_html ?? "";
  expect(html).toContain("<strong>bold</strong>");
  expect(html).toContain("<em>italic</em>");
  expect(html).toMatch(/Line one <strong>bold<\/strong><p>Line two /);

  await page.goto(`/schedules/${saved.body.schedules[0].id}/edit`);
  const message = page.getByRole("textbox", { name: "Message" });
  await expect(message.locator("strong")).toHaveText("bold");
  await expect(message.locator("em")).toHaveText("italic");
  expect(await message.innerText()).toMatch(
    /^Line one bold\n+Line two italic$/,
  );
});
