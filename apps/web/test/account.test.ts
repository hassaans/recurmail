import { describe, expect, it, vi } from "vitest";
import { sessionCookie } from "../lib/auth-flow";
import { encryptRefreshToken } from "../lib/crypto";
import { createRuntime } from "../lib/runtime";
import {
  cookiePair,
  PERSONAL_CONNECTION_ID,
  silenceConsoleErrorEachTest,
  TEST_ORIGIN,
  testEncryptionKey,
  WORK_CONNECTION_ID,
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
const user = { id: "owner", email: "owner@gmail.com" };
const googleToken = "google-refresh-secret";
const workToken = "work-refresh-secret";
const session = sessionCookie(
  {
    accessToken: "session-access",
    refreshToken: "session-refresh",
    expiresAt: Date.now() + 3600000,
  },
  config.key,
  config.origin,
);
const accountRequest = (confirmation = "delete", origin = config.origin) =>
  new Request(config.origin + "/api/account", {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: cookiePair(session),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ confirmation }),
  });

silenceConsoleErrorEachTest();

const accounts = [
  {
    id: PERSONAL_CONNECTION_ID,
    google_email: user.email,
    google_sub: "sub-personal",
    token: googleToken,
  },
  {
    id: WORK_CONNECTION_ID,
    google_email: "work@company.test",
    google_sub: "sub-work",
    token: workToken,
  },
];
type Step =
  | "read-accounts"
  | "pause"
  | "lookup"
  | "read-token"
  | "revoke"
  | "delete-user"
  | "analytics";

/**
 * Answers for Supabase and Google, recording each step in order. A step named
 * in `failing` answers 503. `sharedSubs` are Google accounts that another
 * user has connected too.
 */
function backend({
  failing = [],
  sharedSubs = [],
}: {
  failing?: Step[];
  sharedSubs?: string[];
} = {}) {
  const steps: string[] = [];
  const calls: Array<{ step: Step; url: URL; init?: RequestInit }> = [];
  const fetcher = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const param = (name: string) => url.searchParams.get(name) ?? "";
      const answer = (step: Step, detail: string, response: () => Response) => {
        steps.push(detail ? `${step} ${detail}` : step);
        calls.push({ step, url, init });
        return failing.includes(step)
          ? new Response(null, { status: 503 })
          : response();
      };
      if (url.pathname === "/auth/v1/user") return Response.json(user);
      if (url.pathname === "/auth/v1/admin/users/owner")
        return answer("delete-user", "", () => Response.json({ id: user.id }));
      if (url.pathname === "/rest/v1/analytics_events")
        return answer(
          "analytics",
          "",
          () => new Response(null, { status: 201 }),
        );
      if (url.href === "https://oauth2.googleapis.com/revoke") {
        const token = new URLSearchParams(String(init?.body)).get("token");
        return answer("revoke", String(token), () => Response.json({}));
      }
      if (url.pathname === "/rest/v1/schedules") {
        expect(init?.method).toBe("PATCH");
        expect(param("user_id")).toBe("eq.owner");
        return answer(
          "pause",
          param("gmail_connection_id"),
          () => new Response(null, { status: 204 }),
        );
      }
      if (url.pathname === "/rest/v1/gmail_connections") {
        if (param("or")) {
          expect(param("user_id")).toBe("neq.owner");
          const sub = /google_sub\.eq\."([^"]+)"/.exec(param("or"))?.[1] ?? "";
          return answer("lookup", sub, () =>
            Response.json(sharedSubs.includes(sub) ? [{ id: "other" }] : []),
          );
        }
        expect(param("user_id")).toBe("eq.owner");
        if (!param("id"))
          return answer("read-accounts", "", () =>
            Response.json(accounts.map(({ token: _token, ...row }) => row)),
          );
        const found = accounts.find((row) => `eq.${row.id}` === param("id"));
        return answer("read-token", param("id"), () =>
          Response.json(
            found
              ? [
                  {
                    google_email: found.google_email,
                    encrypted_refresh_token: encryptRefreshToken(
                      found.token,
                      config.key,
                      user.id,
                    ),
                  },
                ]
              : [],
          ),
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  );
  return {
    steps,
    calls,
    run: () => createRuntime({ ...config, fetcher }).account(accountRequest()),
  };
}
const deleted = `${config.origin}/?account=deleted`;
const deleteFailed = `${config.origin}/settings?delete=failed`;
const logged = () =>
  vi.mocked(console.error).mock.calls.map(([message]) => message);

