import { createDecipheriv } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type BrowserContext, expect, type Page } from "@playwright/test";
import {
  appOrigin,
  fakeSupabaseUrl,
  test,
  testEncryptionKey,
  testSessionCookie,
  webPort,
} from "./fixtures/auth";

/** Everything this run's web server has printed (fixtures/web-server.mjs). */
const serverLog = () =>
  readFile(
    resolve(__dirname, `../test-results/web-server-${webPort}.log`),
    "utf8",
  );

/** Opens a v1 envelope: `aad` is what it was bound to when it was sealed. */
function decrypt(envelope: string, aad: string): string {
  const [, iv, tag, ciphertext] = envelope.split(".");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(testEncryptionKey, "base64"),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]).toString();
}

/** The session sealed in the browser's rm_session cookie. */
async function openSessionCookie(context: BrowserContext) {
  const cookie = (await context.cookies()).find(
    ({ name }) => name === "rm_session",
  );
  if (!cookie) throw new Error("rm_session is not set");
  return JSON.parse(decrypt(cookie.value, "session")) as {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
  };
}

async function useFakeGoogleSignin(page: Page) {
  await page.route("**/auth/signin", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const headers = response.headers();
    const googleUrl = new URL(headers.location);
    headers.location = `${fakeSupabaseUrl}${googleUrl.pathname}${googleUrl.search}`;
    await route.fulfill({ response, headers });
  });
}

test("signed-out visitor sees Google sign-in on the dashboard", async ({
  page,
}) => {
  const response = await page.goto("/dashboard");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Sign in to RecurMail",
  );
  await expect(
    page.getByRole("link", { name: "Sign in with Google" }),
  ).toHaveAttribute("href", "/auth/signin");
  await expect(
    page.getByText("Gmail is a trademark of Google LLC.", { exact: false }),
  ).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

test("the sign-in button's first redirect is Google with an app-origin callback", async ({
  page,
}) => {
  await page.goto("/dashboard");
  let authorizationUrl = "";
  await page.route("**/auth/signin", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    authorizationUrl = response.headers().location;
    const headers = response.headers();
    delete headers.location;
    await route.fulfill({
      response,
      status: 200,
      headers,
      contentType: "text/html",
      body: "<p>Google authorization boundary</p>",
    });
  });
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await expect(page.getByText("Google authorization boundary")).toBeVisible();
  const authorization = new URL(authorizationUrl);
  expect(authorization.origin).toBe("https://accounts.google.com");
  expect(authorization.pathname).toBe("/o/oauth2/v2/auth");
  expect(
    new URL(authorization.searchParams.get("redirect_uri") ?? "").origin,
  ).toBe(appOrigin);
});

test("Google sign-in callback with fake Supabase leads to Connect Gmail without provider tokens in the page", async ({
  page,
  context,
  scenario,
}) => {
  await useFakeGoogleSignin(page);
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByText(`Signed in as ${scenario.owner.email}`),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect Gmail", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Connect the Google account you want to send from", {
      exact: false,
    }),
  ).toBeVisible();
  const html = await page.content();
  expect(html).not.toContain("fake-google-access");
  expect(html).not.toContain("fake-google-refresh");
  const cookies = await context.cookies();
  expect(cookies.find((cookie) => cookie.name === "rm_session")?.httpOnly).toBe(
    true,
  );
  expect(JSON.stringify(cookies)).not.toContain("fake-google");
});

