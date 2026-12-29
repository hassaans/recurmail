import { notFound, redirect } from "next/navigation";
import AppShell from "../../../../../components/AppShell";
import ScheduleEditor from "../../../../../components/ScheduleEditor";
import { requireSignedIn } from "../../../../../lib/page-auth";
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
  const { runtime, user, connections, pageRequest } = await requireSignedIn(
    `/schedules/${id}/edit`,
  );
  if (!connections.some((connection) => connection.status === "connected"))
    redirect("/dashboard");
  // Only a missing schedule stops here. Any other failure is left to the
  // editor, which loads the schedule itself and offers a retry.
  const response = await runtime.schedules.get(
    pageRequest(`/api/schedules/${id}`),
    id,
  );
  if (response.status === 404) notFound();
  return (
    <AppShell email={user.email} active="schedules">
      <ScheduleEditor
        scheduleId={id}
        userEmail={user.email}
        accounts={senderAccounts(connections)}
      />
    </AppShell>
  );
}
