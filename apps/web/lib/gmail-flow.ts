import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { ServerAnalytics } from "./analytics-server";
import {
  ConnectionAddressConflictError,
  ConnectionLimitError,
  type ConnectionStore,
  isConnectionId,
  MAX_GMAIL_CONNECTIONS,
  mayRevokeGrant,
} from "./connections";
import { decryptRefreshToken, encryptRefreshToken } from "./crypto";
import type { GoogleProvider, GrantedAccount } from "./google";
import { cookieHeader, readCookie, redirectResponse, sameOrigin } from "./http";
import { reportFailure } from "./report-error";
import type { SignedInUser } from "./supabase-auth";

export interface Identity {
  user: SignedInUser;
  accessToken: string;
}
export type Authenticate = (request: Request) => Promise<Identity | null>;
const stateCookie = "rm_gmail_state";
const stateLifetime = 600_000;
const noticeCookie = "rm_gmail_notice";
const noticeLifetime = 60_000;

// Kept apart from the OAuth state and the stored tokens, which are bound to
// the bare user id, so none of the three can stand in for another.
const noticeOwner = (userId: string) => `gmail-notice:${userId}`;

/**
 * The address a redirect to `/dashboard?gmail=<status>` acted on. It travels in
 * an encrypted cookie because URLs end up in server logs. Null when the cookie
 * is missing, expired, altered, another user's or about another outcome: the
 * notice then uses its wording without an address, so none of these is a fault.
 */
export function readGmailNotice(
  request: Request,
  key: string,
  userId: string,
  status: string,
  now = Date.now(),
): string | null {
  const envelope = readCookie(request, noticeCookie);
  if (!envelope) return null;
  try {
    const saved = JSON.parse(
      decryptRefreshToken(envelope, key, noticeOwner(userId)),
    );
    return saved.status === status &&
      typeof saved.email === "string" &&
      Number.isFinite(saved.expiresAt) &&
      saved.expiresAt > now
      ? saved.email
      : null;
  } catch {
    return null;
  }
}

