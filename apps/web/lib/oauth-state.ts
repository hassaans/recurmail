import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { decryptRefreshToken, encryptRefreshToken } from "./crypto";
import { cookieHeader, readCookie } from "./http";

const STATE_LIFETIME_MS = 600_000;

export const randomToken = () => randomBytes(32).toString("base64url");

/**
 * The state and PKCE verifier of an OAuth redirect, kept in an encrypted
 * cookie until Google sends the browser back. `owner` is bound to the envelope
 * as associated data, so a cookie sealed for one owner cannot be read as
 * another's.
 */
export function createOAuthState(config: {
  cookie: string;
  origin: string;
  key: string;
  now: () => number;
}) {
  const { cookie, origin, key, now } = config;
  return {
    /** Starts a flow. `extra` comes back from `read` with the verifier. */
    start(owner: string, extra: Record<string, string | null>) {
      const state = randomToken();
      const verifier = randomToken();
      const envelope = encryptRefreshToken(
        JSON.stringify({
          ...extra,
          state,
          verifier,
          expiresAt: now() + STATE_LIFETIME_MS,
        }),
        key,
        owner,
      );
      return {
        state,
        challenge: createHash("sha256").update(verifier).digest("base64url"),
        setCookie: cookieHeader(
          cookie,
          envelope,
          origin,
          STATE_LIFETIME_MS / 1000,
        ),
      };
    },
    /**
     * What `start` saved, or null when the cookie is missing, expired or for
     * another state than the callback's. Throws when the envelope was altered
     * or sealed for another owner.
     */
    read(
      request: Request,
      owner: string,
    ): (Record<string, unknown> & { verifier: string }) | null {
      const envelope = readCookie(request, cookie);
      if (!envelope) return null;
      const saved = JSON.parse(decryptRefreshToken(envelope, key, owner));
      return saved.state &&
        saved.state === new URL(request.url).searchParams.get("state") &&
        typeof saved.verifier === "string" &&
        /^[A-Za-z0-9_-]{43}$/.test(saved.verifier) &&
        Number.isFinite(saved.expiresAt) &&
        saved.expiresAt > now()
        ? saved
        : null;
    },
    clear(response: Response): Response {
      response.headers.append(
        "Set-Cookie",
        cookieHeader(cookie, "", origin, 0),
      );
      return response;
    },
  };
}
