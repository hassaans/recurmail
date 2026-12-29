// The /__test/* endpoints specs use to create, shape and inspect scenarios.

import { randomUUID } from "node:crypto";
import { body } from "./http.mjs";
import {
  analyticsEvents,
  codes,
  day,
  encryptedToken,
  gmailRefreshTokenFor,
  googleSubFor,
  idTokens,
  minute,
  newConnection,
  newScenario,
  newSchedule,
  newUser,
  scenarios,
  userAttribution,
} from "./scenarios.mjs";

// The one address playwright.config.ts lists in ADMIN_EMAILS.
const adminEmail = "admin@example.test";

/** Give the already-connected personal account a real, decryptable refresh token. */
function connectForTestSend(scenario) {
  const connection = scenario.connections.get(scenario.connectionIds.connected);
  connection.encrypted_refresh_token = encryptedToken(
    scenario.gmailRefreshToken,
    scenario.connected.id,
  );
  return { user_id: scenario.connected.id, connection_id: connection.id };
}

export async function readAnalytics({ url, reply }) {
  // Every stored row for one browser or one user.
  const anonymousId = url.searchParams.get("anonymous_id");
  const userId = url.searchParams.get("user_id");
  return reply(200, {
    events: analyticsEvents.filter(
      (row) =>
        (anonymousId && row.anonymous_id === anonymousId) ||
        (userId && row.user_id === userId),
    ),
    attribution: [...userAttribution.values()].filter(
      (row) =>
        (anonymousId && row.anonymous_id === anonymousId) ||
        (userId && row.user_id === userId),
    ),
  });
}

export async function createScenario({ reply }) {
  const {
    connections,
    schedules,
    revokedTokens,
    exchanges,
    deletedUserIds,
    revokeFails,
    gmailMessages,
    testSends,
    expiredGrant,
    gmailFails,
    gmailRefreshTokens,
    nextGrant,
    admin,
    ...scenario
  } = newScenario();
  return reply(201, scenario);
}

