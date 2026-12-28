import { decryptRefreshToken } from "./crypto.ts";
import { type ClaimedSchedule, runSender, type SenderStore } from "./engine.ts";
import { GmailError } from "./gmail.ts";
import { createStore } from "./store.ts";

Deno.chdir(new URL("../../..", import.meta.url));

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(
        actual,
      )}`,
    );
  }
}

Deno.test("Supabase service requests send the secret key only as apikey", async () => {
  const secretKey = "sb_secret_test-key";
  const requests: { url: string; headers: Headers }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({
      url: String(input),
      headers: new Headers(init?.headers),
    });
    if (String(input).endsWith("/rpc/get_admin_metrics")) {
      return Response.json({
        failed_last_hour: 1,
        attempted_last_hour: 2,
        failure_rate_last_hour: 0.5,
      });
    }
    return Response.json([]);
  };
  const store = createStore("https://db.example.test", secretKey, fetcher);
  await store.failureMetrics?.();
  await store.claim(1);
  await store.claimReconnectNotices(1);
  await store.markReconnectNoticeSent("notice-1");
  await store.markReconnectNoticeFailed("notice-1", "resend_http_500");
  await store.reclaimStaleSending("10 minutes");
  await store.recordFailure({
    scheduleId: "schedule-1",
    claimId: "claim-1",
    scheduledFor: "2026-10-14T00:00:00.000Z",
    errorCode: "send_failed",
  });
  await store.complete({
    scheduleId: "schedule-1",
    claimId: "claim-1",
    scheduledFor: "2026-10-14T00:00:00.000Z",
    status: "sent",
    nextSendAt: "2026-10-15T00:00:00.000Z",
  });
  await store.reconnect({
    scheduleId: "schedule-1",
    userId: "user-1",
    connectionId: "connection-1",
    scheduledFor: "2026-10-14T00:00:00.000Z",
    recipient: "user@example.test",
    reconnectUrl: "https://app.example.test/connect",
  });
  await store.heartbeat({
    id: "heartbeat-1",
    startedAt: "2026-10-14T00:00:00.000Z",
    finishedAt: "2026-10-14T00:00:01.000Z",
    claimed: 0,
    sent: 0,
    failed: 0,
    deferred: 0,
    noticesSent: 0,
    noticesFailed: 0,
    failureRateLastHour: null,
    failedLastHour: null,
    attemptedLastHour: null,
  });

  equal(requests.length, 10, "service request count");
  for (const request of requests) {
    const expected = request.url.endsWith("/sender_heartbeats")
      ? {
          apikey: secretKey,
          "content-type": "application/json",
          prefer: "return=minimal",
        }
      : { apikey: secretKey, "content-type": "application/json" };
    equal(Object.fromEntries(request.headers), expected, "service headers");
    assert(
      !request.headers.has("authorization"),
      "service request must not send Authorization",
    );
  }
});

async function nodeEncryptedToken(): Promise<{
  envelope: string;
  key: string;
  owner: string;
}> {
  const owner = "user-interop-1";
  const key = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
  const script = `import { encryptRefreshToken } from './apps/web/lib/crypto.ts'; console.log(encryptRefreshToken('refresh-token-from-node', ${JSON.stringify(
    key,
  )}, ${JSON.stringify(owner)}));`;
  const child = new Deno.Command("node", {
    args: [
      "--experimental-strip-types",
      "--experimental-loader",
      `${Deno.cwd()}/supabase/functions/send-due/node-loader.mjs`,
      "--input-type=module",
      "-e",
      script,
    ],
    cwd: Deno.cwd(),
    stdout: "piped",
    stderr: "piped",
  });
  const result = await child.output();
  assert(result.code === 0, new TextDecoder().decode(result.stderr));
  return {
    envelope: new TextDecoder().decode(result.stdout).trim(),
    key,
    owner,
  };
}

Deno.test("Deno WebCrypto decrypts a token encrypted by the Node helper", async () => {
  const { envelope, key, owner } = await nodeEncryptedToken();
  equal(
    await decryptRefreshToken(envelope, key, owner),
    "refresh-token-from-node",
    "cross-runtime token",
  );
  let rejected = false;
  try {
    await decryptRefreshToken(envelope, key, "another-user");
  } catch {
    rejected = true;
  }
  assert(rejected, "owner AAD must reject a different user");
});

/** One second after the fixture schedule is due. */
const justAfterDue = () => new Date("2026-10-14T17:00:01.000Z");

const dueSchedule = (
  encrypted: string,
  userId = "user-interop-1",
): ClaimedSchedule => ({
  schedule_id: "schedule-1",
  claim_id: "claim-1",
  user_id: userId,
  gmail_connection_id: "connection-1",
  scheduled_for: "2026-10-14T17:00:00.000Z",
  subject: "hello",
  body_text: "a recurring note",
  body_html: null,
  to: ["inbox@example.test"],
  cc: [],
  bcc: [],
  rrule: "FREQ=DAILY;BYHOUR=17;BYMINUTE=0;BYSECOND=0",
  timezone: "UTC",
  encrypted_refresh_token: encrypted,
  google_email: "sender@example.test",
});

function recordingStore(schedules: ClaimedSchedule[]): SenderStore & {
  completed: unknown[];
  reconnects: unknown[];
  heartbeats: unknown[];
  reclaimed: unknown[];
  failureLogs: unknown[];
} {
  const state = {
    completed: [] as unknown[],
    reconnects: [] as unknown[],
    heartbeats: [] as unknown[],
    reclaimed: [] as unknown[],
    failureLogs: [] as unknown[],
  };
  return {
    ...state,
    async claim() {
      return schedules;
    },
    async claimReconnectNotices() {
      return [];
    },
    async markReconnectNoticeSent() {},
    async markReconnectNoticeFailed() {},
    async reclaimStaleSending() {
      return state.reclaimed as ClaimedSchedule[];
    },
    async recordFailure(value) {
      state.failureLogs.push(value);
    },
    async complete(value) {
      state.completed.push(value);
    },
    async reconnect(value) {
      state.reconnects.push(value);
    },
    async failureMetrics() {
      return { failed: 2, attempted: 20, rate: 0.1 };
    },
    async heartbeat(value) {
      state.heartbeats.push(value);
    },
  };
}

async function fakeGoogleServer(
  gmailStatus = 200,
  tokenError?: string,
): Promise<{ url: string; requests: Request[]; close: () => Promise<void> }> {
  const requests: Request[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    async (request) => {
      requests.push(request.clone());
      if (new URL(request.url).pathname === "/token") {
        if (tokenError) {
          return Response.json({ error: tokenError }, { status: 400 });
        }
        return Response.json({
          access_token: "fake-access",
          expires_in: 3600,
          token_type: "Bearer",
        });
      }
      if (
        new URL(request.url).pathname === "/gmail/v1/users/me/messages/send"
      ) {
        if (gmailStatus !== 200) {
          return Response.json(
            {
              error: {
                code: gmailStatus,
                errors: [
                  {
                    reason:
                      gmailStatus === 429
                        ? "rateLimitExceeded"
                        : "backendError",
                  },
                ],
              },
            },
            { status: gmailStatus },
          );
        }
        return Response.json({ id: "fake-message-id" });
      }
      return new Response("not found", { status: 404 });
    },
  );
  const url = `http://127.0.0.1:${server.addr.port}`;
  return { url, requests, close: () => server.shutdown() };
}

