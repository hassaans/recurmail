import { redirect } from "next/navigation";
import AppShell from "../../../../components/AppShell";
import ScheduleEditor from "../../../../components/ScheduleEditor";
import { requireSignedIn } from "../../../../lib/page-auth";
import { senderAccounts } from "../../../../lib/schedule-summary";

export const metadata = {
  title: "New schedule | RecurMail",
  robots: { index: false, follow: false },
};

export default async function NewSchedulePage() {
  const { user, connections } = await requireSignedIn("/schedules/new");
  if (!connections.some((connection) => connection.status === "connected"))
    redirect("/dashboard");
  return (
    <AppShell email={user.email} active="schedules">
      <ScheduleEditor
        userEmail={user.email}
        accounts={senderAccounts(connections)}
      />
    </AppShell>
  );
}
