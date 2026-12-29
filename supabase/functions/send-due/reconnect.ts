import { logStoreFailure } from "./claims.ts";
import type {
  ClaimedSchedule,
  ReconnectNotice,
  ScheduleOutcome,
  SenderConfig,
  SenderRun,
} from "./sender-types.ts";

const RESEND_TIMEOUT_MS = 10_000;

/** Marks the account as needing reconnection and queues the notice email. */
export async function requestReconnect(
  run: SenderRun,
  schedule: ClaimedSchedule,
): Promise<ScheduleOutcome> {
  try {
    await run.store.reconnect({
      scheduleId: schedule.schedule_id,
      userId: schedule.user_id,
      connectionId: schedule.gmail_connection_id,
      scheduledFor: schedule.scheduled_for,
      recipient: schedule.google_email,
      reconnectUrl: `${run.config.appUrl.replace(/\/$/, "")}/dashboard?gmail=failed`,
    });
  } catch {
    await logStoreFailure(run, schedule, "reconnect_store_failed");
  }
  return "failed";
}

export async function deliverReconnectNotices(run: SenderRun): Promise<void> {
  const { store, config, counts } = run;
  // The notices stay queued for the next run.
  if (run.outOfTime()) return;

  const apiKey = config.resendApiKey?.trim() || "";
  const from = config.reconnectEmailFrom?.trim() || "";
  if (!apiKey || !from) {
    console.error("reconnect notice dispatch skipped", {
      errorCode: apiKey
        ? "reconnect_email_from_missing"
        : "resend_api_key_missing",
    });
    return;
  }

  let notices: ReconnectNotice[] = [];
  try {
    notices = await store.claimReconnectNotices(20);
  } catch {
    console.error("reconnect notice claim failed", {
      errorCode: "notice_claim_store_failed",
    });
    counts.noticesFailed += 1;
  }
  for (const notice of notices) {
    // A claimed notice returns to the queue after 10 minutes.
    if (run.outOfTime()) break;
    const errorCode = await emailNotice(config, notice, apiKey, from);
    const delivered = await recordNotice(run, notice, errorCode);
    if (delivered) counts.noticesSent += 1;
    else counts.noticesFailed += 1;
  }
}

/** Returns an error code, or undefined once Resend accepts the email. */
async function emailNotice(
  config: SenderConfig,
  notice: ReconnectNotice,
  apiKey: string,
  from: string,
): Promise<string | undefined> {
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
          subject: "Reconnect Gmail, then resume your RecurMail schedules",
          text: `Your schedules are paused because Google access stopped working. Reconnect Gmail here: ${link}\n\nReconnecting restores the account, but paused schedules stay paused until you resume them on your dashboard.`,
          html: `<p>Your schedules are paused because Google access stopped working. Reconnect Gmail here:</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>Reconnecting restores the account, but paused schedules stay paused until you resume them on your dashboard.</p>`,
        }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      },
    );
    return response.ok ? undefined : `resend_http_${response.status}`;
  } catch {
    return "resend_network_error";
  }
}

/** Returns true only if the notice was sent and stored as sent. */
async function recordNotice(
  { store }: SenderRun,
  notice: ReconnectNotice,
  errorCode: string | undefined,
): Promise<boolean> {
  try {
    if (errorCode) await store.markReconnectNoticeFailed(notice.id, errorCode);
    else await store.markReconnectNoticeSent(notice.id);
    return !errorCode;
  } catch {
    console.error("reconnect notice store operation failed", {
      noticeId: notice.id,
      errorCode: errorCode
        ? "notice_failure_store_failed"
        : "notice_sent_store_failed",
    });
    return false;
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