Deno.test("fake Gmail HTTP E2E sends a MIME message and records sent send_log data", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const fake = await fakeGoogleServer();
  const store = recordingStore([dueSchedule(envelope)]);
  const fakeFetch: typeof fetch = (input, init) => {
    const original = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const target =
      original.pathname === "/token"
        ? "/token"
        : "/gmail/v1/users/me/messages/send";
    return fetch(`${fake.url}${target}`, init);
  };
  try {
    const result = await runSender(store, {
      key,
      clientId: "fake-client",
      clientSecret: "fake-secret",
      appUrl: "https://recurmail.example.test",
      now: () => new Date("2026-10-14T17:00:01.000Z"),
      fetcher: fakeFetch,
    });
    equal(
      result,
      {
        claimed: 1,
        sent: 1,
        failed: 0,
        deferred: 0,
        notices_sent: 0,
        notices_failed: 0,
      },
      "sender result",
    );
    equal(
      store.completed,
      [
        {
          scheduleId: "schedule-1",
          claimId: "claim-1",
          scheduledFor: "2026-10-14T17:00:00.000Z",
          status: "sent",
          nextSendAt: "2026-10-15T17:00:00.000Z",
          messageId: "fake-message-id",
        },
      ],
      "sent send_log record",
    );
    equal(store.heartbeats.length, 1, "heartbeat row");
    assert(
      fake.requests.length === 2,
      "OAuth and Gmail endpoints were called over HTTP",
    );
  } finally {
    await fake.close();
  }
});

