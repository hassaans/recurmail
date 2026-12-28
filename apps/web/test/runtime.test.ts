import { describe, expect, it, vi } from "vitest";
import { sessionCookie } from "../lib/auth-flow";
import type { StoredConnection } from "../lib/connections";
import { decryptRefreshToken } from "../lib/crypto";
import { configuredRuntime, createRuntime, runRoute } from "../lib/runtime";
import {
  PERSONAL_CONNECTION_ID as connectionId,
  cookiePair,
  silenceConsoleErrorEachTest,
  TEST_ORIGIN,
  testEncryptionKey,
} from "./support";

const config = {
  origin: TEST_ORIGIN,
  key: testEncryptionKey(),
  supabaseUrl: "https://db.test",
  publishableKey: "fake-publishable",
  secretKey: "fake-secret",
  googleClientId: "fake-id",
  googleClientSecret: "fake-secret",
};
const sendScope = "https://www.googleapis.com/auth/gmail.send";
// The ID token Google returns with a grant, naming the account that granted
// it. The signature is not checked (the token comes straight from Google over
// TLS), so the segments only need the claims.
function googleIdToken(email: string) {
  const segment = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    segment({ alg: "RS256", typ: "JWT" }),
    segment({
      iss: "https://accounts.google.com",
      aud: config.googleClientId,
      exp: Math.floor(Date.now() / 1000) + 3600,
      sub: `google-sub-${email}`,
      email,
      email_verified: true,
    }),
    "fake-signature",
  ].join(".");
}
silenceConsoleErrorEachTest();
const request = (cookie?: string) =>
  new Request(`${config.origin}/dashboard`, {
    headers: cookie ? { Cookie: cookie } : undefined,
  });
const cookie = (expiresAt = Date.now() + 3600000) =>
  cookiePair(
    sessionCookie(
      {
        accessToken: "fake-access",
        refreshToken: "fake-session-refresh",
        expiresAt,
      },
      config.key,
      config.origin,
    ),
  );

