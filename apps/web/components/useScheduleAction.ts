import { useRouter } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import type { ScheduleRow } from "../lib/schedules";
import type { ToastMessage } from "./Toast";

export type ScheduleAction = "pause" | "resume";

/** A failed request, carrying the server's own message when it sent one. */
class RequestFailed extends Error {
  constructor(
    readonly status: number,
    readonly serverMessage: string | null,
    fallback: string,
  ) {
    super(serverMessage ?? fallback);
  }
}

export function schedulePath(id: string, action?: ScheduleAction) {
  const base = `/api/schedules/${encodeURIComponent(id)}`;
  return action ? `${base}/${action}` : base;
}

/** Calls the schedule API. Null when the response has no body. */
export async function scheduleRequest<Result = { schedule?: ScheduleRow }>(
  path: string,
  method: "POST" | "DELETE",
): Promise<Result | null> {
  const response = await fetch(path, { method, credentials: "same-origin" });
  if (!response.ok) {
    let serverMessage: string | null = null;
    try {
      const body = (await response.json()) as {
        error?: { message?: unknown };
      };
      if (typeof body.error?.message === "string")
        serverMessage = body.error.message;
    } catch (cause) {
      console.error(cause);
    }
    throw new RequestFailed(
      response.status,
      serverMessage,
      `${method} ${path} failed with ${response.status}`,
    );
  }
  return response.status === 204 ? null : ((await response.json()) as Result);
}

/**
 * What to tell the user after a failure. A 4xx carries the server's reason,
 * such as the sender needing a reconnect. A 5xx message says nothing useful,
 * and anything else is most likely the network.
 */
export function failureAdvice(cause: unknown): string {
  return cause instanceof RequestFailed &&
    cause.status < 500 &&
    cause.serverMessage
    ? `${cause.serverMessage}.`
    : "Check your connection and try again.";
}

/** “Subject” could not be paused, and why. */
export function actionFailure(
  subject: string,
  action: ScheduleAction,
  cause: unknown,
): string {
  return `“${subject}” could not be ${
    action === "pause" ? "paused" : "resumed"
  }. ${failureAdvice(cause)}`;
}

/**
 * Pausing and resuming one schedule, for the dashboard list and the history
 * page: the request, the toast that reports it, and refreshing the server
 * components that show schedule data.
 */
export function useScheduleAction() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  function refresh() {
    startRefresh(() => router.refresh());
  }

  /** Never rejects. `onDone` gets the updated row before success is shown. */
  async function runAction(
    schedule: { id: string; subject: string },
    action: ScheduleAction,
    onDone?: (row: ScheduleRow | undefined) => void | Promise<void>,
  ) {
    setToast(null);
    try {
      const result = await scheduleRequest(
        schedulePath(schedule.id, action),
        "POST",
      );
      await onDone?.(result?.schedule);
      setToast({
        tone: "success",
        text: `${action === "pause" ? "Paused" : "Resumed"} “${schedule.subject}”.`,
      });
      refresh();
    } catch (cause) {
      console.error(cause);
      setToast({
        tone: "error",
        text: actionFailure(schedule.subject, action, cause),
      });
    }
  }

  return { toast, setToast, dismissToast, refreshing, refresh, runAction };
}