Deno.test("successful send with 204 completion is counted as sent", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    if (url.pathname.endsWith("/rpc/reclaim_stale_sending")) {
      return Response.json([]);
    }
    if (url.pathname.endsWith("/rpc/claim_due_schedules")) {
      return Response.json([dueSchedule(envelope)]);
    }
    if (url.pathname.endsWith("/rpc/complete_due_schedule")) {
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/rpc/get_admin_metrics")) {
      return Response.json({
        failed_last_hour: 0,
        attempted_last_hour: 1,
        failure_rate_last_hour: 0,
      });
    }
    if (url.pathname.endsWith("/sender_heartbeats")) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected store request: ${url.pathname}`);
  };
  const store = createStore("https://db.example.test", "service-key", fetcher);
  const errors: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  try {
    const result = await runSender(store, {
      key,
      clientId: "fake-client",
      clientSecret: "fake-secret",
      appUrl: "https://recurmail.example.test",
      now: () => new Date("2026-10-14T17:00:01.000Z"),
      send: async () => "accepted-message",
    });

    equal(
      result,
      {
        claimed: 1,
        sent: 1,
        failed: 0,
        deferred: 0,
        notices_sent: 0,
        notices_failed: 0,
      },
      "sender result after a void completion response",
    );
    assert(
      requests.includes("/rest/v1/rpc/complete_due_schedule"),
      "sender called the completion RPC",
    );
    assert(
      !errors.some((args) =>
        JSON.stringify(args).includes("post_send_store_failed"),
      ),
      "no post_send_store_failed log is emitted",
    );
  } finally {
    console.error = originalError;
  }
});

Deno.test("Gmail 429 defers one hour without pausing the schedule", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const fake = await fakeGoogleServer(429);
  const store = recordingStore([dueSchedule(envelope)]);
  const fakeFetch: typeof fetch = (input, init) => {
    const original = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    return fetch(
      `${fake.url}${
        original.pathname === "/token"
          ? "/token"
          : "/gmail/v1/users/me/messages/send"
      }`,
      init,
    );
  };
  try {
    await runSender(store, {
      key,
      clientId: "fake",
      clientSecret: "fake",
      appUrl: "https://recurmail.example.test",
      now: () => new Date("2026-10-14T17:00:01.000Z"),
      fetcher: fakeFetch,
    });
    equal(
      store.completed,
      [
        {
          scheduleId: "schedule-1",
          claimId: "claim-1",
          scheduledFor: "2026-10-14T17:00:00.000Z",
          status: "deferred",
          nextSendAt: "2026-10-14T18:00:01.000Z",
          errorCode: "gmail_quota_deferred",
        },
      ],
      "deferred send_log row",
    );
    equal(store.reconnects, [], "quota does not pause or reconnect");
  } finally {
    await fake.close();
  }
});

Deno.test("invalid_grant pauses through the reconnect outbox", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const fake = await fakeGoogleServer(200, "invalid_grant");
  const store = recordingStore([dueSchedule(envelope)]);
  const fakeFetch: typeof fetch = (input, init) => {
    const original = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    return fetch(
      `${fake.url}${
        original.pathname === "/token"
          ? "/token"
          : "/gmail/v1/users/me/messages/send"
      }`,
      init,
    );
  };
  try {
    await runSender(store, {
      key,
      clientId: "fake",
      clientSecret: "fake",
      appUrl: "https://recurmail.example.test",
      fetcher: fakeFetch,
    });
    equal(
      store.reconnects,
      [
        {
          scheduleId: "schedule-1",
          userId: "user-interop-1",
          connectionId: "connection-1",
          scheduledFor: "2026-10-14T17:00:00.000Z",
          recipient: "sender@example.test",
          reconnectUrl: "https://recurmail.example.test/dashboard?gmail=failed",
        },
      ],
      "reconnect email outbox request",
    );
    equal(store.completed, [], "invalid_grant is not completed as a send");
  } finally {
    await fake.close();
  }
});

Deno.test("invalid_grant avoids sending later claims for the same account", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const second = { ...dueSchedule(envelope), schedule_id: "schedule-2" };
  const store = recordingStore([dueSchedule(envelope), second]);
  let sends = 0;
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    send: async () => {
      sends += 1;
      throw new GmailError("invalid_grant", "invalid_grant");
    },
  });
  equal(sends, 1, "second claim for the disconnected account is not sent");
  equal(result.failed, 2, "both claimed schedules are marked failed");
  equal(
    store.reconnects.length,
    2,
    "each claimed schedule gets a failed log through reconnect RPC",
  );
  equal(
    store.reconnects.map(
      (row) => (row as { connectionId: string }).connectionId,
    ),
    ["connection-1", "connection-1"],
    "both reconnect rows name the rejected account",
  );
});

Deno.test("invalid_grant on one account leaves the user's other account sending", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const work = {
    ...dueSchedule(envelope),
    schedule_id: "schedule-work",
    gmail_connection_id: "connection-work",
    google_email: "work@company.test",
  };
  const personalAgain = {
    ...dueSchedule(envelope),
    schedule_id: "schedule-personal-2",
  };
  const schedules = [dueSchedule(envelope), work, personalAgain];
  const store = recordingStore(schedules);
  const sentFrom: string[] = [];
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    // The sender only sees the Gmail fields, so the account is told apart by
    // its address: sender@example.test is connection-1.
    send: async (schedule) => {
      if (schedule.google_email === "sender@example.test") {
        throw new GmailError("invalid_grant", "invalid_grant");
      }
      sentFrom.push(schedule.google_email);
      return `message-${schedule.google_email}`;
    },
  });
  equal(
    result,
    {
      claimed: 3,
      sent: 1,
      failed: 2,
      deferred: 0,
      notices_sent: 0,
      notices_failed: 0,
    },
    "the healthy account sends while the rejected one fails",
  );
  equal(
    sentFrom,
    ["work@company.test"],
    "the send came from the other account",
  );
  equal(
    store.completed.map((row) => (row as { scheduleId: string }).scheduleId),
    ["schedule-work"],
    "only the other account's schedule is completed as sent",
  );
  equal(
    store.reconnects.map((row) => {
      const value = row as { scheduleId: string; connectionId: string };
      return [value.scheduleId, value.connectionId];
    }),
    [
      ["schedule-1", "connection-1"],
      ["schedule-personal-2", "connection-1"],
    ],
    "only the rejected account's schedules are marked for reconnect",
  );
});

Deno.test("Gmail 5xx send outcomes are failed and never retried", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const fake = await fakeGoogleServer(503);
  const store = recordingStore([dueSchedule(envelope)]);
  const fakeFetch: typeof fetch = (input, init) => {
    const original = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    return fetch(
      `${fake.url}${
        original.pathname === "/token"
          ? "/token"
          : "/gmail/v1/users/me/messages/send"
      }`,
      init,
    );
  };
  try {
    await runSender(store, {
      key,
      clientId: "fake",
      clientSecret: "fake",
      appUrl: "https://recurmail.example.test",
      now: justAfterDue,
      fetcher: fakeFetch,
    });
  } finally {
    await fake.close();
  }
  equal(
    store.completed,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "failed",
        nextSendAt: "2026-10-15T17:00:00.000Z",
        errorCode: "gmail_503",
      },
    ],
    "failed send_log row advances without retrying the occurrence",
  );
});

Deno.test("Gmail send timeouts are failed and never retried", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([dueSchedule(envelope)]);
  let gmailPosts = 0;
  const timeoutFetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    if (url.pathname === "/token") {
      return Response.json({ access_token: "fake-access" });
    }
    gmailPosts += 1;
    assert(
      typeof init?.body === "string",
      "Gmail send body was dispatched before timeout",
    );
    throw new TypeError("socket timed out after request body dispatch");
  };
  await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    now: justAfterDue,
    fetcher: timeoutFetch,
  });
  equal(gmailPosts, 1, "one Gmail send request");
  equal(
    store.completed,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "failed",
        nextSendAt: "2026-10-15T17:00:00.000Z",
        errorCode: "gmail_send_outcome_unknown",
      },
    ],
    "timeout send_log row advances without retrying the occurrence",
  );
});

Deno.test("stale claims are failed and advanced without another Gmail send", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const stale = dueSchedule(envelope);
  const store = recordingStore([]);
  store.reclaimed.push(stale);
  let sends = 0;
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    now: () => new Date("2026-10-14T18:00:00.000Z"),
    send: async () => {
      sends += 1;
      return "should-not-send";
    },
  });
  equal(sends, 0, "a stale claim is not sent again");
  equal(
    store.completed,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "failed",
        nextSendAt: "2026-10-15T17:00:00.000Z",
        errorCode: "claim_expired",
      },
    ],
    "stale occurrence is failed and advanced",
  );
  equal(result.failed, 1, "stale claim is counted as failed");
  equal(store.heartbeats.length, 1, "recovery writes a heartbeat");
});

Deno.test("an idle run writes no heartbeat row but still reports the failure rate", async () => {
  const store = recordingStore([]);
  const rates: number[] = [];
  store.reportFailureRate = (rate) => rates.push(rate);
  const result = await runSender(store, {
    key: "unused",
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example",
  });
  equal(result.claimed, 0, "nothing claimed");
  equal(store.heartbeats.length, 0, "no heartbeat row for an idle run");
  equal(rates.length, 1, "failure rate is still reported");
  equal(rates[0], 0.1, "reported rate comes from the metrics query");
});

Deno.test("the daily keepalive writes a heartbeat row even when idle", async () => {
  const store = recordingStore([]);
  await runSender(store, {
    key: "unused",
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example",
    recordIdleRun: true,
  });
  equal(store.heartbeats.length, 1, "keepalive heartbeat row");
  equal(
    (store.heartbeats[0] as { claimed: number }).claimed,
    0,
    "keepalive row records an idle run",
  );
});

Deno.test("one completion store failure does not stop later schedules or heartbeat", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const schedules = [
    dueSchedule(envelope),
    { ...dueSchedule(envelope), schedule_id: "schedule-2" },
    { ...dueSchedule(envelope), schedule_id: "schedule-3" },
  ];
  const store = recordingStore(schedules);
  store.complete = async (value) => {
    if (value.scheduleId === "schedule-1") {
      throw new Error("database connection dropped");
    }
    store.completed.push(value);
  };
  let messageNumber = 0;
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    send: async () => {
      messageNumber += 1;
      return `message-${messageNumber}`;
    },
  });
  equal(
    result,
    {
      claimed: 3,
      sent: 2,
      failed: 1,
      deferred: 0,
      notices_sent: 0,
      notices_failed: 0,
    },
    "batch totals",
  );
  equal(
    store.completed.map((row) => (row as { scheduleId: string }).scheduleId),
    ["schedule-2", "schedule-3"],
    "later schedules are completed after the first store failure",
  );
  equal(
    store.failureLogs,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        errorCode: "post_send_store_failed",
      },
    ],
    "the accepted message is logged with its distinct store failure code",
  );
  equal(
    store.heartbeats.length,
    1,
    "heartbeat is written despite a store failure",
  );
});

Deno.test("a reconnect store failure does not stop later schedules or heartbeat", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const schedules = [
    dueSchedule(envelope),
    { ...dueSchedule(envelope), schedule_id: "schedule-2" },
    { ...dueSchedule(envelope), schedule_id: "schedule-3" },
  ];
  const store = recordingStore(schedules);
  store.reconnect = async (value) => {
    store.reconnects.push(value);
    if (value.scheduleId === "schedule-1") {
      throw new Error("outbox database connection dropped");
    }
  };
  let sends = 0;
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    send: async () => {
      sends += 1;
      throw new GmailError("invalid_grant", "invalid_grant");
    },
  });
  equal(
    result,
    {
      claimed: 3,
      sent: 0,
      failed: 3,
      deferred: 0,
      notices_sent: 0,
      notices_failed: 0,
    },
    "reconnect batch totals",
  );
  equal(sends, 1, "the disconnected account is not sent again");
  equal(
    store.reconnects.length,
    3,
    "the batch continues processing reconnect rows",
  );
  equal(
    store.heartbeats.length,
    1,
    "heartbeat is written after reconnect store failure",
  );
});

Deno.test("post-send DB failure is logged and a later run reclaims without resending", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const stale = dueSchedule(envelope);
  const store = recordingStore([stale]);
  let allowRecovery = false;
  store.reclaimStaleSending = async () => (allowRecovery ? [stale] : []);
  store.claim = async () => (allowRecovery ? [] : [stale]);
  store.complete = async (value) => {
    if (value.status === "sent") {
      throw new Error("database write failed after Gmail accepted");
    }
    store.completed.push(value);
  };
  let sends = 0;
  const first = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    send: async () => {
      sends += 1;
      return "accepted-message";
    },
  });
  equal(first.failed, 1, "post-send DB failure is counted as failed");
  equal(
    store.failureLogs[0],
    {
      scheduleId: "schedule-1",
      claimId: "claim-1",
      scheduledFor: "2026-10-14T17:00:00.000Z",
      errorCode: "post_send_store_failed",
    },
    "post-send failure keeps a distinct log code",
  );

  allowRecovery = true;
  store.completed.length = 0;
  const second = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    now: () => new Date("2026-10-14T18:00:00.000Z"),
    send: async () => {
      sends += 1;
      return "duplicate-send-forbidden";
    },
  });
  equal(sends, 1, "a recovered accepted message is never sent again");
  equal(second.failed, 1, "recovery accounts for the unknown outcome");
  equal(
    store.completed[0],
    {
      scheduleId: "schedule-1",
      claimId: "claim-1",
      scheduledFor: "2026-10-14T17:00:00.000Z",
      status: "failed",
      nextSendAt: "2026-10-15T17:00:00.000Z",
      errorCode: "claim_expired",
    },
    "the later run advances the still-sending schedule",
  );
});

const INVALID_RULE = "FREQ=NOT_A_FREQUENCY";

Deno.test("a stale claim with an invalid rule is paused after fresh schedules send", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([dueSchedule(envelope)]);
  const calls: string[] = [];
  store.claim = async (limit) => {
    calls.push(`claim:${limit}`);
    return [dueSchedule(envelope)];
  };
  store.reclaimStaleSending = async () => {
    calls.push("reclaim");
    return [
      {
        ...dueSchedule(envelope),
        schedule_id: "stale-bad",
        rrule: INVALID_RULE,
      },
      { ...dueSchedule(envelope), schedule_id: "stale-good" },
    ];
  };
  store.complete = async (value) => {
    calls.push(`complete:${value.scheduleId}`);
    store.completed.push(value);
  };
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    now: justAfterDue,
    send: async (schedule) => {
      calls.push(`send:${(schedule as ClaimedSchedule).schedule_id}`);
      return "fresh-message";
    },
  });
  equal(
    calls,
    [
      "claim:50",
      "send:schedule-1",
      "complete:schedule-1",
      "reclaim",
      "complete:stale-bad",
      "complete:stale-good",
    ],
    "fresh work finishes before stale rules are evaluated",
  );
  equal(
    store.completed,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "sent",
        nextSendAt: "2026-10-15T17:00:00.000Z",
        messageId: "fresh-message",
      },
      {
        scheduleId: "stale-bad",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "failed",
        nextSendAt: null,
        errorCode: "invalid_rule",
      },
      {
        scheduleId: "stale-good",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        status: "failed",
        nextSendAt: "2026-10-15T17:00:00.000Z",
        errorCode: "claim_expired",
      },
    ],
    "the bad stale rule is paused and the next stale claim still advances",
  );
  equal(
    [result.claimed, result.sent, result.failed],
    [3, 1, 2],
    "run totals include recovered claims",
  );
});

Deno.test("an invalid rule fails without sending and the rest of the batch sends", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  for (const pauseFails of [false, true]) {
    const store = recordingStore([
      { ...dueSchedule(envelope), rrule: INVALID_RULE },
      { ...dueSchedule(envelope), schedule_id: "schedule-2" },
      { ...dueSchedule(envelope), schedule_id: "schedule-3" },
    ]);
    store.complete = async (value) => {
      if (pauseFails && value.errorCode === "invalid_rule") {
        throw new Error("database connection dropped");
      }
      store.completed.push(value);
    };
    const sentIds: string[] = [];
    const result = await runSender(store, {
      key,
      clientId: "fake",
      clientSecret: "fake",
      appUrl: "https://recurmail.example.test",
      now: justAfterDue,
      send: async (schedule) => {
        const id = (schedule as ClaimedSchedule).schedule_id;
        sentIds.push(id);
        return `message-${id}`;
      },
    });
    equal(
      sentIds,
      ["schedule-2", "schedule-3"],
      "only schedules with valid rules reach Gmail",
    );
    const sentRows = ["schedule-2", "schedule-3"].map((scheduleId) => ({
      scheduleId,
      claimId: "claim-1",
      scheduledFor: "2026-10-14T17:00:00.000Z",
      status: "sent",
      nextSendAt: "2026-10-15T17:00:00.000Z",
      messageId: `message-${scheduleId}`,
    }));
    const pausedRow = {
      scheduleId: "schedule-1",
      claimId: "claim-1",
      scheduledFor: "2026-10-14T17:00:00.000Z",
      status: "failed",
      nextSendAt: null,
      errorCode: "invalid_rule",
    };
    equal(
      store.completed,
      pauseFails ? sentRows : [pausedRow, ...sentRows],
      "the bad rule is paused and the others complete",
    );
    equal(
      store.failureLogs,
      pauseFails
        ? [
            {
              scheduleId: "schedule-1",
              claimId: "claim-1",
              scheduledFor: "2026-10-14T17:00:00.000Z",
              errorCode: "invalid_rule_store_failed",
            },
          ]
        : [],
      "a pause that cannot be stored is logged",
    );
    equal([result.sent, result.failed], [2, 1], "batch totals");
  }
});

Deno.test("a heartbeat failure does not fail a successful run", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([dueSchedule(envelope)]);
  let heartbeats = 0;
  store.heartbeat = async () => {
    heartbeats += 1;
    throw new Error("heartbeat insert failed");
  };
  const result = await runSender(store, {
    key,
    clientId: "fake",
    clientSecret: "fake",
    appUrl: "https://recurmail.example.test",
    send: async () => "accepted-message",
  });
  equal(heartbeats, 1, "heartbeat was attempted");
  equal([result.sent, result.failed], [1, 0], "the send is still reported");
});

Deno.test("a heartbeat failure does not mask the error that ended the run", async () => {
  const store = recordingStore([]);
  store.claim = async () => {
    throw new Error("claim failed");
  };
  let heartbeats = 0;
  store.heartbeat = async () => {
    heartbeats += 1;
    throw new Error("heartbeat insert failed");
  };
  let caught: unknown;
  try {
    await runSender(store, {
      key: "unused",
      clientId: "fake",
      clientSecret: "fake",
      appUrl: "https://recurmail.example.test",
      recordIdleRun: true,
    });
  } catch (error) {
    caught = error;
  }
  equal(heartbeats, 1, "heartbeat was attempted");
  equal(
    caught instanceof Error ? caught.message : caught,
    "claim failed",
    "the primary error reaches the caller",
  );
});

function noticeStore() {
  const store = recordingStore([]) as SenderStore & {
    claimReconnectNotices: (limit: number) => Promise<
      {
        id: string;
        recipient: string;
        reconnect_url: string;
        attempts: number;
      }[]
    >;
    markReconnectNoticeSent: (id: string) => Promise<void>;
    markReconnectNoticeFailed: (id: string, errorCode: string) => Promise<void>;
    heartbeats: unknown[];
  };
  const state = {
    queue: [
      {
        id: "notice-1",
        recipient: "user@example.test",
        reconnect_url: "https://recurmail.example.test/reconnect?x=1&y=<z>",
        attempts: 0,
        status: "queued",
      },
    ],
    sent: [] as string[],
    failures: [] as { id: string; errorCode: string }[],
    claims: 0,
  };
  store.claimReconnectNotices = async (limit: number) => {
    assert(limit === 20, "notice claim is capped at 20");
    state.claims += 1;
    return state.queue.flatMap((row) => {
      if (row.status !== "queued" || row.attempts >= 3) return [];
      row.status = "sending";
      row.attempts += 1;
      return [{ ...row }];
    });
  };
  store.markReconnectNoticeSent = async (id: string) => {
    state.sent.push(id);
    const row = state.queue.find((item) => item.id === id);
    if (row) row.status = "sent";
  };
  store.markReconnectNoticeFailed = async (id: string, errorCode: string) => {
    state.failures.push({ id, errorCode });
    const row = state.queue.find((item) => item.id === id);
    if (row) row.status = row.attempts >= 3 ? "failed" : "queued";
  };
  return { store, state };
}

async function fakeResend(statuses: number[]) {
  type Payload = { subject: string; text: string; html: string };
  const requests: { authorization: string | null; body: Payload }[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    async (request) => {
      requests.push({
        authorization: request.headers.get("authorization"),
        body: (await request.json()) as Payload,
      });
      const status =
        statuses[Math.min(requests.length - 1, statuses.length - 1)];
      return new Response(
        status >= 200 && status < 300
          ? JSON.stringify({ id: "resend-id" })
          : "provider error",
        { status },
      );
    },
  );
  const address = server.addr as Deno.NetAddr;
  return {
    endpoint: `http://${address.hostname}:${address.port}/emails`,
    requests,
    close: () => server.shutdown(),
  };
}

