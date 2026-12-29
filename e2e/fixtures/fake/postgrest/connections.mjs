// The gmail_connections table, as the signed-in user and as the service role.

import { randomUUID } from "node:crypto";
import { body } from "../http.mjs";
import { connectionsOf, findUser, scenarios } from "../scenarios.mjs";

const publicColumns =
  "id,user_id,google_email,is_workspace,status,connected_at";
const connectionColumns = [
  "id",
  "user_id",
  "google_email",
  "google_sub",
  "is_workspace",
  "status",
  "connected_at",
  "encrypted_refresh_token",
];
// Disconnecting deletes the row, so there is no status for it.
const connectionStatuses = ["connected", "needs_reconnect"];
const maxConnections = 10;

// Mirrors the column check from migration 0007: null, or 1 to 255 characters.
const validGoogleSub = (value) =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && value.length >= 1 && value.length <= 255);

// Mirrors the two unique indexes from migration 0007: one row per address
// (ignoring case) and one per Google account id, among a user's rows.
function uniqueConflict(existing, row) {
  if (
    existing.some(
      (candidate) =>
        candidate.google_email.toLowerCase() === row.google_email.toLowerCase(),
    )
  )
    return "gmail_connections_user_id_lower_email_key";
  if (
    typeof row.google_sub === "string" &&
    existing.some((candidate) => candidate.google_sub === row.google_sub)
  )
    return "gmail_connections_user_id_google_sub_key";
  return null;
}

// Mirrors the foreign key's "on delete set null" and the trigger that pauses
// a schedule whose sender goes away.
function removeConnection(scenario, id) {
  scenario.connections.delete(id);
  for (const schedule of scenario.schedules)
    if (schedule.gmail_connection_id === id) {
      schedule.gmail_connection_id = null;
      if (schedule.status !== "paused") schedule.status = "paused";
    }
}

export async function listOwnConnections({ req, url, reply, identity }) {
  if (!identity || req.headers.apikey !== "fake-publishable-key")
    return reply(401, { error: "unauthorized" });
  if (
    url.searchParams.get("user_id") !== `eq.${identity.user.id}` ||
    url.searchParams.get("select") !== publicColumns ||
    url.searchParams.get("order") !== "connected_at.asc,id.asc"
  )
    return reply(403, { error: "column grants" });
  return reply(
    200,
    connectionsOf(identity.scenario, identity.user.id)
      .sort(
        (a, b) =>
          a.connected_at.localeCompare(b.connected_at) ||
          a.id.localeCompare(b.id),
      )
      .map((row) =>
        Object.fromEntries(
          publicColumns.split(",").map((column) => [column, row[column]]),
        ),
      ),
  );
}

export async function insertConnection({ req, url, reply }) {
  // A plain insert; the database assigns the id, keeps one row per
  // address and one per Google account id per user, and caps the number
  // of accounts.
  if (url.search !== "")
    return reply(400, { error: "insert filters are unsupported" });
  const row = JSON.parse(await body(req));
  const target = findUser((user) => user.id === row.user_id);
  if (
    !target ||
    Object.keys(row).some(
      (field) => field === "id" || !connectionColumns.includes(field),
    ) ||
    typeof row.google_email !== "string" ||
    !validGoogleSub(row.google_sub) ||
    typeof row.is_workspace !== "boolean" ||
    !connectionStatuses.includes(row.status) ||
    typeof row.connected_at !== "string" ||
    typeof row.encrypted_refresh_token !== "string"
  )
    return reply(400, { error: "invalid connection row" });
  const mine = connectionsOf(target.scenario, target.user.id);
  const conflict = uniqueConflict(mine, row);
  if (conflict) return reply(409, { error: conflict });
  if (mine.length >= maxConnections)
    return reply(400, { error: "gmail_connections_cap" });
  const saved = { id: randomUUID(), google_sub: null, ...row };
  target.scenario.connections.set(saved.id, saved);
  return reply(201, undefined);
}

