import {
  nextSendAtFor,
  pauseInvalidRule,
  releaseClaims,
  settle,
} from "./claims.ts";
import { decryptRefreshToken } from "./crypto.ts";
import { GmailError, sendSchedule } from "./gmail.ts";
import { deliverReconnectNotices, requestReconnect } from "./reconnect.ts";
import { reportRun } from "./reporting.ts";
import type {
  ClaimedSchedule,
  ScheduleOutcome,
  SenderConfig,
  SenderRun,
  SenderStore,
} from "./sender-types.ts";

export type {
  ClaimedSchedule,
  ReconnectNotice,
  SenderConfig,
  SenderStore,
} from "./sender-types.ts";

/**
 * No new work starts after this. Hosted functions are stopped after 150
 * seconds on the free plan; the rest is for the send in progress and for
 * handing back claims that were not reached.
 */
const RUN_BUDGET_MS = 90_000;
const MINUTE_MS = 60_000;
const QUOTA_RETRY_MS = 60 * MINUTE_MS;
/** Google's token endpoint was unavailable, so no email was attempted. */
const TOKEN_RETRY_MS = 15 * MINUTE_MS;

export async function runSender(
  store: SenderStore,
  config: SenderConfig,
): Promise<Record<string, number | string>> {
  const run = startRun(store, config);
  const { counts } = run;
  try {
    await sendDueSchedules(run);
    await deliverReconnectNotices(run);
    // Recovery runs last. A stale rule can be slow enough to exhaust the
    // worker's CPU limit, which no try/catch can contain, so new sends and
    // reconnect notices must already be done.
    await recoverStaleClaims(run);
    return {
      claimed: counts.claimed,
      sent: counts.sent,
      failed: counts.failed,
      deferred: counts.deferred,
      notices_sent: counts.noticesSent,
      notices_failed: counts.noticesFailed,
    };
  } finally {
    await reportRun(run);
  }
}

function startRun(store: SenderStore, config: SenderConfig): SenderRun {
  const now = config.now ?? (() => new Date());
  const startedAt = now();
  return {
    store,
    config,
    now,
    startedAt,
    outOfTime: () => now().getTime() - startedAt.getTime() >= RUN_BUDGET_MS,
    counts: {
      claimed: 0,
      sent: 0,
      failed: 0,
      deferred: 0,
      noticesSent: 0,
      noticesFailed: 0,
    },
    reconnectConnections: new Set(),
  };
}

async function sendDueSchedules(run: SenderRun): Promise<void> {
  const schedules = await run.store.claim(50);
  run.counts.claimed += schedules.length;
  for (const [index, schedule] of schedules.entries()) {
    if (run.outOfTime()) {
      await releaseClaims(run, schedules.slice(index));
      break;
    }
    const outcome = await processSchedule(run, schedule);
    run.counts[outcome] += 1;
  }
}

async function processSchedule(
  run: SenderRun,
  schedule: ClaimedSchedule,
): Promise<ScheduleOutcome> {
  if (run.reconnectConnections.has(schedule.gmail_connection_id))
    return requestReconnect(run, schedule);

  // Evaluate the rule before sending: a bad rule must not send an email
  // whose outcome cannot be recorded.
  let nextSendAt: string | null;
  try {
    nextSendAt = nextSendAtFor(schedule, run.now());
  } catch {
    return pauseInvalidRule(run, schedule);
  }

  let messageId: string;
  try {
    messageId = await sendEmail(run.config, schedule);
  } catch (error) {
    return handleSendError(run, schedule, nextSendAt, error);
  }
  return settle(
    run,
    schedule,
    { status: "sent", nextSendAt, messageId },
    "post_send_store_failed",
  );
}

async function sendEmail(
  config: SenderConfig,
  schedule: ClaimedSchedule,
): Promise<string> {
  const refreshToken = await decryptRefreshToken(
    schedule.encrypted_refresh_token,
    config.key,
    schedule.user_id,
  );
  const send = config.send ?? sendSchedule;
  return await send(schedule, refreshToken, {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    ...(config.fetcher ? { fetcher: config.fetcher } : {}),
  });
}

function handleSendError(
  run: SenderRun,
  schedule: ClaimedSchedule,
  nextSendAt: string | null,
  error: unknown,
): Promise<ScheduleOutcome> {
  const { code, outcome } =
    error instanceof GmailError
      ? error
      : { code: "sender_internal_error", outcome: "unknown" };

  if (outcome === "invalid_grant") {
    run.reconnectConnections.add(schedule.gmail_connection_id);
    return requestReconnect(run, schedule);
  }

  if (outcome === "defer") {
    const delay =
      code === "gmail_quota_deferred" ? QUOTA_RETRY_MS : TOKEN_RETRY_MS;
    const retryAt = new Date(run.now().getTime() + delay).toISOString();
    return settle(
      run,
      schedule,
      { status: "deferred", nextSendAt: retryAt, errorCode: code },
      "deferred_store_failed",
    );
  }

  return settle(
    run,
    schedule,
    { status: "failed", nextSendAt, errorCode: code },
    "failed_store_failed",
  );
}

/** Closes claims whose run died. The email may have gone out: never resend. */
async function recoverStaleClaims(run: SenderRun): Promise<void> {
  let recovered: ClaimedSchedule[] = [];
  try {
    if (!run.outOfTime())
      recovered = await run.store.reclaimStaleSending("10 minutes");
  } catch {
    console.error("sender stale-claim recovery failed", {
      errorCode: "stale_recovery_store_failed",
    });
  }
  run.counts.claimed += recovered.length;
  for (const schedule of recovered) {
    // Recovery can take these again in 10 minutes.
    if (run.outOfTime()) break;
    const outcome = await expireClaim(run, schedule);
    run.counts[outcome] += 1;
  }
}

async function expireClaim(
  run: SenderRun,
  schedule: ClaimedSchedule,
): Promise<ScheduleOutcome> {
  let nextSendAt: string | null;
  try {
    nextSendAt = nextSendAtFor(schedule, run.now());
  } catch {
    return pauseInvalidRule(run, schedule);
  }
  return settle(
    run,
    schedule,
    { status: "failed", nextSendAt, errorCode: "claim_expired" },
    "claim_expired_store_failed",
  );
}
