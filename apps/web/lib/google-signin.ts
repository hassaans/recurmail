import "server-only";
import {
  exchangeGoogleCode,
  GOOGLE_TOKEN_ORIGIN,
  testOrigin,
} from "./google-oauth";

export interface GoogleSignIn {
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

export function createGoogleSignIn(config: {
  clientId: string;
  clientSecret: string;
  testOAuthOrigin?: string;
  fetcher?: typeof fetch;
}): GoogleSignIn {
  const fetcher = config.fetcher ?? fetch;
  const tokenOrigin =
    testOrigin(config.testOAuthOrigin, "Test OAuth endpoint") ??
    GOOGLE_TOKEN_ORIGIN;
  return {
    authorizationUrl({ redirectUri, state, challenge, nonceHash }) {
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        nonce: nonceHash,
      }).toString();
      return url.toString();
    },
    async exchangeCode(code, redirectUri, verifier) {
      const body = await exchangeGoogleCode(
        { ...config, fetcher, tokenOrigin },
        code,
        redirectUri,
        verifier,
      );
      if (typeof body?.id_token !== "string" || !body.id_token)
        throw new Error("Google sign-in failed");
      return body.id_token;
    },
  };
}
