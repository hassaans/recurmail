import { nextOccurrence } from "@recurmail/core";
import { decryptRefreshToken } from "./crypto.ts";
import { GmailError, type GmailSchedule, sendSchedule } from "./gmail.ts";

const RESEND_TIMEOUT_MS = 10_000;
/**
 * No new work starts after this. Hosted functions are stopped after 150
 * seconds on the free plan; the rest is for the send in progress and for
 * handing back claims that were not reached.
 */
const RUN_BUDGET_MS = 90_000;
const COMPLETE_ATTEMPTS = 3;
const COMPLETE_BACKOFF_MS = 200;
const MINUTE_MS = 60_000;
const QUOTA_RETRY_MS = 60 * MINUTE_MS;
/** Google's token endpoint was unavailable, so no email was attempted. */
const TOKEN_RETRY_MS = 15 * MINUTE_MS;

export type ClaimedSchedule = GmailSchedule & {
  schedule_id: string;
  /** Names this claim, so a later claim or edit is not overwritten. */
  claim_id: string;
  user_id: string;
  /** The Gmail account this schedule sends from. */
  gmail_connection_id: string;
  scheduled_for: string;
  encrypted_refresh_token: string;
  rrule: string;
  timezone: string;
};

export type ReconnectNotice = {
  id: string;
  recipient: string;
  reconnect_url: string;
  attempts: number;
};

export type SenderStore = {
  claim(limit: number): Promise<ClaimedSchedule[]>;
  claimReconnectNotices(limit: number): Promise<ReconnectNotice[]>;
  markReconnectNoticeSent(id: string): Promise<void>;
  markReconnectNoticeFailed(id: string, errorCode: string): Promise<void>;
  reclaimStaleSending(olderThan: string): Promise<ClaimedSchedule[]>;
  recordFailure(input: {
    scheduleId: string;
    claimId: string;
    scheduledFor: string;
    errorCode: string;
  }): Promise<void>;
  complete(input: {
    scheduleId: string;
    claimId: string;
    scheduledFor: string;
    status: "sent" | "failed" | "deferred";
    nextSendAt: string | null;
    messageId?: string;
    errorCode?: string;
  }): Promise<void>;
  reconnect(input: {
    scheduleId: string;
    userId: string;
    connectionId: string;
    scheduledFor: string;
    recipient: string;
    reconnectUrl: string;
  }): Promise<void>;
  failureMetrics?(): Promise<{
    failed: number;
    attempted: number;
    rate: number;
  }>;
  reportFailureRate?(rate: number): void;
  heartbeat(input: {
    id: string;
    startedAt: string;
    finishedAt: string;
    claimed: number;
    sent: number;
    failed: number;
    deferred: number;
    noticesSent: number;
    noticesFailed: number;
    failureRateLastHour: number | null;
    failedLastHour: number | null;
    attemptedLastHour: number | null;
  }): Promise<void>;
};

export type SenderConfig = {
  key: string;
  clientId: string;
  clientSecret: string;
  appUrl: string;
  now?: () => Date;
  send?: typeof sendSchedule;
  fetcher?: typeof fetch;
  resendApiKey?: string;
  reconnectEmailFrom?: string;
  resendEndpoint?: string;
  // Write a heartbeat row even when the run found nothing to do. The daily
  // keepalive sets this so the project still gets one database write a day.
  recordIdleRun?: boolean;
};

