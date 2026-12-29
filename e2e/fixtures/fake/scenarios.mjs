// The fake's whole state, the rows tests seed it with, and lookups over both.
// One process serves one run, so these maps are shared by every service.

import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";

export const scenarios = new Map();
export const codes = new Map();
export const idTokens = new Map();
// Analytics rows are global: most come from anonymous browsers that belong
// to no scenario. Tests pick theirs out by browser id or user id.
export const analyticsEvents = [];
export const userAttribution = new Map();

export const minute = 60000;
export const day = 24 * 60 * minute;

export function newUser(domain = "gmail.com") {
  const id = randomUUID();
  return {
    id,
    email: `${id}@${domain}`,
    accessToken: `fake-secret-session-access-${id}`,
    refreshToken: `fake-secret-session-refresh-${id}`,
  };
}

export function newSchedule(user, status = "active", connectionId = null) {
  const now = new Date().toISOString();
  const next = new Date(Date.now() + 3600000);
  next.setUTCMilliseconds(0);
  const start = next.toISOString().replace(/[-:]/g, "").replace(".000", "");
  return {
    id: randomUUID(),
    user_id: user.id,
    subject: "Fixture reminder",
    body_text: "A recurring fixture reminder.",
    body_html: null,
    to: ["recipient@example.test"],
    cc: [],
    bcc: [],
    rrule: `DTSTART:${start}\nRRULE:FREQ=DAILY`,
    timezone: "UTC",
    source: "web",
    status,
    next_send_at: next.toISOString(),
    gmail_connection_id: connectionId,
    created_at: now,
    updated_at: now,
  };
}

const isWorkspaceAddress = (email) => !/@(gmail|googlemail)\.com$/i.test(email);

// Rows seeded without a Google account id stand for connections written
// before the id was stored; the app fills the id in when they reconnect.
export function newConnection(
  user,
  email,
  status,
  encryptedRefreshToken,
  googleSub = null,
) {
  return {
    id: randomUUID(),
    user_id: user.id,
    google_email: email,
    google_sub: googleSub,
    is_workspace: isWorkspaceAddress(email),
    status,
    connected_at: "2026-10-14T09:00:00.000Z",
    encrypted_refresh_token: encryptedRefreshToken,
  };
}

// The fake Google account id for an address. A test that renames an account
// passes the old id with the new address instead.
export const googleSubFor = (email) =>
  createHash("sha256").update(email.toLowerCase()).digest("hex");

export function encryptedToken(token, userId) {
  const key = Buffer.alloc(32, 7);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

// Google issues one refresh token per granting account. The owner's own
// address gets a stable token so tests can name it before the grant happens.
// One refresh token per Google account. The default id derives from the
// address, so a plain grant for an address always gets that address's token.
export function gmailRefreshTokenFor(
  scenario,
  email,
  sub = googleSubFor(email),
) {
  const key = sub;
  let token = scenario.gmailRefreshTokens.get(key);
  if (!token) {
    token = `fake-secret-gmail-refresh-${randomUUID()}`;
    scenario.gmailRefreshTokens.set(key, token);
  }
  return token;
}

export function newScenario() {
  const owner = newUser();
  const connected = newUser();
  const reconnect = newUser("workspace.test");
  const connectedAccount = newConnection(
    connected,
    connected.email,
    "connected",
    "fixture-ciphertext",
  );
  const reconnectAccount = newConnection(
    reconnect,
    reconnect.email,
    "needs_reconnect",
    "fixture-ciphertext",
  );
  const scenario = {
    id: randomUUID(),
    owner,
    connected,
    reconnect,
    foreignUserId: connected.id,
    gmailAccessToken: `fake-secret-gmail-access-${owner.id}`,
    gmailRefreshToken: `fake-secret-gmail-refresh-${owner.id}`,
    // A second address the owner can grant from the account chooser.
    workEmail: `${owner.id}@company.test`,
    connectionIds: {
      connected: connectedAccount.id,
      reconnect: reconnectAccount.id,
    },
    connections: new Map([
      [connectedAccount.id, connectedAccount],
      [reconnectAccount.id, reconnectAccount],
    ]),
    // The owner connected an account once and removed it again, so their
    // schedules are paused with no sender, as the database leaves them. The
    // reconnect user's schedule is paused too: a failed send marks the
    // account and pauses its schedules in the same step.
    schedules: [
      newSchedule(owner, "paused"),
      newSchedule(owner, "paused"),
      newSchedule(connected, "active", connectedAccount.id),
      newSchedule(reconnect, "paused", reconnectAccount.id),
    ],
    sendLogs: [],
    revokedTokens: [],
    exchanges: [],
    deletedUserIds: new Set(),
    revokeFails: false,
    // Fake Gmail: messages accepted by users/me/messages/send, parsed headers only.
    gmailMessages: [],
    testSends: [],
    expiredGrant: false,
    gmailFails: false,
    gmailRefreshTokens: new Map(),
    nextGrant: null,
    // The site owner; only the admin fixture creates one.
    admin: null,
  };
  scenario.gmailRefreshTokens.set(
    googleSubFor(owner.email),
    scenario.gmailRefreshToken,
  );
  scenarios.set(scenario.id, scenario);
  return scenario;
}

export function findUser(predicate) {
  for (const scenario of scenarios.values()) {
    for (const user of [
      scenario.owner,
      scenario.connected,
      scenario.reconnect,
      ...(scenario.admin ? [scenario.admin] : []),
    ]) {
      if (predicate(user)) return { user, scenario };
    }
  }
  return null;
}

export function connectionsOf(scenario, userId) {
  return [...scenario.connections.values()].filter(
    (row) => row.user_id === userId,
  );
}

// What a foreign key to auth.users accepts: a user who was not deleted.
export const userExists = (id) =>
  Boolean(
    findUser((user) => user.id === id) &&
      ![...scenarios.values()].some((scenario) =>
        scenario.deletedUserIds.has(id),
      ),
  );
