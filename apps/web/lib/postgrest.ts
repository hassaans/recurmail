import "server-only";

/** A hung database must not hold the user's request open. */
export const POSTGREST_TIMEOUT_MS = 10_000;

export type Row = Record<string, unknown>;

/**
 * PostgREST access with one API key. The response comes back whatever its
 * status, so each store keeps its own error type. An access token makes the
 * request run as that user, under row level security.
 */
export function createPostgrest(config: {
  url: string;
  apiKey: string;
  fetcher?: typeof fetch;
}) {
  const fetcher = config.fetcher ?? fetch;
  return function send(
    path: string,
    request: {
      method: "GET" | "POST" | "PATCH" | "DELETE";
      params?: Record<string, string>;
      body?: object;
      accessToken?: string;
      prefer?: "return=minimal" | "return=representation";
      timeoutMs?: number;
    },
  ): Promise<Response> {
    const { method, params, body, accessToken, prefer } = request;
    const url = new URL(`/rest/v1/${path}`, config.url);
    url.search = new URLSearchParams(params).toString();
    return fetcher(url.toString(), {
      method,
      headers: {
        apikey: config.apiKey,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(request.timeoutMs ?? POSTGREST_TIMEOUT_MS),
    });
  };
}

/** Whether a response body is what a table request returns: a list of rows. */
export const isRowList = (body: unknown): body is Row[] =>
  Array.isArray(body) &&
  body.every((row) => row && typeof row === "object" && !Array.isArray(row));
