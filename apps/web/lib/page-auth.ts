import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { configuredRuntime } from "./runtime";

/** Resolves `returnTo` against a host that cannot exist, to catch other hosts. */
const INTERNAL_ORIGIN = "http://page.internal";

/**
 * The path and query of a page on this site, or null for anything a browser
 * could read as another site: absolute URLs, `//host`, `/\host`, `/.//host`.
 */
export function safeReturnTo(returnTo: string): string | null {
  if (!returnTo.startsWith("/")) return null;
  try {
    const url = new URL(returnTo, INTERNAL_ORIGIN);
    if (url.origin !== INTERNAL_ORIGIN || url.pathname.startsWith("//"))
      return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/**
 * Sends an expired session to be renewed. The refresh route does not read
 * `returnTo` yet and always lands on the dashboard. When it does, it must
 * check the value again, because anyone can write that URL.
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
