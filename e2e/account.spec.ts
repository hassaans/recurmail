import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect } from "@playwright/test";
import { fakeSupabaseUrl, test, testSessionCookie } from "./fixtures/auth";

/**
 * One test send, one attribution row and one analytics event for a user,
 * written the way the app writes them. Returns the browser id on the
 * analytics rows, which still finds the event once the user is gone.
 */
async function seedUserRows(
  request: APIRequestContext,
  user: { id: string; email: string },
): Promise<string> {
  const anonymousId = randomUUID();
  const rows: [string, Record<string, unknown>][] = [
    [
      "rpc/claim_test_send",
      { p_user_id: user.id, p_limit: 5, p_window_seconds: 3600 },
    ],
    [
      "user_attribution",
      {
        user_id: user.id,
        anonymous_id: anonymousId,
        user_email: user.email,
        first_source: "direct",
        signed_up_at: new Date().toISOString(),
      },
    ],
    [
      "analytics_events",
      {
        event: "login_completed",
        anonymous_id: anonymousId,
        user_id: user.id,
        user_email: user.email,
      },
    ],
  ];
  for (const [path, data] of rows) {
    const response = await request.post(`${fakeSupabaseUrl}/rest/v1/${path}`, {
      headers: { apikey: "fake-secret-key" },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  }
  return anonymousId;
}

/** How many of a user's rows the fake database holds, and their event. */
async function userRows(
  request: APIRequestContext,
  scenarioId: string,
  userId: string,
  anonymousId: string,
) {
  const scenario = await request.get(
    `${fakeSupabaseUrl}/__test/scenarios/${scenarioId}`,
  );
  const analytics = await request.get(
    `${fakeSupabaseUrl}/__test/analytics?anonymous_id=${anonymousId}&user_id=${userId}`,
  );
  expect(scenario.ok() && analytics.ok()).toBe(true);
  const { testSends } = (await scenario.json()) as {
    testSends: { user_id: string }[];
  };
  const { events, attribution } = (await analytics.json()) as {
    events: { event: string; user_id: string | null; user_email: string }[];
    attribution: unknown[];
  };
  return {
    testSends: testSends.filter((row) => row.user_id === userId).length,
    attribution: attribution.length,
    events: events.map(({ event, user_id, user_email }) => ({
      event,
      user_id,
      user_email,
    })),
  };
}

test("account settings delete the signed-in user's account and related rows", async ({
  page,
  context,
  request,
  scenario,
}) => {
  const setup = await request.post(
    fakeSupabaseUrl + "/__test/scenarios/" + scenario.id + "/account-deletion",
  );
  expect(setup.status(), await setup.text()).toBe(200);
  // A second account on the same user, so deletion has two tokens to revoke.
  const second = await request.post(
    fakeSupabaseUrl + "/__test/scenarios/" + scenario.id + "/second-account",
  );
  expect(second.status(), await second.text()).toBe(200);
  const secondToken = ((await second.json()) as { refresh_token: string })
    .refresh_token;
  // The connected user's rows must outlive the owner's.
  const { owner, connected } = scenario;
  const ownerBrowser = await seedUserRows(request, owner);
  const otherBrowser = await seedUserRows(request, connected);
  const intact = (user: { id: string; email: string }) => ({
    testSends: 1,
    attribution: 1,
    events: [
      { event: "login_completed", user_id: user.id, user_email: user.email },
    ],
  });
  expect(await userRows(request, scenario.id, owner.id, ownerBrowser)).toEqual(
    intact(owner),
  );
  await context.addCookies([
    testSessionCookie(
      scenario.owner.accessToken,
      undefined,
      scenario.owner.refreshToken,
    ),
  ]);

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Delete account" }),
  ).toBeVisible();
  await page.getByLabel("Type delete to confirm").fill("delete");
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(page).toHaveURL(/\/?account=deleted$/);

  const snapshotResponse = await request.get(
    fakeSupabaseUrl + "/__test/scenarios/" + scenario.id,
  );
  expect(snapshotResponse.ok()).toBe(true);
  const snapshot = await snapshotResponse.json();
  expect(snapshot.deletedUserIds).toContain(scenario.owner.id);
  expect(snapshot.revokedTokens).toHaveLength(2);
  expect(snapshot.revokedTokens).toEqual(
    expect.arrayContaining([scenario.gmailRefreshToken, secondToken]),
  );
  expect(
    snapshot.connections.map((row: { user_id: string }) => row.user_id),
  ).not.toContain(scenario.owner.id);
  expect(
    snapshot.schedules.map((row: { user_id: string }) => row.user_id),
  ).not.toContain(scenario.owner.id);
  expect(
    snapshot.schedules.some(
      (row: { user_id: string }) => row.user_id === scenario.foreignUserId,
    ),
  ).toBe(true);
  // Test sends and attribution go with the user. The event stays, detached
  // from the account, and keeps its email snapshot (migration 0012).
  expect(await userRows(request, scenario.id, owner.id, ownerBrowser)).toEqual({
    testSends: 0,
    attribution: 0,
    events: [
      { event: "login_completed", user_id: null, user_email: owner.email },
    ],
  });
  expect(
    await userRows(request, scenario.id, connected.id, otherBrowser),
  ).toEqual(intact(connected));
  expect(
    (await context.cookies()).some((cookie) => cookie.name === "rm_session"),
  ).toBe(false);
});
