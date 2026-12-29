import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAdminMetrics } from "../lib/admin-metrics";
import { sessionCookie } from "../lib/auth-flow";
import { createConnectionStore } from "../lib/connections";
import {
  createGoogleProvider,
  GmailSendError,
  GoogleTokenError,
} from "../lib/google";
import { createGoogleSignIn } from "../lib/google-signin";
import { configuredRuntime } from "../lib/runtime";
import { createScheduleStore } from "../lib/schedule-store";
import {
  AuthUnavailableError,
  createSupabaseAdmin,
  createSupabaseAuth,
} from "../lib/supabase-auth";
import { createTestSendHandler, createTestSendStore } from "../lib/test-send";

const origin = "https://app.test";
const key = Buffer.alloc(32, 7).toString("base64");
const owner = { id: "owner", email: "owner@gmail.com" };
const callback = `${origin}/callback`;
const credentials = { clientId: "id", clientSecret: "fake-secret" };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function session(): string {
  return sessionCookie(
    {
      accessToken: "fake-access",
      refreshToken: "fake-session-refresh",
      expiresAt: Date.now() + 3_600_000,
    },
    key,
    origin,
  ).split(";")[0];
}

/** The page Google's front end serves when the service behind it is down. */
const errorPage = (status: number) =>
  new Response("<!DOCTYPE html><title>Error</title>", {
    status,
    headers: { "Content-Type": "text/html; charset=UTF-8" },
  });

describe("an HTML error page from Google", () => {
  const google = (status: number) =>
    createGoogleProvider({
      ...credentials,
      fetcher: vi.fn(async () => errorPage(status)),
    });

  // A 200 covers a proxy that answers with a page instead of an error status.
  it.each([502, 503, 200])(
    "becomes a typed token error on refresh (%i)",
    async (status) => {
      const error = await google(status)
        .refreshAccessToken("fake-refresh")
        .catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(GoogleTokenError);
      expect(error).toMatchObject({ code: "token_failed" });
    },
  );

  it("becomes the usual failure for every other Google call", async () => {
    await expect(
      google(503).exchangeCode("code", callback, "verifier"),
    ).rejects.toThrow("Gmail permission could not be granted");
    await expect(google(503).revoke("fake-refresh")).rejects.toThrow(
      "Gmail revocation failed",
    );
    await expect(google(400).revoke("fake-refresh")).rejects.toThrow(
      "Gmail revocation failed",
    );
    await expect(
      google(503).sendMessage("fake-access", "cmF3"),
    ).rejects.toBeInstanceOf(GmailSendError);
    await expect(
      createGoogleSignIn({
        ...credentials,
        fetcher: vi.fn(async () => errorPage(503)),
      }).exchangeCode("code", callback, "verifier"),
    ).rejects.toThrow("Google sign-in failed");
  });

  it("is not confused with a timeout while the body is being read", async () => {
    const response = Response.json({ access_token: "fake-access" });
    const timeout = new DOMException("Timed out", "TimeoutError");
    vi.spyOn(response, "json").mockRejectedValue(timeout);
    await expect(
      createGoogleProvider({
        ...credentials,
        fetcher: vi.fn(async () => response),
      }).refreshAccessToken("fake-refresh"),
    ).rejects.toBe(timeout);
  });
});

describe("a Supabase Auth outage during a test send", () => {
  it("answers with a JSON 500 and touches nothing else", async () => {
    const store = {
      findConnection: vi.fn(),
      claim: vi.fn(),
      release: vi.fn(),
      markReconnectNeeded: vi.fn(),
    };
    const google = { refreshAccessToken: vi.fn(), sendMessage: vi.fn() };
    const analytics = { track: vi.fn(), recordSignup: vi.fn() };
    const send = createTestSendHandler({
      origin,
      key,
      authenticate: vi.fn(async () => {
        throw new Error("fake-secret-auth-detail");
      }),
      google,
      store,
      analytics,
    });
    const response = await send(
      new Request(`${origin}/api/schedules/test`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "Hi", body_text: "Hello" }),
      }),
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: {
        code: "internal_error",
        message: "Could not send the test email",
      },
    });
    expect(store.findConnection).not.toHaveBeenCalled();
    expect(store.claim).not.toHaveBeenCalled();
    expect(google.sendMessage).not.toHaveBeenCalled();
    // There is no user to record the failure against.
    expect(analytics.track).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("[ERROR] test_send_failed");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "fake-secret",
    );
  });
});

