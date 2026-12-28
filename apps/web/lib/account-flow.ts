import "server-only";
import type { ServerAnalytics } from "./analytics-server";
import { SESSION_COOKIE } from "./auth-flow";
import { type ConnectionStore, mayRevokeGrant } from "./connections";
import { decryptRefreshToken } from "./crypto";
import type { Authenticate } from "./gmail-flow";
import type { GoogleProvider } from "./google";
import { cookieHeader, redirectResponse, sameOrigin } from "./http";
import { reportFailure } from "./report-error";
import type { SupabaseAdmin } from "./supabase-auth";

export function createAccountHandler(config: {
  origin: string;
  key: string;
  authenticate: Authenticate;
  store: ConnectionStore;
  google: GoogleProvider;
  admin: SupabaseAdmin;
  analytics?: ServerAnalytics;
}) {
  const forbidden = () =>
    new Response("Request origin is not allowed", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  const failed = (event: string, error: unknown) => {
    reportFailure(event, error);
    return redirectResponse(config.origin, "/settings?delete=failed");
  };
  return async function deleteAccount(request: Request): Promise<Response> {
    if (request.method !== "POST")
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "POST", "Cache-Control": "no-store" },
      });
    if (!sameOrigin(request, config.origin)) return forbidden();
    let confirmation: FormData;
    try {
      confirmation = await request.formData();
    } catch {
      return new Response("Confirmation is required", {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (confirmation.get("confirmation") !== "delete")
      return new Response("Type delete to confirm account deletion", {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      });

    try {
      const identity = await config.authenticate(request);
      if (!identity)
        return redirectResponse(config.origin, "/dashboard?auth=required");
      const userId = identity.user.id;
      // Without this list no token is revoked, so deletion can go on: if it
      // then fails, the account still works.
      let accounts: Awaited<ReturnType<ConnectionStore["readGoogleAccounts"]>> =
        [];
      try {
        accounts = await config.store.readGoogleAccounts(userId);
      } catch (error) {
        reportFailure("account_connections_read_failed", error);
      }
      // Pause first, as disconnect does. If the deletion below fails, the
      // account survives with revoked tokens and must not keep sending.
      try {
        for (const account of accounts)
          await config.store.pauseSchedules(userId, account.id);
      } catch (error) {
        return failed("account_schedule_pause_failed", error);
      }
      // Every connected account gets its token revoked, unless another user
      // connected the same Google account and still depends on the grant. One
      // failure does not stop the others, and none of them keeps the account
      // alive: the user asked for deletion, so a revocation outage must not
      // preserve their data.
      for (const account of accounts) {
        const unshared = await mayRevokeGrant(() =>
          config.store.isGoogleAccountStored(account, userId),
        );
        if (!unshared) continue;
        try {
          const credential = await config.store.readCredential(
            userId,
            account.id,
          );
          if (credential)
            await config.google.revoke(
              decryptRefreshToken(
                credential.encrypted_refresh_token,
                config.key,
                userId,
              ),
            );
        } catch (error) {
          reportFailure("account_google_revocation_failed", error);
        }
      }
      try {
        await config.admin.deleteUser(userId);
      } catch (error) {
        return failed("account_user_delete_failed", error);
      }
      // Deleting the user does not delete their analytics events: the foreign
      // key is `on delete set null` (0012_analytics.sql), so past events lose
      // the user id but keep the email snapshot. This event is recorded after
      // the user is gone, so it carries neither.
      await config.analytics?.track(request, "account_deleted", {
        properties: { account_count: accounts.length },
      });
      const response = redirectResponse(config.origin, "/?account=deleted");
      response.headers.append(
        "Set-Cookie",
        cookieHeader(SESSION_COOKIE, "", config.origin, 0),
      );
      return response;
    } catch (error) {
      return failed("account_delete_failed", error);
    }
  };
}