test("Connect Gmail asks Google for send permission plus the granting account, and permission denial explains the need and offers retry", async ({
  page,
  context,
  scenario,
}) => {
  await context.addCookies([
    testSessionCookie(
      scenario.owner.accessToken,
      undefined,
      scenario.owner.refreshToken,
    ),
  ]);
  await page.goto("/dashboard");
  let consentUrl = "";
  // Exercise the real POST, stopping at the external Google redirect boundary.
  await page.route("**/api/gmail/connect", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    expect(response.status()).toBe(303);
    const responseHeaders = response.headers();
    consentUrl = responseHeaders.location;
    delete responseHeaders.location;
    await route.fulfill({
      response,
      status: 200,
      headers: { ...responseHeaders, "content-type": "text/html" },
      body: "<p>Fake Google consent</p>",
    });
  });
  await page
    .getByRole("button", { name: "Connect Gmail", exact: true })
    .click();
  await expect(page.getByText("Fake Google consent")).toBeVisible();
  const consent = new URL(consentUrl);
  expect(consent.origin).toBe(fakeSupabaseUrl);
  expect(consent.searchParams.get("scope")).toBe(
    "openid email https://www.googleapis.com/auth/gmail.send",
  );
  // The first account is chosen on Google's chooser, not pinned to the
  // sign-in address, so no login_hint and the chooser is forced.
  expect(consent.searchParams.get("login_hint")).toBeNull();
  expect(consent.searchParams.get("access_type")).toBe("offline");
  expect(consent.searchParams.get("prompt")).toBe("consent select_account");
  expect(consent.searchParams.get("include_granted_scopes")).toBe("false");
  const callback = new URL(consent.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("state", consent.searchParams.get("state") ?? "");
  callback.searchParams.set("error", "access_denied");
  await page.goto(callback.toString());
  await expect(
    page.getByRole("status").filter({ hasText: "RecurMail needs permission" }),
  ).toContainText("RecurMail needs permission to send your scheduled emails");
  await expect(
    page.getByRole("button", { name: "Try connecting Gmail again" }),
  ).toBeVisible();
  await expect(
    page.getByText("It cannot read your inbox", { exact: false }).first(),
  ).toBeVisible();
  expect(
    (await context.cookies()).find(
      (cookie) => cookie.name === "rm_gmail_state",
    ),
  ).toBeUndefined();
});

test("connected and reconnect states use safe metadata and offer disconnect", async ({
  page,
  context,
  scenario,
}) => {
  await context.addCookies([
    testSessionCookie(
      scenario.connected.accessToken,
      undefined,
      scenario.connected.refreshToken,
    ),
  ]);
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Gmail accounts", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Disconnect", exact: true }),
  ).toBeVisible();
  expect(await page.content()).not.toContain("encrypted_refresh_token");
  await context.addCookies([
    testSessionCookie(
      scenario.reconnect.accessToken,
      undefined,
      scenario.reconnect.refreshToken,
    ),
  ]);
  await page.goto("/dashboard");
  await expect(
    page.getByText("Your Gmail permission needs renewing", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reconnect Gmail", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Disconnect", exact: true }),
  ).toBeVisible();
});

test("an expired Supabase session refreshes through the server and a forged session is signed out", async ({
  page,
  context,
  scenario,
}) => {
  const { accessToken, refreshToken, email } = scenario.owner;
  // Loads the dashboard with an expired session holding this refresh token.
  const visitExpired = async (token: string) => {
    await context.addCookies([testSessionCookie(accessToken, 0, token)]);
    await page.goto("/dashboard");
  };
  await visitExpired(refreshToken);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  // Supabase rotates the token on every refresh, so the cookie must hold the
  // new one: it is the only one that works next time.
  const first = await openSessionCookie(context);
  expect(first.refreshToken).toMatch(/^fake-secret-session-refresh-/);
  expect(first.refreshToken).not.toBe(refreshToken);
  expect(first.expiresAt).toBeGreaterThan(Date.now());
  await visitExpired(first.refreshToken);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
  const second = await openSessionCookie(context);
  expect(second.refreshToken).not.toBe(first.refreshToken);
  // A token that was already used is refused, and the session is cleared.
  await visitExpired(first.refreshToken);
  await expect(page).toHaveURL(`${appOrigin}/dashboard?auth=failed`);
  expect(
    (await context.cookies()).some((cookie) => cookie.name === "rm_session"),
  ).toBe(false);
  await context.addCookies([
    { name: "rm_session", value: "forged", url: appOrigin },
  ]);
  await page.goto("/dashboard");
  await expect(
    page.getByRole("link", { name: "Sign in with Google" }),
  ).toBeVisible();
});

