// Google OAuth: sign-in, Gmail consent, the token exchange and revocation.

import { createHash, randomUUID } from "node:crypto";
import { appOrigin, body } from "./http.mjs";
import {
  codes,
  gmailRefreshTokenFor,
  googleSubFor,
  idTokens,
  scenarios,
} from "./scenarios.mjs";

const gmailScope = "https://www.googleapis.com/auth/gmail.send";
// Connecting asks for send permission plus the identity of the account that
// grants it, so the app can record which account the user actually picked.
const connectScope = `openid email ${gmailScope}`;

// The ID token Google returns alongside the grant, naming the account that
// granted it. Only the claims matter: the app reads them without verifying
// the signature because the token arrives straight from Google over TLS.
function idTokenFor(email, sub = googleSubFor(email)) {
  const segment = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    segment({ alg: "RS256", typ: "JWT" }),
    segment({
      iss: "https://accounts.google.com",
      aud: "fake-google-client",
      sub,
      email,
      email_verified: true,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
    "fake-signature",
  ].join(".");
}

function scenarioFromCookie(req) {
  const id = req.headers.cookie
    ?.split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith("fake_scenario="))
    ?.slice("fake_scenario=".length);
  return scenarios.get(id) ?? null;
}

export async function authorizeSignIn({ req, url, reply, redirect }) {
  const scenario = scenarioFromCookie(req);
  const callback = new URL(url.searchParams.get("redirect_uri"));
  if (
    !scenario ||
    url.searchParams.get("client_id") !== "fake-google-client" ||
    url.searchParams.get("scope") !== "openid email" ||
    url.searchParams.get("response_type") !== "code" ||
    url.searchParams.get("code_challenge_method") !== "S256" ||
    !url.searchParams.get("code_challenge") ||
    !url.searchParams.get("nonce") ||
    !url.searchParams.get("state") ||
    callback.origin !== appOrigin ||
    callback.pathname !== "/auth/callback"
  )
    return reply(400, { error: "unexpected authorization" });
  const code = `fake-secret-auth-code-${randomUUID()}`;
  codes.set(code, {
    kind: "auth",
    scenario,
    user: scenario.owner,
    challenge: url.searchParams.get("code_challenge"),
    nonceHash: url.searchParams.get("nonce"),
    redirectUri: callback.toString(),
  });
  callback.searchParams.set("state", url.searchParams.get("state"));
  callback.searchParams.set("code", code);
  return redirect(callback);
}

export async function authorizeGmail({ req, url, reply, redirect }) {
  // Gmail consent. Adding an account shows Google's chooser, so there is
  // no login_hint; reconnecting names the account and skips the chooser.
  // The granting account is whatever the test queued, else the hinted
  // one, else the signed-in owner's own address.
  const scenario = scenarioFromCookie(req);
  const hint = url.searchParams.get("login_hint");
  const callback = new URL(url.searchParams.get("redirect_uri"));
  if (
    !scenario ||
    url.searchParams.get("scope") !== connectScope ||
    url.searchParams.get("client_id") !== "fake-google-client" ||
    url.searchParams.get("response_type") !== "code" ||
    url.searchParams.get("access_type") !== "offline" ||
    url.searchParams.get("prompt") !==
      (hint ? "consent" : "consent select_account") ||
    url.searchParams.get("include_granted_scopes") !== "false" ||
    url.searchParams.get("code_challenge_method") !== "S256" ||
    !url.searchParams.get("code_challenge") ||
    url.searchParams.has("code_verifier") ||
    !url.searchParams.get("state") ||
    callback.origin !== appOrigin ||
    callback.pathname !== "/api/gmail/callback"
  )
    return reply(400, { error: "unexpected Gmail authorization" });
  const email = scenario.nextGrant?.email ?? hint ?? scenario.owner.email;
  const sub = scenario.nextGrant?.sub ?? googleSubFor(email);
  scenario.nextGrant = null;
  const code = `fake-secret-gmail-code-${randomUUID()}`;
  codes.set(code, {
    kind: "gmail",
    scenario,
    email,
    sub,
    challenge: url.searchParams.get("code_challenge"),
    redirectUri: callback.toString(),
  });
  callback.searchParams.set("state", url.searchParams.get("state"));
  callback.searchParams.set("code", code);
  return redirect(callback);
}

export async function exchangeToken({ req, reply }) {
  const data = new URLSearchParams(await body(req));
  if (data.get("grant_type") === "refresh_token") {
    const scenario = [...scenarios.values()].find((candidate) =>
      [...candidate.gmailRefreshTokens.values()].includes(
        data.get("refresh_token"),
      ),
    );
    if (
      !scenario ||
      scenario.expiredGrant ||
      data.get("client_id") !== "fake-google-client" ||
      data.get("client_secret") !== "fake-google-secret"
    )
      return reply(400, { error: "invalid_grant" });
    return reply(200, {
      access_token: scenario.gmailAccessToken,
      scope: gmailScope,
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  const grant = codes.get(data.get("code"));
  codes.delete(data.get("code"));
  if (
    grant?.kind === "auth" &&
    data.get("client_id") === "fake-google-client" &&
    data.get("client_secret") === "fake-google-secret" &&
    data.get("grant_type") === "authorization_code" &&
    data.get("redirect_uri") === grant.redirectUri &&
    createHash("sha256")
      .update(data.get("code_verifier") ?? "")
      .digest("base64url") === grant.challenge
  ) {
    const idToken = `fake-google-id-token-${randomUUID()}`;
    idTokens.set(idToken, { user: grant.user, nonceHash: grant.nonceHash });
    grant.scenario.exchanges.push({
      scope: "openid email",
      pkceVerified: true,
    });
    return reply(200, { id_token: idToken });
  }
  if (
    grant?.kind !== "gmail" ||
    data.get("client_id") !== "fake-google-client" ||
    data.get("client_secret") !== "fake-google-secret" ||
    data.get("grant_type") !== "authorization_code" ||
    data.get("redirect_uri") !== grant.redirectUri ||
    createHash("sha256")
      .update(data.get("code_verifier") ?? "")
      .digest("base64url") !== grant.challenge
  )
    return reply(400, { error: "invalid_grant" });
  grant.scenario.exchanges.push({
    scope: connectScope,
    pkceVerified: true,
    email: grant.email,
  });
  return reply(200, {
    access_token: grant.scenario.gmailAccessToken,
    refresh_token: gmailRefreshTokenFor(grant.scenario, grant.email, grant.sub),
    scope: connectScope,
    token_type: "Bearer",
    expires_in: 3600,
    id_token: idTokenFor(grant.email, grant.sub),
  });
}

export async function revokeToken({ req, reply }) {
  const token = new URLSearchParams(await body(req)).get("token");
  const scenario = [...scenarios.values()].find((candidate) =>
    [...candidate.gmailRefreshTokens.values()].includes(token),
  );
  if (!scenario) return reply(400, { error: "invalid_token" });
  if (scenario.revokeFails)
    return reply(503, { error: "provider unavailable" });
  scenario.revokedTokens.push(token);
  return reply(200, {});
}
