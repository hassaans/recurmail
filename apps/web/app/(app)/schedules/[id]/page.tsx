import { notFound } from "next/navigation";
import AppShell from "../../../../components/AppShell";
import controls from "../../../../components/controls.module.css";
import ScheduleHistory from "../../../../components/ScheduleHistory";
import { requireSignedIn } from "../../../../lib/page-auth";
import { finishedInfo } from "../../../../lib/schedule-finished";
import { senderAccounts } from "../../../../lib/schedule-summary";
import type { ScheduleRow, SendHistoryRow } from "../../../../lib/schedules";

export const metadata = {
  title: "Send history | RecurMail",
  robots: { index: false, follow: false },
};

export default async function ScheduleHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { runtime, user, connections, pageRequest } = await requireSignedIn(
    `/schedules/${id}`,
  );
  const accounts = senderAccounts(connections);

  const [scheduleResponse, historyResponse] = await Promise.all([
    runtime.schedules.get(pageRequest(`/api/schedules/${id}`), id),
    runtime.schedules.history(pageRequest(`/api/schedules/${id}/history`), id),
  ]);
  if (scheduleResponse.status === 404 || historyResponse.status === 404)
    notFound();

  let schedule: ScheduleRow | null = null;
  let history: SendHistoryRow[] = [];
  if (scheduleResponse.ok && historyResponse.ok) {
    const [scheduleResult, historyResult] = (await Promise.all([
      scheduleResponse.json(),
      historyResponse.json(),
    ])) as [{ schedule?: ScheduleRow }, { history?: SendHistoryRow[] }];
    schedule = scheduleResult.schedule ?? null;
    history = historyResult.history ?? [];
  } else {
    console.error(
      "[ERROR] schedule_history_load_failed",
      scheduleResponse.status,
      historyResponse.status,
    );
  }

  // The history is already loaded, so the sent count for a finished COUNT
  // schedule comes for free.
  const finished = schedule
    ? finishedInfo(
        schedule,
        new Date(),
        history.filter((entry) => entry.status === "sent").length,
      )
    : null;

  return (
    <AppShell email={user.email} active="schedules">
      {schedule ? (
        <ScheduleHistory
          schedule={schedule}
          history={history}
          accounts={accounts}
          finished={finished}
        />
      ) : (
        <p className={controls.error} role="alert">
          Send history could not be loaded. Refresh to try again.
        </p>
      )}
    </AppShell>
  );
}