describe("environment values with stray whitespace", () => {
  const environment = {
    APP_URL: origin,
    SUPABASE_URL: "https://db.test",
    SUPABASE_PUBLISHABLE_KEY: "fake-publishable",
    SUPABASE_SECRET_KEY: "fake-secret-key",
    GOOGLE_CLIENT_ID: "fake-client-id",
    GOOGLE_CLIENT_SECRET: "fake-client-secret",
    TOKEN_ENCRYPTION_KEY: key,
    RECURMAIL_TEST_OAUTH_ORIGIN: "http://127.0.0.1:3101",
    RECURMAIL_TEST_GMAIL_ORIGIN: "http://127.0.0.1:3101",
  };

  it("keeps a signed-in user signed in and sends clean keys", async () => {
    for (const [name, value] of Object.entries(environment))
      vi.stubEnv(name, ` ${value} \r\n`);
    const fetcher = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) =>
        String(input) === "https://db.test/auth/v1/user"
          ? Response.json(owner)
          : Response.json([]),
    );
    vi.stubGlobal("fetch", fetcher);
    const runtime = configuredRuntime();
    expect(
      await runtime?.dashboard(
        new Request(`${origin}/dashboard`, { headers: { Cookie: session() } }),
      ),
    ).toEqual({ kind: "signed_in", user: owner, connections: [] });
    // Compared as passed to fetch: Headers would hide the whitespace.
    expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
      apikey: "fake-publishable",
    });
    const signIn = await runtime?.auth.signin();
    expect(
      new URL(signIn?.headers.get("location") ?? "").searchParams.get(
        "client_id",
      ),
    ).toBe("fake-client-id");
  });

  it.each(Object.keys(environment).filter((name) => !/_TEST_/.test(name)))(
    "treats a blank %s as missing",
    (blank) => {
      for (const [name, value] of Object.entries(environment))
        vi.stubEnv(name, name === blank ? " \n" : value);
      expect(configuredRuntime()).toBeNull();
      expect(console.error).not.toHaveBeenCalled();
    },
  );
});

