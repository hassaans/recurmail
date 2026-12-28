// Runs the real web and sender store modules against a real migrated
// Supabase stack (Postgres, PostgREST, Auth and the API gateway). The unit and
// browser tests use fakes, which accept values Postgres rejects.
//
//   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... SUPABASE_SECRET_KEY=... \
//     node supabase/tests/store-contract.mjs
//
// Needs Node 22.15 or later, a local stack with Auth running, and no installed
// packages. It creates its own users and deletes everything it wrote. The
// sender RPCs act on every user's rows, so it only runs against a loopback
// address, and stops if the database already holds work for the sender.
//
// A test marked `todo` is a real bug the web app still has. It runs and reports
// its failure without failing the suite. Remove the mark with the fix.
import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { after, before, describe, test } from "node:test";

// ---------------------------------------------------------------------------
// Environment

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
const SUPABASE_URL = new URL(required("SUPABASE_URL")).origin;
const PUBLISHABLE_KEY = required("SUPABASE_PUBLISHABLE_KEY");
const SECRET_KEY = required("SUPABASE_SECRET_KEY");
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(new URL(SUPABASE_URL).hostname)
)
  throw new Error("The store contract tests only run against a local stack");

// ---------------------------------------------------------------------------
// Loading the TypeScript stores in plain Node. Relative imports load the real
// files. Packages are replaced by stubs that throw when called: no store calls
// one, they only arrive through the route handlers in the same modules.

const compiled = new Map();
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = compiled.get(context.parentURL);
    if (parent === undefined || specifier.startsWith("node:"))
      return nextResolve(specifier, context);
    if (specifier.startsWith(".")) {
      const file = specifier.endsWith(".ts") ? specifier : `${specifier}.ts`;
      return {
        url: new URL(file, context.parentURL).href,
        format: "module",
        shortCircuit: true,
      };
    }
    return {
      url: stubFor(specifier, parent),
      format: "module",
      shortCircuit: true,
    };
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".ts"))
      return nextLoad(url, context);
    const { source } = nextLoad(url, { ...context, format: "module" });
    const code = stripTypeScriptTypes(Buffer.from(source).toString("utf8"), {
      mode: "transform",
    });
    compiled.set(url, code);
    return { format: "module", source: code, shortCircuit: true };
  },
});

function stubFor(specifier, importer) {
  const fail = `() => { throw new Error(${JSON.stringify(`${specifier} is stubbed in the store contract tests`)}); }`;
  const lines = [];
  for (const [, clause, from] of importer.matchAll(
    /^import\s+([^"';]+?)\s+from\s+["']([^"']+)["']/gm,
  )) {
    if (from !== specifier) continue;
    const named = clause.match(/\{([^}]*)\}/)?.[1] ?? "";
    for (const part of named.split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name) lines.push(`export const ${name} = ${fail};`);
    }
    if (/^\w/.test(clause)) lines.push(`export default ${fail};`);
  }
  return `data:text/javascript,${encodeURIComponent(lines.join("\n"))}`;
}

const root = new URL("../../", import.meta.url);
const load = (path) => import(new URL(path, root).href);
const [
  { cleanProperties },
  { attributionFrom, createAnalyticsStore },
  { loadAcquisition, loadAdminMetrics },
  { SESSION_COOKIE, sessionCookie },
  {
    ConnectionAddressConflictError,
    ConnectionLimitError,
    createConnectionStore,
    MAX_GMAIL_CONNECTIONS,
  },
  { createScheduleStore },
  { createSupabaseAdmin, createSupabaseAuth },
  { createTestSendStore, TEST_SEND_LIMIT, TEST_SEND_WINDOW_MS },
  { createStore: createSenderStore },
] = await Promise.all([
  load("apps/web/lib/analytics-events.ts"),
  load("apps/web/lib/analytics-store.ts"),
  load("apps/web/lib/admin-metrics.ts"),
  load("apps/web/lib/auth-flow.ts"),
  load("apps/web/lib/connections.ts"),
  load("apps/web/lib/schedule-store.ts"),
  load("apps/web/lib/supabase-auth.ts"),
  load("apps/web/lib/test-send.ts"),
  load("supabase/functions/send-due/store.ts"),
]);

// ---------------------------------------------------------------------------
// Fixtures

const run = randomUUID().slice(0, 8);
const marker = `store-contract-${run}`;
const users = [];
const heartbeats = [];
const minutesAgo = (minutes) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgo = (days) => minutesAgo(days * 24 * 60);
const sameInstant = (actual, expected) =>
  assert.equal(Date.parse(actual), Date.parse(expected));

/** One raw API call. Without a token it is made with the service key. */
async function api(path, { method = "GET", body, headers } = {}) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SECRET_KEY,
      "content-type": "application/json",
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const as = (user) => ({
  apikey: PUBLISHABLE_KEY,
  ...(user ? { authorization: `Bearer ${user.token}` } : {}),
});
/** Service-role access for setup and for reading back what a store wrote. */
async function admin(path, method = "GET", body = undefined) {
  const result = await api(`/rest/v1/${path}`, {
    method,
    body,
    headers: { prefer: "return=representation" },
  });
  assert.ok(result.status < 300, `${method} ${path}: ${result.status}`);
  return result.body;
}

async function createUser(label) {
  const email = `${marker}-${label}@example.test`;
  const password = randomUUID();
  const created = await api("/auth/v1/admin/users", {
    method: "POST",
    body: { email, password, email_confirm: true },
  });
  assert.equal(created.status, 200, "Auth must be running to create users");
  users.push(created.body.id);
  const session = await api("/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY },
    body: { email, password },
  });
  assert.equal(session.status, 200);
  return { id: created.body.id, email, token: session.body.access_token };
}

/** A fetch that keeps the last failed response, for exact status and body checks. */
function recorder() {
  const seen = { failure: null };
  return {
    seen,
    async fetcher(input, init) {
      const response = await fetch(input, init);
      if (!response.ok)
        seen.failure = {
          status: response.status,
          body: await response.clone().json(),
        };
      return response;
    },
  };
}

const connections = createConnectionStore({
  url: SUPABASE_URL,
  publishableKey: PUBLISHABLE_KEY,
  secretKey: SECRET_KEY,
});
const schedules = createScheduleStore({
  url: SUPABASE_URL,
  publishableKey: PUBLISHABLE_KEY,
});
const testSends = createTestSendStore({
  url: SUPABASE_URL,
  secretKey: SECRET_KEY,
});
const analytics = createAnalyticsStore({
  url: SUPABASE_URL,
  secretKey: SECRET_KEY,
});
const senderWire = recorder();
const sender = createSenderStore(SUPABASE_URL, SECRET_KEY, senderWire.fetcher);

