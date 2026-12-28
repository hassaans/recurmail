import type { SenderStore } from "./engine.ts";
import { captureFailureRate } from "./sentry.ts";

const STORE_TIMEOUT_MS = 10_000;

export function createStore(
  url: string,
  secretKey: string,
  fetcher: typeof fetch = fetch,
): SenderStore {
  const base = `${url.replace(/\/$/, "")}/rest/v1`;
  async function rpc<T>(
    name: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const response = await fetcher(`${base}/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: secretKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Supabase RPC ${name} failed (${response.status})`);
    }
    return (await response.json()) as T;
  }
  async function rpcVoid(
    name: string,
    args: Record<string, unknown>,
  ): Promise<void> {
    const response = await fetcher(`${base}/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: secretKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Supabase RPC ${name} failed (${response.status})`);
    }
  }
  async function failureMetrics() {
    const result = await rpc<{
      failed_last_hour: number;
      attempted_last_hour: number;
      failure_rate_last_hour: number;
    }>("get_admin_metrics", {});
    return {
      failed: result.failed_last_hour,
      attempted: result.attempted_last_hour,
      rate: result.failure_rate_last_hour,
    };
  }
  return {
    failureMetrics,
    reportFailureRate: (rate) =>
      captureFailureRate(rate, Deno.env.get("SENTRY_DSN")),
    claim: (limit) => rpc("claim_due_schedules", { p_limit: limit }),
    claimReconnectNotices: (limit) =>
      rpc("claim_reconnect_email_outbox", { p_limit: limit }),
    markReconnectNoticeSent: async (id) => {
      await rpcVoid("mark_reconnect_email_sent", { p_notice_id: id });
    },
    markReconnectNoticeFailed: async (id, errorCode) => {
      await rpcVoid("mark_reconnect_email_failed", {
        p_notice_id: id,
        p_error_code: errorCode,
      });
    },
    reclaimStaleSending: (olderThan) =>
      rpc("reclaim_stale_sending", { p_older_than: olderThan }),
    recordFailure: async (input) => {
      await rpcVoid("record_sender_failure", {
        p_schedule_id: input.scheduleId,
        p_scheduled_for: input.scheduledFor,
        p_error_code: input.errorCode,
        p_claim_id: input.claimId,
      });
    },
    complete: async (input) => {
      await rpcVoid("complete_due_schedule", {
        p_schedule_id: input.scheduleId,
        p_scheduled_for: input.scheduledFor,
        p_status: input.status,
        p_next_send_at: input.nextSendAt,
        p_message_id: input.messageId ?? null,
        p_error_code: input.errorCode ?? null,
        p_claim_id: input.claimId,
      });
    },
    reconnect: async (input) => {
      await rpcVoid("mark_gmail_reconnect_needed", {
        p_schedule_id: input.scheduleId,
        p_user_id: input.userId,
        p_connection_id: input.connectionId,
        p_scheduled_for: input.scheduledFor,
        p_recipient: input.recipient,
        p_reconnect_url: input.reconnectUrl,
      });
    },
    heartbeat: async (input) => {
      const response = await fetcher(`${base}/sender_heartbeats`, {
        method: "POST",
        headers: {
          apikey: secretKey,
          "content-type": "application/json",
          prefer: "return=minimal",
        },
        body: JSON.stringify({
          id: input.id,
          started_at: input.startedAt,
          finished_at: input.finishedAt,
          claimed_count: input.claimed,
          sent_count: input.sent,
          failed_count: input.failed,
          deferred_count: input.deferred,
          notices_sent: input.noticesSent,
          notices_failed: input.noticesFailed,
          failure_rate_last_hour: input.failureRateLastHour,
          failed_last_hour: input.failedLastHour,
          attempted_last_hour: input.attemptedLastHour,
        }),
        signal: AbortSignal.timeout(STORE_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(
          `Supabase heartbeat insert failed (${response.status})`,
        );
      }
    },
  };
}
