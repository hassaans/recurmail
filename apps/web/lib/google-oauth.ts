import "server-only";

/** A hung OAuth endpoint must not hold the user's request open. */
export const GOOGLE_OAUTH_TIMEOUT_MS = 10_000;
export const GOOGLE_TOKEN_ORIGIN = "https://oauth2.googleapis.com";

/**
 * Google answers with JSON, but an outage can put an HTML error page in front
 * of it. A body that is not a JSON object reads as empty, so callers reach
 * their own typed error. A timeout or dropped connection still throws.
 */
export async function readGoogleJson(
  response: Response,
): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
  return body && typeof body === "object"
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * The local provider a browser test points at, or undefined to use Google.
 * Deployed builds always use Google.
 */
export function testOrigin(
  value: string | undefined,
  name: string,
): string | undefined {
  if (!value || process.env.NODE_ENV === "production") return undefined;
  const endpoint = URL.canParse(value) ? new URL(value) : null;
  if (
    endpoint?.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(endpoint.hostname) ||
    endpoint.origin !== value
  )
    throw new Error(`${name} must be a loopback origin`);
  return endpoint.origin;
}

/** A form POST to one of Google's OAuth endpoints. */
export function postGoogleForm(
  fetcher: typeof fetch,
  url: string,
  fields: Record<string, string>,
): Promise<Response> {
  return fetcher(url, {
    method: "POST",
    body: new URLSearchParams(fields),
    cache: "no-store",
    signal: AbortSignal.timeout(GOOGLE_OAUTH_TIMEOUT_MS),
  });
}

/** Google's token response for an authorization code, or null when it refused. */
export async function exchangeGoogleCode(
  config: {
    fetcher: typeof fetch;
    tokenOrigin: string;
    clientId: string;
    clientSecret: string;
  },
  code: string,
  redirectUri: string,
  verifier: string,
): Promise<Record<string, unknown> | null> {
  const response = await postGoogleForm(
    config.fetcher,
    `${config.tokenOrigin}/token`,
    {
      code,
      code_verifier: verifier,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    },
  );
  const body = await readGoogleJson(response);
  return response.ok ? body : null;
}