describe("account deletion", () => {
  it("pauses every sender, revokes every token, deletes the auth user, and clears the session", async () => {
    const f = backend();
    const response = await f.run();

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(deleted);
    expect(response.headers.get("set-cookie")).toContain("rm_session=");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(f.steps).toEqual([
      "read-accounts",
      `pause eq.${PERSONAL_CONNECTION_ID}`,
      `pause eq.${WORK_CONNECTION_ID}`,
      "lookup sub-personal",
      `read-token eq.${PERSONAL_CONNECTION_ID}`,
      `revoke ${googleToken}`,
      "lookup sub-work",
      `read-token eq.${WORK_CONNECTION_ID}`,
      `revoke ${workToken}`,
      "delete-user",
      // The deletion is recorded against the browser only, after the user is gone.
      "analytics",
    ]);
    const call = (step: Step) => f.calls.find((item) => item.step === step);
    expect(JSON.parse(String(call("analytics")?.init?.body))).toMatchObject({
      event: "account_deleted",
      user_id: null,
      user_email: null,
      properties: { account_count: 2 },
    });
    expect(JSON.parse(String(call("pause")?.init?.body))).toMatchObject({
      status: "paused",
    });
    expect(call("delete-user")?.init?.method).toBe("DELETE");
    expect(call("delete-user")?.init?.headers).toEqual({
      apikey: "fake-secret",
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not revoke an account another user has connected, and still revokes the others", async () => {
    const f = backend({ sharedSubs: ["sub-personal"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleted);
    expect(f.steps.filter((step) => step.startsWith("revoke"))).toEqual([
      `revoke ${workToken}`,
    ]);
    expect(f.steps).toContain("delete-user");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("revokes nothing it could not check, and still deletes the user", async () => {
    const f = backend({ failing: ["lookup"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleted);
    expect(f.steps.join()).not.toContain("revoke");
    expect(f.steps).toContain("delete-user");
    expect(new Set(logged())).toEqual(
      new Set(["[ERROR] google_shared_account_lookup_failed"]),
    );
  });

  it("deletes the user even when Google token revocation fails and logs no token", async () => {
    const f = backend({ failing: ["revoke"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleted);
    expect(f.steps).toContain("delete-user");
    expect(logged()).toEqual([
      "[ERROR] account_google_revocation_failed",
      "[ERROR] account_google_revocation_failed",
    ]);
    expect(JSON.stringify(logged())).not.toContain(googleToken);
  });

  it("deletes the user when the connections cannot be read", async () => {
    const f = backend({ failing: ["read-accounts"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleted);
    expect(f.steps).toEqual(["read-accounts", "delete-user", "analytics"]);
    expect(logged()).toEqual(["[ERROR] account_connections_read_failed"]);
  });

  it("stops before revoking anything when the schedules cannot be paused", async () => {
    const f = backend({ failing: ["pause"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleteFailed);
    expect(f.steps).toEqual([
      "read-accounts",
      `pause eq.${PERSONAL_CONNECTION_ID}`,
    ]);
    expect(logged()).toEqual(["[ERROR] account_schedule_pause_failed"]);
  });

  it("leaves the schedules paused and logs its own event when deleting the user fails", async () => {
    const f = backend({ failing: ["delete-user"] });
    const response = await f.run();
    expect(response.headers.get("location")).toBe(deleteFailed);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(f.steps.slice(1, 3)).toEqual([
      `pause eq.${PERSONAL_CONNECTION_ID}`,
      `pause eq.${WORK_CONNECTION_ID}`,
    ]);
    expect(f.steps.at(-1)).toBe("delete-user");
    expect(logged()).toEqual(["[ERROR] account_user_delete_failed"]);
  });

  it("refuses a body that is not a form without letting it be cached", async () => {
    const fetcher = vi.fn();
    const response = await createRuntime({ ...config, fetcher }).account(
      new Request(`${config.origin}/api/account`, {
        method: "POST",
        headers: {
          Origin: config.origin,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("requires same-origin POST and an explicit delete confirmation before any request", async () => {
    const fetcher = vi.fn();
    const runtime = createRuntime({ ...config, fetcher });
    const crossOrigin = await runtime.account(
      accountRequest("delete", "https://attacker.test"),
    );
    const notConfirmed = await runtime.account(accountRequest("DELETE"));
    const get = await runtime.account(
      new Request(config.origin + "/api/account", { method: "GET" }),
    );
    expect(crossOrigin.status).toBe(403);
    expect(notConfirmed.status).toBe(400);
    expect(get.status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
