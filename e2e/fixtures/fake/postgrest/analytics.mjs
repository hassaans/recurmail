// Analytics events, sign-up attribution and the two admin summaries.

import { randomUUID } from "node:crypto";
import { body } from "../http.mjs";
import {
  analyticsEvents,
  day,
  minute,
  scenarios,
  userAttribution,
  userExists,
} from "../scenarios.mjs";

const eventColumns = [
  "event",
  "anonymous_id",
  "session_id",
  "user_id",
  "user_email",
  "path",
  "referrer_host",
  "source",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "device",
  "ip_address",
  "user_agent",
  "accept_language",
  "country",
  "region",
  "city",
  "is_bot",
  "properties",
];
const attributionColumns = [
  "user_id",
  "anonymous_id",
  "user_email",
  "signup_ip",
  "signup_user_agent",
  "first_source",
  "first_referrer_host",
  "first_utm_source",
  "first_utm_medium",
  "first_utm_campaign",
  "first_utm_term",
  "first_utm_content",
  "first_landing_path",
  "first_seen_at",
  "signed_up_at",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nullableUuid = (value) =>
  value === null || value === undefined || UUID.test(value);
const nullableText = (value, max) =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && value.length <= max);

// The summaries read whole tables, so these span every live scenario.
const everySchedule = () =>
  [...scenarios.values()].flatMap((scenario) => scenario.schedules);
const everySendLog = () =>
  [...scenarios.values()].flatMap((scenario) => scenario.sendLogs);
const everyConnection = () =>
  [...scenarios.values()].flatMap((scenario) => [
    ...scenario.connections.values(),
  ]);

// The users with an active schedule created at least 30 days ago that sent in
// the last 7 days: the same condition in 0006 and 0013.
function usersWhoKeptSending(now) {
  const recentlySent = new Set(
    everySendLog()
      .filter(
        (row) =>
          row.status === "sent" &&
          Date.parse(row.attempted_at) >= now - 7 * day,
      )
      .map((row) => row.schedule_id),
  );
  return new Set(
    everySchedule()
      .filter(
        (row) =>
          row.status === "active" &&
          Date.parse(row.created_at) <= now - 30 * day &&
          recentlySent.has(row.id),
      )
      .map((row) => row.user_id),
  );
}

// Mirrors public.get_admin_metrics from migration 0006.
function adminMetrics() {
  const now = Date.now();
  const sends = (statuses, since) =>
    everySendLog().filter(
      (row) =>
        statuses.includes(row.status) && Date.parse(row.attempted_at) >= since,
    ).length;
  const failed = sends(["failed"], now - 60 * minute);
  const attempted = sends(["sent", "failed"], now - 60 * minute);
  return {
    signed_up_users: [...scenarios.values()]
      .flatMap((scenario) => [
        scenario.owner,
        scenario.connected,
        scenario.reconnect,
        ...(scenario.admin ? [scenario.admin] : []),
      ])
      .filter((user) => userExists(user.id)).length,
    connected_gmail_accounts: everyConnection().filter(
      (row) => row.status === "connected",
    ).length,
    active_schedules: everySchedule().filter((row) => row.status === "active")
      .length,
    sends_last_24_hours: sends(["sent"], now - day),
    kept_sending_30_days: usersWhoKeptSending(now).size,
    failed_last_hour: failed,
    attempted_last_hour: attempted,
    failure_rate_last_hour:
      attempted === 0 ? 0 : Number((failed / attempted).toFixed(4)),
  };
}

