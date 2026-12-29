import "server-only";
import { createHash } from "node:crypto";
import { type ServerAnalytics, tokenIdentity } from "./analytics-server";
import { decryptRefreshToken, encryptRefreshToken } from "./crypto";
import {
  cookieHeader,
  forbiddenOrigin,
  readCookie,
  redirectResponse,
  safeReturnTo,
  sameOrigin,
} from "./http";
import { createOAuthState, randomToken } from "./oauth-state";
import { reportFailure } from "./report-error";
import {
  AuthUnavailableError,
  type Session,
  type SignedInUser,
} from "./supabase-auth";

const stateOwner = "auth-state";
export const SESSION_COOKIE = "rm_session";

interface SignInAuth {
  exchangeIdToken(idToken: string, nonce: string): Promise<Session>;
  refresh(refreshToken: string): Promise<Session>;
  getUser(accessToken: string): Promise<SignedInUser | null>;
}

/** How recently Supabase must have created the user for a sign-in to count as their sign-up. */
const NEW_USER_WINDOW = 10 * 60_000;

interface GoogleSignIn {
  authorizationUrl(input: {
    redirectUri: string;
    state: string;
    challenge: string;
    nonceHash: string;
  }): string;
  exchangeCode(
    code: string,
    redirectUri: string,
    verifier: string,
  ): Promise<string>;
}