const noticeConfig = (endpoint: string, key = "resend-test-key") => ({
  key: "unused",
  clientId: "unused",
  clientSecret: "unused",
  appUrl: "https://recurmail.example.test",
  resendApiKey: key,
  reconnectEmailFrom: "RecurMail <notices@example.test>",
  resendEndpoint: endpoint,
});

Deno.test("Resend 2xx marks a reconnect notice sent and escapes its HTML link", async () => {
  const { store, state } = noticeStore();
  const server = await fakeResend([202]);
  try {
    const result = await runSender(store, noticeConfig(server.endpoint));
    equal(result.notices_sent, 1, "sent notice count");
    equal(state.sent, ["notice-1"], "notice persisted as sent");
    equal(
      server.requests[0].authorization,
      "Bearer resend-test-key",
      "Resend authorization",
    );
    equal(
      server.requests[0].body.subject,
      "Reconnect Gmail to keep your RecurMail schedules running",
      "subject",
    );
    assert(
      server.requests[0].body.text.includes(
        "https://recurmail.example.test/reconnect?x=1&y=<z>",
      ),
      "plain text includes the reconnect link",
    );
    assert(
      server.requests[0].body.html.includes("&amp;") &&
        server.requests[0].body.html.includes("&lt;z&gt;"),
      "HTML link is escaped",
    );
    equal(
      store.heartbeats[0],
      {
        id: (store.heartbeats[0] as { id: string }).id,
        startedAt: (store.heartbeats[0] as { startedAt: string }).startedAt,
        finishedAt: (store.heartbeats[0] as { finishedAt: string }).finishedAt,
        claimed: 0,
        sent: 0,
        failed: 0,
        deferred: 0,
        noticesSent: 1,
        noticesFailed: 0,
        failureRateLastHour: 0.1,
        failedLastHour: 2,
        attemptedLastHour: 20,
      },
      "heartbeat records notice delivery counts",
    );
  } finally {
    await server.close();
  }
});