export function createGmailHandlers(config: {
  origin: string;
  key: string;
  authenticate: Authenticate;
  store: ConnectionStore;
  google: GoogleProvider;
  analytics?: ServerAnalytics;
  now?: () => number;
}) {
  const now = config.now ?? Date.now;
  const callbackUri = `${config.origin}/api/gmail/callback`;
  const track: ServerAnalytics["track"] = async (request, event, input) =>
    config.analytics?.track(request, event, input);
  // Without an account to name, a cookie left by an earlier redirect is dropped.
  function result(
    request: Request,
    status: string,
    account?: { userId: string; email: string },
  ): Response {
    const response = redirectResponse(
      config.origin,
      `/dashboard?gmail=${status}`,
    );
    if (account)
      response.headers.append(
        "Set-Cookie",
        cookieHeader(
          noticeCookie,
          encryptRefreshToken(
            JSON.stringify({
              status,
              email: account.email,
              expiresAt: now() + noticeLifetime,
            }),
            config.key,
            noticeOwner(account.userId),
          ),
          config.origin,
          noticeLifetime / 1000,
        ),
      );
    else if (readCookie(request, noticeCookie) !== null)
      response.headers.append(
        "Set-Cookie",
        cookieHeader(noticeCookie, "", config.origin, 0),
      );
    return response;
  }
  const signIn = () =>
    redirectResponse(config.origin, "/dashboard?auth=required");
  const forbidden = () =>
    new Response("Request origin is not allowed", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  function clearState(response: Response) {
    response.headers.append(
      "Set-Cookie",
      cookieHeader(stateCookie, "", config.origin, 0),
    );
    return response;
  }
  // The connection to reconnect, if the form named one. Anything else means
  // "add another account".
  async function requestedConnectionId(
    request: Request,
  ): Promise<string | null> {
    if (
      !request.headers
        .get("content-type")
        ?.startsWith("application/x-www-form-urlencoded")
    )
      return null;
    const form = await request.formData();
    const id = form.get("id");
    return typeof id === "string" && isConnectionId(id) ? id : null;
  }
  return {
    async connect(request: Request): Promise<Response> {
      if (!sameOrigin(request, config.origin)) return forbidden();
      try {
        const identity = await config.authenticate(request);
        if (!identity) return signIn();
        const connectionId = await requestedConnectionId(request);
        const connections = await config.store.list(
          identity.user.id,
          identity.accessToken,
        );
        const reconnecting = connectionId
          ? connections.find((connection) => connection.id === connectionId)
          : undefined;
        if (!reconnecting && connections.length >= MAX_GMAIL_CONNECTIONS)
          return result(request, "limit");
        await track(request, "gmail_connect_started", {
          userId: identity.user.id,
          userEmail: identity.user.email,
          properties: {
            reconnect: Boolean(reconnecting),
            account_count: connections.length,
          },
        });
        const state = randomBytes(32).toString("base64url");
        const verifier = randomBytes(32).toString("base64url");
        const envelope = encryptRefreshToken(
          JSON.stringify({
            state,
            verifier,
            hint: reconnecting?.google_email ?? null,
            expiresAt: now() + stateLifetime,
          }),
          config.key,
          identity.user.id,
        );
        const response = redirectResponse(
          config.origin,
          config.google.authorizationUrl({
            redirectUri: callbackUri,
            state,
            ...(reconnecting ? { email: reconnecting.google_email } : {}),
            challenge: createHash("sha256")
              .update(verifier)
              .digest("base64url"),
          }),
        );
        response.headers.append(
          "Set-Cookie",
          cookieHeader(
            stateCookie,
            envelope,
            config.origin,
            stateLifetime / 1000,
          ),
        );
        return response;
      } catch (error) {
        reportFailure("gmail_connect_failed", error);
        return result(request, "failed");
      }
    },
    async callback(request: Request): Promise<Response> {
      let granted: GrantedAccount | undefined;
      // Kept outside the try so a failure after sign-in is checked is still
      // recorded against the account.
      let user: SignedInUser | undefined;
      try {
        const identity = await config.authenticate(request);
        if (!identity) return clearState(signIn());
        user = identity.user;
        const envelope = readCookie(request, stateCookie);
        if (!envelope) return clearState(result(request, "failed"));
        // The envelope is bound to the signed-in user id through the cipher's
        // associated data, so another user's cookie cannot complete this flow.
        const saved = JSON.parse(
          decryptRefreshToken(envelope, config.key, identity.user.id),
        );
        const params = new URL(request.url).searchParams;
        if (
          !saved.state ||
          typeof saved.verifier !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(saved.verifier) ||
          saved.state !== params.get("state") ||
          !Number.isFinite(saved.expiresAt) ||
          saved.expiresAt <= now()
        )
          return clearState(result(request, "failed"));
        if (params.get("error")) {
          const denied = params.get("error") === "access_denied";
          await track(
            request,
            denied ? "gmail_connect_denied" : "gmail_connect_failed",
            {
              userId: identity.user.id,
              userEmail: identity.user.email,
              properties: { reason: "google" },
            },
          );
          return clearState(result(request, denied ? "denied" : "failed"));
        }
        const code = params.get("code");
        if (!code) return clearState(result(request, "failed"));
        granted = await config.google.exchangeCode(
          code,
          callbackUri,
          saved.verifier,
        );
        // The account comes from the ID token Google returned with the grant,
        // so a user who picked a different account than the one hinted gets
        // that account connected, and the notice names it. Its stable id keys
        // the row, so the same account under a new address keeps its row.
        await config.store.save({
          user_id: identity.user.id,
          google_sub: granted.sub,
          google_email: granted.email,
          is_workspace: granted.isWorkspace,
          encrypted_refresh_token: encryptRefreshToken(
            granted.refreshToken,
            config.key,
            identity.user.id,
          ),
          status: "connected",
          connected_at: new Date(now()).toISOString(),
        });
        await track(request, "gmail_connected", {
          userId: identity.user.id,
          userEmail: identity.user.email,
          properties: {
            workspace: granted.isWorkspace,
            reconnect: typeof saved.hint === "string",
          },
        });
        return clearState(
          result(request, "connected", {
            userId: identity.user.id,
            email: granted.email,
          }),
        );
      } catch (error) {
        // The account cap and an address already held by another of the
        // user's Google accounts are outcomes the user acts on, not faults.
        let status = "failed";
        if (error instanceof ConnectionLimitError) status = "limit";
        else if (error instanceof ConnectionAddressConflictError)
          status = "address_in_use";
        if (status === "failed") reportFailure("gmail_callback_failed", error);
        await track(request, "gmail_connect_failed", {
          userId: user?.id ?? null,
          userEmail: user?.email ?? null,
          properties: { reason: status },
        });
        // A grant that could not be persisted must not remain active at
        // Google, unless a stored connection depends on it: a reconnect that
        // failed to save leaves the old token in place, and it still works.
        if (granted) {
          const { refreshToken, sub, email } = granted;
          const unused = await mayRevokeGrant(() =>
            config.store.isGoogleAccountStored({
              google_sub: sub,
              google_email: email,
            }),
          );
          if (unused) {
            try {
              await config.google.revoke(refreshToken);
            } catch (error) {
              reportFailure("gmail_compensating_revocation_failed", error);
            }
          }
        }
        return clearState(
          result(
            request,
            status,
            status === "address_in_use" && user && granted
              ? { userId: user.id, email: granted.email }
              : undefined,
          ),
        );
      }
    },
    async disconnect(request: Request): Promise<Response> {
      if (!sameOrigin(request, config.origin)) return forbidden();
      try {
        const identity = await config.authenticate(request);
        if (!identity) return signIn();
        const userId = identity.user.id;
        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!isConnectionId(id)) return result(request, "disconnect_failed");
        // Pause first so a revocation outage cannot leave future sends active.
        await config.store.pauseSchedules(userId, id);
        const credential = await config.store.readCredential(userId, id);
        // Already gone: a repeated submit has nothing left to revoke.
        if (!credential) return result(request, "disconnected");
        const token = decryptRefreshToken(
          credential.encrypted_refresh_token,
          config.key,
          userId,
        );
        // Another user can have connected the same Google account. Revoking
        // would end their connection too, so only this row is removed.
        const unshared = await mayRevokeGrant(async () => {
          const accounts = await config.store.readGoogleAccounts(userId);
          const account = accounts.find((row) => row.id === id.toLowerCase());
          return config.store.isGoogleAccountStored(
            account ?? {
              google_sub: null,
              google_email: credential.google_email,
            },
            userId,
          );
        });
        if (unshared) await config.google.revoke(token);
        await config.store.delete(userId, id);
        await track(request, "gmail_disconnected", {
          userId,
          userEmail: identity.user.email,
        });
        return clearState(
          result(request, "disconnected", {
            userId,
            email: credential.google_email,
          }),
        );
      } catch (error) {
        reportFailure("gmail_disconnect_failed", error);
        // Retain the encrypted credential until revocation succeeds, allowing retry.
        return result(request, "disconnect_failed");
      }
    },
  };
}
