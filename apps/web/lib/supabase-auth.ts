import "server-only";

/** A hung Auth service must not hold the user's request open. */
const AUTH_TIMEOUT_MS = 10_000;

export interface SignedInUser {
  id: string;
  email: string;
  /** When the Supabase user was created; absent when Supabase did not say. */
  createdAt?: string;
}
export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}
export interface SupabaseAdmin {
  deleteUser(userId: string): Promise<void>;
}

export function createSupabaseAdmin(config: {
  url: string;
  secretKey: string;
  fetcher?: typeof fetch;
}): SupabaseAdmin {
  const fetcher = config.fetcher ?? fetch;
  return {
    async deleteUser(userId) {
      const response = await fetcher(
        config.url + "/auth/v1/admin/users/" + encodeURIComponent(userId),
        {
          method: "DELETE",
          headers: {
            apikey: config.secretKey,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
        },
      );
      if (!response.ok) throw new Error("Account deletion failed");
    },
  };
}

/**
 * Supabase Auth could not answer: a network failure, a 429, a 5xx or a reply
 * that makes no sense. It says nothing about the credentials that were sent,
 * so nobody should be signed out because of it.
 */
export class AuthUnavailableError extends Error {
  override name = "AuthUnavailableError";
}

export interface SupabaseAuth {
  exchangeIdToken(idToken: string, nonce: string): Promise<Session>;
  refresh(refreshToken: string): Promise<Session>;
  /** Null when Auth rejects the token; throws when Auth could not answer. */
  getUser(accessToken: string): Promise<SignedInUser | null>;
}

export function createSupabaseAuth(config: {
  url: string;
  publishableKey: string;
  fetcher?: typeof fetch;
  now?: () => number;
}): SupabaseAuth {
  const fetcher = config.fetcher ?? fetch;
  const now = config.now ?? Date.now;
  // Upstream errors are replaced, never wrapped: they can quote the request.
  async function send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetcher(`${config.url}/auth/v1${path}`, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
      });
    } catch {
      throw new AuthUnavailableError("Auth is unreachable");
    }
  }
  async function readObject(
    response: Response,
  ): Promise<Record<string, unknown>> {
    const data: unknown = await response.json().catch(() => null);
    if (!data || typeof data !== "object")
      throw new AuthUnavailableError("Auth sent an unreadable reply");
    return data as Record<string, unknown>;
  }
  async function token(grant: string, body: object): Promise<Session> {
    const response = await send(`/token?grant_type=${grant}`, {
      method: "POST",
      headers: {
        apikey: config.publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    // Only these say the credential itself was refused.
    if ([400, 401, 403].includes(response.status))
      throw new Error("Sign-in failed");
    if (!response.ok) throw new AuthUnavailableError("Sign-in failed");
    const data = await readObject(response);
    if (
      typeof data.access_token !== "string" ||
      !data.access_token ||
      typeof data.refresh_token !== "string" ||
      !data.refresh_token ||
      typeof data.expires_in !== "number" ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0
    )
      throw new AuthUnavailableError("Sign-in failed");
    // Never put Google's provider tokens in the Supabase session cookie.
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: now() + data.expires_in * 1000,
    };
  }
  return {
    exchangeIdToken: (idToken, nonce) =>
      token("id_token", { provider: "google", id_token: idToken, nonce }),
    refresh: (refreshToken) =>
      token("refresh_token", { refresh_token: refreshToken }),
    async getUser(accessToken) {
      const response = await send("/user", {
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok)
        throw new AuthUnavailableError("Auth could not check the user");
      const data = await readObject(response);
      if (
        typeof data.id !== "string" ||
        !data.id ||
        typeof data.email !== "string" ||
        !data.email
      )
        return null;
      return {
        id: data.id,
        email: data.email,
        ...(typeof data.created_at === "string" &&
        !Number.isNaN(Date.parse(data.created_at))
          ? { createdAt: data.created_at }
          : {}),
      };
    },
  };
}