test("signed-in Connect Gmail exchanges PKCE, encrypts the row, then Disconnect revokes, deletes and pauses only the schedules sending from it", async ({
  page,
  context,
  request,
  scenario,
}) => {
  const codes: string[] = [];
  const browserTokenRequests: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.searchParams.has("code"))
      codes.push(url.searchParams.get("code") ?? "");
    if (
      url.origin === fakeSupabaseUrl &&
      ["/token", "/revoke"].includes(url.pathname)
    )
      browserTokenRequests.push(url.pathname);
  });
  const secrets = [
    scenario.owner.accessToken,
    scenario.owner.refreshToken,
    scenario.gmailAccessToken,
    scenario.gmailRefreshToken,
    "fake-google-access-must-be-discarded",
    "fake-google-refresh-must-be-discarded",
  ];
  const assertNoTokens = async () => {
    const output = `${await page.content()}\n${JSON.stringify(await context.cookies())}`;
    for (const secret of secrets) expect(output).not.toContain(secret);
    expect(output).not.toContain("encrypted_refresh_token");
  };
  const snapshot = async () => {
    const response = await request.get(
      `${fakeSupabaseUrl}/__test/scenarios/${scenario.id}`,
    );
    expect(response.ok()).toBe(true);
    return response.json();
  };
  await page.goto("/dashboard");
  await useFakeGoogleSignin(page);
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await expect(
    page.getByText(`Signed in as ${scenario.owner.email}`),
  ).toBeVisible();
  await assertNoTokens();
  const before = await snapshot();
  await page
    .getByRole("button", { name: "Connect Gmail", exact: true })
    .click();
  await expect(page).toHaveURL(
    `${appOrigin}/dashboard?gmail=connected&email=${encodeURIComponent(scenario.owner.email)}`,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Connected " }),
  ).toContainText(`Connected ${scenario.owner.email}.`);
  await expect(
    page.getByRole("heading", { name: "Gmail accounts", exact: true }),
  ).toBeVisible();
  await assertNoTokens();
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === "rm_gmail_state",
    ),
  ).toBe(false);
  const connected = await snapshot();
  expect(connected.exchanges).toEqual([
    { scope: "openid email", pkceVerified: true },
    {
      scope: "openid email https://www.googleapis.com/auth/gmail.send",
      pkceVerified: true,
      email: scenario.owner.email,
    },
  ]);
  const row = connected.connections.find(
    (connection: { user_id: string }) =>
      connection.user_id === scenario.owner.id,
  );
  expect(row).toMatchObject({
    user_id: scenario.owner.id,
    google_email: scenario.owner.email,
    status: "connected",
  });
  expect(JSON.stringify(row)).not.toContain(scenario.gmailRefreshToken);
  expect(decrypt(row.encrypted_refresh_token, scenario.owner.id)).toBe(
    scenario.gmailRefreshToken,
  );
  expect(connected.schedules).toEqual(before.schedules);
  // A schedule created now sends from the only connected account.
  // Disconnecting that account pauses it and leaves every other row alone.
  const created = await page.evaluate(async () => {
    const response = await fetch("/api/schedules", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: "Sent from the connected account",
        body_text: "A reminder.",
        to: ["recipient@example.test"],
        rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
        timezone: "UTC",
      }),
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        schedule: { id: string; status: string; gmail_connection_id: string };
      },
    };
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body.schedule).toMatchObject({
    status: "active",
    gmail_connection_id: row.id,
  });
  await page.goto("/dashboard");
  // Retry the click until the confirmation dialog opens so a click before
  // hydration is not lost.
  const confirmDisconnect = page.getByRole("dialog", {
    name: `Disconnect ${scenario.owner.email}?`,
  });
  await expect(async () => {
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(confirmDisconnect).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(confirmDisconnect).toContainText(
    "1 schedule will pause until you choose another account for it.",
  );
  await confirmDisconnect
    .getByRole("button", { name: "Disconnect", exact: true })
    .click();
  await expect(page).toHaveURL(
    `${appOrigin}/dashboard?gmail=disconnected&email=${encodeURIComponent(scenario.owner.email)}`,
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Disconnected " }),
  ).toContainText(
    `Disconnected ${scenario.owner.email}. Its schedules are paused.`,
  );
  await expect(
    page.getByRole("button", { name: "Connect Gmail", exact: true }),
  ).toBeVisible();
  await assertNoTokens();
  const disconnected = await snapshot();
  expect(disconnected.revokedTokens).toEqual([scenario.gmailRefreshToken]);
  expect(disconnected.connections).toEqual(before.connections);
  const createdId = created.body.schedule.id;
  expect(
    disconnected.schedules.find(
      (schedule: { id: string }) => schedule.id === createdId,
    ),
  ).toMatchObject({ status: "paused", gmail_connection_id: null });
  // The owner's fixture rows and the other users' rows are untouched.
  expect(
    disconnected.schedules.filter(
      (schedule: { id: string }) => schedule.id !== createdId,
    ),
  ).toEqual(before.schedules);
  expect(browserTokenRequests).toEqual([]);
  expect(codes).toHaveLength(2);
  await expect.poll(serverLog).toContain("/api/gmail/disconnect");
  const logs = await serverLog();
  // The percent-encoded address does reach the log today; the next test
  // records that defect.
  for (const secret of [
    ...secrets,
    ...codes,
    scenario.owner.email,
    "fake-google-secret",
    testEncryptionKey,
  ])
    expect(logs).not.toContain(secret);
});