export async function runSender(
  store: SenderStore,
  config: SenderConfig,
): Promise<Record<string, number | string>> {
  const now = config.now ?? (() => new Date());
  const startedAt = now();
  let schedules: ClaimedSchedule[] = [];
  let recovered: ClaimedSchedule[] = [];
  let sent = 0;
  let failed = 0;
  let deferred = 0;
  let noticesSent = 0;
  let noticesFailed = 0;
  const send = config.send ?? sendSchedule;
  // Accounts whose refresh token Google rejected during this run. Later
  // claims for the same account are failed without another send attempt,
  // while the user's other accounts keep sending.
  const reconnectConnections = new Set<string>();

  const errorCodeFor = (error: unknown): string =>
    error instanceof GmailError ? error.code : "sender_internal_error";
  const logStoreFailure = async (
    schedule: ClaimedSchedule,
    errorCode: string,
  ): Promise<void> => {
    console.error("sender schedule store operation failed", {
      scheduleId: schedule.schedule_id,
      errorCode,
    });
    try {
      await store.recordFailure({
        scheduleId: schedule.schedule_id,
        claimId: schedule.claim_id,
        scheduledFor: schedule.scheduled_for,
        errorCode,
      });
    } catch {
      console.error("sender failure record could not be persisted", {
        scheduleId: schedule.schedule_id,
        errorCode: "failure_log_store_failed",
      });
    }
  };

  const outOfTime = (): boolean =>
    now().getTime() - startedAt.getTime() >= RUN_BUDGET_MS;

  // Dates missed while the sender was down are skipped, not sent in a burst:
  // a late schedule sends once and moves to its next future date. Counting
  // from the claimed date first keeps the spacing of an INTERVAL rule that has
  // no DTSTART.
  const nextSendAtFor = (schedule: ClaimedSchedule): string | null => {
    const { rrule, timezone } = schedule;
    const at = now();
    const following = nextOccurrence(
      rrule,
      timezone,
      new Date(schedule.scheduled_for),
    );
    const next =
      following && following <= at
        ? nextOccurrence(rrule, timezone, at)
        : following;
    return next?.toISOString() ?? null;
  };

  // Repeating a completion is safe: the database keeps one row per claim.
  const complete = async (
    schedule: ClaimedSchedule,
    outcome: Omit<
      Parameters<SenderStore["complete"]>[0],
      "scheduleId" | "claimId" | "scheduledFor"
    >,
    attempts = COMPLETE_ATTEMPTS,
  ): Promise<void> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await store.complete({
          scheduleId: schedule.schedule_id,
          claimId: schedule.claim_id,
          scheduledFor: schedule.scheduled_for,
          ...outcome,
        });
      } catch (error) {
        if (attempt >= attempts) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, COMPLETE_BACKOFF_MS * attempt),
        );
      }
    }
  };

  // Schedules this run claimed but never started are due again at once. Left
  // in `sending`, recovery would write them off as expired.
  const release = async (unstarted: ClaimedSchedule[]): Promise<void> => {
    console.warn("sender run deadline reached", {
      errorCode: "run_deadline",
      released: unstarted.length,
    });
    await Promise.all(
      unstarted.map(async (schedule) => {
        try {
          await complete(
            schedule,
            {
              status: "deferred",
              nextSendAt: schedule.scheduled_for,
              errorCode: "run_deadline",
            },
            1,
          );
          deferred += 1;
        } catch {
          failed += 1;
          console.error("sender claim could not be released", {
            scheduleId: schedule.schedule_id,
            errorCode: "release_store_failed",
          });
        }
      }),
    );
  };
  // A null nextSendAt pauses the schedule, so a rule that cannot be evaluated
  // leaves `sending` instead of being reclaimed on every run.
  const pauseInvalidRule = async (schedule: ClaimedSchedule): Promise<void> => {
    failed += 1;
    console.error("sender schedule rule could not be evaluated", {
      scheduleId: schedule.schedule_id,
      errorCode: "invalid_rule",
    });
    try {
      await complete(schedule, {
        status: "failed",
        nextSendAt: null,
        errorCode: "invalid_rule",
      });
    } catch {
      await logStoreFailure(schedule, "invalid_rule_store_failed");
    }
  };

  try {
    schedules = await store.claim(50);
    for (const [index, schedule] of schedules.entries()) {
      if (outOfTime()) {
        await release(schedules.slice(index));
        break;
      }
      if (reconnectConnections.has(schedule.gmail_connection_id)) {
        try {
          await store.reconnect({
            scheduleId: schedule.schedule_id,
            userId: schedule.user_id,
            connectionId: schedule.gmail_connection_id,
            scheduledFor: schedule.scheduled_for,
            recipient: schedule.google_email,
            reconnectUrl: `${config.appUrl.replace(/\/$/, "")}/dashboard?gmail=failed`,
          });
        } catch {
          await logStoreFailure(schedule, "reconnect_store_failed");
        }
        failed += 1;
        continue;
      }

      // Evaluate the rule before sending: a bad rule must not send an email
      // whose outcome cannot be recorded.
      let nextSendAt: string | null;
      try {
        nextSendAt = nextSendAtFor(schedule);
      } catch {
        await pauseInvalidRule(schedule);
        continue;
      }

      try {
        const refreshToken = await decryptRefreshToken(
          schedule.encrypted_refresh_token,
          config.key,
          schedule.user_id,
        );
        const messageId = await send(schedule, refreshToken, {
          clientId: config.clientId,
          clientSecret: config.clientSecret,
          ...(config.fetcher ? { fetcher: config.fetcher } : {}),
        });
        try {
          await complete(schedule, {
            status: "sent",
            nextSendAt,
            messageId,
          });
          sent += 1;
        } catch {
          failed += 1;
          await logStoreFailure(schedule, "post_send_store_failed");
        }
      } catch (error) {
        if (error instanceof GmailError && error.outcome === "invalid_grant") {
          reconnectConnections.add(schedule.gmail_connection_id);
          try {
            await store.reconnect({
              scheduleId: schedule.schedule_id,
              userId: schedule.user_id,
              connectionId: schedule.gmail_connection_id,
              scheduledFor: schedule.scheduled_for,
              recipient: schedule.google_email,
              reconnectUrl: `${config.appUrl.replace(/\/$/, "")}/dashboard?gmail=failed`,
            });
          } catch {
            await logStoreFailure(schedule, "reconnect_store_failed");
          }
          failed += 1;
          continue;
        }

        if (error instanceof GmailError && error.outcome === "defer") {
          try {
            await complete(schedule, {
              status: "deferred",
              nextSendAt: new Date(
                now().getTime() +
                  (error.code === "gmail_quota_deferred"
                    ? QUOTA_RETRY_MS
                    : TOKEN_RETRY_MS),
              ).toISOString(),
              errorCode: error.code,
            });
            deferred += 1;
          } catch {
            failed += 1;
            await logStoreFailure(schedule, "deferred_store_failed");
          }
          continue;
        }

        const code = errorCodeFor(error);
        try {
          await complete(schedule, {
            status: "failed",
            nextSendAt,
            errorCode: code,
          });
        } catch {
          await logStoreFailure(schedule, "failed_store_failed");
        }
        failed += 1;
      }
    }
    const apiKey = config.resendApiKey?.trim() || "";
    const from = config.reconnectEmailFrom?.trim() || "";
    if (outOfTime()) {
      // The notices stay queued for the next run.
    } else if (!apiKey) {
      console.error("reconnect notice dispatch skipped", {
        errorCode: "resend_api_key_missing",
      });
    } else if (!from) {
      console.error("reconnect notice dispatch skipped", {
        errorCode: "reconnect_email_from_missing",
      });
    } else {
      let notices: ReconnectNotice[] = [];
      try {
        notices = await store.claimReconnectNotices(20);
      } catch {
        console.error("reconnect notice claim failed", {
          errorCode: "notice_claim_store_failed",
        });
        noticesFailed += 1;
      }
      for (const notice of notices) {
        // A claimed notice returns to the queue after 10 minutes.
        if (outOfTime()) break;
        let errorCode: string | undefined;
        try {
          const link = notice.reconnect_url;
          const response = await (config.fetcher ?? fetch)(
            config.resendEndpoint || "https://api.resend.com/emails",
            {
              method: "POST",
              headers: {
                authorization: `Bearer ${apiKey}`,
                "content-type": "application/json",
              },
              body: JSON.stringify({
                from,
                to: [notice.recipient],
                subject:
                  "Reconnect Gmail to keep your RecurMail schedules running",
                text: `Your schedules are paused because Google access stopped working. Reconnect Gmail here: ${link}`,
                html: `<p>Your schedules are paused because Google access stopped working.</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
              }),
              signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
            },
          );
          if (!response.ok) errorCode = `resend_http_${response.status}`;
        } catch {
          errorCode = "resend_network_error";
        }
        if (!errorCode) {
          try {
            await store.markReconnectNoticeSent(notice.id);
            noticesSent += 1;
          } catch {
            errorCode = "notice_sent_store_failed";
            console.error("reconnect notice store operation failed", {
              noticeId: notice.id,
              errorCode,
            });
            noticesFailed += 1;
          }
        }
        if (errorCode && errorCode !== "notice_sent_store_failed") {
          try {
            await store.markReconnectNoticeFailed(notice.id, errorCode);
          } catch {
            console.error("reconnect notice store operation failed", {
              noticeId: notice.id,
              errorCode: "notice_failure_store_failed",
            });
          }
          noticesFailed += 1;
        }
      }
    }

    // Recovery runs last. A stale rule can be slow enough to exhaust the
    // worker's CPU limit, which no try/catch can contain, so new sends and
    // reconnect notices must already be done.
    try {
      if (!outOfTime())
        recovered = await store.reclaimStaleSending("10 minutes");
    } catch {
      console.error("sender stale-claim recovery failed", {
        errorCode: "stale_recovery_store_failed",
      });
    }
    for (const schedule of recovered) {
      // Recovery can take these again in 10 minutes.
      if (outOfTime()) break;
      let nextSendAt: string | null;
      try {
        nextSendAt = nextSendAtFor(schedule);
      } catch {
        await pauseInvalidRule(schedule);
        continue;
      }
      failed += 1;
      try {
        await complete(schedule, {
          status: "failed",
          nextSendAt,
          errorCode: "claim_expired",
        });
      } catch {
        await logStoreFailure(schedule, "claim_expired_store_failed");
      }
    }

    return {
      claimed: schedules.length + recovered.length,
      sent,
      failed,
      deferred,
      notices_sent: noticesSent,
      notices_failed: noticesFailed,
    };
  } finally {
    const finishedAt = now();
    let failureMetrics: {
      failed: number;
      attempted: number;
      rate: number;
    } | null = null;
    try {
      if (store.failureMetrics) failureMetrics = await store.failureMetrics();
    } catch (error) {
      console.error("sender failure-rate query failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (typeof failureMetrics?.rate === "number")
      store.reportFailureRate?.(failureMetrics.rate);
    const idle =
      schedules.length + recovered.length === 0 &&
      noticesSent === 0 &&
      noticesFailed === 0;
    // Runs that claimed nothing and sent no notices leave no row behind.
    if (!idle || config.recordIdleRun) {
      // Throwing from `finally` would fail a good run or replace the error
      // that ended a bad one.
      try {
        await store.heartbeat({
          id: crypto.randomUUID(),
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          claimed: schedules.length + recovered.length,
          sent,
          failed,
          deferred,
          noticesSent,
          noticesFailed,
          failureRateLastHour: failureMetrics?.rate ?? null,
          failedLastHour: failureMetrics?.failed ?? null,
          attemptedLastHour: failureMetrics?.attempted ?? null,
        });
      } catch (error) {
        console.error("sender heartbeat failed", {
          errorCode: "heartbeat_store_failed",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

function escapeHtml(value: string): string {
  const escaped: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(
    /[&<>"']/g,
    (character) => escaped[character] || character,
  );
}