Deno.test("Resend 4xx and 5xx failures increment attempts and stop after three total tries", async () => {
  const { store, state } = noticeStore();
  const server = await fakeResend([400, 503, 500]);
  try {
    for (let index = 0; index < 3; index += 1) {
      await runSender(store, noticeConfig(server.endpoint));
      state.failures.length = index + 1;
    }
    equal(server.requests.length, 3, "three total HTTP attempts");
    equal(state.queue[0].attempts, 3, "attempts increment on each claim");
    equal(
      state.queue[0].status,
      "failed",
      "third failure leaves the notice failed",
    );
    equal(
      state.failures.map((failure) => failure.errorCode),
      ["resend_http_400", "resend_http_503", "resend_http_500"],
      "safe status error codes",
    );
    await runSender(store, noticeConfig(server.endpoint));
    equal(server.requests.length, 3, "no fourth attempt");
  } finally {
    await server.close();
  }
});

Deno.test("missing Resend key leaves notices queued while schedule sends continue", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const { store, state } = noticeStore();
  store.claim = async () => [dueSchedule(envelope)];
  let scheduleSends = 0;
  const result = await runSender(store, {
    ...noticeConfig("http://127.0.0.1:1/emails", ""),
    key,
    clientId: "fake",
    clientSecret: "fake",
    send: async () => {
      scheduleSends += 1;
      return "gmail-accepted";
    },
  });
  equal(scheduleSends, 1, "scheduled email still sent");
  equal(state.queue[0].status, "queued", "notice remains queued");
  equal(state.claims, 0, "outbox is not claimed without API key");
  equal(result.notices_sent, 0, "notice count remains zero");
});

