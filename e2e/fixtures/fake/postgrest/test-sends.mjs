// The test_sends table and the two RPCs around a test send.

import { randomUUID } from "node:crypto";
import { body } from "../http.mjs";
import { findUser } from "../scenarios.mjs";

export async function claimTestSend({ req, reply }) {
  // Mirrors public.claim_test_send from migration 0009: drop the user's
  // sends that left the window, count the rest and insert one more, with
  // nothing in between.
  if (req.method !== "POST")
    return reply(405, { error: "unsupported claim method" });
  const args = JSON.parse(await body(req));
  const owner = findUser((user) => user.id === args.p_user_id);
  if (
    !owner ||
    !Number.isInteger(args.p_limit) ||
    !Number.isInteger(args.p_window_seconds)
  )
    return reply(400, { error: "invalid claim arguments" });
  const now = Date.now();
  const floor = new Date(now - args.p_window_seconds * 1000).toISOString();
  owner.scenario.testSends = owner.scenario.testSends.filter(
    (row) => row.user_id !== owner.user.id || row.sent_at >= floor,
  );
  const inWindow = owner.scenario.testSends
    .filter((row) => row.user_id === owner.user.id)
    .map((row) => row.sent_at)
    .sort();
  if (inWindow.length >= args.p_limit)
    return reply(200, { allowed: false, oldest_sent_at: inWindow[0] });
  const id = randomUUID();
  owner.scenario.testSends.push({
    id,
    user_id: owner.user.id,
    sent_at: new Date(now).toISOString(),
  });
  return reply(200, { allowed: true, id });
}

export async function markReconnectNeeded({ req, reply }) {
  // Mirrors public.mark_test_send_reconnect_needed from migration 0007:
  // the dead refresh token flips that one connection to needs_reconnect
  // and pauses the schedules sending from it. The user's other accounts
  // and their schedules are untouched. No send_log row, no reconnect email.
  if (req.method !== "POST")
    return reply(405, { error: "unsupported reconnect method" });
  const args = JSON.parse(await body(req));
  const owner = findUser((user) => user.id === args.p_user_id);
  if (!owner || typeof args.p_connection_id !== "string")
    return reply(400, { error: "invalid reconnect arguments" });
  const connection = owner.scenario.connections.get(args.p_connection_id);
  if (
    connection?.user_id === owner.user.id &&
    connection.status === "connected"
  )
    connection.status = "needs_reconnect";
  for (const schedule of owner.scenario.schedules)
    if (
      schedule.user_id === owner.user.id &&
      schedule.gmail_connection_id === args.p_connection_id &&
      (schedule.status === "active" || schedule.status === "sending")
    )
      schedule.status = "paused";
  return reply(204);
}

export async function releaseTestSend({ req, url, reply }) {
  // Service-role only: the app never reads this table as the user. The
  // only direct access is giving a reservation back after a failed send.
  if (req.method !== "DELETE")
    return reply(405, { error: "unsupported test send method" });
  const owner = findUser(
    (user) => `eq.${user.id}` === url.searchParams.get("user_id"),
  );
  const idFilter = url.searchParams.get("id");
  if (!owner || !idFilter?.startsWith("eq."))
    return reply(400, { error: "invalid test send filter" });
  const id = idFilter.slice("eq.".length);
  const rows = owner.scenario.testSends;
  const index = rows.findIndex(
    (row) => row.id === id && row.user_id === owner.user.id,
  );
  if (index !== -1) rows.splice(index, 1);
  return reply(204);
}