describe("dashboard runtime uses validated identity and safe persistence", () => {
  it("wires test-only loopback OAuth injection without changing session verification", async () => {
    setEnvironment();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RECURMAIL_TEST_OAUTH_ORIGIN", "http://127.0.0.1:3101");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        new URL(String(input)).pathname === "/rest/v1/gmail_connections"
          ? Response.json([])
          : Response.json({ id: "owner", email: "owner@gmail.com" }),
      ),
    );
    try {
      const response = await runRoute(
        "connect",
        new Request(`${config.origin}/api/gmail/connect`, {
          method: "POST",
          headers: { Origin: config.origin, Cookie: cookie() },
        }),
      );
      expect(new URL(response.headers.get("location") ?? "").origin).toBe(
        "http://127.0.0.1:3101",
      );
      const unsigned = await runRoute(
        "connect",
        new Request(`${config.origin}/api/gmail/connect`, {
          method: "POST",
          headers: { Origin: config.origin },
        }),
      );
      expect(unsigned.headers.get("location")).toBe(
        `${config.origin}/dashboard?auth=required`,
      );
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
  it.each(["identity", "storage", "configuration"])(
    "logs %s errors without credentials, emails or unverified user IDs",
    async (operation) => {
      const secret =
        "fake-secret access-token refresh-token oauth-code owner@gmail.com provider-body unverified-user";
      if (operation === "configuration") {
        setEnvironment();
        vi.stubEnv("SUPABASE_URL", secret);
        try {
          expect(configuredRuntime()).toBeNull();
        } finally {
          vi.unstubAllEnvs();
        }
      } else {
        const fetcher = vi.fn();
        if (operation === "storage")
          fetcher.mockResolvedValueOnce(
            Response.json({ id: "owner", email: "owner@gmail.com" }),
          );
        fetcher.mockRejectedValue(new Error(secret));
        expect(
          await createRuntime({ ...config, fetcher }).dashboard(
            request(cookie()),
          ),
        ).toEqual({ kind: "unavailable" });
      }
      expect(console.error).toHaveBeenCalledWith(
        `[ERROR] runtime_${operation === "configuration" ? "configuration" : "dashboard"}_failed`,
      );
      const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
      for (const value of secret.split(" ")) expect(logs).not.toContain(value);
    },
  );
  it("renders sign-in state with no session without a database call", async () => {
    const fetcher = vi.fn();
    const runtime = createRuntime({ ...config, fetcher });
    expect(await runtime.dashboard(request())).toEqual({ kind: "signed_out" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("renders the Connect Gmail state for an authenticated user without a connection", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ id: "owner", email: "owner@gmail.com" }),
      )
      .mockResolvedValueOnce(Response.json([]));
    const runtime = createRuntime({ ...config, fetcher });
    expect(await runtime.dashboard(request(cookie()))).toEqual({
      kind: "signed_in",
      user: { id: "owner", email: "owner@gmail.com" },
      connections: [],
    });
    expect(
      new URL(fetcher.mock.calls[1][0]).searchParams.get("select"),
    ).not.toContain("encrypted_refresh_token");
  });
  it("does not pass any credential to the connected dashboard", async () => {
    const row = {
      id: connectionId,
      user_id: "owner",
      google_email: "owner@gmail.com",
      is_workspace: false,
      status: "connected",
      connected_at: "2026-10-14",
      encrypted_refresh_token: "v1.secret",
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ id: "owner", email: "owner@gmail.com" }),
      )
      .mockResolvedValueOnce(Response.json([row]));
    const state = await createRuntime({ ...config, fetcher }).dashboard(
      request(cookie()),
    );
    expect(JSON.stringify(state)).not.toContain("secret");
    expect(JSON.stringify(state)).not.toContain("fake-access");
    expect(state).toMatchObject({
      kind: "signed_in",
      connections: [{ id: connectionId, status: "connected" }],
    });
  });
  it("refreshes expired sessions through a route that can set HttpOnly cookies", async () => {
    const fetcher = vi.fn();
    expect(
      await createRuntime({ ...config, fetcher }).dashboard(request(cookie(0))),
    ).toEqual({ kind: "refresh" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects unverified identity and handles storage outages without exposing diagnostics", async () => {
    const denied = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 401 }));
    expect(
      await createRuntime({ ...config, fetcher: denied }).dashboard(
        request(cookie()),
      ),
    ).toEqual({ kind: "signed_out" });
    const failed = vi.fn().mockRejectedValue(new Error("fake-secret"));
    expect(
      await createRuntime({ ...config, fetcher: failed }).dashboard(
        request(cookie()),
      ),
    ).toEqual({ kind: "unavailable" });
  });
  it("returns a setup response when environment is absent, and does not infer origin from request headers", async () => {
    vi.stubEnv("APP_URL", "");
    try {
      expect(configuredRuntime()).toBeNull();
      const response = await runRoute(
        "connect",
        new Request("https://attacker.test/api/gmail/connect", {
          method: "POST",
        }),
      );
      expect(response.headers.get("location")).toBe(
        "/dashboard?auth=unavailable",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("runs sign-in, encrypted Gmail connection and disconnect through the native HTTP adapters", async () => {
    const rows: (StoredConnection & { id: string })[] = [];
    const schedules = [
      { user_id: "owner", gmail_connection_id: connectionId, status: "active" },
      {
        user_id: "owner",
        gmail_connection_id: "other-connection",
        status: "active",
      },
      { user_id: "other", gmail_connection_id: connectionId, status: "active" },
    ];
    const fetcher = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname === "/auth/v1/user")
          return Response.json({ id: "owner", email: "owner@gmail.com" });
        if (url.pathname === "/auth/v1/token")
          return Response.json({
            access_token: "fake-access",
            refresh_token: "fake-session-refresh",
            expires_in: 3600,
            provider_token: "fake-google-access",
            provider_refresh_token: "fake-google-refresh",
          });
        if (
          url.origin === "https://oauth2.googleapis.com" &&
          url.pathname === "/token"
        ) {
          const form = new URLSearchParams(String(init?.body));
          if (form.get("code") === "fake-auth-code")
            return Response.json({ id_token: "fake-google-id-token" });
          return Response.json({
            refresh_token: "fake-gmail-refresh",
            scope: `openid email ${sendScope}`,
            id_token: googleIdToken("owner@gmail.com"),
          });
        }
        if (
          url.origin === "https://oauth2.googleapis.com" &&
          url.pathname === "/revoke"
        ) {
          expect(new URLSearchParams(String(init?.body)).get("token")).toBe(
            "fake-gmail-refresh",
          );
          return new Response(null, { status: 200 });
        }
        const headers = new Headers(init?.headers);
        const select = url.searchParams.get("select");
        // The account list is read with the user's own session so RLS
        // applies; everything else is a service call without a user token.
        if (
          url.pathname === "/rest/v1/gmail_connections" &&
          select === "id,user_id,google_email,is_workspace,status,connected_at"
        ) {
          expect(headers.get("apikey")).toBe("fake-publishable");
          expect(headers.get("Authorization")).toBe("Bearer fake-access");
          expect(url.searchParams.get("user_id")).toBe("eq.owner");
          return Response.json(
            rows.map(({ encrypted_refresh_token: _token, ...row }) => row),
          );
        }
        expect(headers.get("apikey")).toBe("fake-secret");
        expect(headers.get("Authorization")).toBeNull();
        if (url.pathname === "/rest/v1/gmail_connections") {
          if (init?.method === "POST") {
            expect(url.search).toBe("");
            const row = JSON.parse(String(init.body));
            expect(row).toMatchObject({
              user_id: "owner",
              google_email: "owner@gmail.com",
              is_workspace: false,
              status: "connected",
            });
            rows.push({ ...row, id: connectionId });
            return new Response(null, { status: 204 });
          }
          expect(url.searchParams.get("user_id")).toBe("eq.owner");
          if (init?.method === "DELETE") {
            expect(url.searchParams.get("id")).toBe(`eq.${connectionId}`);
            rows.splice(0, rows.length);
            return new Response(null, { status: 204 });
          }
          if (select === "id,google_email,google_sub")
            return Response.json(
              rows.map(({ id, google_email, google_sub }) => ({
                id,
                google_email,
                google_sub,
              })),
            );
          expect(select).toBe("google_email,encrypted_refresh_token");
          expect(url.searchParams.get("id")).toBe(`eq.${connectionId}`);
          return Response.json(
            rows.map(({ google_email, encrypted_refresh_token }) => ({
              google_email,
              encrypted_refresh_token,
            })),
          );
        }
        if (url.pathname === "/rest/v1/schedules") {
          expect(url.searchParams.get("user_id")).toBe("eq.owner");
          expect(url.searchParams.get("gmail_connection_id")).toBe(
            `eq.${connectionId}`,
          );
          expect(JSON.parse(String(init?.body))).toMatchObject({
            status: "paused",
          });
          for (const schedule of schedules)
            if (
              schedule.user_id === "owner" &&
              schedule.gmail_connection_id === connectionId
            )
              schedule.status = "paused";
          return new Response(null, { status: 204 });
        }
        throw new Error("Unexpected fake HTTP request");
      },
    );
    setEnvironment();
    vi.stubGlobal("fetch", fetcher);
    try {
      const signin = await runRoute("signin", request());
      const googleAuthUrl = new URL(signin.headers.get("location") ?? "");
      const authRedirect = new URL(
        googleAuthUrl.searchParams.get("redirect_uri") ?? "",
      );
      authRedirect.searchParams.set(
        "state",
        googleAuthUrl.searchParams.get("state") ?? "",
      );
      authRedirect.searchParams.set("code", "fake-auth-code");
      const signedIn = await runRoute(
        "authCallback",
        new Request(authRedirect, {
          headers: {
            Cookie: cookiePair(signin.headers.get("set-cookie")),
          },
        }),
      );
      expect(signedIn.headers.get("location")).toBe(
        `${config.origin}/dashboard`,
      );
      const session = cookiePair(
        signedIn.headers
          .getSetCookie()
          .find((value) => value.startsWith("rm_session=")),
      );
      const post = (path: string) =>
        new Request(`${config.origin}${path}`, {
          method: "POST",
          headers: { Origin: config.origin, Cookie: session },
        });
      // The dashboard page reads the address back through the runtime.
      const noticeEmail = (response: Response, status: string) =>
        configuredRuntime()?.gmailNoticeEmail(
          request(
            cookiePair(
              response.headers
                .getSetCookie()
                .find((value) => value.startsWith("rm_gmail_notice=")),
            ),
          ),
          "owner",
          status,
        );
      const connect = await runRoute("connect", post("/api/gmail/connect"));
      const googleUrl = new URL(connect.headers.get("location") ?? "");
      const callback = new URL(
        googleUrl.searchParams.get("redirect_uri") ?? "",
      );
      callback.searchParams.set(
        "state",
        googleUrl.searchParams.get("state") ?? "",
      );
      callback.searchParams.set("code", "fake-gmail-code");
      const connected = await runRoute(
        "callback",
        new Request(callback, {
          headers: {
            Cookie: `${session}; ${cookiePair(connect.headers.get("set-cookie"))}`,
          },
        }),
      );
      expect(connected.headers.get("location")).toBe(
        `${config.origin}/dashboard?gmail=connected`,
      );
      expect(noticeEmail(connected, "connected")).toBe("owner@gmail.com");
      expect(rows).toHaveLength(1);
      expect(
        decryptRefreshToken(
          rows[0]?.encrypted_refresh_token ?? "",
          config.key,
          "owner",
        ),
      ).toBe("fake-gmail-refresh");
      expect(JSON.stringify(rows)).not.toContain("fake-gmail-refresh");
      const refreshed = await runRoute("refresh", request(session));
      expect(refreshed.headers.get("location")).toBe(
        `${config.origin}/dashboard`,
      );
      const disconnected = await runRoute(
        "disconnect",
        post(`/api/gmail/disconnect?id=${connectionId}`),
      );
      expect(disconnected.headers.get("location")).toBe(
        `${config.origin}/dashboard?gmail=disconnected`,
      );
      expect(noticeEmail(disconnected, "disconnected")).toBe("owner@gmail.com");
      expect(rows).toEqual([]);
      expect(schedules).toEqual([
        {
          user_id: "owner",
          gmail_connection_id: connectionId,
          status: "paused",
        },
        {
          user_id: "owner",
          gmail_connection_id: "other-connection",
          status: "active",
        },
        {
          user_id: "other",
          gmail_connection_id: connectionId,
          status: "active",
        },
      ]);
      const unsigned = await runRoute(
        "connect",
        new Request(`${config.origin}/api/gmail/connect`, {
          method: "POST",
          headers: { Origin: config.origin },
        }),
      );
      expect(unsigned.headers.get("location")).toBe(
        `${config.origin}/dashboard?auth=required`,
      );
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    "APP_URL",
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SECRET_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "TOKEN_ENCRYPTION_KEY",
  ])("fails closed without %s", (variable) => {
    setEnvironment();
    vi.stubEnv(variable, "");
    try {
      expect(configuredRuntime()).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["http://attacker.test", "ftp://app.test", "bad-url"])(
    "rejects unsafe or malformed app origin %s",
    (url) => {
      setEnvironment();
      vi.stubEnv("APP_URL", url);
      try {
        expect(configuredRuntime()).toBeNull();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("routes sign-out through the same-origin guard and clears the session", async () => {
    setEnvironment();
    try {
      const forbidden = await runRoute(
        "signout",
        new Request(`${config.origin}/auth/signout`, {
          method: "POST",
          headers: { Origin: "https://attacker.test" },
        }),
      );
      expect(forbidden.status).toBe(403);
      expect(forbidden.headers.get("set-cookie")).toBeNull();
      const signedOut = await runRoute(
        "signout",
        new Request(`${config.origin}/auth/signout`, {
          method: "POST",
          headers: { Origin: config.origin, Cookie: "rm_session=anything" },
        }),
      );
      expect(signedOut.status).toBe(303);
      expect(signedOut.headers.get("location")).toBe(`${config.origin}/`);
      expect(signedOut.headers.get("set-cookie")).toContain(
        "rm_session=; Path=/;",
      );
      expect(signedOut.headers.get("set-cookie")).toContain("Max-Age=0");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows local HTTP development without Secure cookies", async () => {
    setEnvironment();
    vi.stubEnv("APP_URL", "http://localhost:3000");
    try {
      const response = await runRoute(
        "signin",
        new Request("http://localhost:3000/auth/signin"),
      );
      expect(response.status).toBe(303);
      expect(response.headers.get("set-cookie")).not.toContain("Secure");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

function setEnvironment() {
  const env = {
    APP_URL: config.origin,
    SUPABASE_URL: config.supabaseUrl,
    SUPABASE_PUBLISHABLE_KEY: config.publishableKey,
    SUPABASE_SECRET_KEY: config.secretKey,
    GOOGLE_CLIENT_ID: config.googleClientId,
    GOOGLE_CLIENT_SECRET: config.googleClientSecret,
    TOKEN_ENCRYPTION_KEY: config.key,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}