const senderConfig = (key: string) => ({
  key,
  clientId: "fake",
  clientSecret: "fake",
  appUrl: "https://recurmail.example.test",
  now: justAfterDue,
});

type Completion = Parameters<SenderStore["complete"]>[0];
const outcomes = (store: { completed: unknown[] }) =>
  (store.completed as Completion[]).map((row) => [
    row.scheduleId,
    row.status,
    row.nextSendAt,
    row.errorCode ?? null,
  ]);

// Audit DB-10, owner decision D3.
Deno.test("dates missed during downtime are skipped, not sent in a burst", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const daily = "FREQ=DAILY;BYHOUR=17;BYMINUTE=0;BYSECOND=0";
  const rules = {
    daily,
    // Counted from DTSTART: October 14 to 23, so dates remain.
    count: `DTSTART:20261014T170000Z\nRRULE:${daily};COUNT=10`,
    // The rule ran out during the outage: send once, then pause.
    countEnded: `DTSTART:20261014T170000Z\nRRULE:${daily};COUNT=3`,
    untilEnded: `${daily};UNTIL=20261017T170000Z`,
    // Every fourth day from the 14th, so the 22nd and not the 20th.
    interval: `DTSTART:20261014T170000Z\nRRULE:${daily};INTERVAL=4`,
  };
  const schedules = Object.entries(rules).map(([id, rrule]) => ({
    ...dueSchedule(envelope),
    schedule_id: id,
    rrule,
  }));
  const store = recordingStore(schedules);
  const sends: string[] = [];
  await runSender(store, {
    ...senderConfig(key),
    now: () => new Date("2026-10-19T18:00:00.000Z"),
    send: async (schedule) => {
      sends.push((schedule as ClaimedSchedule).schedule_id);
      return "late-message";
    },
  });
  equal(sends, Object.keys(rules), "each late schedule sends exactly once");
  equal(
    outcomes(store),
    [
      ["daily", "sent", "2026-10-20T17:00:00.000Z", null],
      ["count", "sent", "2026-10-20T17:00:00.000Z", null],
      ["countEnded", "sent", null, null],
      ["untilEnded", "sent", null, null],
      ["interval", "sent", "2026-10-22T17:00:00.000Z", null],
    ],
    "every next date is in the future, or null once the rule has ended",
  );
});