test("the server log never holds the owner's address, raw or percent-encoded", async ({
  page,
  context,
  scenario,
}) => {
  const { accessToken, refreshToken, email } = scenario.owner;
  await context.addCookies([
    testSessionCookie(accessToken, undefined, refreshToken),
  ]);
  await page.goto("/dashboard");
  await page
    .getByRole("button", { name: "Connect Gmail", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Connected " }),
  ).toContainText(`Connected ${email}.`);
  // The log is written in request order, so once a later request shows up in
  // it, the landing page above has been logged too.
  await page.goto(`/dashboard?after=${scenario.id}`);
  await expect.poll(serverLog).toContain(`after=${scenario.id}`);
  const logs = await serverLog();
  expect(logs).not.toContain(email);
  // KNOWN DEFECT (audit E2E-03): connecting and disconnecting Gmail redirect
  // to /dashboard?gmail=...&email=<encoded address> (lib/gmail-flow.ts), and
  // `next dev` logs the whole query string. Anything else that records URLs
  // would hold the address as well. The fix is to take the address out of
  // the query string, in a follow-up once PR #46 has merged.
  // Only the line below may fail: a failure above still fails the test, and
  // when the fix lands this reports "expected to fail, but passed", which is
  // the cue to delete this call.
  test.fail(true, "the dashboard query string carries the encoded address");
  expect(logs).not.toContain(encodeURIComponent(email));
});

test("Gmail mutation routes reject GET and cross-origin requests", async ({
  request,
}) => {
  expect((await request.get("/api/gmail/connect")).status()).toBe(405);
  expect((await request.get("/api/gmail/disconnect")).status()).toBe(405);
  expect(
    (
      await request.post("/api/gmail/disconnect", {
        headers: { Origin: "https://attacker.test" },
      })
    ).status(),
  ).toBe(403);
  const callback = await request.get(
    "/api/gmail/callback?state=forged&code=forged",
    { maxRedirects: 0 },
  );
  expect(callback.headers().location).toBe(
    `${appOrigin}/dashboard?auth=required`,
  );
});
