import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthHandlers,
  readSession,
  sessionCookie,
} from "../lib/auth-flow";
import { AuthUnavailableError, createSupabaseAuth } from "../lib/supabase-auth";

const key = randomBytes(32).toString("base64");
const origin = "https://app.test";
const oldSession = {
  accessToken: "old-access",
  refreshToken: "old-refresh",
  expiresAt: 0,
};
const rotated = {
  access_token: "new-access",
  refresh_token: "new-refresh",
  expires_in: 3600,
};
const user = { id: "owner", email: "owner@gmail.com" };

type Reply = () => Response | Promise<Response>;
const status = (code: number): Reply => {
  return () => Response.json({ msg: "fake-secret upstream" }, { status: code });
};
const json = (body: unknown): Reply => {
  return () => Response.json(body);
};
const offline: Reply = () =>
  Promise.reject(new TypeError("fetch failed: fake-secret"));
const htmlError: Reply = () =>
  new Response("<html>fake-secret</html>", { status: 502 });
const unreadable: Reply = () => new Response("<html>fake-secret</html>");

const outages: [string, Reply][] = [
  ["a 500", status(500)],
  ["a 502 HTML page", htmlError],
  ["a 503", status(503)],
  ["a 429", status(429)],
  ["a network error", offline],
  ["an unreadable 200", unreadable],
];

/** The real Supabase client over a fake network, one reply per endpoint. */
function client(replies: { token?: Reply; user?: Reply }) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    const reply = path === "/auth/v1/token" ? replies.token : replies.user;
    if (!reply) throw new Error(`Unexpected request to ${path}`);
    return reply();
  });
  const auth = createSupabaseAuth({
    url: "https://db.test",
    publishableKey: "fake-publishable",
    fetcher: fetcher as typeof fetch,
    now: () => 1000,
  });
  return { auth, fetcher };
}

/** Sends the browser through /auth/refresh with an expired session. */
async function refresh(replies: { token?: Reply; user?: Reply }) {
  const { auth, fetcher } = client(replies);
  const handlers = createAuthHandlers({
    origin,
    key,
    auth,
    google: { authorizationUrl: () => "", exchangeCode: async () => "" },
    now: () => 1000,
  });
  const response = await handlers.refresh(
    new Request(`${origin}/auth/refresh`, {
      headers: { Cookie: sessionCookie(oldSession, key, origin).split(";")[0] },
    }),
  );
  const cookies = response.headers
    .getSetCookie()
    .filter((value) => value.startsWith("rm_session="));
  return { response, cookies, fetcher };
}

const opened = (cookie: string) =>
  readSession(
    new Request(origin, { headers: { Cookie: cookie.split(";")[0] } }),
    key,
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("checking a user while Supabase Auth is struggling", () => {
  it.each([401, 403])("treats a %i as no user", async (code) => {
    const { auth } = client({ user: status(code) });
    await expect(auth.getUser("access")).resolves.toBeNull();
  });

  it.each([...outages, ["a 404", status(404)] as [string, Reply]])(
    "throws on %s instead of reporting no user",
    async (_name, reply) => {
      const error = await client({ user: reply })
        .auth.getUser("access")
        .catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(AuthUnavailableError);
      expect(String((error as Error).stack)).not.toContain("fake-secret");
      expect((error as Error).cause).toBeUndefined();
    },
  );
});

describe("renewing a token while Supabase Auth is struggling", () => {
  it.each(outages)("reports %s as an outage", async (_name, reply) => {
    await expect(
      client({ token: reply }).auth.refresh("old-refresh"),
    ).rejects.toBeInstanceOf(AuthUnavailableError);
  });

  it.each([400, 401, 403])("reports a %i as a refusal", async (code) => {
    const error = await client({ token: status(code) })
      .auth.refresh("old-refresh")
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AuthUnavailableError);
  });
});

describe("GET /auth/refresh", () => {
  it.each(outages)(
    "keeps the session when the refresh meets %s",
    async (_name, reply) => {
      const { response, cookies } = await refresh({ token: reply });
      expect(cookies).toEqual([]);
      // The dashboard sends an expired session straight back here, so a
      // redirect would loop for as long as the outage lasts.
      expect(response.status).toBe(503);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("retry-after")).toBe("30");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.text();
      expect(body).toContain('href="/dashboard"');
      expect(body).not.toContain("fake-secret");
      expect(console.error).toHaveBeenCalledWith("[ERROR] auth_refresh_failed");
    },
  );

  it.each([400, 401, 403])(
    "clears the session when the refresh token is refused with a %i",
    async (code) => {
      const { response, cookies, fetcher } = await refresh({
        token: status(code),
      });
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?auth=failed`,
      );
      expect(cookies).toHaveLength(1);
      expect(cookies[0]).toContain("rm_session=;");
      expect(cookies[0]).toContain("Max-Age=0");
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it.each(outages)(
    "saves the rotated session when the user check then meets %s",
    async (_name, reply) => {
      const { response, cookies } = await refresh({
        token: json(rotated),
        user: reply,
      });
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(`${origin}/dashboard`);
      expect(cookies).toHaveLength(1);
      expect(opened(cookies[0])).toEqual({
        accessToken: "new-access",
        refreshToken: "new-refresh",
        expiresAt: 3_601_000,
      });
      expect(console.error).toHaveBeenCalledWith(
        "[ERROR] auth_refresh_user_check_failed",
      );
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
        "fake-secret",
      );
    },
  );

  it.each([401, 403])(
    "clears the session when the rotated token is refused with a %i",
    async (code) => {
      const { response, cookies } = await refresh({
        token: json(rotated),
        user: status(code),
      });
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?auth=failed`,
      );
      expect(cookies).toHaveLength(1);
      expect(cookies[0]).toContain("Max-Age=0");
    },
  );

  it("saves the rotated session when everything works", async () => {
    const { response, cookies } = await refresh({
      token: json(rotated),
      user: json(user),
    });
    expect(response.headers.get("location")).toBe(`${origin}/dashboard`);
    expect(opened(cookies[0])?.refreshToken).toBe("new-refresh");
    expect(console.error).not.toHaveBeenCalled();
  });
});