const account = (user, name, changes = {}) => ({
  user_id: user.id,
  google_email: `${marker}-${name}@gmail.test`,
  google_sub: `${marker}-${name}`,
  encrypted_refresh_token: `ciphertext-${name}`,
  is_workspace: false,
  status: "connected",
  connected_at: new Date().toISOString(),
  ...changes,
});
async function connect(user, name, changes) {
  const row = account(user, name, changes);
  await connections.save(row);
  const list = await connections.list(user.id, user.token);
  const saved = list.find((item) => item.google_email === row.google_email);
  assert.ok(saved, "the saved connection is listed");
  return saved;
}
const draft = (user, connectionId, changes = {}) => ({
  user_id: user.id,
  gmail_connection_id: connectionId,
  subject: `Weekly update ${marker}`,
  body_text: "Hello",
  body_html: "<p>Hello</p>",
  to: ["to@example.test"],
  cc: ["cc@example.test"],
  bcc: [],
  rrule: "FREQ=DAILY",
  timezone: "Europe/Berlin",
  source: "web",
  status: "active",
  next_send_at: "2099-01-01T09:00:00.000Z",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  ...changes,
});
const createSchedule = (user, connectionId, changes) =>
  schedules.create(draft(user, connectionId, changes), user.token);
const event = (name, changes = {}) => ({
  event: name,
  anonymous_id: null,
  session_id: null,
  user_id: null,
  user_email: null,
  path: "/",
  referrer_host: null,
  source: null,
  device: "desktop",
  ip_address: null,
  user_agent: marker,
  accept_language: "en",
  country: "DE",
  region: "BE",
  city: "Berlin",
  is_bot: false,
  properties: {},
  ...changes,
});
/**
 * A documentation-range address no other run has used. Postgres returns an inet
 * without leading zeros, so no group may have any.
 */
const address = () => {
  const group = () => randomInt(1, 0x10000).toString(16);
  return `2001:db8:${group()}:${group()}:${group()}::1`;
};

let alice;
let bob;
before(async () => {
  // claim_due_schedules and claim_reconnect_email_outbox take rows from every
  // user, so rows this run did not write must not be there to take.
  const waiting = await Promise.all([
    admin("schedules?status=in.(active,sending)&select=id&limit=1"),
    admin(
      "reconnect_email_outbox?status=in.(queued,sending)&select=id&limit=1",
    ),
  ]);
  assert.deepEqual(
    waiting,
    [[], []],
    "The database has live schedules or reconnect notices; use a fresh stack",
  );
  [alice, bob] = await Promise.all([createUser("alice"), createUser("bob")]);
});
after(async () => {
  // Deleting a user cascades to everything but analytics events and heartbeats.
  const cleanups = await Promise.allSettled([
    ...users.map((id) =>
      createSupabaseAdmin({
        url: SUPABASE_URL,
        secretKey: SECRET_KEY,
      }).deleteUser(id),
    ),
    admin(`analytics_events?user_agent=eq.${marker}`, "DELETE"),
    ...heartbeats.map((id) => admin(`sender_heartbeats?id=eq.${id}`, "DELETE")),
  ]);
  const failed = cleanups.filter((result) => result.status === "rejected");
  assert.deepEqual(failed, [], "cleanup");
});

// ---------------------------------------------------------------------------
// Web stores

describe("connections store", () => {
  test("saves, lists and reads back a new account", async () => {
    const saved = await connect(alice, "first");
    assert.deepEqual(Object.keys(saved).sort(), [
      "connected_at",
      "google_email",
      "id",
      "is_workspace",
      "status",
      "user_id",
    ]);
    assert.equal(saved.status, "connected");
    assert.deepEqual(await connections.readCredential(alice.id, saved.id), {
      google_email: saved.google_email,
      encrypted_refresh_token: "ciphertext-first",
    });
    assert.deepEqual(await connections.readEncryptedTokens(alice.id), [
      "ciphertext-first",
    ]);
  });

  test("a renamed account keeps its row and gets the new token", async () => {
    const saved = await connect(alice, "rename");
    await connections.save(
      account(alice, "rename", {
        google_email: `${marker}-renamed@gmail.test`,
        encrypted_refresh_token: "ciphertext-new",
        is_workspace: true,
      }),
    );
    const list = await connections.list(alice.id, alice.token);
    const row = list.find((item) => item.id === saved.id);
    assert.equal(row.google_email, `${marker}-renamed@gmail.test`);
    assert.equal(row.is_workspace, true);
    assert.equal(
      (await connections.readCredential(alice.id, saved.id))
        .encrypted_refresh_token,
      "ciphertext-new",
    );
  });

  test("a row without a Google id is claimed by its address", async () => {
    const legacy = account(alice, "legacy");
    delete legacy.google_sub;
    const [{ id }] = await admin("gmail_connections", "POST", legacy);
    await connections.save(
      account(alice, "legacy", {
        google_email: legacy.google_email.toUpperCase(),
      }),
    );
    const [row] = await admin(`gmail_connections?id=eq.${id}`);
    assert.equal(row.google_sub, `${marker}-legacy`);
  });

  test("an address held by another account is a conflict", async () => {
    await connect(alice, "holder");
    await connect(alice, "mover");
    const address = `${marker}-holder@gmail.test`;
    // A new Google id at a held address is caught by the lookup.
    await assert.rejects(
      connections.save(account(alice, "intruder", { google_email: address })),
      ConnectionAddressConflictError,
    );
    // A known account moving to a held address is caught by the unique index.
    const wire = recorder();
    await assert.rejects(
      createConnectionStore({
        url: SUPABASE_URL,
        publishableKey: PUBLISHABLE_KEY,
        secretKey: SECRET_KEY,
        fetcher: wire.fetcher,
      }).save(account(alice, "mover", { google_email: address })),
      ConnectionAddressConflictError,
    );
    assert.equal(wire.seen.failure.status, 409);
    assert.equal(wire.seen.failure.body.code, "23505");
  });

  test("concurrent consents for one new account leave one row", async () => {
    await Promise.all(
      Array.from({ length: 4 }, () =>
        connections.save(account(bob, "double-consent")),
      ),
    );
    const list = await connections.list(bob.id, bob.token);
    assert.equal(list.length, 1);
  });

  test("the test route marks one account and pauses only its schedules", async () => {
    const [dead, healthy] = [
      await connect(alice, "dead"),
      await connect(alice, "healthy"),
    ];
    const onDead = await createSchedule(alice, dead.id);
    const onHealthy = await createSchedule(alice, healthy.id);
    await testSends.markReconnectNeeded(alice.id, dead.id);
    const list = await connections.list(alice.id, alice.token);
    const status = (id) => list.find((item) => item.id === id).status;
    assert.equal(status(dead.id), "needs_reconnect");
    assert.equal(status(healthy.id), "connected");
    const read = (id) => schedules.get(alice.id, id, alice.token);
    assert.equal((await read(onDead.id)).status, "paused");
    assert.equal((await read(onHealthy.id)).status, "active");
  });

  test("disconnecting pauses the schedules and clears their sender", async () => {
    const saved = await connect(alice, "disconnect");
    const paused = await createSchedule(alice, saved.id);
    await connections.pauseSchedules(alice.id, saved.id);
    assert.equal(
      (await schedules.get(alice.id, paused.id, alice.token)).status,
      "paused",
    );
    // The database pauses a schedule that is still active when its sender goes.
    const active = await createSchedule(alice, saved.id);
    // Another user's id in the filter must not delete the row.
    await connections.delete(bob.id, saved.id);
    assert.ok(await connections.readCredential(alice.id, saved.id));
    await connections.delete(alice.id, saved.id);
    assert.equal(await connections.readCredential(alice.id, saved.id), null);
    for (const { id } of [paused, active]) {
      const row = await schedules.get(alice.id, id, alice.token);
      assert.equal(row.status, "paused");
      assert.equal(row.gmail_connection_id, null);
    }
  });

  test("one user's session never reaches another's connections", async () => {
    const [own] = await connections.list(alice.id, alice.token);
    assert.deepEqual(await connections.list(alice.id, bob.token), []);
    // Sessions may read only some columns, so ask for one of them. Selecting
    // every column is refused before row security is reached.
    const path = `/rest/v1/gmail_connections?id=eq.${own.id}&select=id`;
    assert.deepEqual(await api(path, { headers: as(alice) }), {
      status: 200,
      body: [{ id: own.id }],
    });
    const removed = await api(path, {
      method: "DELETE",
      headers: { ...as(bob), prefer: "return=representation" },
    });
    // Migration 0015 leaves deleting to the service role.
    assert.equal(removed.status, 403);
    assert.equal(removed.body.code, "42501");
    const signedOut = await api(path, { headers: as(null) });
    assert.equal(signedOut.status, 401);
    assert.equal(signedOut.body.code, "42501");
    assert.ok(await connections.readCredential(alice.id, own.id));
  });

  test("a session cannot read tokens or Google ids, or write a row", async () => {
    for (const column of ["encrypted_refresh_token", "google_sub"]) {
      const result = await api(`/rest/v1/gmail_connections?select=${column}`, {
        headers: as(alice),
      });
      assert.equal(result.status, 403, column);
      assert.equal(result.body.code, "42501", column);
    }
    const inserted = await api("/rest/v1/gmail_connections", {
      method: "POST",
      headers: as(alice),
      body: account(alice, "direct"),
    });
    assert.equal(inserted.status, 403);
  });
});

