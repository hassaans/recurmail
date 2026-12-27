import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import AppShell from "../../../../../components/AppShell";
import ScheduleEditor from "../../../../../components/ScheduleEditor";
import { configuredRuntime } from "../../../../../lib/runtime";
import { senderAccounts } from "../../../../../lib/schedule-summary";

export const metadata = {
  title: "Edit schedule | RecurMail",
  robots: { index: false, follow: false },
};

export default async function EditSchedulePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const runtime = configuredRuntime();
  const requestHeaders = await headers();
  const state = runtime
    ? await runtime.dashboard(
        new Request("http://schedules.internal", { headers: requestHeaders }),
      )
    : { kind: "signed_out" as const };
  if (
    !runtime ||
    state.kind !== "signed_in" ||
    !state.connections.some((connection) => connection.status === "connected")
  )
    redirect("/dashboard");
  // Only a missing schedule stops here. Any other failure is left to the
  // editor, which loads the schedule itself and offers a retry.
  const response = await runtime.schedules.get(
    new Request(`http://schedules.internal/api/schedules/${id}`, {
      headers: requestHeaders,
    }),
    id,
  );
  if (response.status === 404) notFound();
  return (
    <AppShell email={state.user.email} active="schedules">
      <ScheduleEditor
        scheduleId={id}
        userEmail={state.user.email}
        accounts={senderAccounts(state.connections)}
      />
    </AppShell>
  );
}
