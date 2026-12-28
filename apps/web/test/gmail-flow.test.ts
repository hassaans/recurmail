import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ConnectionAddressConflictError,
  ConnectionLimitError,
  type ConnectionStore,
  createConnectionStore,
  MAX_GMAIL_CONNECTIONS,
  type StoredConnection,
} from "../lib/connections";
import { decryptRefreshToken, encryptRefreshToken } from "../lib/crypto";
import { createGmailHandlers, readGmailNotice } from "../lib/gmail-flow";
import { createGoogleProvider, isWorkspaceAddress } from "../lib/google";
import {
  cookiePair,
  PERSONAL_CONNECTION_ID,
  silenceConsoleErrorEachTest,
  TEST_ORIGIN,
  testEncryptionKey,
  WORK_CONNECTION_ID,
} from "./support";

const origin = TEST_ORIGIN;
const key = testEncryptionKey();
const owner = { id: "owner", email: "owner@gmail.com" };
const work = "work@company.test";
const ids = {
  personal: PERSONAL_CONNECTION_ID,
  work: WORK_CONNECTION_ID,
};
silenceConsoleErrorEachTest();
const request = (
  path: string,
  cookie?: string,
  method = "GET",
  requestOrigin = origin,
) =>
  new Request(`${origin}${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method === "POST" ? { Origin: requestOrigin } : {}),
    },
  });
// The Reconnect form posts the connection id; the Add form posts nothing.
const connectRequest = (id?: string) =>
  new Request(`${origin}/api/gmail/connect`, {
    method: "POST",
    headers: {
      Origin: origin,
      ...(id ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    ...(id ? { body: new URLSearchParams({ id }).toString() } : {}),
  });

const noticeCookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((value) => value.startsWith("rm_gmail_notice="));
// The redirect names only the outcome; the address is in the sealed cookie.
function expectNotice(response: Response, status: string, email: string) {
  expect(response.headers.get("location")).toBe(
    `${origin}/dashboard?gmail=${status}`,
  );
  const cookies = noticeCookies(response);
  expect(cookies).toHaveLength(1);
  expect(decodeURIComponent(cookies[0])).not.toContain(email);
  expect(
    readGmailNotice(
      request("/dashboard", cookiePair(cookies[0])),
      key,
      owner.id,
      status,
      1000,
    ),
  ).toBe(email);
}

type Saved = StoredConnection & { id: string };

function fixture() {
  const connections: Saved[] = [];
  // The first two accounts get known ids so tests can address them.
  const nextIds = [ids.personal, ids.work];
  const schedules = [
    { user_id: owner.id, gmail_connection_id: ids.personal, status: "active" },
    { user_id: owner.id, gmail_connection_id: ids.work, status: "active" },
    { user_id: "other", gmail_connection_id: ids.personal, status: "active" },
  ];
  const own = (userId: string) =>
    connections.filter((connection) => connection.user_id === userId);
  const store: ConnectionStore = {
    list: vi.fn(async (userId) =>
      own(userId).map(({ encrypted_refresh_token: _token, ...row }) => row),
    ),
    readCredential: vi.fn(async (userId, id) => {
      const found = own(userId).find((connection) => connection.id === id);
      return found
        ? {
            google_email: found.google_email,
            encrypted_refresh_token: found.encrypted_refresh_token,
          }
        : null;
    }),
    readEncryptedTokens: vi.fn(async (userId) =>
      own(userId).map((connection) => connection.encrypted_refresh_token),
    ),
    readGoogleAccounts: vi.fn(async (userId) =>
      own(userId).map(({ id, google_email, google_sub }) => ({
        id,
        google_email,
        google_sub,
      })),
    ),
    isGoogleAccountStored: vi.fn(async (account, exceptUserId) =>
      connections.some(
        (connection) =>
          connection.user_id !== exceptUserId &&
          connection.google_sub === account.google_sub,
      ),
    ),
    save: vi.fn(async (row) => {
      // The same rules as the real store: the account id names the row, and
      // an address already held by a different account is refused.
      const wanted = row.google_email.toLowerCase();
      const mine = own(row.user_id);
      const existing =
        mine.find((connection) => connection.google_sub === row.google_sub) ??
        mine.find(
          (connection) => connection.google_email.toLowerCase() === wanted,
        );
      if (existing) {
        if (existing.google_sub !== row.google_sub)
          throw new ConnectionAddressConflictError();
        Object.assign(existing, row);
        return;
      }
      if (own(row.user_id).length >= MAX_GMAIL_CONNECTIONS)
        throw new ConnectionLimitError();
      connections.push({ ...row, id: nextIds.shift() ?? randomUUID() });
    }),
    pauseSchedules: vi.fn(async (userId, id) => {
      for (const row of schedules)
        if (row.user_id === userId && row.gmail_connection_id === id)
          row.status = "paused";
    }),
    delete: vi.fn(async (userId, id) => {
      const index = connections.findIndex(
        (connection) => connection.user_id === userId && connection.id === id,
      );
      if (index >= 0) connections.splice(index, 1);
    }),
  };
  // Google tells the callback which account granted the permission; the
  // fixture starts with the sign-in account and tests swap in others. The
  // account id follows the address unless a test says otherwise.
  const subFor = (email: string) => `google-sub-${email.toLowerCase()}`;
  const granted = (
    email: string,
    refreshToken = "fake-gmail-refresh",
    sub = subFor(email),
  ) => ({
    refreshToken,
    sub,
    email,
    isWorkspace: isWorkspaceAddress(email),
  });
  const google = {
    ...createGoogleProvider({ clientId: "id", clientSecret: "secret" }),
    exchangeCode: vi.fn(async () => granted(owner.email)),
    revoke: vi.fn(async () => {}),
  };
  const authenticate = vi.fn(async () => ({
    user: { ...owner },
    accessToken: "fake-access",
  }));
  const now = vi.fn(() => 1000);
  const analytics = {
    track: vi.fn(async () => {}),
    recordSignup: vi.fn(async () => false),
  };
  const handlers = createGmailHandlers({
    origin,
    key,
    store,
    google,
    authenticate,
    now,
    analytics,
  });
  const start = async (id?: string) => {
    const response = await handlers.connect(connectRequest(id));
    const cookie = cookiePair(response.headers.get("set-cookie"));
    const location = new URL(response.headers.get("location") ?? origin);
    const state = location.searchParams.get("state");
    return { response, cookie, state, location };
  };
  // Runs the whole add flow for one granted account.
  const connect = async (
    email: string,
    refreshToken?: string,
    sub?: string,
  ) => {
    const { cookie, state } = await start();
    google.exchangeCode.mockResolvedValueOnce(
      granted(email, refreshToken, sub),
    );
    return handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
  };
  return {
    handlers,
    start,
    connect,
    granted,
    subFor,
    store,
    google,
    authenticate,
    now,
    analytics,
    schedules,
    connections,
    connection: (id = ids.personal) =>
      connections.find((connection) => connection.id === id) ?? null,
    // Another RecurMail user who connected the same Google account.
    shareWithOther(email = owner.email) {
      connections.push({
        id: randomUUID(),
        user_id: "other",
        google_sub: subFor(email),
        google_email: email,
        is_workspace: false,
        encrypted_refresh_token: encryptRefreshToken("other", key, "other"),
        status: "connected",
        connected_at: new Date(0).toISOString(),
      });
    },
    // Marks a saved account the way the sender does after an invalid_grant.
    needsReconnect(id = ids.personal) {
      const connection = connections.find((row) => row.id === id);
      if (!connection) throw new Error(`No connection ${id}`);
      connection.status = "needs_reconnect";
    },
  };
}

describe("Gmail connection HTTP flow with fake providers and persistence", () => {
  it("binds fresh S256 PKCE to the owner-encrypted state and sends its verifier only to the server exchange", async () => {
    const f = fixture();
    const { response, cookie, state } = await f.start();
    const consent = new URL(response.headers.get("location") ?? origin);
    const saved = JSON.parse(
      decryptRefreshToken(cookie.split("=")[1], key, owner.id),
    );
    expect(saved.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
    expect(consent.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(saved.verifier).digest("base64url"),
    );
    expect(consent.searchParams.has("code_verifier")).toBe(false);
    expect(response.headers.get("set-cookie")).not.toContain(saved.verifier);
    expect(consent.toString()).not.toContain(saved.verifier);
    expect(() =>
      decryptRefreshToken(cookie.split("=")[1], key, "other"),
    ).toThrow();
    const second = await f.start();
    const secondSaved = JSON.parse(
      decryptRefreshToken(second.cookie.split("=")[1], key, owner.id),
    );
    expect(secondSaved.verifier).not.toBe(saved.verifier);
    const result = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expect(f.google.exchangeCode).toHaveBeenCalledWith(
      "fake-code",
      `${origin}/api/gmail/callback`,
      saved.verifier,
    );
    expect(await result.text()).not.toContain(saved.verifier);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      saved.verifier,
    );
  });

  it.each([undefined, "", 123, "bad verifier"])(
    "rejects state with invalid PKCE verifier %s before exchange",
    async (verifier) => {
      const f = fixture();
      const { cookie, state } = await f.start();
      const saved = JSON.parse(
        decryptRefreshToken(cookie.split("=")[1], key, owner.id),
      );
      saved.verifier = verifier;
      const value = encryptRefreshToken(JSON.stringify(saved), key, owner.id);
      const result = await f.handlers.callback(
        request(
          `/api/gmail/callback?state=${state}&code=fake-code`,
          `rm_gmail_state=${value}`,
        ),
      );
      expect(result.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(f.google.exchangeCode).not.toHaveBeenCalled();
    },
  );

  it.each(["connect", "callback", "disconnect"] as const)(
    "logs %s failures without unverified identity, credentials or provider diagnostics",
    async (operation) => {
      const f = fixture();
      const secret =
        "fake-secret access-token refresh-token oauth-code owner@gmail.com provider-body";
      f.authenticate.mockRejectedValue(new Error(secret));
      const response = await f.handlers[operation](
        request(
          `/api/gmail/${operation}?code=oauth-code&id=${ids.personal}`,
          undefined,
          operation === "callback" ? "GET" : "POST",
        ),
      );
      expect(console.error).toHaveBeenCalledWith(
        `[ERROR] gmail_${operation}_failed`,
      );
      const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
      for (const value of secret.split(" ")) expect(logs).not.toContain(value);
      expect(await response.text()).not.toContain("fake-secret");
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=${operation === "disconnect" ? "disconnect_failed" : "failed"}`,
      );
    },
  );

  it("adds the account Google granted through the chooser, names it, and stores only owner-bound ciphertext", async () => {
    const f = fixture();
    const { response, cookie, state, location } = await f.start();
    expect(response.status).toBe(303);
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/);
    expect(response.headers.get("set-cookie")).toMatch(/Secure/);
    expect(response.headers.get("set-cookie")).toMatch(/SameSite=Lax/);
    expect(location.searchParams.get("prompt")).toBe("consent select_account");
    expect(location.searchParams.has("login_hint")).toBe(false);
    const callback = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expectNotice(callback, "connected", "owner@gmail.com");
    expect(callback.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(f.connection()).toMatchObject({
      id: ids.personal,
      user_id: owner.id,
      google_email: owner.email,
      is_workspace: false,
      status: "connected",
    });
    const encrypted = f.connection()?.encrypted_refresh_token ?? "";
    expect(encrypted).not.toContain("fake-gmail-refresh");
    expect(decryptRefreshToken(encrypted, key, owner.id)).toBe(
      "fake-gmail-refresh",
    );
    expect(() => decryptRefreshToken(encrypted, key, "other")).toThrow();
    expect(await callback.text()).not.toContain("fake-gmail-refresh");
  });

  it("keeps every account the user adds as its own connection", async () => {
    const f = fixture();
    await f.connect(owner.email);
    const second = await f.connect(work, "fake-work-refresh");
    expectNotice(second, "connected", "work@company.test");
    expect(f.connections.map((row) => [row.id, row.google_email])).toEqual([
      [ids.personal, owner.email],
      [ids.work, work],
    ]);
    expect(f.connection(ids.work)).toMatchObject({
      is_workspace: true,
      status: "connected",
    });
    expect(
      decryptRefreshToken(
        f.connection(ids.work)?.encrypted_refresh_token ?? "",
        key,
        owner.id,
      ),
    ).toBe("fake-work-refresh");
  });

  it("reconnecting a specific account hints it to Google and refreshes its token without a duplicate", async () => {
    const f = fixture();
    await f.connect(owner.email);
    await f.connect(work);
    f.needsReconnect(ids.work);
    const { cookie, state, location } = await f.start(ids.work);
    expect(location.searchParams.get("login_hint")).toBe(work);
    expect(location.searchParams.get("prompt")).toBe("consent");
    f.google.exchangeCode.mockResolvedValueOnce(
      f.granted(work, "fake-work-refresh-2"),
    );
    const callback = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expectNotice(callback, "connected", "work@company.test");
    expect(f.connections).toHaveLength(2);
    expect(f.connection(ids.work)).toMatchObject({ status: "connected" });
    expect(
      decryptRefreshToken(
        f.connection(ids.work)?.encrypted_refresh_token ?? "",
        key,
        owner.id,
      ),
    ).toBe("fake-work-refresh-2");
  });

  it("saves a different account than the one hinted as its own connection and says which one", async () => {
    const f = fixture();
    await f.connect(owner.email);
    f.needsReconnect();
    const { cookie, state, location } = await f.start(ids.personal);
    expect(location.searchParams.get("login_hint")).toBe(owner.email);
    f.google.exchangeCode.mockResolvedValueOnce(
      f.granted(work, "fake-work-refresh"),
    );
    const callback = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expectNotice(callback, "connected", "work@company.test");
    // The hinted account is untouched: still waiting for its own reconnect.
    expect(f.connection()).toMatchObject({
      google_email: owner.email,
      status: "needs_reconnect",
    });
    expect(f.connection(ids.work)).toMatchObject({
      google_email: work,
      status: "connected",
    });
  });

  it("keeps the same connection and its schedules when Google reports the account under a new address", async () => {
    const f = fixture();
    await f.connect(owner.email);
    await f.connect(work);
    f.needsReconnect(ids.personal);
    const { cookie, state } = await f.start(ids.personal);
    // Same Google account id, new address, fresh token.
    f.google.exchangeCode.mockResolvedValueOnce(
      f.granted("new-name@gmail.com", "fake-refresh-2", f.subFor(owner.email)),
    );
    const callback = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expectNotice(callback, "connected", "new-name@gmail.com");
    expect(f.connections).toHaveLength(2);
    expect(f.connection()).toMatchObject({
      google_email: "new-name@gmail.com",
      google_sub: f.subFor(owner.email),
      status: "connected",
    });
    expect(
      decryptRefreshToken(
        f.connection()?.encrypted_refresh_token ?? "",
        key,
        owner.id,
      ),
    ).toBe("fake-refresh-2");
    expect(f.schedules.filter((row) => row.user_id === owner.id)).toEqual([
      {
        user_id: owner.id,
        gmail_connection_id: ids.personal,
        status: "active",
      },
      { user_id: owner.id, gmail_connection_id: ids.work, status: "active" },
    ]);
  });

  it("refuses an address that a different Google account of the user's already holds, says which, and revokes the grant", async () => {
    const f = fixture();
    await f.connect(owner.email);
    const callback = await f.connect(
      "Owner@gmail.com",
      "fake-refresh-other",
      "google-sub-someone-else",
    );
    expectNotice(callback, "address_in_use", "Owner@gmail.com");
    expect(callback.headers.get("set-cookie")).toMatch(/rm_gmail_state=;/);
    // The row that holds the address keeps its account, token and status.
    expect(f.connections).toHaveLength(1);
    expect(f.connection()).toMatchObject({
      google_email: owner.email,
      google_sub: f.subFor(owner.email),
      status: "connected",
    });
    expect(
      decryptRefreshToken(
        f.connection()?.encrypted_refresh_token ?? "",
        key,
        owner.id,
      ),
    ).toBe("fake-gmail-refresh");
    expect(f.google.revoke).toHaveBeenCalledWith("fake-refresh-other");
    expect(console.error).not.toHaveBeenCalledWith(
      "[ERROR] gmail_callback_failed",
    );
  });

  it("ignores a reconnect id the user does not own and adds the granted account instead", async () => {
    const f = fixture();
    const { location, cookie, state } = await f.start(randomUUID());
    expect(location.searchParams.has("login_hint")).toBe(false);
    expect(location.searchParams.get("prompt")).toBe("consent select_account");
    await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expect(f.connections.map((row) => row.google_email)).toEqual([owner.email]);
  });

  it(`refuses to add an account past ${MAX_GMAIL_CONNECTIONS} before sending the user to Google, but still reconnects one`, async () => {
    const f = fixture();
    for (let index = 0; index < MAX_GMAIL_CONNECTIONS; index++)
      await f.connect(`account${index}@company.test`);
    expect(f.connections).toHaveLength(MAX_GMAIL_CONNECTIONS);
    const { response } = await f.start();
    expect(response.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=limit`,
    );
    expect(response.headers.get("set-cookie")).toBeNull();
    const reconnect = await f.start(ids.personal);
    expect(
      new URL(reconnect.response.headers.get("location") ?? origin).origin,
    ).toBe("https://accounts.google.com");
    expect(reconnect.location.searchParams.get("login_hint")).toBe(
      "account0@company.test",
    );
  });

  it("reports the limit when the callback finds it reached, and revokes the grant it cannot keep", async () => {
    const f = fixture();
    const { cookie, state } = await f.start();
    vi.mocked(f.store.save).mockRejectedValueOnce(new ConnectionLimitError());
    const result = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=fake-code`, cookie),
    );
    expect(result.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=limit`,
    );
    expect(f.google.revoke).toHaveBeenCalledWith("fake-gmail-refresh");
    expect(console.error).not.toHaveBeenCalledWith(
      "[ERROR] gmail_callback_failed",
    );
    // The failure is recorded against the signed-in account.
    expect(f.analytics.track).toHaveBeenCalledWith(
      expect.any(Request),
      "gmail_connect_failed",
      {
        userId: owner.id,
        userEmail: owner.email,
        properties: { reason: "limit" },
      },
    );
  });

  it.each([
    "someone@workspace.test",
    "someone@GMAIL.COM",
    "someone@googlemail.com",
  ])(
    "records the account that granted the permission, %s, not the sign-in address",
    async (email) => {
      const f = fixture();
      await f.connect(email);
      expect(f.connection()).toMatchObject({
        google_email: email,
        is_workspace: email === "someone@workspace.test",
      });
      expect(f.connections).toHaveLength(1);
    },
  );

  it("explains denied permission without exchanging a code or saving credentials", async () => {
    const f = fixture();
    const { cookie, state } = await f.start();
    const result = await f.handlers.callback(
      request(
        `/api/gmail/callback?state=${state}&error=access_denied&error_description=fake-secret`,
        cookie,
      ),
    );
    expect(result.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=denied`,
    );
    expect(f.google.exchangeCode).not.toHaveBeenCalled();
    expect(f.store.save).not.toHaveBeenCalled();
    expect(result.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it.each(["missing", "mismatch", "expired", "tampered", "different-user"])(
    "rejects %s OAuth state before exchange",
    async (kind) => {
      const f = fixture();
      let { cookie, state } = await f.start();
      if (kind === "missing") cookie = "";
      if (kind === "mismatch") state = "forged";
      if (kind === "expired") f.now.mockReturnValue(700000);
      if (kind === "tampered") cookie = "rm_gmail_state=v1.bad.state.cookie";
      if (kind === "different-user")
        f.authenticate.mockResolvedValue({
          user: { id: "other", email: owner.email },
          accessToken: "fake-access",
        });
      const result = await f.handlers.callback(
        request(`/api/gmail/callback?state=${state}&code=code`, cookie),
      );
      expect(result.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(f.google.exchangeCode).not.toHaveBeenCalled();
      expect(f.store.save).not.toHaveBeenCalled();
    },
  );

  it("binds state to the signed-in user, not their sign-in address", async () => {
    const f = fixture();
    const { cookie, state } = await f.start();
    f.authenticate.mockResolvedValue({
      user: { id: owner.id, email: "renamed@gmail.com" },
      accessToken: "fake-access",
    });
    const result = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=code`, cookie),
    );
    expectNotice(result, "connected", "owner@gmail.com");
  });

  it.each(["connect", "disconnect"] as const)(
    "rejects cross-origin %s and missing origin",
    async (method) => {
      const f = fixture();
      for (const attacker of ["https://attacker.test", "null", ""]) {
        expect(
          (
            await f.handlers[method](
              request(
                `/api/gmail/${method}?id=${ids.personal}`,
                undefined,
                "POST",
                attacker,
              ),
            )
          ).status,
        ).toBe(403);
      }
      expect(f.google.exchangeCode).not.toHaveBeenCalled();
      expect(f.store.pauseSchedules).not.toHaveBeenCalled();
    },
  );

  it.each(["connect", "callback", "disconnect"] as const)(
    "requires verified sign-in for %s",
    async (method) => {
      const f = fixture();
      f.authenticate.mockResolvedValue(null as never);
      const response = await f.handlers[method](
        request(
          `/api/gmail/${method}?id=${ids.personal}`,
          undefined,
          method === "callback" ? "GET" : "POST",
        ),
      );
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?auth=required`,
      );
      expect(f.store.save).not.toHaveBeenCalled();
      expect(f.store.pauseSchedules).not.toHaveBeenCalled();
    },
  );

  it.each(["exchange", "save"])(
    "handles %s failure with a safe retry response",
    async (kind) => {
      const f = fixture();
      const { cookie, state } = await f.start();
      if (kind === "exchange")
        f.google.exchangeCode.mockRejectedValue(new Error("fake-secret"));
      else vi.mocked(f.store.save).mockRejectedValue(new Error("fake-secret"));
      const result = await f.handlers.callback(
        request(`/api/gmail/callback?state=${state}&code=code`, cookie),
      );
      expect(result.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(await result.text()).not.toContain("fake-secret");
      expect(console.error).toHaveBeenCalledWith(
        "[ERROR] gmail_callback_failed",
      );
      if (kind === "save")
        expect(f.google.revoke).toHaveBeenCalledWith("fake-gmail-refresh");
    },
  );

  it("disconnects one account by id: pauses only its schedules, revokes its token and keeps the others", async () => {
    const f = fixture();
    await f.connect(owner.email);
    await f.connect(work, "fake-work-refresh");
    const disconnect = await f.handlers.disconnect(
      request(`/api/gmail/disconnect?id=${ids.personal}`, undefined, "POST"),
    );
    expectNotice(disconnect, "disconnected", "owner@gmail.com");
    expect(f.google.revoke).toHaveBeenCalledTimes(1);
    expect(f.google.revoke).toHaveBeenCalledWith("fake-gmail-refresh");
    expect(f.connections.map((row) => row.google_email)).toEqual([work]);
    expect(f.schedules).toEqual([
      {
        user_id: owner.id,
        gmail_connection_id: ids.personal,
        status: "paused",
      },
      { user_id: owner.id, gmail_connection_id: ids.work, status: "active" },
      { user_id: "other", gmail_connection_id: ids.personal, status: "active" },
    ]);
  });

  it.each(["", "not-a-uuid", "../owner"])(
    "refuses a disconnect with the connection id %j without touching anything",
    async (id) => {
      const f = fixture();
      await f.connect(owner.email);
      const result = await f.handlers.disconnect(
        request(
          `/api/gmail/disconnect${id ? `?id=${encodeURIComponent(id)}` : ""}`,
          undefined,
          "POST",
        ),
      );
      expect(result.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=disconnect_failed`,
      );
      expect(f.store.pauseSchedules).not.toHaveBeenCalled();
      expect(f.google.revoke).not.toHaveBeenCalled();
      expect(f.connections).toHaveLength(1);
    },
  );

  it.each(["pause", "revoke", "delete", "decrypt"])(
    "keeps a retryable credential when disconnect fails at %s",
    async (kind) => {
      const f = fixture();
      await f.connect(owner.email);
      if (kind === "pause")
        vi.mocked(f.store.pauseSchedules).mockRejectedValue(
          new Error("fake-secret"),
        );
      if (kind === "revoke")
        f.google.revoke.mockRejectedValue(new Error("fake-secret"));
      if (kind === "delete")
        vi.mocked(f.store.delete).mockRejectedValue(new Error("fake-secret"));
      if (kind === "decrypt")
        vi.mocked(f.store.readCredential).mockResolvedValue({
          google_email: owner.email,
          encrypted_refresh_token: encryptRefreshToken("token", key, "other"),
        });
      const result = await f.handlers.disconnect(
        request(`/api/gmail/disconnect?id=${ids.personal}`, undefined, "POST"),
      );
      expect(result.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=disconnect_failed`,
      );
      expect(f.connection()).not.toBeNull();
      expect(console.error).toHaveBeenCalledWith(
        "[ERROR] gmail_disconnect_failed",
      );
      if (kind !== "pause") expect(f.schedules[0].status).toBe("paused");
      if (kind === "pause" || kind === "decrypt")
        expect(f.google.revoke).not.toHaveBeenCalled();
    },
  );

  it("makes disconnect idempotent when the account is already gone", async () => {
    const f = fixture();
    const result = await f.handlers.disconnect(
      request(`/api/gmail/disconnect?id=${ids.personal}`, undefined, "POST"),
    );
    expect(result.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=disconnected`,
    );
    expect(f.google.revoke).not.toHaveBeenCalled();
    expect(f.store.delete).not.toHaveBeenCalled();
    expect(f.schedules[0].status).toBe("paused");
  });

  it("fails safely if connection initialization cannot encrypt state", async () => {
    const f = fixture();
    f.authenticate.mockRejectedValue(new Error("fake-secret"));
    const response = await f.handlers.connect(connectRequest());
    expect(response.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=failed`,
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it.each(["provider-error", "missing-code"])(
    "does not exchange a code for %s",
    async (kind) => {
      const f = fixture();
      const { cookie, state } = await f.start();
      const query =
        kind === "provider-error" ? "&error=temporarily_unavailable" : "";
      const response = await f.handlers.callback(
        request(`/api/gmail/callback?state=${state}${query}`, cookie),
      );
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(f.google.exchangeCode).not.toHaveBeenCalled();
    },
  );

  it("returns safe failure even if cleanup revocation also fails", async () => {
    const f = fixture();
    const { cookie, state } = await f.start();
    vi.mocked(f.store.save).mockRejectedValue(new Error("fake-secret"));
    f.google.revoke.mockRejectedValue(new Error("fake-secret"));
    const response = await f.handlers.callback(
      request(`/api/gmail/callback?state=${state}&code=code`, cookie),
    );
    expect(response.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=failed`,
    );
    expect(await response.text()).not.toContain("fake-secret");
    expect(console.error).toHaveBeenCalledWith("[ERROR] gmail_callback_failed");
    expect(console.error).toHaveBeenCalledWith(
      "[ERROR] gmail_compensating_revocation_failed",
    );
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
      /fake-secret|fake-gmail-refresh|owner@gmail.com/,
    );
  });

  describe("a grant that a stored connection depends on", () => {
    const failReconnect = async (f: ReturnType<typeof fixture>) => {
      const { cookie, state } = await f.start(ids.personal);
      vi.mocked(f.store.save).mockRejectedValueOnce(new Error("fake-secret"));
      f.google.exchangeCode.mockResolvedValueOnce(
        f.granted(owner.email, "fake-refresh-2"),
      );
      return f.handlers.callback(
        request(`/api/gmail/callback?state=${state}&code=code`, cookie),
      );
    };
    const disconnect = (f: ReturnType<typeof fixture>) =>
      f.handlers.disconnect(
        request(`/api/gmail/disconnect?id=${ids.personal}`, undefined, "POST"),
      );

    it("is not revoked when a reconnect fails to save", async () => {
      const f = fixture();
      await f.connect(owner.email);
      const response = await failReconnect(f);
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(f.google.revoke).not.toHaveBeenCalled();
      expect(
        decryptRefreshToken(
          f.connection()?.encrypted_refresh_token ?? "",
          key,
          owner.id,
        ),
      ).toBe("fake-gmail-refresh");
    });

    it("is revoked when a save fails and no connection holds the account", async () => {
      const f = fixture();
      await f.connect(work);
      await failReconnect(f);
      expect(f.store.isGoogleAccountStored).toHaveBeenCalledWith({
        google_sub: f.subFor(owner.email),
        google_email: owner.email,
      });
      expect(f.google.revoke).toHaveBeenCalledExactlyOnceWith("fake-refresh-2");
    });

    it("is not revoked when a save fails and only another user holds the account", async () => {
      const f = fixture();
      f.shareWithOther();
      await failReconnect(f);
      expect(f.google.revoke).not.toHaveBeenCalled();
    });

    it("is not revoked when the lookup fails too", async () => {
      const f = fixture();
      vi.mocked(f.store.isGoogleAccountStored).mockRejectedValue(
        new Error("fake-secret"),
      );
      const response = await failReconnect(f);
      expect(response.headers.get("location")).toBe(
        `${origin}/dashboard?gmail=failed`,
      );
      expect(f.google.revoke).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledWith(
        "[ERROR] google_shared_account_lookup_failed",
      );
    });

    it("survives one user's disconnect while another user shares the account", async () => {
      const f = fixture();
      await f.connect(owner.email);
      f.shareWithOther();
      const response = await disconnect(f);
      expectNotice(response, "disconnected", "owner@gmail.com");
      expect(f.google.revoke).not.toHaveBeenCalled();
      expect(f.connections.map((row) => row.user_id)).toEqual(["other"]);
      expect(f.schedules[0].status).toBe("paused");
    });

    it("is revoked on disconnect when other users hold only other accounts", async () => {
      const f = fixture();
      await f.connect(owner.email);
      f.shareWithOther(work);
      await disconnect(f);
      expect(f.google.revoke).toHaveBeenCalledExactlyOnceWith(
        "fake-gmail-refresh",
      );
    });

    it.each(["readGoogleAccounts", "isGoogleAccountStored"] as const)(
      "is not revoked on disconnect when %s fails, and the row still goes",
      async (method) => {
        const f = fixture();
        await f.connect(owner.email);
        vi.mocked(f.store[method]).mockRejectedValue(new Error("fake-secret"));
        const response = await disconnect(f);
        expectNotice(response, "disconnected", "owner@gmail.com");
        expect(f.google.revoke).not.toHaveBeenCalled();
        expect(f.connections).toEqual([]);
        expect(console.error).toHaveBeenCalledWith(
          "[ERROR] google_shared_account_lookup_failed",
        );
      },
    );
  });
});

describe("the notice cookie that names the account", () => {
  const read = (
    value: string,
    { userId = owner.id, status = "connected", now = 1000 } = {},
  ) =>
    readGmailNotice(
      request("/dashboard", `rm_gmail_notice=${value}`),
      key,
      userId,
      status,
      now,
    );
  const sealed = async () => {
    const [cookie] = noticeCookies(await fixture().connect(owner.email));
    return cookiePair(cookie).slice("rm_gmail_notice=".length);
  };

  it("lives for a minute, out of reach of scripts, and is Secure on https only", async () => {
    const f = fixture();
    const [cookie] = noticeCookies(await f.connect(owner.email));
    expect(cookie).toMatch(
      /^rm_gmail_notice=v1\.[\w.-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=60; Secure$/,
    );
    const local = "http://localhost:3000";
    const handlers = createGmailHandlers({
      origin: local,
      key,
      store: f.store,
      google: f.google,
      authenticate: f.authenticate,
    });
    const response = await handlers.disconnect(
      new Request(`${local}/api/gmail/disconnect?id=${ids.personal}`, {
        method: "POST",
        headers: { Origin: local },
      }),
    );
    const [plain] = noticeCookies(response);
    expect(plain).toContain("Max-Age=60");
    expect(plain).not.toContain("Secure");
  });

  it("is read only by the same user, for the same outcome, until it expires", async () => {
    const value = await sealed();
    expect(read(value)).toBe(owner.email);
    expect(read(value, { now: 60_999 })).toBe(owner.email);
    expect(read(value, { now: 61_000 })).toBeNull();
    expect(read(value, { userId: "other" })).toBeNull();
    expect(read(value, { status: "disconnected" })).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("falls back without reporting a fault when it is missing or altered", async () => {
    const value = await sealed();
    const flipped = value.slice(0, -2) + (value.endsWith("AA") ? "BB" : "AA");
    for (const altered of ["", "forged", "v1.bad.notice.cookie", flipped])
      expect(read(altered)).toBeNull();
    expect(
      readGmailNotice(request("/dashboard"), key, owner.id, "connected"),
    ).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("cannot be replaced by another envelope sealed for the same user", () => {
    const payload = JSON.stringify({
      status: "connected",
      email: owner.email,
      expiresAt: 61_000,
    });
    expect(read(encryptRefreshToken(payload, key, owner.id))).toBeNull();
  });

  it("is cleared by a later outcome that names no account", async () => {
    const f = fixture();
    const response = await f.handlers.disconnect(
      request(
        `/api/gmail/disconnect?id=${ids.personal}`,
        `rm_gmail_notice=${await sealed()}`,
        "POST",
      ),
    );
    expect(response.headers.get("location")).toBe(
      `${origin}/dashboard?gmail=disconnected`,
    );
    expect(noticeCookies(response)).toEqual([
      "rm_gmail_notice=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
    ]);
  });
});

describe("connection store queries behind the Gmail flow", () => {
  const store = (fetcher: typeof fetch) =>
    createConnectionStore({
      url: "https://db.test",
      publishableKey: "fake-publishable",
      secretKey: "fake-secret",
      fetcher,
    });
  const row: StoredConnection = {
    user_id: owner.id,
    google_sub: "sub-1",
    google_email: owner.email,
    is_workspace: false,
    encrypted_refresh_token: "v1.encrypted",
    status: "connected",
    connected_at: "2026-10-14",
  };
  // PostgREST's answer when the cap trigger refuses an insert, as recorded by
  // supabase/tests/store-contract.mjs.
  const capRefusal = () =>
    Response.json(
      {
        code: "23514",
        details: null,
        hint: null,
        message: "A user can connect at most 10 Gmail accounts",
      },
      { status: 400 },
    );

  it("reports the limit when the database cap refuses the insert with a 400", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(capRefusal())
      .mockResolvedValueOnce(Response.json([]));
    await expect(store(fetcher).save(row)).rejects.toBeInstanceOf(
      ConnectionLimitError,
    );
  });

  it("updates the row instead when the same account took the last slot", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(capRefusal())
      .mockResolvedValueOnce(
        Response.json([
          {
            id: ids.personal,
            google_email: owner.email,
            google_sub: "sub-1",
          },
        ]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await store(fetcher).save(row);
    const [url, init] = fetcher.mock.calls[3];
    expect(init.method).toBe("PATCH");
    expect(new URL(url).searchParams.get("id")).toBe(`eq.${ids.personal}`);
  });

  it.each([
    [400, "22P02"],
    [500, "23514"],
  ])(
    "does not mistake a %i with code %s for the limit",
    async (status, code) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(Response.json({ code }, { status }));
      await expect(store(fetcher).save(row)).rejects.toThrow(
        "Connection storage failed",
      );
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it("looks a Google account up across users with the service key, by id or by the address of a row without one", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json([{ id: ids.work }]))
      .mockResolvedValueOnce(Response.json([]));
    const connections = store(fetcher);
    expect(
      await connections.isGoogleAccountStored(
        { google_sub: 'a",b\\', google_email: owner.email },
        owner.id,
      ),
    ).toBe(true);
    expect(
      await connections.isGoogleAccountStored({
        google_sub: null,
        google_email: owner.email,
      }),
    ).toBe(false);
    const query = (call: number) =>
      Object.fromEntries(new URL(fetcher.mock.calls[call][0]).searchParams);
    expect(query(0)).toEqual({
      select: "id",
      or: '(google_sub.eq."a\\",b\\\\",and(google_sub.is.null,google_email.ilike."owner@gmail.com"))',
      user_id: "neq.owner",
      limit: "1",
    });
    expect(query(1)).toEqual({
      select: "id",
      or: '(google_email.ilike."owner@gmail.com")',
      limit: "1",
    });
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      apikey: "fake-secret",
    });
  });
});