describe("the ten-account cap", () => {
  let user;
  let raceError;
  before(async () => {
    user = await createUser("cap");
    for (let index = 1; index < MAX_GMAIL_CONNECTIONS; index += 1)
      await connections.save(account(user, `cap-${index}`));
  });

  test("the database refuses an account that lost the race for the last slot", async () => {
    // Another consent takes the last slot after the store has counted nine.
    const wire = recorder();
    const store = createConnectionStore({
      url: SUPABASE_URL,
      publishableKey: PUBLISHABLE_KEY,
      secretKey: SECRET_KEY,
      async fetcher(input, init) {
        if (init.method === "POST")
          await admin("gmail_connections", "POST", account(user, "winner"));
        return wire.fetcher(input, init);
      },
    });
    raceError = await store.save(account(user, "loser")).then(
      () => null,
      (error) => error,
    );
    assert.deepEqual(wire.seen.failure, {
      status: 400,
      body: {
        code: "23514",
        details: null,
        hint: null,
        message: "A user can connect at most 10 Gmail accounts",
      },
    });
    assert.ok(raceError);
    assert.equal(
      (await connections.list(user.id, user.token)).length,
      MAX_GMAIL_CONNECTIONS,
    );
  });

  test("the race loser is told about the limit", () => {
    assert.ok(
      raceError instanceof ConnectionLimitError,
      `expected ConnectionLimitError, got: ${raceError?.message}`,
    );
  });

  test("a full user is refused, but can still reconnect an account", async () => {
    await assert.rejects(
      connections.save(account(user, "eleventh")),
      ConnectionLimitError,
    );
    await connections.save(
      account(user, "cap-1", { encrypted_refresh_token: "ciphertext-again" }),
    );
    assert.ok(
      (await connections.readEncryptedTokens(user.id)).includes(
        "ciphertext-again",
      ),
    );
  });
});