Deno.test("a stale claim found after downtime also moves to a future date", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([]);
  store.reclaimed.push(dueSchedule(envelope));
  await runSender(store, {
    ...senderConfig(key),
    now: () => new Date("2026-10-19T18:00:00.000Z"),
  });
  equal(
    outcomes(store),
    [["schedule-1", "failed", "2026-10-20T17:00:00.000Z", "claim_expired"]],
    "recovery skips the missed dates too",
  );
});

// Audit DB-05.
Deno.test("a temporary token failure defers without a Gmail request", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const deferredUntil = "2026-10-14T17:15:01.000Z";
  const nextDay = "2026-10-15T17:00:00.000Z";
  const brokenBody = () =>
    new Response(
      new ReadableStream({
        start: (controller) =>
          controller.error(new DOMException("timed out", "TimeoutError")),
      }),
    );
  const cases: [string, () => Response, unknown[]][] = [
    [
      "429",
      () => Response.json({ error: "rate_limited" }, { status: 429 }),
      ["deferred", deferredUntil, "oauth_rate_limited"],
    ],
    [
      "503 with an HTML page",
      () => new Response("<html>unavailable</html>", { status: 503 }),
      ["deferred", deferredUntil, "oauth_503"],
    ],
    [
      "request timeout",
      () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      ["deferred", deferredUntil, "oauth_transport_error"],
    ],
    [
      "timeout while reading the answer",
      brokenBody,
      ["deferred", deferredUntil, "oauth_transport_error"],
    ],
    // Google's answer is final, so waiting does not help.
    [
      "401",
      () => Response.json({ error: "invalid_client" }, { status: 401 }),
      ["failed", nextDay, "oauth_invalid_client"],
    ],
  ];
  for (const [name, answer, expected] of cases) {
    const store = recordingStore([dueSchedule(envelope)]);
    const paths: string[] = [];
    const result = await runSender(store, {
      ...senderConfig(key),
      fetcher: async (input) => {
        paths.push(new URL(String(input)).pathname);
        return answer();
      },
    });
    equal(paths, ["/token"], `${name}: no Gmail request`);
    equal(outcomes(store), [["schedule-1", ...expected]], name);
    equal(
      [result.deferred, result.failed],
      expected[0] === "deferred" ? [1, 0] : [0, 1],
      `${name}: run totals`,
    );
    equal(store.reconnects, [], `${name}: the account stays connected`);
  }
});