export async function handleScenario({ req, url, reply }) {
  const [id, setup] = url.pathname
    .slice("/__test/scenarios/".length)
    .split("/");
  const scenario = scenarios.get(id);
  if (!scenario) return reply(404, { error: "unknown test scenario" });
  if (setup === "account-deletion" && req.method === "POST") {
    // The owner's own address, connected with a real encrypted token so
    // a disconnect or account deletion can revoke it.
    const row = newConnection(
      scenario.owner,
      scenario.owner.email,
      "connected",
      encryptedToken(scenario.gmailRefreshToken, scenario.owner.id),
    );
    scenario.connections.set(row.id, row);
    return reply(200, {
      user_id: scenario.owner.id,
      connection_id: row.id,
    });
  }
  if (setup === "second-account" && req.method === "POST") {
    // A second, work address on the owner's account with its own token.
    const token = gmailRefreshTokenFor(scenario, scenario.workEmail);
    const row = newConnection(
      scenario.owner,
      scenario.workEmail,
      "connected",
      encryptedToken(token, scenario.owner.id),
      googleSubFor(scenario.workEmail),
    );
    row.connected_at = "2026-10-14T10:00:00.000Z";
    scenario.connections.set(row.id, row);
    return reply(200, {
      user_id: scenario.owner.id,
      connection_id: row.id,
      google_sub: row.google_sub,
      refresh_token: token,
    });
  }
  if (setup === "grant" && req.method === "POST") {
    // Which account the fake Google chooser picks on the next consent.
    // An optional `sub` stands in for an account whose address changed
    // (the old id with a new address) or for a different account that
    // now owns an address (a new id with a known address).
    const input = JSON.parse(await body(req));
    if (
      typeof input.email !== "string" ||
      !input.email.includes("@") ||
      (input.sub !== undefined && typeof input.sub !== "string")
    )
      return reply(400, { error: "invalid grant fixture" });
    scenario.nextGrant = {
      email: input.email,
      sub: input.sub ?? googleSubFor(input.email),
    };
    return reply(200, {
      email: input.email,
      sub: scenario.nextGrant.sub,
      refresh_token: gmailRefreshTokenFor(
        scenario,
        input.email,
        scenario.nextGrant.sub,
      ),
    });
  }
  if (setup === "revoke-failure" && req.method === "POST") {
    scenario.revokeFails = true;
    return reply(200, { revoke_fails: true });
  }
  if (setup === "test-send" && req.method === "POST") {
    // Optional `used`: test emails already sent by this user in the last hour.
    const input = JSON.parse((await body(req)) || "{}");
    const used = Number.isInteger(input.used) ? input.used : 0;
    for (let index = 0; index < used; index += 1)
      scenario.testSends.push({
        id: randomUUID(),
        user_id: scenario.connected.id,
        sent_at: new Date(Date.now() - (index + 1) * 60000).toISOString(),
      });
    return reply(200, { ...connectForTestSend(scenario), used });
  }
  if (setup === "expired-grant" && req.method === "POST") {
    scenario.expiredGrant = true;
    return reply(200, { ...connectForTestSend(scenario), expired: true });
  }
  if (setup === "gmail-failure" && req.method === "POST") {
    scenario.gmailFails = true;
    return reply(200, {
      ...connectForTestSend(scenario),
      gmail_fails: true,
    });
  }
  if (setup === "admin" && req.method === "POST") {
    // The site owner, plus sender history for the connected user: their
    // schedule is 45 days old, sent twice today and failed once. One of
    // the sends and the failure are inside the last hour.
    scenario.admin = { ...newUser(), email: adminEmail };
    const now = Date.now();
    const schedule = scenario.schedules.find(
      (row) => row.user_id === scenario.connected.id,
    );
    schedule.created_at = new Date(now - 45 * day).toISOString();
    for (const [status, minutesAgo] of [
      ["sent", 180],
      ["failed", 20],
      ["sent", 10],
    ]) {
      const at = new Date(now - minutesAgo * minute).toISOString();
      scenario.sendLogs.push({
        id: randomUUID(),
        schedule_id: schedule.id,
        user_id: scenario.connected.id,
        scheduled_for: at,
        attempted_at: at,
        status,
        error_code: status === "failed" ? "gmail_unavailable" : null,
      });
    }
    return reply(200, scenario.admin);
  }
  if (setup === "schedule-api" && req.method === "POST") {
    // Isolate forecasts for the already-connected personal Gmail account.
    // Keep foreign owner rows so browser tests still exercise owner filtering.
    scenario.schedules = scenario.schedules.filter(
      (schedule) => schedule.user_id !== scenario.connected.id,
    );
    return reply(200, { user_id: scenario.connected.id });
  }
  if (setup === "finished-schedules" && req.method === "POST") {
    // Two schedules the cron paused because their rules ran out: one
    // after a fixed number of sends, one on an end date. Both keep the
    // stale next_send_at the cron leaves behind.
    const user = scenario.connected;
    const connectionId = scenario.connectionIds.connected;
    const started = new Date(Date.now() - 3 * day);
    started.setUTCHours(9, 0, 0, 0);
    const stamp = (date) =>
      date.toISOString().replace(/[-:]/g, "").replace(".000", "");
    const lastSend = new Date(started.getTime() + 2 * day);
    const counted = {
      ...newSchedule(user, "paused", connectionId),
      subject: "Quarterly reminder",
      rrule: `DTSTART:${stamp(started)}\nRRULE:FREQ=DAILY;COUNT=3`,
      next_send_at: lastSend.toISOString(),
    };
    const endDay = new Date(Date.now() - day).toISOString().slice(0, 10);
    const dated = {
      ...newSchedule(user, "paused", connectionId),
      subject: "Launch countdown",
      rrule: `DTSTART:${stamp(started)}\nRRULE:FREQ=DAILY;UNTIL=${endDay.replace(/-/g, "")}T235959Z`,
      next_send_at: lastSend.toISOString(),
    };
    scenario.schedules.push(counted, dated);
    for (let index = 0; index < 3; index += 1) {
      const at = new Date(started.getTime() + index * day).toISOString();
      scenario.sendLogs.push({
        id: randomUUID(),
        schedule_id: counted.id,
        user_id: user.id,
        scheduled_for: at,
        attempted_at: at,
        status: "sent",
        error_code: null,
      });
    }
    return reply(200, {
      counted: counted.id,
      dated: dated.id,
      ended_on: endDay,
    });
  }
  if (setup === "send-log" && req.method === "POST") {
    const input = JSON.parse(await body(req));
    const schedule = scenario.schedules.find(
      (row) =>
        row.id === input.schedule_id && row.user_id === scenario.connected.id,
    );
    if (!schedule || !Array.isArray(input.rows))
      return reply(400, { error: "invalid history fixture" });
    scenario.sendLogs = input.rows.map((row) => ({
      id: randomUUID(),
      schedule_id: schedule.id,
      user_id: scenario.connected.id,
      scheduled_for: row.scheduled_for,
      attempted_at: row.attempted_at,
      status: row.status,
      error_code: row.error_code,
    }));
    return reply(200, { rows: scenario.sendLogs.length });
  }
  if (setup) return reply(404, { error: "unknown test setup" });
  if (req.method === "DELETE") {
    scenarios.delete(id);
    for (const [code, grant] of codes)
      if (grant.scenario.id === id) codes.delete(code);
    for (const [token, grant] of idTokens)
      if (grant.user.id === scenario.owner.id) idTokens.delete(token);
    return reply(200, { deleted: true });
  }
  return reply(200, {
    connections: [...scenario.connections.values()],
    schedules: scenario.schedules,
    sendLogs: scenario.sendLogs,
    revokedTokens: scenario.revokedTokens,
    exchanges: scenario.exchanges,
    deletedUserIds: [...scenario.deletedUserIds],
    gmailMessages: scenario.gmailMessages,
    testSends: scenario.testSends,
  });
}