describe("outbound request timeouts", () => {
  /** Records each request's timeout, matched by the signal it was given. */
  function recorder(respond: (url: string) => Response) {
    const limits = new Map<AbortSignal, number>();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
      const { signal } = new AbortController();
      limits.set(signal, milliseconds);
      return signal;
    });
    const requests: [path: string, timeout: number | undefined][] = [];
    const fetcher = async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const url = String(input);
      requests.push([
        new URL(url).pathname,
        init?.signal ? limits.get(init.signal) : undefined,
      ]);
      return respond(url);
    };
    return { fetcher, requests };
  }

  it("bounds every Google call, with longer for a send", async () => {
    const { fetcher, requests } = recorder(() =>
      Response.json({ access_token: "fake-access", id_token: "fake-id" }),
    );
    const google = createGoogleProvider({ ...credentials, fetcher });
    await google.exchangeCode("code", callback, "verifier").catch(() => {});
    await google.refreshAccessToken("fake-refresh");
    await google.revoke("fake-refresh");
    await google.sendMessage("fake-access", "cmF3");
    await createGoogleSignIn({ ...credentials, fetcher }).exchangeCode(
      "code",
      callback,
      "verifier",
    );
    expect(requests).toEqual([
      ["/token", 10_000],
      ["/token", 10_000],
      ["/revoke", 10_000],
      ["/gmail/v1/users/me/messages/send", 15_000],
      ["/token", 10_000],
    ]);
  });

  it("bounds every test-send storage call", async () => {
    const { fetcher, requests } = recorder((url) =>
      url.includes("claim_test_send")
        ? Response.json({ allowed: true, id: "claim" })
        : Response.json([]),
    );
    const store = createTestSendStore({
      url: "https://db.test",
      secretKey: "fake-secret-key",
      fetcher,
    });
    await store.findConnection("owner");
    await store.claim("owner");
    await store.release("owner", "claim");
    await store.markReconnectNeeded("owner", "connection");
    expect(requests).toEqual([
      ["/rest/v1/gmail_connections", 10_000],
      ["/rest/v1/rpc/claim_test_send", 10_000],
      ["/rest/v1/test_sends", 10_000],
      ["/rest/v1/rpc/mark_test_send_reconnect_needed", 10_000],
    ]);
  });

  it("bounds every connection and schedule storage call", async () => {
    const { fetcher, requests } = recorder(() => Response.json([]));
    const url = "https://db.test";
    const id = "11111111-1111-4111-8111-111111111111";
    const connections = createConnectionStore({
      url,
      publishableKey: "fake-publishable",
      secretKey: "fake-secret-key",
      fetcher,
    });
    await connections.list("owner", "fake-access");
    await connections.readCredential("owner", id);
    await connections.pauseSchedules("owner", id);
    await connections.delete("owner", id);
    const schedules = createScheduleStore({
      url,
      publishableKey: "fake-publishable",
      fetcher,
    });
    await schedules.list("owner", "fake-access");
    await schedules.pauseAll("owner", "fake-access");
    await schedules.history("owner", id, "fake-access");
    expect(requests).toEqual([
      ["/rest/v1/gmail_connections", 10_000],
      ["/rest/v1/gmail_connections", 10_000],
      ["/rest/v1/schedules", 10_000],
      ["/rest/v1/gmail_connections", 10_000],
      ["/rest/v1/schedules", 10_000],
      ["/rest/v1/schedules", 10_000],
      ["/rest/v1/send_log", 10_000],
    ]);
  });

  it("bounds every Supabase Auth call", async () => {
    const { fetcher, requests } = recorder((url) =>
      url.endsWith("/user")
        ? Response.json(owner)
        : Response.json({
            access_token: "fake-access",
            refresh_token: "fake-refresh",
            expires_in: 3600,
          }),
    );
    const url = "https://db.test";
    const auth = createSupabaseAuth({
      url,
      publishableKey: "fake-publishable",
      fetcher,
    });
    await auth.exchangeIdToken("fake-id", "nonce");
    await auth.refresh("fake-refresh");
    await auth.getUser("fake-access");
    await createSupabaseAdmin({
      url,
      secretKey: "fake-secret-key",
      fetcher,
    }).deleteUser("owner");
    expect(requests).toEqual([
      ["/auth/v1/token", 10_000],
      ["/auth/v1/token", 10_000],
      ["/auth/v1/user", 10_000],
      ["/auth/v1/admin/users/owner", 10_000],
    ]);
  });

  it("treats an Auth timeout as an outage, not a rejected session", async () => {
    const auth = createSupabaseAuth({
      url: "https://db.test",
      publishableKey: "fake-publishable",
      fetcher: async () => {
        throw new DOMException("Timed out", "TimeoutError");
      },
    });
    await expect(auth.refresh("fake-refresh")).rejects.toBeInstanceOf(
      AuthUnavailableError,
    );
    await expect(auth.getUser("fake-access")).rejects.toBeInstanceOf(
      AuthUnavailableError,
    );
  });

  it("bounds the admin metrics query", async () => {
    const { fetcher, requests } = recorder((url) =>
      url.endsWith("/auth/v1/user")
        ? Response.json(owner)
        : Response.json({
            signed_up_users: 1,
            connected_gmail_accounts: 1,
            active_schedules: 1,
            sends_last_24_hours: 1,
            kept_sending_30_days: 1,
            failed_last_hour: 0,
            attempted_last_hour: 1,
            failure_rate_last_hour: 0,
          }),
    );
    await loadAdminMetrics(
      new Request(`${origin}/admin`, { headers: { Cookie: session() } }),
      {
        TOKEN_ENCRYPTION_KEY: key,
        SUPABASE_URL: "https://db.test",
        SUPABASE_PUBLISHABLE_KEY: "fake-publishable",
        SUPABASE_SECRET_KEY: "fake-secret-key",
        ADMIN_EMAILS: owner.email,
      },
      fetcher,
    );
    expect(requests).toContainEqual(["/rest/v1/rpc/get_admin_metrics", 10_000]);
  });
});
