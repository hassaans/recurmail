"use client";

import { useState } from "react";
import type { SenderAccount } from "../../lib/schedule-summary";
import { TEST_SEND_LIMIT } from "../../lib/test-send-limit";
import styles from "../ScheduleEditor.module.css";
import type { ToastMessage } from "../Toast";

/**
 * The rate-limit message with the retry time in the reader's own time zone.
 * The server's message only says how long to wait; a time of day is only
 * meaningful once the browser knows where the reader is.
 */
function rateLimitMessage(fallback: string, retryAt: unknown): string {
  const at = typeof retryAt === "string" ? new Date(retryAt) : null;
  if (!at || Number.isNaN(at.getTime())) return fallback;
  const time = at.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `You've sent ${TEST_SEND_LIMIT} test emails in the last hour. Try again at ${time}.`;
}

export default function TestSendPanel({
  userEmail,
  accounts,
  sender,
  selectedAccount,
  subject,
  messageEmpty,
  bodyRef,
  setToast,
}: {
  userEmail: string;
  accounts: SenderAccount[];
  sender: string;
  selectedAccount: SenderAccount | undefined;
  subject: string;
  messageEmpty: boolean;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  setToast: (toast: ToastMessage | null) => void;
}) {
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<{
    text: string;
    reconnect: boolean;
  } | null>(null);

  // A test email goes to the signed-in user only, never to the recipients
  // above, and it goes out from the account chosen in the From field.
  const testSender =
    selectedAccount?.status === "connected" ? selectedAccount : null;
  const testHint = !accounts.some((account) => account.status === "connected")
    ? "Connect Gmail to send yourself a test."
    : !selectedAccount
      ? "Choose a Gmail account to send from first."
      : !testSender
        ? `Reconnect ${selectedAccount.email} from your dashboard to send a test from it.`
        : !subject.trim() || messageEmpty
          ? "Add a subject and a message first."
          : null;
  const canSendTest = testHint === null && !testing;

  async function sendTest() {
    if (!canSendTest) return;
    setTestError(null);
    setToast(null);
    setTesting(true);
    // Exactly what save would send: the current draft, unsaved edits
    // included, from the account in the From field.
    const payload = {
      gmail_connection_id: sender,
      subject,
      body_text: bodyRef.current?.innerText ?? "",
      body_html: bodyRef.current?.innerHTML ?? "",
    };
    try {
      const response = await fetch("/api/schedules/test", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        const code: unknown = result?.error?.code;
        const message =
          typeof result?.error?.message === "string"
            ? result.error.message
            : "Could not send the test email";
        if (
          code === "gmail_reconnect_required" ||
          code === "gmail_not_connected"
        )
          setTestError({ text: message, reconnect: true });
        else if (code === "rate_limited")
          setTestError({
            text: rateLimitMessage(message, result?.error?.retry_at),
            reconnect: false,
          });
        else setToast({ tone: "error", text: message });
        return;
      }
      setToast({
        tone: "success",
        text: `Test sent to ${result.sent_to}. Check your inbox.`,
      });
    } catch {
      console.error("[ERROR] test_send_request_failed");
      setToast({
        tone: "error",
        text: "Could not send the test email. Check your connection and try again.",
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className={styles.testSend} data-testid="test-send">
      <div className={styles.testSendRow}>
        <button
          type="button"
          className={`${styles.secondary} ${styles.testSendButton}`}
          onClick={sendTest}
          disabled={testing}
          aria-disabled={canSendTest ? undefined : true}
          aria-busy={testing || undefined}
          aria-describedby="test-send-hint"
        >
          {testing ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              Sending…
            </>
          ) : (
            "Send me a test"
          )}
        </button>
        <p id="test-send-hint" className={styles.testSendHint}>
          {testSender ? (
            <>
              We&apos;ll send it to you at <strong>{userEmail}</strong> from{" "}
              <strong>{testSender.email}</strong>.
            </>
          ) : null}
          {testHint ? (
            <>
              {testSender ? " " : ""}
              {testHint}
            </>
          ) : null}
        </p>
      </div>
      {testError ? (
        <p className={styles.testSendError} role="alert">
          {testError.text}
          {testError.reconnect ? (
            <>
              {" "}
              <a href="/dashboard">Reconnect Gmail</a>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
