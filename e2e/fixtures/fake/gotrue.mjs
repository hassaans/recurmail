// Supabase Auth: session tokens, the current user and admin deletion.

import { createHash, randomUUID } from "node:crypto";
import { body } from "./http.mjs";
import {
  analyticsEvents,
  connectionsOf,
  findUser,
  idTokens,
  userAttribution,
} from "./scenarios.mjs";

// Mirrors deleting a row from auth.users. Everything the user owns cascades,
// including test sends (0008) and attribution (0012). Analytics events stay:
// only their user_id is cleared, and the user_email snapshot is kept (0012).
function deleteUser(scenario, userId) {
  scenario.deletedUserIds.add(userId);
  for (const row of connectionsOf(scenario, userId))
    scenario.connections.delete(row.id);
  for (const table of ["schedules", "sendLogs", "testSends"])
    scenario[table] = scenario[table].filter((row) => row.user_id !== userId);
  userAttribution.delete(userId);
  for (const event of analyticsEvents)
    if (event.user_id === userId) event.user_id = null;
}

export async function issueSession({ req, url, reply }) {
  if (req.headers.apikey !== "fake-publishable-key")
    return reply(401, { error: "invalid API key" });
  const data = JSON.parse(await body(req));
  let user;
  if (url.searchParams.get("grant_type") === "id_token") {
    const grant = idTokens.get(data.id_token);
    idTokens.delete(data.id_token);
    if (
      data.provider !== "google" ||
      !grant ||
      createHash("sha256").update(data.nonce).digest("hex") !== grant.nonceHash
    )
      return reply(400, { error: "invalid_id_token" });
    user = grant.user;
  } else {
    user = findUser(
      (candidate) => candidate.refreshToken === data.refresh_token,
    )?.user;
    // Rotation, as supabase/config.toml enables it: each refresh issues a
    // new token and the one just used stops working. Supabase forgives a
    // reuse within 10 seconds; the fake does not, so an app that keeps
    // the old token fails at its next refresh.
    if (user) user.refreshToken = `fake-secret-session-refresh-${randomUUID()}`;
  }
  if (!user) return reply(400, { error: "invalid_grant" });
  return reply(200, {
    access_token: user.accessToken,
    refresh_token: user.refreshToken,
    expires_in: 3600,
    provider_token: "fake-google-access-must-be-discarded",
    provider_refresh_token: "fake-google-refresh-must-be-discarded",
  });
}

export async function readUser({ req, reply, identity }) {
  return identity &&
    !identity.scenario.deletedUserIds.has(identity.user.id) &&
    req.headers.apikey === "fake-publishable-key"
    ? reply(200, { id: identity.user.id, email: identity.user.email })
    : reply(401, { error: "unauthorized" });
}

export async function deleteAuthUser({ url, reply, service }) {
  if (!service) return reply(401, { error: "service role required" });
  const userId = url.pathname.slice("/auth/v1/admin/users/".length);
  const target = findUser((candidate) => candidate.id === userId);
  if (!target) return reply(404, { error: "unknown user" });
  deleteUser(target.scenario, userId);
  return reply(200, { id: userId });
}
