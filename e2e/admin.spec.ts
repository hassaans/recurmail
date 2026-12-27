import { randomUUID } from "node:crypto";
import { expect, type Locator } from "@playwright/test";
import { fakeSupabaseUrl, test, testSessionCookie } from "./fixtures/auth";

test("a signed-in non-owner gets a 404 from the admin page", async ({
  page,
  scenario,
}) => {
  await page
    .context()
    .addCookies([testSessionCookie(scenario.owner.accessToken)]);
  const response = await page.goto("/admin");
  expect(response?.status()).toBe(404);
});

interface Summary {
  visitors: number;
  signups: number;
  funnel: Record<string, number>;
}

/** The text of every cell in a table's body, row by row. */
const cells = (table: Locator) =>
  table
    .locator("tbody tr")
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.children].map((cell) => cell.textContent?.trim()),
      ),
    );

test("the site owner sees sender metrics and the acquisition summary", async ({
  page,
  context,
  request,
  scenario,
}) => {
  const callRpc = async (path: string, data: unknown) => {
    const response = await request.post(`${fakeSupabaseUrl}/rest/v1/${path}`, {
      headers: { apikey: "fake-secret-key" },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return response;
  };
  const summary = async (days: number): Promise<Summary> =>
    (await callRpc("rpc/get_analytics_summary", { p_days: days })).json();

  // Creates admin@example.test, the address in ADMIN_EMAILS, and gives the
  // connected user an old active schedule that sent twice and failed once.
  const setup = await request.post(
    `${fakeSupabaseUrl}/__test/scenarios/${scenario.id}/admin`,
  );
  expect(setup.ok(), await setup.text()).toBe(true);
  const admin = (await setup.json()) as {
    accessToken: string;
    refreshToken: string;
  };

  // Analytics rows are shared by the whole run, so this test's visitors get a
  // source of their own and the totals are checked by how much they grew.
  const before = await summary(30);
  const source = `admin-${randomUUID()}`;
  const [customer, skipper, reader] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  for (const [visitor, events] of [
    [
      customer,
      [
        "page_view",
        "signup_started",
        "signup_completed",
        "gmail_connected",
        "schedule_created",
      ],
    ],
    // Never started a sign-up in this browser, so the funnel stops there.
    [skipper, ["page_view", "signup_completed", "gmail_connected"]],
    [reader, ["page_view"]],
  ] as const)
    for (const event of events)
      await callRpc("analytics_events", {
        event,
        anonymous_id: visitor,
        source,
        path: "/",
      });
  await callRpc("user_attribution", {
    user_id: scenario.connected.id,
    anonymous_id: customer,
    first_source: source,
    signed_up_at: new Date().toISOString(),
  });
  const after = await summary(30);
  const growth = Object.fromEntries(
    Object.entries(after.funnel).map(([step, people]) => [
      step,
      people - before.funnel[step],
    ]),
  );
  expect(growth).toEqual({
    page_view: 3,
    signup_started: 1,
    signup_completed: 1,
    gmail_connected: 1,
    schedule_created: 1,
  });
  expect(after.visitors - before.visitors).toBe(3);
  expect(after.signups - before.signups).toBe(1);

  await context.addCookies([
    testSessionCookie(admin.accessToken, undefined, admin.refreshToken),
  ]);
  const response = await page.goto("/admin");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "RecurMail admin" }),
  ).toBeVisible();

  // The suite runs one test at a time and each removes its users, so these
  // count this scenario only: its three users plus the admin.
  const metrics = page.locator("main > dl");
  await expect(metrics.locator("dt")).toHaveText([
    "Signed-up users",
    "Connected Gmail accounts",
    "Active schedules",
    "Sends in the last 24 hours",
    "Failed sends in the last hour",
    "Users whose schedules kept sending for 30 days",
  ]);
  await expect(metrics.locator("dd")).toHaveText([
    "4",
    "1",
    "1",
    "2",
    "1 / 2 (50.0%)",
    "1",
  ]);

  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "Last 7 days",
    "Last 30 days",
    "Last 90 days",
  ]);
  const month = page.getByRole("region", { name: "Last 30 days" });
  await expect(month.locator("dd").first()).toHaveText(String(after.visitors));
  const [funnel, sources, retention] = await month.getByRole("table").all();
  expect((await cells(funnel)).map(([step, people]) => [step, people])).toEqual(
    [
      ["Visited", String(after.funnel.page_view)],
      ["Started sign-up", String(after.funnel.signup_started)],
      ["Signed up", String(after.funnel.signup_completed)],
      ["Connected Gmail", String(after.funnel.gmail_connected)],
      ["Created a schedule", String(after.funnel.schedule_created)],
    ],
  );
  expect(await cells(sources)).toContainEqual([source, "3", "1", "33.3%"]);
  expect(await cells(retention)).toContainEqual([source, "1", "1", "1", "1"]);
  await expect(
    month.getByRole("listitem").filter({ hasText: /^schedule_created — \d+$/ }),
  ).toBeVisible();
});
