// The schedules table, as the signed-in user and as the service role.

import { randomUUID } from "node:crypto";
import { body } from "../http.mjs";
import { connectionsOf, newSchedule } from "../scenarios.mjs";

const scheduleColumns = [
  "id",
  "user_id",
  "subject",
  "body_text",
  "body_html",
  "to",
  "cc",
  "bcc",
  "rrule",
  "timezone",
  "source",
  "status",
  "next_send_at",
  "gmail_connection_id",
  "created_at",
  "updated_at",
];

export async function handleOwnSchedules({ req, url, reply, identity }) {
  if (!identity || req.headers.apikey !== "fake-publishable-key")
    return reply(401, { error: "unauthorized" });
  if (req.method === "POST") {
    if (
      ["user_id", "id", "status"].some((field) => url.searchParams.has(field))
    )
      return reply(400, {
        error: "schedule insert filters are unsupported",
      });
  } else if (url.searchParams.get("user_id") !== `eq.${identity.user.id}`)
    return reply(403, { error: "caller owner filter required" });
  const columns = (url.searchParams.get("select") ?? "*").split(",");
  if (
    columns.some(
      (column) => column !== "*" && !scheduleColumns.includes(column),
    )
  )
    return reply(400, { error: "unknown schedule column" });
  const filters = ["id", "status"].map((field) => {
    const value = url.searchParams.get(field);
    if (value === null) return [field, null];
    if (value.startsWith("eq.")) return [field, [value.slice(3)]];
    return [field, /^in\.\((.+)\)$/.exec(value)?.[1].split(",") ?? []];
  });
  if (filters.some(([, values]) => values?.length === 0))
    return reply(400, { error: "unsupported schedule filter" });
  const matches = (row) =>
    row.user_id === identity.user.id &&
    filters.every(
      ([field, values]) => values === null || values.includes(row[field]),
    );
  const project = (row) =>
    Object.fromEntries(
      (columns.includes("*") ? scheduleColumns : columns).map((column) => [
        column,
        row[column],
      ]),
    );
  // The composite foreign key: a sender must be one of the caller's own
  // connections. The check constraint: only a paused schedule may have
  // no sender.
  const ownsSender = (connectionId) =>
    connectionId === null ||
    connectionId === undefined ||
    connectionsOf(identity.scenario, identity.user.id).some(
      (row) => row.id === connectionId,
    );
  const senderRequired = (row) =>
    row.status !== "paused" && !row.gmail_connection_id;
  const representation = req.headers.prefer
    ?.split(",")
    .some((value) => value.trim() === "return=representation");
  if (req.method === "POST") {
    const data = JSON.parse(await body(req));
    if (!data || Array.isArray(data) || data.user_id !== identity.user.id)
      return reply(403, { error: "caller owner required" });
    if (
      Object.keys(data).some((field) => !scheduleColumns.includes(field)) ||
      ["subject", "body_text", "rrule", "timezone", "next_send_at"].some(
        (field) => typeof data[field] !== "string",
      )
    )
      return reply(400, { error: "invalid schedule row" });
    if (!ownsSender(data.gmail_connection_id))
      return reply(409, { error: "schedules_gmail_connection_id_fkey" });
    const row = {
      ...newSchedule(identity.user, "paused"),
      ...data,
      id: randomUUID(),
    };
    if (senderRequired(row))
      return reply(400, { error: "schedules_sender_required_check" });
    identity.scenario.schedules.push(row);
    return reply(201, representation ? [project(row)] : undefined);
  }
  let rows = identity.scenario.schedules.filter(matches);
  if (req.method === "GET") {
    const order = url.searchParams.get("order");
    if (order && order !== "created_at.desc,id.asc")
      return reply(400, { error: "unsupported schedule order" });
    if (order)
      rows.sort(
        (a, b) =>
          b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id),
      );
    const limit = url.searchParams.get("limit");
    if (limit !== null) {
      if (!/^[1-9]\d*$/.test(limit))
        return reply(400, { error: "invalid schedule limit" });
      rows = rows.slice(0, Number(limit));
    }
    return reply(200, rows.map(project));
  }
  if (req.method === "PATCH") {
    const data = JSON.parse(await body(req));
    if (!data || Array.isArray(data) || typeof data !== "object")
      return reply(400, { error: "invalid schedule changes" });
    if (
      Object.keys(data).some(
        (field) =>
          !scheduleColumns.includes(field) ||
          ["id", "user_id", "created_at"].includes(field),
      )
    )
      return reply(403, { error: "immutable schedule column" });
    if (!ownsSender(data.gmail_connection_id))
      return reply(409, { error: "schedules_gmail_connection_id_fkey" });
    if (rows.some((row) => senderRequired({ ...row, ...data })))
      return reply(400, { error: "schedules_sender_required_check" });
    for (const row of rows) Object.assign(row, data);
    return reply(
      representation ? 200 : 204,
      representation ? rows.map(project) : undefined,
    );
  }
  if (req.method === "DELETE") {
    identity.scenario.schedules = identity.scenario.schedules.filter(
      (row) => !matches(row),
    );
    return reply(
      representation ? 200 : 204,
      representation ? rows.map(project) : undefined,
    );
  }
  return reply(405, { error: "unsupported schedule method" });
}

export async function pauseSchedules({ req, url, reply, target }) {
  // Disconnecting pauses only the schedules sending from that account.
  const data = JSON.parse(await body(req));
  const connectionFilter = url.searchParams.get("gmail_connection_id");
  if (data.status !== "paused" || !connectionFilter?.startsWith("eq."))
    return reply(400, { error: "unexpected schedule mutation" });
  for (const schedule of target.scenario.schedules)
    if (
      schedule.user_id === target.user.id &&
      `eq.${schedule.gmail_connection_id}` === connectionFilter
    ) {
      schedule.status = data.status;
      if (typeof data.updated_at === "string")
        schedule.updated_at = data.updated_at;
    }
  return reply(204);
}
