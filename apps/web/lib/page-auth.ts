import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeReturnTo } from "./http";
import { configuredRuntime } from "./runtime";

/** Resolves relative page requests against a host that cannot exist. */
const INTERNAL_ORIGIN = "http://page.internal";

export { safeReturnTo };

/**
 * Sends an expired session to be renewed and back to `returnTo` when safe.
 * `/auth/refresh` validates `returnTo` again because anyone can write that URL.
 */
export function redirectToRefresh(returnTo?: string): never {
  const path = returnTo === undefined ? null : safeReturnTo(returnTo);
  redirect(
    path
      ? `/auth/refresh?returnTo=${encodeURIComponent(path)}`
      : "/auth/refresh",
  );
}

/** Who is asking for this page, for pages that also render signed out. */
export async function readPageSession() {
  const runtime = configuredRuntime();
  const requestHeaders = await headers();
  /** A request carrying the visitor's cookies, for calling route handlers. */
  const pageRequest = (path = "/") =>
    new Request(`${INTERNAL_ORIGIN}${path}`, { headers: requestHeaders });
  const state = runtime
    ? await runtime.dashboard(pageRequest())
    : { kind: "signed_out" as const };
  return { runtime, state, pageRequest };
}

/**
 * The signed-in user, or a redirect. The dashboard explains the signed-out and
 * unavailable states, so both go there.
 */
export async function requireSignedIn(returnTo: string) {
  const { runtime, state, pageRequest } = await readPageSession();
  if (state.kind === "refresh") redirectToRefresh(returnTo);
  if (!runtime || state.kind !== "signed_in") redirect("/dashboard");
  return {
    runtime,
    user: state.user,
    connections: state.connections,
    pageRequest,
  };
}