describe("schedule store", () => {
  let connection;
  let bobConnection;
  before(async () => {
    connection = await connect(alice, "schedules");
    bobConnection = await connect(bob, "schedules");
  });

  test("creates, reads, lists, updates and deletes", async () => {
    const input = draft(alice, connection.id);
    const created = await schedules.create(input, alice.token);
    const { id, next_send_at, created_at, updated_at, ...stored } = created;
    const {
      next_send_at: wantedNext,
      created_at: wantedCreated,
      updated_at: wantedUpdated,
      ...wanted
    } = input;
    assert.deepEqual(stored, wanted);
    sameInstant(next_send_at, wantedNext);
    sameInstant(created_at, wantedCreated);
    sameInstant(updated_at, wantedUpdated);
    assert.deepEqual(await schedules.get(alice.id, id, alice.token), created);
    assert.ok(
      (await schedules.list(alice.id, alice.token)).some(
        (row) => row.id === id,
      ),
    );

    const updated = await schedules.update(
      alice.id,
      id,
      {
        subject: "Changed",
        body_html: null,
        to: ["a@example.test", "b@example.test"],
        cc: [],
        rrule: "FREQ=WEEKLY;BYDAY=MO",
        timezone: "UTC",
        next_send_at: "2099-02-02T10:00:00.000Z",
      },
      alice.token,
    );
    assert.equal(updated.subject, "Changed");
    assert.equal(updated.body_html, null);
    assert.deepEqual(updated.to, ["a@example.test", "b@example.test"]);
    assert.deepEqual(updated.cc, []);
    sameInstant(updated.next_send_at, "2099-02-02T10:00:00.000Z");

    assert.equal(await schedules.delete(alice.id, id, alice.token), true);
    assert.equal(await schedules.delete(alice.id, id, alice.token), false);
    assert.equal(await schedules.get(alice.id, id, alice.token), null);
  });

  test("pauses, resumes and pauses all", async () => {
    const [one, two] = await Promise.all([
      createSchedule(alice, connection.id),
      createSchedule(alice, connection.id),
    ]);
    const set = (status) =>
      schedules.update(alice.id, one.id, { status }, alice.token);
    assert.equal((await set("paused")).status, "paused");
    assert.equal((await set("active")).status, "active");
    const active = (await schedules.list(alice.id, alice.token)).filter(
      (row) => row.status === "active",
    );
    assert.ok(active.length >= 2);
    const bobs = await createSchedule(bob, bobConnection.id);
    assert.equal(
      await schedules.pauseAll(alice.id, alice.token),
      active.length,
    );
    assert.equal(await schedules.pauseAll(alice.id, alice.token), 0);
    for (const { id } of [one, two])
      assert.equal(
        (await schedules.get(alice.id, id, alice.token)).status,
        "paused",
      );
    assert.equal(
      (await schedules.get(bob.id, bobs.id, bob.token)).status,
      "active",
    );
    await schedules.delete(bob.id, bobs.id, bob.token);
  });

  test("lists the user's connections with the public columns", async () => {
    assert.deepEqual(
      await schedules.listConnections(alice.id, alice.token),
      await connections.list(alice.id, alice.token),
    );
  });

  test("the database refuses rows the schema does not allow", async () => {
    const refused = async (changes, status, code) => {
      const wire = recorder();
      const store = createScheduleStore({
        url: SUPABASE_URL,
        publishableKey: PUBLISHABLE_KEY,
        fetcher: wire.fetcher,
      });
      await assert.rejects(
        store.create(draft(alice, connection.id, changes), alice.token),
        { status },
      );
      assert.equal(wire.seen.failure.body.code, code);
    };
    // Active without a sender, an unknown status and an unknown source.
    await refused({ gmail_connection_id: null }, 400, "23514");
    await refused({ status: "done" }, 400, "23514");
    await refused({ source: "ios" }, 400, "23514");
    // Another user's connection, and another user's schedule.
    await refused({ gmail_connection_id: bobConnection.id }, 409, "23503");
    await refused({ user_id: bob.id }, 403, "42501");
  });

  test("one user's session never reaches another's schedules", async () => {
    const own = await createSchedule(alice, connection.id);
    assert.deepEqual(await schedules.list(alice.id, bob.token), []);
    assert.equal(await schedules.get(alice.id, own.id, bob.token), null);
    assert.equal(
      await schedules.update(alice.id, own.id, { subject: "x" }, bob.token),
      null,
    );
    assert.equal(await schedules.delete(alice.id, own.id, bob.token), false);
    assert.equal(await schedules.pauseAll(alice.id, bob.token), 0);
    assert.deepEqual(await schedules.listConnections(alice.id, bob.token), []);
    assert.deepEqual(await schedules.get(alice.id, own.id, alice.token), own);
  });
});

describe("test send store", () => {
  test("finds the chosen account, or the oldest connected one", async () => {
    const user = await createUser("test-sender");
    assert.equal(await testSends.findConnection(user.id), null);
    const older = await connect(user, "older", { connected_at: daysAgo(2) });
    const newer = await connect(user, "newer", { connected_at: daysAgo(1) });
    assert.deepEqual(await testSends.findConnection(user.id), {
      id: older.id,
      email: older.google_email,
      is_workspace: false,
      status: "connected",
      encrypted_refresh_token: "ciphertext-older",
    });
    assert.equal(
      (await testSends.findConnection(user.id, newer.id)).id,
      newer.id,
    );
    assert.equal(await testSends.findConnection(bob.id, newer.id), null);
    await testSends.markReconnectNeeded(user.id, older.id);
    assert.equal((await testSends.findConnection(user.id)).id, newer.id);
  });

  test("concurrent claims never pass the limit", async () => {
    const claims = await Promise.all(
      Array.from({ length: TEST_SEND_LIMIT + 5 }, () =>
        testSends.claim(alice.id),
      ),
    );
    const allowed = claims.filter((claim) => claim.allowed);
    const refused = claims.filter((claim) => !claim.allowed);
    assert.equal(allowed.length, TEST_SEND_LIMIT);
    assert.equal(refused.length, 5);
    const rows = await admin(
      `test_sends?user_id=eq.${alice.id}&order=sent_at.asc`,
    );
    assert.equal(rows.length, TEST_SEND_LIMIT);
    // The refusal is in milliseconds; the column keeps microseconds.
    for (const claim of refused)
      sameInstant(claim.oldestSentAt, new Date(rows[0].sent_at).toISOString());

    // Another user has their own window, and cannot release someone else's.
    const other = await testSends.claim(bob.id);
    assert.equal(other.allowed, true);
    await testSends.release(bob.id, allowed[0].id);
    assert.equal((await testSends.claim(alice.id)).allowed, false);
    await testSends.release(alice.id, allowed[0].id);
    assert.equal((await testSends.claim(alice.id)).allowed, true);

    // Sends that left the window stop counting and are removed.
    await admin(`test_sends?user_id=eq.${alice.id}`, "PATCH", {
      sent_at: new Date(
        Date.now() - TEST_SEND_WINDOW_MS - 60_000,
      ).toISOString(),
    });
    assert.equal((await testSends.claim(alice.id)).allowed, true);
    assert.equal((await admin(`test_sends?user_id=eq.${alice.id}`)).length, 1);
  });
});

