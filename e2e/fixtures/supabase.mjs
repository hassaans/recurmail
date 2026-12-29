import { createServer } from "node:http";
import { sendMessage } from "./fake/gmail.mjs";
import {
  authorizeGmail,
  authorizeSignIn,
  exchangeToken,
  revokeToken,
} from "./fake/google.mjs";
import { deleteAuthUser, issueSession, readUser } from "./fake/gotrue.mjs";
import { bearerToken, createExchange, fakePort } from "./fake/http.mjs";
import {
  getAdminMetrics,
  getAnalyticsSummary,
  handleUserAttribution,
  insertAnalyticsEvent,
  recordClientEvent,
} from "./fake/postgrest/analytics.mjs";
import {
  findAccountHolder,
  handleConnections,
  insertConnection,
  listOwnConnections,
} from "./fake/postgrest/connections.mjs";
import {
  handleOwnSchedules,
  pauseSchedules,
} from "./fake/postgrest/schedules.mjs";
import { listSendLog } from "./fake/postgrest/send-log.mjs";
import {
  claimTestSend,
  markReconnectNeeded,
  releaseTestSend,
} from "./fake/postgrest/test-sends.mjs";
import { findUser } from "./fake/scenarios.mjs";
import {
  createScenario,
  handleScenario,
  readAnalytics,
} from "./fake/test-controls.mjs";

// Local fake OAuth/Supabase/Gmail boundary, never loaded by the application.
// This file only routes; each service's behavior lives in ./fake.

// Every path the REST section below handles. Anything else gets a 501 that
// names it, so a new route or RPC is reported as missing from this file and
// not as a problem with the app's API key or filters.
const restPaths = new Set([
  "/rest/v1/schedules",
  "/rest/v1/gmail_connections",
  "/rest/v1/send_log",
  "/rest/v1/test_sends",
  "/rest/v1/analytics_events",
  "/rest/v1/user_attribution",
  "/rest/v1/rpc/claim_test_send",
  "/rest/v1/rpc/mark_test_send_reconnect_needed",
  "/rest/v1/rpc/record_client_event",
  "/rest/v1/rpc/get_admin_metrics",
  "/rest/v1/rpc/get_analytics_summary",
]);

// The first match answers, so order matters: the signed-in routes come before
// the service-role gate, and the lookup across users before the owner filter.
async function route(exchange) {
  const { req, url, reply, notImplemented } = exchange;
  if (url.pathname === "/health") return reply(200, { ready: true });
  if (url.pathname === "/__test/analytics" && req.method === "GET")
    return readAnalytics(exchange);
  if (url.pathname === "/__test/scenarios" && req.method === "POST")
    return createScenario(exchange);
  if (url.pathname.startsWith("/__test/scenarios/"))
    return handleScenario(exchange);
  if (
    url.pathname === "/o/oauth2/v2/auth" &&
    url.searchParams.get("scope") === "openid email"
  )
    return authorizeSignIn(exchange);
  if (url.pathname === "/auth/v1/token" && req.method === "POST")
    return issueSession(exchange);
  if (url.pathname === "/o/oauth2/v2/auth") return authorizeGmail(exchange);
  if (url.pathname === "/token" && req.method === "POST")
    return exchangeToken(exchange);
  if (url.pathname === "/revoke" && req.method === "POST")
    return revokeToken(exchange);
  if (
    url.pathname === "/gmail/v1/users/me/messages/send" &&
    req.method === "POST"
  )
    return sendMessage(exchange);

  const bearer = bearerToken(req);
  const identity = findUser((user) => user.accessToken === bearer);
  if (url.pathname === "/auth/v1/user")
    return readUser({ ...exchange, identity });
  const service =
    req.headers.apikey === "fake-secret-key" && !req.headers.authorization;
  if (
    url.pathname.startsWith("/auth/v1/admin/users/") &&
    req.method === "DELETE"
  )
    return deleteAuthUser({ ...exchange, service });
  if (url.pathname === "/rest/v1/schedules" && !service)
    return handleOwnSchedules({ ...exchange, identity });
  if (
    url.pathname === "/rest/v1/gmail_connections" &&
    req.method === "GET" &&
    !service
  )
    return listOwnConnections({ ...exchange, identity });

  if (!restPaths.has(url.pathname)) return notImplemented();
  if (!service && url.pathname !== "/rest/v1/send_log")
    return reply(401, { error: "service role required" });
  if (url.pathname === "/rest/v1/gmail_connections" && req.method === "POST")
    return insertConnection(exchange);
  if (url.pathname === "/rest/v1/rpc/claim_test_send")
    return claimTestSend(exchange);
  if (url.pathname === "/rest/v1/rpc/mark_test_send_reconnect_needed")
    return markReconnectNeeded(exchange);
  if (url.pathname === "/rest/v1/analytics_events")
    return insertAnalyticsEvent(exchange);
  if (url.pathname === "/rest/v1/rpc/record_client_event")
    return recordClientEvent(exchange);
  if (url.pathname === "/rest/v1/user_attribution")
    return handleUserAttribution(exchange);
  if (url.pathname === "/rest/v1/rpc/get_admin_metrics")
    return getAdminMetrics(exchange);
  if (url.pathname === "/rest/v1/rpc/get_analytics_summary")
    return getAnalyticsSummary(exchange);
  if (url.pathname === "/rest/v1/test_sends") return releaseTestSend(exchange);
  if (
    url.pathname === "/rest/v1/gmail_connections" &&
    req.method === "GET" &&
    url.searchParams.has("or")
  )
    return findAccountHolder(exchange);

  const target = findUser(
    (user) => `eq.${user.id}` === url.searchParams.get("user_id"),
  );
  if (!target) return reply(400, { error: "invalid owner filter" });
  if (url.pathname === "/rest/v1/gmail_connections")
    return handleConnections({ ...exchange, target });
  if (url.pathname === "/rest/v1/send_log" && req.method === "GET")
    return listSendLog({ ...exchange, identity });
  if (url.pathname === "/rest/v1/schedules" && req.method === "PATCH")
    return pauseSchedules({ ...exchange, target });
  return notImplemented();
}

const server = createServer(async (req, res) => {
  const exchange = createExchange(req, res);
  try {
    // Awaited here so a rejected handler reaches the catch below.
    return await route(exchange);
  } catch (error) {
    // A bug in the fake or a body it cannot parse, never a normal refusal.
    console.error(
      `[ERROR] fake Supabase failed on ${req.method} ${exchange.url.pathname}`,
      error,
    );
    if (res.headersSent) return res.end();
    return exchange.reply(500, {
      error: `fake Supabase failed on ${req.method} ${exchange.url.pathname}; see its log`,
    });
  }
});

// Node closes idle keep-alive sockets server-side after 5 s by default, the
// same moment the Node 22 agent behind the Playwright request fixture may reuse
// one. A request written into that close fails with ECONNRESET during scenario
// cleanup. Leave idle sockets to the clients, which close them themselves.
server.keepAliveTimeout = 0;
server.listen(Number(fakePort), "127.0.0.1");
