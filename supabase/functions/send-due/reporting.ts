import type { SenderRun, SenderStore } from "./sender-types.ts";

type FailureMetrics = Awaited<
  ReturnType<NonNullable<SenderStore["failureMetrics"]>>
>;

/** Reports the failure rate and records the run's heartbeat row. */
export async function reportRun(run: SenderRun): Promise<void> {
  const { store, config, counts } = run;
  const finishedAt = run.now();
  let failureMetrics: FailureMetrics | null = null;
  try {
    if (store.failureMetrics) failureMetrics = await store.failureMetrics();
  } catch (error) {
    console.error("sender failure-rate query failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  if (typeof failureMetrics?.rate === "number")
    store.reportFailureRate?.(failureMetrics.rate);

  // Runs that claimed nothing and sent no notices leave no row behind.
  const idle =
    counts.claimed === 0 &&
    counts.noticesSent === 0 &&
    counts.noticesFailed === 0;
  if (idle && !config.recordIdleRun) return;

  // This runs in a `finally`, where throwing would fail a good run or replace
  // the error that ended a bad one.
  try {
    await store.heartbeat({
      id: crypto.randomUUID(),
      startedAt: run.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      claimed: counts.claimed,
      sent: counts.sent,
      failed: counts.failed,
      deferred: counts.deferred,
      noticesSent: counts.noticesSent,
      noticesFailed: counts.noticesFailed,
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