// Mirrors public.get_analytics_summary from migration 0013.
function analyticsSummary(requestedDays) {
  const days = Math.max(1, Math.min(requestedDays ?? 30, 3660));
  const now = Date.now();
  const since = now - days * day;
  // Array sorting is stable, so events stored in the same millisecond keep
  // the order they arrived in.
  const allEvents = analyticsEvents
    .filter((row) => !row.is_bot)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  const events = allEvents.filter(
    (row) => Date.parse(row.occurred_at) >= since,
  );

  // Each funnel step counts only people who reached the step before it,
  // earlier in the window.
  const funnel = {};
  let reached = null;
  for (const step of [
    "page_view",
    "signup_started",
    "signup_completed",
    "gmail_connected",
    "schedule_created",
  ]) {
    const next = new Map();
    for (const row of events) {
      const person = row.anonymous_id ?? row.user_id;
      const at = Date.parse(row.occurred_at);
      if (row.event !== step || !person || next.has(person)) continue;
      if (reached === null || reached.get(person) <= at) next.set(person, at);
    }
    funnel[step] = next.size;
    reached = next;
  }

  // The first page each browser viewed: in the window for landing pages, and
  // ever for the source it is credited to.
  const firstViews = (rows) => {
    const views = new Map();
    for (const row of rows)
      if (
        row.event === "page_view" &&
        row.anonymous_id &&
        !views.has(row.anonymous_id)
      )
        views.set(row.anonymous_id, row);
    return views;
  };
  const views = firstViews(events);
  const signups = [...userAttribution.values()].filter(
    (row) => Date.parse(row.signed_up_at) >= since,
  );
  const signedUpBrowsers = new Set(signups.map((row) => row.anonymous_id));

  const group = (rows, keyOf) => {
    const groups = new Map();
    for (const row of rows) {
      const key = keyOf(row);
      if (key === null || key === undefined) continue;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups];
  };
  // "order by <counts> desc, <label>", then the row limit.
  const top = (rows, label, counts, limit) =>
    rows
      .sort((a, b) => {
        for (const count of counts)
          if (a[count] !== b[count]) return b[count] - a[count];
        return a[label] < b[label] ? -1 : 1;
      })
      .slice(0, limit);

  const connected = new Set(
    everyConnection()
      .filter((row) => row.status === "connected")
      .map((row) => row.user_id),
  );
  const active = new Set(
    everySchedule()
      .filter((row) => row.status === "active")
      .map((row) => row.user_id),
  );
  const keptSending = usersWhoKeptSending(now);
  const firstTouches = [...firstViews(allEvents)].filter(([browser]) =>
    views.has(browser),
  );
  return {
    days,
    visitors: views.size,
    signups: signups.length,
    funnel,
    sources: top(
      group(firstTouches, ([, row]) => row.source ?? "direct").map(
        ([source, touches]) => ({
          source,
          visitors: touches.length,
          signups: touches.filter(([browser]) => signedUpBrowsers.has(browser))
            .length,
        }),
      ),
      "source",
      ["visitors", "signups"],
      25,
    ),
    source_retention: top(
      group(signups, (row) => row.first_source).map(([source, rows]) => {
        const among = (users) =>
          rows.filter((row) => users.has(row.user_id)).length;
        return {
          source,
          signups: rows.length,
          gmail_connected: among(connected),
          active_schedules: among(active),
          kept_sending_30_days: among(keptSending),
        };
      }),
      "source",
      ["signups"],
      25,
    ),
    landing_paths: top(
      group(views.values(), (row) => row.path).map(([path, rows]) => ({
        path,
        visitors: rows.length,
      })),
      "path",
      ["visitors"],
      10,
    ),
    referrers: top(
      group(
        events.filter((row) => row.event === "page_view" && row.anonymous_id),
        (row) => row.referrer_host,
      ).map(([host, rows]) => ({
        host,
        visitors: new Set(rows.map((row) => row.anonymous_id)).size,
      })),
      "host",
      ["visitors"],
      10,
    ),
    events: top(
      group(events, (row) => row.event).map(([event, rows]) => ({
        event,
        count: rows.length,
      })),
      "event",
      ["count"],
      50,
    ),
  };
}

