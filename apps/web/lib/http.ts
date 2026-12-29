import "server-only";

export function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : null;
}

export function cookieHeader(
  name: string,
  value: string,
  origin: string,
  maxAge: number,
): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${new URL(origin).protocol === "https:" ? "; Secure" : ""}`;
}

export function redirectResponse(origin: string, path: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL(path, origin).toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function sameOrigin(request: Request, origin: string): boolean {
  return request.headers.get("origin") === origin;
}

/** The answer to a form post that fails `sameOrigin`. */
export function forbiddenOrigin(): Response {
  return new Response("Request origin is not allowed", {
    status: 403,
    headers: { "Cache-Control": "no-store" },
  });
}

export const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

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