export async function findAccountHolder({ url, reply }) {
  // The one read across users: does a connection hold this Google
  // account, by id, or by address when the row has no id?
  const filter = url.searchParams.get("or");
  const value = (name) =>
    filter.match(new RegExp(`${name}\\."([^"\\\\]*)"`))?.[1];
  const sub = value("google_sub\\.eq");
  const address = value("google_email\\.ilike")?.toLowerCase();
  const except = url.searchParams.get("user_id");
  if (
    address === undefined ||
    (except !== null && !except.startsWith("neq.")) ||
    url.searchParams.get("select") !== "id" ||
    url.searchParams.get("limit") !== "1"
  )
    return reply(400, { error: "unsupported account lookup" });
  const held = [...scenarios.values()]
    .flatMap((scenario) => [...scenario.connections.values()])
    .find(
      (row) =>
        `neq.${row.user_id}` !== except &&
        (sub === undefined || row.google_sub === null
          ? row.google_email.toLowerCase() === address
          : row.google_sub === sub),
    );
  return reply(200, held ? [{ id: held.id }] : []);
}

export async function handleConnections({
  req,
  url,
  reply,
  notImplemented,
  target,
}) {
  const idFilter = url.searchParams.get("id");
  const statusFilter = url.searchParams.get("status");
  if (
    (idFilter !== null && !idFilter.startsWith("eq.")) ||
    (statusFilter !== null && !statusFilter.startsWith("eq."))
  )
    return reply(400, { error: "unsupported connection filter" });
  let rows = connectionsOf(target.scenario, target.user.id).filter(
    (row) =>
      (idFilter === null || `eq.${row.id}` === idFilter) &&
      (statusFilter === null || `eq.${row.status}` === statusFilter),
  );
  if (req.method === "GET") {
    // The default test sender is the oldest connected account.
    const order = url.searchParams.get("order");
    if (order !== null && order !== "connected_at.asc,id.asc")
      return reply(400, { error: "unsupported connection order" });
    if (order !== null)
      rows = [...rows].sort(
        (a, b) =>
          a.connected_at.localeCompare(b.connected_at) ||
          a.id.localeCompare(b.id),
      );
    const limit = url.searchParams.get("limit");
    if (limit !== null && !/^[1-9]\d*$/.test(limit))
      return reply(400, { error: "unsupported connection limit" });
    if (limit !== null) rows = rows.slice(0, Number(limit));
    const select = url.searchParams.get("select");
    const projections = {
      encrypted_refresh_token: idFilter === null,
      "id,google_email,google_sub": idFilter === null,
      "google_email,encrypted_refresh_token": idFilter !== null,
      "id,google_email,is_workspace,status,encrypted_refresh_token": true,
    };
    if (!projections[select])
      return reply(400, { error: "unsupported connection projection" });
    return reply(
      200,
      rows.map((row) =>
        Object.fromEntries(
          select.split(",").map((column) => [column, row[column]]),
        ),
      ),
    );
  }
  if (idFilter === null)
    return reply(400, { error: "connection id filter required" });
  if (req.method === "PATCH") {
    const data = JSON.parse(await body(req));
    if (
      !data ||
      Array.isArray(data) ||
      Object.keys(data).some(
        (field) =>
          ["id", "user_id"].includes(field) ||
          !connectionColumns.includes(field),
      ) ||
      (data.status !== undefined &&
        !connectionStatuses.includes(data.status)) ||
      (data.google_sub !== undefined && !validGoogleSub(data.google_sub))
    )
      return reply(400, { error: "invalid connection changes" });
    // The unique indexes hold on update too: the new address or account
    // id must not already be on another of the user's rows.
    const others = connectionsOf(target.scenario, target.user.id).filter(
      (candidate) => !rows.includes(candidate),
    );
    for (const row of rows) {
      const conflict = uniqueConflict(others, { ...row, ...data });
      if (conflict) return reply(409, { error: conflict });
    }
    for (const row of rows) Object.assign(row, data);
    return reply(204);
  }
  if (req.method === "DELETE") {
    for (const row of rows) removeConnection(target.scenario, row.id);
    return reply(204);
  }
  return notImplemented();
}