describe("analytics store", () => {
  const budget = { windowSeconds: 3600, maxEvents: 4, maxBrowsers: 2 };

  test("stores a browser event and a server event with every field", async () => {
    const anonymous_id = randomUUID();
    const ip_address = address();
    const full = {
      anonymous_id,
      session_id: randomUUID(),
      path: "/pricing",
      referrer_host: "news.example.test",
      source: "referral",
      utm_source: "s",
      utm_medium: "m",
      utm_campaign: "c",
      utm_term: "t",
      utm_content: "n",
      ip_address,
      properties: { count: 2, label: "x", ok: true },
    };
    const browser = event("cta_click", full);
    // Server events are a plain insert; there is no RPC for them.
    const server = event("login_completed", {
      ...full,
      user_id: alice.id,
      user_email: alice.email,
    });
    assert.equal(await analytics.recordClientEvent(browser, budget), true);
    await analytics.insertEvent(server);
    for (const row of [browser, server]) {
      const [stored] = await admin(
        `analytics_events?anonymous_id=eq.${anonymous_id}&event=eq.${row.event}`,
      );
      const { id, occurred_at, ...rest } = stored;
      assert.ok(id && occurred_at);
      assert.deepEqual(rest, row);
    }
  });

  test("concurrent browser events never pass the address budget", async () => {
    const ip_address = address();
    const anonymous_id = randomUUID();
    const stored = await Promise.all(
      Array.from({ length: 10 }, () =>
        analytics.recordClientEvent(
          event("page_view", { ip_address, anonymous_id }),
          budget,
        ),
      ),
    );
    assert.equal(stored.filter(Boolean).length, budget.maxEvents);
  });

  test("an address is held to its number of browsers", async () => {
    const ip_address = address();
    const browsers = Array.from({ length: 3 }, () => randomUUID());
    const send = (anonymous_id) =>
      analytics.recordClientEvent(
        event("page_view", { ip_address, anonymous_id }),
        budget,
      );
    assert.equal(await send(browsers[0]), true);
    assert.equal(await send(browsers[1]), true);
    assert.equal(await send(browsers[2]), false);
    assert.equal(await send(browsers[0]), true);
    // Without an address or a browser there is nothing to budget by.
    assert.equal(
      await analytics.recordClientEvent(event("page_view"), budget),
      false,
    );
  });

  const twelve = (length) =>
    Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [
        `key_${index}`,
        "x".repeat(length),
      ]),
    );

  test("properties are capped at 2,048 bytes of jsonb", async () => {
    // pg_column_size counts the stored jsonb, not the JSON text: 4 bytes of
    // header, 4 per key and per value, then the text itself (62 for the keys).
    const fits = Math.floor((2048 - 4 - 24 * 4 - 62) / 12);
    for (const [length, accepted] of [
      [fits - 1, true],
      [fits + 1, false],
    ]) {
      const wire = recorder();
      const store = createAnalyticsStore({
        url: SUPABASE_URL,
        secretKey: SECRET_KEY,
        fetcher: wire.fetcher,
      });
      const row = event("page_view", {
        ip_address: address(),
        anonymous_id: randomUUID(),
        properties: twelve(length),
      });
      for (const [write, operation] of [
        [() => store.recordClientEvent(row, budget), "record_client_event"],
        [() => store.insertEvent(row), "insert_event"],
      ]) {
        wire.seen.failure = null;
        if (accepted) {
          await write();
          assert.equal(wire.seen.failure, null);
        } else {
          await assert.rejects(write(), { operation });
          assert.equal(wire.seen.failure.status, 400);
          assert.equal(wire.seen.failure.body.code, "23514");
          assert.match(
            wire.seen.failure.body.message,
            /analytics_events_properties_check/,
          );
        }
      }
    }
  });

  // Audit F20: whatever cleanProperties lets through must fit the database's
  // limit, or /api/events answers 204 for an event it lost.
  test("properties the web app accepts can be stored", async () => {
    const properties = cleanProperties(twelve(200));
    if (properties === null) return;
    assert.equal(
      await analytics.recordClientEvent(
        event("page_view", {
          ip_address: address(),
          anonymous_id: randomUUID(),
          properties,
        }),
        budget,
      ),
      true,
    );
  });

  test("the funnel counts people who reached every earlier step", async () => {
    const before = await analytics.summary(30);
    const steps = [
      "page_view",
      "signup_started",
      "signup_completed",
      "gmail_connected",
      "schedule_created",
    ];
    const source = `${marker}-funnel`;
    // Each visitor's events, oldest first.
    const visits = [
      steps,
      steps.slice(0, 2),
      // Out of order, a skipped step, no page view, and a crawler.
      ["signup_started", "page_view"],
      ["page_view", "signup_started", "gmail_connected"],
      ["signup_started", "signup_completed"],
    ];
    const record = (names, changes) => {
      const anonymous_id = randomUUID();
      return names.map((name, index) =>
        analytics.insertEvent({
          ...event(name, { anonymous_id, source, ...changes }),
          occurred_at: minutesAgo(60 - index),
        }),
      );
    };
    await Promise.all([
      ...visits.flatMap((names) => record(names)),
      ...record(steps, { is_bot: true }),
    ]);
    const summary = await analytics.summary(30);
    assert.deepEqual(
      steps.map((step) => summary.funnel[step] - before.funnel[step]),
      [4, 3, 1, 1, 1],
    );
    assert.equal(summary.visitors - before.visitors, 4);
    assert.deepEqual(
      summary.sources.find((row) => row.source === source),
      { source, visitors: 4, signups: 0 },
    );
  });

  test("the window is clamped to between 1 and 3,660 days", async () => {
    const source = `${marker}-old`;
    for (const days of [3650, 3670])
      await analytics.insertEvent({
        ...event("page_view", { anonymous_id: randomUUID(), source }),
        occurred_at: daysAgo(days),
      });
    const visitors = async (days) => {
      const summary = await analytics.summary(days);
      const row = summary.sources.find((item) => item.source === source);
      return [summary.days, row?.visitors ?? 0];
    };
    assert.deepEqual(await visitors(100_000), [3660, 1]);
    assert.deepEqual(await visitors(3660), [3660, 1]);
    assert.deepEqual(await visitors(3640), [3640, 0]);
    assert.deepEqual(await visitors(0), [1, 0]);
  });

  test("attribution is stored once per user", async () => {
    assert.equal(await analytics.hasAttribution(bob.id), false);
    const row = {
      ...attributionFrom(bob.id, randomUUID(), null, new Date().toISOString()),
      user_email: bob.email,
      signup_ip: address(),
      signup_user_agent: marker,
    };
    await analytics.insertAttribution(row);
    assert.equal(await analytics.hasAttribution(bob.id), true);
    await assert.rejects(analytics.insertAttribution(row), {
      operation: "insert_attribution",
    });
  });
});

// ---------------------------------------------------------------------------
// Sender store

