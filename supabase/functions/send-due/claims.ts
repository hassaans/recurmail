import { nextOccurrence } from "@recurmail/core";
import type {
  ClaimedSchedule,
  ScheduleOutcome,
  SenderRun,
  SenderStore,
} from "./sender-types.ts";

const COMPLETE_ATTEMPTS = 3;
const COMPLETE_BACKOFF_MS = 200;

type Completion = Omit<
  Parameters<SenderStore["complete"]>[0],
  "scheduleId" | "claimId" | "scheduledFor"
>;

// Dates missed while the sender was down are skipped, not sent in a burst:
// a late schedule sends once and moves to its next future date. Counting
// from the claimed date first keeps the spacing of an INTERVAL rule that has
// no DTSTART.
export function nextSendAtFor(
  schedule: ClaimedSchedule,
  at: Date,
): string | null {
  const { rrule, timezone } = schedule;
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
}

// Repeating a completion is safe: the database keeps one row per claim.
async function complete(
  { store }: SenderRun,
  schedule: ClaimedSchedule,
  completion: Completion,
  attempts = COMPLETE_ATTEMPTS,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await store.complete({
        scheduleId: schedule.schedule_id,
        claimId: schedule.claim_id,
        scheduledFor: schedule.scheduled_for,
        ...completion,
      });
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, COMPLETE_BACKOFF_MS * attempt),
      );
    }
  }
}

export async function logStoreFailure(
  { store }: SenderRun,
  schedule: ClaimedSchedule,
  errorCode: string,
): Promise<void> {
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
}

/**
 * Completes a claim. If the result cannot be stored, the schedule counts as
 * failed and `storeErrorCode` is recorded instead.
 */
export async function settle(
  run: SenderRun,
  schedule: ClaimedSchedule,
  completion: Completion,
  storeErrorCode: string,
): Promise<ScheduleOutcome> {
  try {
    await complete(run, schedule, completion);
    return completion.status;
  } catch {
    await logStoreFailure(run, schedule, storeErrorCode);
    return "failed";
  }
}

// A null nextSendAt pauses the schedule, so a rule that cannot be evaluated
// leaves `sending` instead of being reclaimed on every run.
export function pauseInvalidRule(
  run: SenderRun,
  schedule: ClaimedSchedule,
): Promise<ScheduleOutcome> {
  console.error("sender schedule rule could not be evaluated", {
    scheduleId: schedule.schedule_id,
    errorCode: "invalid_rule",
  });
  return settle(
    run,
    schedule,
    { status: "failed", nextSendAt: null, errorCode: "invalid_rule" },
    "invalid_rule_store_failed",
  );
}

// Schedules this run claimed but never started are due again at once. Left
// in `sending`, recovery would write them off as expired.
export async function releaseClaims(
  run: SenderRun,
  unstarted: ClaimedSchedule[],
): Promise<void> {
  console.warn("sender run deadline reached", {
    errorCode: "run_deadline",
    released: unstarted.length,
  });
  await Promise.all(
    unstarted.map(async (schedule) => {
      try {
        await complete(
          run,
          schedule,
          {
            status: "deferred",
            nextSendAt: schedule.scheduled_for,
            errorCode: "run_deadline",
          },
          1,
        );
        run.counts.deferred += 1;
      } catch {
        run.counts.failed += 1;
        console.error("sender claim could not be released", {
          scheduleId: schedule.schedule_id,
          errorCode: "release_store_failed",
        });
      }
    }),
  );
}