const unavailablePage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign-in is briefly unavailable | RecurMail</title>
</head>
<body>
<h1>Sign-in is briefly unavailable</h1>
<p>We couldn't renew your session just now. You haven't been signed out.</p>
<p><a href="/dashboard">Try again</a></p>
</body>
</html>
`;

export function sessionCookie(
  session: Session,
  key: string,
  origin: string,
): string {
  return cookieHeader(
    SESSION_COOKIE,
    encryptRefreshToken(JSON.stringify(session), key, "session"),
    origin,
    30 * 24 * 60 * 60,
  );
}

export function readSession(request: Request, key: string): Session | null {
  const encrypted = readCookie(request, SESSION_COOKIE);
  if (!encrypted) return null;
  try {
    const data = JSON.parse(decryptRefreshToken(encrypted, key, "session"));
    if (
      typeof data.accessToken !== "string" ||
      !data.accessToken ||
      typeof data.refreshToken !== "string" ||
      !data.refreshToken ||
      !Number.isFinite(data.expiresAt)
    )
      return null;
    return {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      expiresAt: data.expiresAt,
    };
  } catch (error) {
    reportFailure("auth_session_failed", error);
    return null;
  }
}

export function createAuthHandlers(config: {
  origin: string;
  key: string;
  auth: SignInAuth;
  google: GoogleSignIn;
  analytics?: ServerAnalytics;
  now?: () => number;
}) {
  const now = config.now ?? Date.now;
  const oauthState = createOAuthState({
    cookie: "rm_auth_state",
    origin: config.origin,
    key: config.key,
    now,
  });
  function failure() {
    return redirectResponse(config.origin, "/dashboard?auth=failed");
  }
  // The dashboard sends every expired session to /auth/refresh, so redirecting
  // back there with the old cookie still set would loop until Auth recovers.
  function unavailable() {
    return new Response(unavailablePage, {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Retry-After": "30",
      },
    });
  }
  // A sign-in is a sign-up when the user has no attribution row yet and
  // Supabase created the account moments ago. Users from before analytics
  // existed get an attribution row dated from their creation, but no
  // sign-up event, the first time they come back.
  async function recordSignIn(request: Request, user: SignedInUser) {
    if (!config.analytics) return;
    const createdAt = user.createdAt ? Date.parse(user.createdAt) : null;
    const recent = createdAt === null || now() - createdAt < NEW_USER_WINDOW;
    const created = await config.analytics.recordSignup(
      request,
      user,
      user.createdAt,
    );
    await config.analytics.track(
      request,
      created && recent ? "signup_completed" : "login_completed",
      { userId: user.id, userEmail: user.email },
    );
  }
  // A successful refresh has already used up the old refresh token, so the new
  // session is dropped only when Auth says it is no good. If Auth cannot
  // answer, the dashboard checks the user again on the next request.
  async function rejected(session: Session): Promise<boolean> {
    try {
      return !(await config.auth.getUser(session.accessToken));
    } catch (error) {
      reportFailure("auth_refresh_user_check_failed", error);
      return false;
    }
  }
  return {
    async signin(): Promise<Response> {
      try {
        const nonce = randomToken();
        const { state, challenge, setCookie } = oauthState.start(stateOwner, {
          nonce,
        });
        const response = redirectResponse(
          config.origin,
          config.google.authorizationUrl({
            redirectUri: `${config.origin}/auth/callback`,
            state,
            challenge,
            nonceHash: createHash("sha256").update(nonce).digest("hex"),
          }),
        );
        response.headers.append("Set-Cookie", setCookie);
        return response;
      } catch (error) {
        reportFailure("auth_signin_failed", error);
        return failure();
      }
    },
    async callback(request: Request): Promise<Response> {
      try {
        const saved = oauthState.read(request, stateOwner);
        const params = new URL(request.url).searchParams;
        const code = params.get("code");
        if (typeof saved?.nonce !== "string" || params.get("error") || !code)
          return oauthState.clear(failure());
        const redirectUri = `${config.origin}/auth/callback`;
        const idToken = await config.google.exchangeCode(
          code,
          redirectUri,
          saved.verifier,
        );
        const session = await config.auth.exchangeIdToken(idToken, saved.nonce);
        const user = await config.auth.getUser(session.accessToken);
        if (!user) return oauthState.clear(failure());
        const response = oauthState.clear(
          redirectResponse(config.origin, "/dashboard"),
        );
        response.headers.append(
          "Set-Cookie",
          sessionCookie(session, config.key, config.origin),
        );
        await recordSignIn(request, user);
        return response;
      } catch (error) {
        reportFailure("auth_callback_failed", error);
        return oauthState.clear(failure());
      }
    },
    async refresh(request: Request): Promise<Response> {
      try {
        const session = readSession(request, config.key);
        if (!session) throw new Error("Sign-in required");
        const refreshed = await config.auth.refresh(session.refreshToken);
        if (await rejected(refreshed)) throw new Error("Sign-in required");
        const requested = new URL(request.url).searchParams.get("returnTo");
        const validated = requested ? safeReturnTo(requested) : null;
        const target =
          validated && !validated.startsWith("/auth/")
            ? validated
            : "/dashboard";
        const response = redirectResponse(config.origin, target);
        response.headers.append(
          "Set-Cookie",
          sessionCookie(refreshed, config.key, config.origin),
        );
        return response;
      } catch (error) {
        reportFailure("auth_refresh_failed", error);
        if (error instanceof AuthUnavailableError) return unavailable();
        const response = failure();
        response.headers.append(
          "Set-Cookie",
          cookieHeader(SESSION_COOKIE, "", config.origin, 0),
        );
        return response;
      }
    },
    // Sign-out only runs from a same-origin form post, like every other
    // mutating route, so a cross-site page cannot log the user out. It clears
    // the encrypted session cookie and lands on the homepage.
    async signout(request: Request): Promise<Response> {
      if (!sameOrigin(request, config.origin)) return forbiddenOrigin();
      const response = redirectResponse(config.origin, "/");
      response.headers.append(
        "Set-Cookie",
        cookieHeader(SESSION_COOKIE, "", config.origin, 0),
      );
      const user = tokenIdentity(readSession(request, config.key)?.accessToken);
      await config.analytics?.track(request, "signed_out", {
        userId: user?.id,
        userEmail: user?.email,
      });
      return response;
    },
  };
}