describe("sender store", () => {
  let user;
  let connection;
  const failedWith = async (promise, status, code, message) => {
    senderWire.seen.failure = null;
    await assert.rejects(promise, new RegExp(`\\(${status}\\)`));
    assert.equal(senderWire.seen.failure.status, status);
    assert.equal(senderWire.seen.failure.body.code, code);
    assert.match(senderWire.seen.failure.body.message, message);
  };
  const read = (id) => schedules.get(user.id, id, user.token);
  const history = (id) => schedules.history(user.id, id, user.token);
  const due = (minutes, connectionId = connection.id, changes = {}) =>
    createSchedule(user, connectionId, {
      next_send_at: minutesAgo(minutes),
      ...changes,
    });
  async function claimOne(schedule) {
    const claimed = await sender.claim(50);
    assert.deepEqual(
      claimed.map((row) => row.schedule_id),
      [schedule.id],
    );
    return claimed[0];
  }

  before(async () => {
    user = await createUser("sender");
    connection = await connect(user, "sender");
  });

  test("claims due schedules oldest first, with everything a send needs", async () => {
    const dead = await connect(user, "dead", { status: "needs_reconnect" });
    const newer = await due(5);
    const older = await due(10);
    const skipped = await Promise.all([
      due(20, dead.id),
      due(20, connection.id, { status: "paused" }),
      createSchedule(user, connection.id),
    ]);
    const [first, ...none] = await sender.claim(1);
    assert.deepEqual(none, []);
    const { scheduled_for, claim_id, ...row } = first;
    sameInstant(scheduled_for, older.next_send_at);
    assert.match(claim_id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(row, {
      schedule_id: older.id,
      user_id: user.id,
      gmail_connection_id: connection.id,
      google_email: connection.google_email,
      encrypted_refresh_token: "ciphertext-sender",
      subject: older.subject,
      body_text: older.body_text,
      body_html: older.body_html,
      to: older.to,
      cc: older.cc,
      bcc: older.bcc,
      rrule: older.rrule,
      timezone: older.timezone,
    });
    const second = await claimOne(newer);
    assert.notEqual(second.claim_id, claim_id);
    assert.deepEqual(await sender.claim(50), []);
    for (const claimed of [first, second]) {
      const id = claimed.schedule_id;
      assert.equal((await read(id)).status, "sending");
      await sender.complete({
        scheduleId: id,
        claimId: claimed.claim_id,
        scheduledFor: claimed.scheduled_for,
        status: "sent",
        nextSendAt: null,
      });
    }
    for (const schedule of skipped)
      assert.equal((await read(schedule.id)).status, schedule.status);
  });

  test("completes a claim and records it in the user's history", async () => {
    const schedule = await due(5);
    const { scheduled_for, claim_id } = await claimOne(schedule);
    const next = "2099-03-03T09:00:00.000Z";
    const sent = {
      scheduleId: schedule.id,
      claimId: claim_id,
      scheduledFor: scheduled_for,
      status: "sent",
      nextSendAt: next,
      messageId: "gmail-message-1",
    };
    await sender.complete(sent);
    const row = await read(schedule.id);
    assert.equal(row.status, "active");
    sameInstant(row.next_send_at, next);
    const [log] = await history(schedule.id);
    assert.equal(log.status, "sent");
    assert.equal(log.error_code, null);
    sameInstant(log.scheduled_for, scheduled_for);
    const [stored] = await admin(`send_log?id=eq.${log.id}`);
    assert.equal(stored.gmail_message_id, "gmail-message-1");
    // The sender repeats a completion whose response it lost. That adds no
    // history and does not move the schedule again.
    await sender.complete({ ...sent, nextSendAt: "2099-04-04T09:00:00.000Z" });
    await sender.recordFailure({
      ...sent,
      errorCode: "post_send_store_failed",
    });
    sameInstant((await read(schedule.id)).next_send_at, next);
    assert.deepEqual(
      (await history(schedule.id)).map((row) => row.status),
      ["sent"],
    );
    // The history is the owner's alone, and nobody can write to it.
    assert.deepEqual(
      await schedules.history(user.id, schedule.id, bob.token),
      [],
    );
    const forged = await api("/rest/v1/send_log", {
      method: "POST",
      headers: as(user),
      body: {
        schedule_id: schedule.id,
        user_id: user.id,
        scheduled_for,
        status: "sent",
      },
    });
    assert.equal(forged.status, 403);
  });

  test("a deferred or failed last occurrence is recorded and paused", async () => {
    for (const [status, errorCode] of [
      ["deferred", "gmail_quota_deferred"],
      ["failed", "gmail_400"],
    ]) {
      const schedule = await due(5);
      const { scheduled_for, claim_id } = await claimOne(schedule);
      await sender.complete({
        scheduleId: schedule.id,
        claimId: claim_id,
        scheduledFor: scheduled_for,
        status,
        nextSendAt: null,
        errorCode,
      });
      assert.equal((await read(schedule.id)).status, "paused");
      const [log] = await history(schedule.id);
      assert.deepEqual([log.status, log.error_code], [status, errorCode]);
    }
  });

  test("returns only claims older than the interval, and logs the failure", async () => {
    const schedule = await due(5);
    const claimed = await claimOne(schedule);
    assert.deepEqual(await sender.reclaimStaleSending("10 minutes"), []);
    await admin(`schedules?id=eq.${schedule.id}`, "PATCH", {
      updated_at: minutesAgo(11),
    });
    // Same columns and values as the claim, so the engine can treat them
    // alike, but a new claim id.
    const [recovered, ...rest] = await sender.reclaimStaleSending("10 minutes");
    assert.deepEqual(rest, []);
    assert.notEqual(recovered.claim_id, claimed.claim_id);
    assert.deepEqual({ ...recovered, claim_id: claimed.claim_id }, claimed);
    // Recovery holds the row, so an overlapping run does not get it as well.
    assert.deepEqual(await sender.reclaimStaleSending("10 minutes"), []);
    const failure = {
      scheduleId: schedule.id,
      claimId: recovered.claim_id,
      scheduledFor: claimed.scheduled_for,
      errorCode: "claim_expired",
    };
    await sender.recordFailure(failure);
    assert.equal((await read(schedule.id)).status, "sending");
    const [log] = await history(schedule.id);
    assert.deepEqual([log.status, log.error_code], ["failed", "claim_expired"]);
    // The run that lost the claim cannot complete it, but its email counts.
    await sender.complete({
      ...failure,
      claimId: claimed.claim_id,
      status: "sent",
      nextSendAt: "2099-03-03T09:00:00.000Z",
      errorCode: undefined,
    });
    assert.equal((await read(schedule.id)).status, "sending");
    await sender.complete({ ...failure, status: "failed", nextSendAt: null });
    assert.equal((await read(schedule.id)).status, "paused");
    assert.deepEqual(
      (await history(schedule.id)).map((row) => row.status).sort(),
      ["failed", "sent"],
    );
  });

  // Audit DB-02, DB-03 and DB-08, through the same requests the web app makes.
  test("pausing all or editing during a send keeps the change and the history", async () => {
    const newDate = "2099-05-05T09:00:00.000Z";
    const paused = await due(5);
    const pausedClaim = await claimOne(paused);
    assert.ok((await schedules.pauseAll(user.id, user.token)) >= 1);
    const edited = await due(5);
    const editedClaim = await claimOne(edited);
    await schedules.update(
      user.id,
      edited.id,
      { rrule: "FREQ=MONTHLY", next_send_at: newDate },
      user.token,
    );
    for (const claimed of [pausedClaim, editedClaim])
      await sender.complete({
        scheduleId: claimed.schedule_id,
        claimId: claimed.claim_id,
        scheduledFor: claimed.scheduled_for,
        status: "sent",
        nextSendAt: "2099-03-03T09:00:00.000Z",
      });
    assert.equal((await read(paused.id)).status, "paused");
    const row = await read(edited.id);
    assert.equal(row.status, "active");
    sameInstant(row.next_send_at, newDate);
    for (const { id } of [paused, edited])
      assert.deepEqual(
        (await history(id)).map((log) => log.status),
        ["sent"],
      );
  });

  // The function deployed before migration 0016 names no claim.
  test("the completion RPCs still work without a claim id", async () => {
    const schedule = await due(5);
    const { scheduled_for } = await claimOne(schedule);
    const call = (name, body) =>
      api(`/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { apikey: SECRET_KEY },
        body: {
          p_schedule_id: schedule.id,
          p_scheduled_for: scheduled_for,
          ...body,
        },
      });
    const failure = await call("record_sender_failure", {
      p_error_code: "post_send_store_failed",
    });
    assert.equal(failure.status, 204);
    const completion = await call("complete_due_schedule", {
      p_status: "failed",
      p_next_send_at: "2099-03-03T09:00:00.000Z",
      p_message_id: null,
      p_error_code: "gmail_400",
    });
    assert.equal(completion.status, 204);
    assert.equal((await read(schedule.id)).status, "active");
  });

  test("a revoked grant pauses one account and queues one notice", async () => {
    const revoked = await connect(user, "revoked");
    const first = await due(5, revoked.id);
    const second = await createSchedule(user, revoked.id);
    const other = await createSchedule(user, connection.id);
    const { scheduled_for } = await claimOne(first);
    const input = {
      scheduleId: first.id,
      userId: user.id,
      connectionId: revoked.id,
      scheduledFor: scheduled_for,
      recipient: revoked.google_email,
      reconnectUrl: "https://app.example.test/dashboard",
    };
    await sender.reconnect(input);
    await sender.reconnect(input);
    const list = await connections.list(user.id, user.token);
    const status = (id) => list.find((item) => item.id === id).status;
    assert.equal(status(revoked.id), "needs_reconnect");
    assert.equal(status(connection.id), "connected");
    assert.equal((await read(first.id)).status, "paused");
    assert.equal((await read(second.id)).status, "paused");
    assert.equal((await read(other.id)).status, "active");
    assert.equal((await history(first.id))[0].error_code, "invalid_grant");

    // The second call found the account already marked and queued nothing.
    const [notice, ...rest] = await sender.claimReconnectNotices(20);
    assert.deepEqual(rest, []);
    const { id, ...fields } = notice;
    assert.deepEqual(fields, {
      recipient: revoked.google_email,
      reconnect_url: input.reconnectUrl,
      attempts: 1,
    });
    assert.deepEqual(await sender.claimReconnectNotices(20), []);
    await sender.markReconnectNoticeSent(id);
    const [stored] = await admin(`reconnect_email_outbox?id=eq.${id}`);
    assert.equal(stored.status, "sent");
    assert.ok(stored.delivered_at);
    await failedWith(
      sender.markReconnectNoticeSent(id),
      400,
      "P0001",
      /notice is not claimed/,
    );
  });

  test("a notice is retried twice, then given up", async () => {
    const [{ id }] = await admin("reconnect_email_outbox", "POST", {
      user_id: user.id,
      recipient: user.email,
      reconnect_url: "https://app.example.test/dashboard",
    });
    // Both forms the engine sends.
    const codes = [
      "resend_http_500",
      "resend_network_error",
      "resend_http_429",
    ];
    for (const [index, code] of codes.entries()) {
      const [notice] = await sender.claimReconnectNotices(20);
      assert.deepEqual([notice.id, notice.attempts], [id, index + 1]);
      await sender.markReconnectNoticeFailed(id, code);
      const [stored] = await admin(`reconnect_email_outbox?id=eq.${id}`);
      assert.equal(stored.last_error, code);
      assert.equal(stored.status, index < 2 ? "queued" : "failed");
    }
    assert.deepEqual(await sender.claimReconnectNotices(20), []);
  });

  // Audit DB-21: the fakes in the Deno tests accept any argument, and once
  // passed both of these.
  test("a timestamp is not an interval, and notice codes are checked", async () => {
    await failedWith(
      sender.reclaimStaleSending("2026-10-14T00:00:00.000Z"),
      400,
      "22007",
      /invalid input syntax for type interval/,
    );
    await failedWith(
      sender.markReconnectNoticeFailed(randomUUID(), "send_failed"),
      400,
      "P0001",
      /invalid reconnect notice error code/,
    );
    await failedWith(
      sender.markReconnectNoticeSent("notice-1"),
      400,
      "22P02",
      /invalid input syntax for type uuid/,
    );
  });

  test("records a heartbeat with every count", async () => {
    const input = {
      id: randomUUID(),
      startedAt: minutesAgo(1),
      finishedAt: minutesAgo(0),
      claimed: 7,
      sent: 1,
      failed: 2,
      deferred: 3,
      noticesSent: 4,
      noticesFailed: 5,
      failureRateLastHour: 0.6667,
      failedLastHour: 8,
      attemptedLastHour: 12,
    };
    const idle = {
      ...input,
      id: randomUUID(),
      failureRateLastHour: null,
      failedLastHour: null,
      attemptedLastHour: null,
    };
    heartbeats.push(input.id, idle.id);
    await sender.heartbeat(input);
    await sender.heartbeat(idle);
    const [stored] = await admin(`sender_heartbeats?id=eq.${input.id}`);
    const { started_at, finished_at, ...counts } = stored;
    sameInstant(started_at, input.startedAt);
    sameInstant(finished_at, input.finishedAt);
    assert.deepEqual(counts, {
      id: input.id,
      claimed_count: 7,
      sent_count: 1,
      failed_count: 2,
      deferred_count: 3,
      notices_sent: 4,
      notices_failed: 5,
      failure_rate_last_hour: 0.6667,
      failed_last_hour: 8,
      attempted_last_hour: 12,
    });
    await assert.rejects(
      sender.heartbeat({ ...input, id: randomUUID(), failureRateLastHour: 2 }),
      /\(400\)/,
    );
  });
});

// ---------------------------------------------------------------------------
// Both

describe("admin metrics", () => {
  let user;
  const key = randomBytes(32).toString("base64");
  const requestFor = (token) =>
    new Request("http://localhost/admin", {
      headers: {
        cookie: sessionCookie(
          { accessToken: token, refreshToken: "r", expiresAt: 4102444800000 },
          key,
          "http://localhost",
        ).split(";")[0],
      },
    });
  const env = () => ({
    TOKEN_ENCRYPTION_KEY: key,
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: SECRET_KEY,
    ADMIN_EMAILS: alice.email,
  });

  test("only an admin session loads the metrics", async () => {
    const request = requestFor(alice.token);
    assert.ok(request.headers.get("cookie").startsWith(`${SESSION_COOKIE}=`));
    assert.ok(await loadAdminMetrics(request, env()));
    assert.equal(await loadAdminMetrics(requestFor(bob.token), env()), null);
    assert.equal(await loadAdminMetrics(requestFor("forged"), env()), null);
    const auth = createSupabaseAuth({
      url: SUPABASE_URL,
      publishableKey: PUBLISHABLE_KEY,
    });
    const { createdAt, ...identity } = await auth.getUser(alice.token);
    assert.deepEqual(identity, { id: alice.id, email: alice.email });
    assert.ok(createdAt);
  });

  test("a retained user moves the metrics and their source's retention", async () => {
    const load = () => loadAdminMetrics(requestFor(alice.token), env());
    const before = await load();
    const beforeRates = await sender.failureMetrics();
    user = await createUser("retained");
    const connection = await connect(user, "retained");
    const schedule = await createSchedule(user, connection.id, {
      created_at: daysAgo(31),
    });
    await admin("send_log", "POST", [
      {
        schedule_id: schedule.id,
        user_id: user.id,
        scheduled_for: minutesAgo(2),
        status: "sent",
        error_code: null,
      },
      {
        schedule_id: schedule.id,
        user_id: user.id,
        scheduled_for: minutesAgo(1),
        status: "failed",
        error_code: "gmail_400",
      },
    ]);
    const source = `${marker}-kept`;
    const attribute = (id) =>
      analytics.insertAttribution({
        ...attributionFrom(id, null, null, new Date().toISOString()),
        first_source: source,
        user_email: null,
        signup_ip: null,
        signup_user_agent: marker,
      });
    await attribute(user.id);
    // Signed up from the same source and went no further.
    await attribute((await createUser("signed-up-only")).id);

    const metrics = await load();
    const change = (name) => metrics[name] - before[name];
    assert.equal(change("signed_up_users"), 2);
    assert.equal(change("connected_gmail_accounts"), 1);
    assert.equal(change("active_schedules"), 1);
    assert.equal(change("sends_last_24_hours"), 1);
    assert.equal(change("kept_sending_30_days"), 1);
    assert.equal(change("failed_last_hour"), 1);
    assert.equal(change("attempted_last_hour"), 2);
    const rates = await sender.failureMetrics();
    assert.deepEqual(rates, {
      failed: beforeRates.failed + 1,
      attempted: beforeRates.attempted + 2,
      rate: metrics.failure_rate_last_hour,
    });
    assert.equal(
      rates.rate,
      Number((rates.failed / rates.attempted).toFixed(4)),
    );

    const summaries = await loadAcquisition([7, 400], env());
    assert.deepEqual(
      summaries.map((summary) => summary.days),
      [7, 400],
    );
    for (const summary of summaries)
      assert.deepEqual(
        summary.source_retention.find((row) => row.source === source),
        {
          source,
          signups: 2,
          gmail_connected: 1,
          active_schedules: 1,
          kept_sending_30_days: 1,
        },
      );
  });
});

test("only the service role can use the server's tables and functions", async () => {
  const calls = {
    claim_due_schedules: { p_limit: 1 },
    reclaim_stale_sending: { p_older_than: "10 minutes" },
    complete_due_schedule: {
      p_schedule_id: randomUUID(),
      p_scheduled_for: minutesAgo(1),
      p_status: "sent",
      p_next_send_at: null,
    },
    record_sender_failure: {
      p_schedule_id: randomUUID(),
      p_scheduled_for: minutesAgo(1),
      p_error_code: "x",
    },
    mark_gmail_reconnect_needed: {
      p_schedule_id: randomUUID(),
      p_user_id: alice.id,
      p_connection_id: randomUUID(),
      p_scheduled_for: minutesAgo(1),
      p_recipient: "x@example.test",
      p_reconnect_url: "https://example.test",
    },
    claim_reconnect_email_outbox: { p_limit: 1 },
    mark_reconnect_email_sent: { p_notice_id: randomUUID() },
    mark_reconnect_email_failed: {
      p_notice_id: randomUUID(),
      p_error_code: "resend_http_500",
    },
    claim_test_send: {
      p_user_id: alice.id,
      p_limit: 1,
      p_window_seconds: 60,
    },
    mark_test_send_reconnect_needed: {
      p_user_id: alice.id,
      p_connection_id: randomUUID(),
    },
    record_client_event: {
      p_event: {},
      p_window_seconds: 60,
      p_max_events: 1,
      p_max_browsers: 1,
    },
    get_admin_metrics: {},
    get_analytics_summary: { p_days: 1 },
  };
  const tables = [
    "analytics_events",
    "reconnect_email_outbox",
    "sender_heartbeats",
    "test_sends",
    "user_attribution",
  ];
  for (const [who, status] of [
    [alice, 403],
    [null, 401],
  ]) {
    const headers = as(who);
    const results = await Promise.all([
      ...Object.entries(calls).map(async ([name, body]) => [
        name,
        await api(`/rest/v1/rpc/${name}`, { method: "POST", headers, body }),
      ]),
      ...tables.map(async (name) => [
        name,
        await api(`/rest/v1/${name}`, { headers }),
      ]),
    ]);
    // 42501 is a refused grant. A renamed function would be PGRST202.
    for (const [name, result] of results)
      assert.deepEqual(
        [result.status, result.body.code],
        [status, "42501"],
        name,
      );
  }
});

test("deleting an account removes the user's rows and detaches their events", async () => {
  const user = await createUser("deleted");
  const connection = await connect(user, "deleted");
  await createSchedule(user, connection.id);
  await testSends.claim(user.id);
  await analytics.insertEvent(
    event("signed_out", { user_id: user.id, user_email: user.email }),
  );
  await createSupabaseAdmin({
    url: SUPABASE_URL,
    secretKey: SECRET_KEY,
  }).deleteUser(user.id);
  users.splice(users.indexOf(user.id), 1);
  for (const table of ["gmail_connections", "schedules", "test_sends"])
    assert.deepEqual(await admin(`${table}?user_id=eq.${user.id}`), [], table);
  const [kept] = await admin(
    `analytics_events?user_email=eq.${encodeURIComponent(user.email)}`,
  );
  assert.equal(kept.user_id, null);
});