// Mirrors the column checks from migration 0012. The user, when named,
// must exist; the summary never reads bot rows. Returns whether the row
// was stored; when it was not, the error has been answered.
const storeAnalyticsEvent = (row, reply) => {
  if (
    !row ||
    Array.isArray(row) ||
    Object.keys(row).some((field) => !eventColumns.includes(field)) ||
    typeof row.event !== "string" ||
    !/^[a-z][a-z0-9_]{1,47}$/.test(row.event) ||
    !nullableUuid(row.anonymous_id) ||
    !nullableUuid(row.session_id) ||
    !nullableUuid(row.user_id) ||
    !nullableText(row.user_email, 320) ||
    !nullableText(row.path, 512) ||
    !nullableText(row.referrer_host, 255) ||
    !nullableText(row.source, 64) ||
    !nullableText(row.user_agent, 1024) ||
    !nullableText(row.accept_language, 255) ||
    !nullableText(row.region, 255) ||
    !nullableText(row.city, 255) ||
    (row.device != null &&
      !["mobile", "tablet", "desktop"].includes(row.device)) ||
    (row.country != null && !/^[A-Z]{2}$/.test(row.country)) ||
    (row.is_bot !== undefined && typeof row.is_bot !== "boolean") ||
    (row.properties !== undefined &&
      (!row.properties ||
        typeof row.properties !== "object" ||
        Array.isArray(row.properties)))
  ) {
    reply(400, { error: "invalid analytics event" });
    return false;
  }
  if (row.user_id && !userExists(row.user_id)) {
    reply(409, { error: "analytics_events_user_id_fkey" });
    return false;
  }
  analyticsEvents.push({
    id: randomUUID(),
    occurred_at: new Date().toISOString(),
    is_bot: false,
    properties: {},
    ...row,
  });
  return true;
};

export async function insertAnalyticsEvent({ req, url, reply }) {
  if (req.method !== "POST" || url.search !== "")
    return reply(405, { error: "unsupported analytics method" });
  if (storeAnalyticsEvent(JSON.parse(await body(req)), reply))
    reply(201, undefined);
  return;
}

export async function recordClientEvent({ req, reply }) {
  // The per-address budget itself is covered by the pgTAP tests; here
  // the arguments must be well formed and the event is always stored,
  // so the browser tests sharing 127.0.0.1 do not spend one budget.
  if (req.method !== "POST")
    return reply(405, { error: "unsupported record method" });
  const args = JSON.parse(await body(req));
  if (
    !args ||
    Object.keys(args).sort().join(",") !==
      "p_event,p_max_browsers,p_max_events,p_window_seconds" ||
    ![args.p_window_seconds, args.p_max_events, args.p_max_browsers].every(
      (value) => Number.isInteger(value) && value > 0,
    )
  )
    return reply(400, { error: "invalid record_client_event arguments" });
  if (storeAnalyticsEvent(args.p_event, reply)) reply(200, true);
  return;
}

export async function handleUserAttribution({ req, url, reply }) {
  if (req.method === "GET") {
    const filter = url.searchParams.get("user_id");
    if (
      !filter?.startsWith("eq.") ||
      url.searchParams.get("select") !== "user_id"
    )
      return reply(400, { error: "unsupported attribution query" });
    const row = userAttribution.get(filter.slice("eq.".length));
    return reply(200, row ? [{ user_id: row.user_id }] : []);
  }
  if (req.method !== "POST" || url.search !== "")
    return reply(405, { error: "unsupported attribution method" });
  const row = JSON.parse(await body(req));
  if (
    !row ||
    Array.isArray(row) ||
    Object.keys(row).some((field) => !attributionColumns.includes(field)) ||
    !UUID.test(row.user_id ?? "") ||
    !nullableUuid(row.anonymous_id) ||
    typeof row.first_source !== "string" ||
    row.first_source.length > 64 ||
    typeof row.signed_up_at !== "string"
  )
    return reply(400, { error: "invalid attribution row" });
  if (!userExists(row.user_id))
    return reply(409, { error: "user_attribution_user_id_fkey" });
  if (userAttribution.has(row.user_id))
    return reply(409, { error: "user_attribution_pkey" });
  userAttribution.set(row.user_id, row);
  return reply(201, undefined);
}

export async function getAdminMetrics({ req, reply }) {
  if (req.method !== "POST")
    return reply(405, { error: "unsupported metrics method" });
  return reply(200, adminMetrics());
}

export async function getAnalyticsSummary({ req, reply }) {
  if (req.method !== "POST")
    return reply(405, { error: "unsupported summary method" });
  return reply(200, analyticsSummary(JSON.parse(await body(req)).p_days));
}
