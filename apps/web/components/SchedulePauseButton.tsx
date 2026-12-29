"use client";

import { useState } from "react";
import type { ScheduleRow } from "../lib/schedules";
import controls from "./controls.module.css";
import Toast from "./Toast";
import { useScheduleAction } from "./useScheduleAction";

type SchedulePauseButtonProps = {
  scheduleId: string;
  subject: string;
  status: ScheduleRow["status"];
};

// Pause or resume from the history page. Props are plain data so the server
// page can render it; after a successful change it refreshes the server
// component so the status pill and next send update in place.
export default function SchedulePauseButton({
  scheduleId,
  subject,
  status,
}: SchedulePauseButtonProps) {
  const [requesting, setRequesting] = useState(false);
  const { toast, dismissToast, refreshing, runAction } = useScheduleAction();
  const action = status === "active" ? "pause" : "resume";
  const pending = requesting || refreshing;

  async function run() {
    setRequesting(true);
    await runAction({ id: scheduleId, subject }, action);
    setRequesting(false);
  }

  return (
    <>
      <button
        className={status === "paused" ? controls.primary : controls.secondary}
        type="button"
        disabled={pending || status === "sending"}
        onClick={run}
      >
        {pending ? (
          <>
            <span className={controls.spinner} aria-hidden="true" />
            {action === "pause" ? "Pausing…" : "Resuming…"}
          </>
        ) : action === "pause" ? (
          "Pause"
        ) : (
          "Resume"
        )}
      </button>
      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}
