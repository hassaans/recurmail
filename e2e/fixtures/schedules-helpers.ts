import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  type Page,
} from "@playwright/test";
import type { ScheduleRow } from "../../apps/web/lib/schedules";
import { fakeSupabaseUrl, type Scenario, testSessionCookie } from "./auth";

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export async function pickTimeZone(
  page: Page,
  query: string,
  optionName: RegExp,
) {
  const picker = page.getByRole("combobox", { name: "Time zone" });
  await picker.fill(query);
  await page.getByRole("option", { name: optionName }).first().click();
}

const DAY_KEYS: Record<string, string> = {
  Monday: "MO",
  Tuesday: "TU",
  Wednesday: "WE",
  Thursday: "TH",
  Friday: "FR",
  Saturday: "SA",
  Sunday: "SU",
};

/** The visible chip for a weekday; its checkbox is visually hidden. */
export function dayChip(page: Page, day: string) {
  return page.getByTestId(`day-chip-${DAY_KEYS[day]}`);
}

/** Visible text of a Repeat segment; the radio behind it is visually hidden. */
export function repeatSegment(page: Page, label: string) {
  return page.getByText(label, { exact: true });
}

export async function setDay(page: Page, day: string, on: boolean) {
  const checkbox = page.getByRole("checkbox", { name: day });
  if ((await checkbox.isChecked()) !== on) await dayChip(page, day).click();
  await expect(checkbox).toBeChecked({ checked: on });
}

export interface ForecastResponse {
  schedule: ScheduleRow;
  dailyLimitCheck: {
    status: "ok" | "warn" | "over";
    count: number;
    limit: number;
  };
  warning?: string;
}

// Browser fetch supplies the real Origin and HttpOnly session cookie. The app's
// authentication, route handlers and Supabase store all run without interception.
export async function browserRequest<T>(
  page: Page,
  path: string,
  method = "GET",
  data?: object,
) {
  return page.evaluate(
    async ({ path, method, data }) => {
      const response = await fetch(path, {
        method,
        credentials: "same-origin",
        ...(data === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(data),
            }),
      });
      return {
        status: response.status,
        body: (response.status === 204 ? null : await response.json()) as T,
      };
    },
    { path, method, data },
  );
}

/**
 * Gives the connected user an empty schedule store and signs them in. It loads
 * no page, so a spec can go straight to the route it tests.
 */
export async function signInForSchedules({
  context,
  request,
  scenario,
}: {
  context: BrowserContext;
  request: APIRequestContext;
  scenario: Scenario;
}) {
  const setup = await request.post(
    `${fakeSupabaseUrl}/__test/scenarios/${scenario.id}/schedule-api`,
  );
  expect(setup.status()).toBe(200);
  expect(await setup.json()).toEqual({ user_id: scenario.connected.id });
  await context.addCookies([
    testSessionCookie(
      scenario.connected.accessToken,
      undefined,
      scenario.connected.refreshToken,
    ),
  ]);
}

/**
 * Opens the dashboard and checks that it starts with no schedules.
 * `browserRequest` needs a loaded app page, so call this before using it.
 */
export async function openEmptyDashboard(page: Page, scenario: Scenario) {
  await page.goto("/dashboard");
  await expect(
    page.getByText(`Signed in as ${scenario.connected.email}`),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Gmail accounts", exact: true }),
  ).toBeVisible();
  const listed = await browserRequest<{ schedules: ScheduleRow[] }>(
    page,
    "/api/schedules",
  );
  expect(listed.status).toBe(200);
  expect(listed.body.schedules).toEqual([]);
}
