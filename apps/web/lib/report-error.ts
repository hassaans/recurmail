import "server-only";
import { scrubSentryEvent } from "@recurmail/core";
import * as Sentry from "@sentry/nextjs";

/** The HTTP status our storage and Gmail errors keep from the failed response. */
function upstreamStatus(error: unknown): { upstream_status?: number } {
  return error instanceof Error &&
    "status" in error &&
    typeof error.status === "number"
    ? { upstream_status: error.status }
    : {};
}

/**
 * Reports a failure the caller has caught and recovered from. The log line
 * holds the event name and `extra`, never the error, whose message can quote
 * an address or a provider's answer. Sentry gets the error itself, and
 * beforeSend filters its message there, so the event name travels as a tag.
 * `extra` is for codes and ids. Never throws: callers are already handling a
 * failure and still owe the user a response.
 */
export function reportFailure(
  event: string,
  error?: unknown,
  extra?: Record<string, unknown>,
): void {
  let details: string[] = [];
  try {
    if (extra) details = [JSON.stringify(scrubSentryEvent(extra))];
  } catch {
    // Details that cannot be serialized must not cost the log line.
  }
  console.error(`[ERROR] ${event}`, ...details);
  try {
    Sentry.captureException(error instanceof Error ? error : new Error(event), {
      tags: { ...upstreamStatus(error), event },
      fingerprint: ["{{ default }}", event],
      ...(extra ? { extra } : {}),
    });
  } catch {
    // The log line above still records the failure.
  }
}
