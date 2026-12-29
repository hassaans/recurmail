// The send_log table: a user's own send history.

export async function listSendLog({ req, url, reply, identity }) {
  if (!identity || req.headers.apikey !== "fake-publishable-key") {
    return reply(401, { error: "unauthorized" });
  }
  if (url.searchParams.get("user_id") !== `eq.${identity.user.id}`)
    return reply(403, { error: "caller owner filter required" });
  const columns = (url.searchParams.get("select") ?? "").split(",");
  if (columns.join(",") !== "id,scheduled_for,attempted_at,status,error_code")
    return reply(400, { error: "send history projection is not allowed" });
  if (url.searchParams.get("order") !== "attempted_at.desc,id.asc")
    return reply(400, { error: "send history order is required" });
  const scheduleId = url.searchParams.get("schedule_id");
  if (!scheduleId?.startsWith("eq."))
    return reply(400, { error: "schedule id filter is required" });
  return reply(
    200,
    identity.scenario.sendLogs
      .filter(
        (row) =>
          row.user_id === identity.user.id &&
          `eq.${row.schedule_id}` === scheduleId,
      )
      .sort(
        (a, b) =>
          b.attempted_at.localeCompare(a.attempted_at) ||
          a.id.localeCompare(b.id),
      )
      .map((row) =>
        Object.fromEntries(columns.map((column) => [column, row[column]])),
      ),
  );
}