// Audit DB-11.
Deno.test("a completion that fails twice is retried without sending again", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([dueSchedule(envelope)]);
  const attempts: unknown[] = [];
  store.complete = async (value) => {
    attempts.push(value);
    if (attempts.length < 3) throw new Error("database connection dropped");
    store.completed.push(value);
  };
  let sends = 0;
  const result = await runSender(store, {
    ...senderConfig(key),
    send: async () => {
      sends += 1;
      return "accepted-message";
    },
  });
  equal(sends, 1, "one email");
  equal(attempts.length, 3, "three attempts");
  equal(attempts[1], attempts[0], "a retry names the same claim and outcome");
  equal(attempts[2], attempts[0], "so does the last one");
  equal([result.sent, result.failed], [1, 0], "the send counts as sent");
  equal(store.failureLogs, [], "nothing is logged as failed");
});

Deno.test("a completion is given up after three attempts", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const store = recordingStore([dueSchedule(envelope)]);
  let attempts = 0;
  store.complete = async () => {
    attempts += 1;
    throw new Error("database is down");
  };
  await runSender(store, { ...senderConfig(key), send: async () => "message" });
  equal(attempts, 3, "three attempts");
  equal(
    store.failureLogs,
    [
      {
        scheduleId: "schedule-1",
        claimId: "claim-1",
        scheduledFor: "2026-10-14T17:00:00.000Z",
        errorCode: "post_send_store_failed",
      },
    ],
    "the unknown outcome is logged once, against the claim",
  );
});

// Audit DB-06.
Deno.test("the run deadline releases schedules it did not start", async () => {
  const { envelope, key } = await nodeEncryptedToken();
  const start = justAfterDue().getTime();
  let elapsed = 0;
  const store = recordingStore(
    ["one", "two", "three", "four"].map((id) => ({
      ...dueSchedule(envelope),
      schedule_id: id,
    })),
  );
  const calls: string[] = [];
  store.reclaimStaleSending = async () => {
    calls.push("reclaim");
    return [];
  };
  store.claimReconnectNotices = async () => {
    calls.push("notices");
    return [];
  };
  const releases: string[] = [];
  store.complete = async (value) => {
    if (value.scheduleId === "four") {
      releases.push(value.scheduleId);
      throw new Error("database connection dropped");
    }
    store.completed.push(value);
  };
  const sends: string[] = [];
  const result = await runSender(store, {
    ...senderConfig(key),
    resendApiKey: "resend-test-key",
    reconnectEmailFrom: "notices@example.test",
    now: () => new Date(start + elapsed),
    send: async (schedule) => {
      sends.push((schedule as ClaimedSchedule).schedule_id);
      elapsed += 45_000;
      return "message";
    },
  });
  equal(sends, ["one", "two"], "no send starts after 90 seconds");
  equal(
    outcomes(store),
    [
      ["one", "sent", "2026-10-15T17:00:00.000Z", null],
      ["two", "sent", "2026-10-15T17:00:00.000Z", null],
      ["three", "deferred", "2026-10-14T17:00:00.000Z", "run_deadline"],
    ],
    "a schedule that was not started keeps its date and is due at once",
  );
  equal(releases, ["four"], "a release is tried once");
  equal(calls, [], "no notices or recovery start after the deadline");
  equal(
    [result.claimed, result.sent, result.deferred, result.failed],
    [4, 2, 1, 1],
    "run totals",
  );
  equal(store.heartbeats.length, 1, "the run is still recorded");
});

Deno.test("a hung Resend request times out after 10 seconds and is retried later", async () => {
  const { store, state } = noticeStore();
  const realTimeout = AbortSignal.timeout;
  const timeouts: number[] = [];
  AbortSignal.timeout = (milliseconds: number) => {
    timeouts.push(milliseconds);
    return AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  };
  try {
    const result = await runSender(store, {
      ...noticeConfig("https://resend.example.test/emails"),
      // Like fetch, settles only when the signal aborts.
      fetcher: (_input, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) reject(signal.reason);
        }),
    });
    equal(result.notices_failed, 1, "the notice counts as failed");
  } finally {
    AbortSignal.timeout = realTimeout;
  }
  equal(timeouts, [10_000], "a 10 second limit");
  equal(
    state.failures,
    [{ id: "notice-1", errorCode: "resend_network_error" }],
    "a code Postgres accepts",
  );
  equal(state.queue[0].status, "queued", "the notice stays queued for a retry");
});
