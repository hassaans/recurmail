import { describe, expect, it } from "vitest";
import { scrubSentryEvent } from "../src/index.ts";

describe("scrubbing URLs", () => {
  it("drops the OAuth callback's query from the request URL and path", () => {
    const event = scrubSentryEvent({
      request: {
        method: "GET",
        url: "https://recurmail.com/auth/callback?code=secret&state=xyz",
        query_string: "code=secret&state=xyz",
      },
      contexts: {
        nextjs: {
          request_path: "/auth/callback?code=secret&state=xyz",
          router_kind: "App Router",
          router_path: "/auth/callback",
          route_type: "route",
        },
      },
    });
    expect(event).toEqual({
      request: {
        method: "GET",
        url: "https://recurmail.com/auth/callback",
        query_string: "[Filtered]",
      },
      contexts: {
        nextjs: {
          request_path: "/auth/callback",
          router_kind: "App Router",
          router_path: "/auth/callback",
          route_type: "route",
        },
      },
    });
  });

  it.each([
    ["/auth/callback?code=secret", "/auth/callback"],
    ["/auth/callback?state=secret", "/auth/callback"],
    ["/auth/callback#access_token=secret", "/auth/callback"],
    [
      "/auth/callback?gmail=connected#id_token=secret",
      "/auth/callback?gmail=connected",
    ],
    ["/dashboard?next=%2Fauth%2Fcallback%3Fcode%3Dsecret", "/dashboard"],
    ["/dashboard?gmail=connected&code=secret", "/dashboard"],
    ["/dashboard?gmail=Secret%20text", "/dashboard"],
    ["/dashboard?email=secret", "/dashboard"],
    ["/dashboard?", "/dashboard"],
    ["/dashboard", "/dashboard"],
    ["", ""],
  ])("reduces %s to %s", (raw, expected) => {
    const event = scrubSentryEvent({
      request: { url: raw, headers: { referer: raw, Referrer: raw } },
      contexts: { nextjs: { request_path: raw } },
      extra: { "http.url": raw, "url.full": raw, location: raw },
    });
    expect(event).toEqual({
      request: {
        url: expected,
        headers: { referer: expected, Referrer: expected },
      },
      contexts: { nextjs: { request_path: expected } },
      extra: { "http.url": expected, "url.full": expected, location: expected },
    });
  });

  it("keeps the dashboard's Gmail outcome but not the address", () => {
    expect(
      scrubSentryEvent({
        request: {
          url: "https://recurmail.com/dashboard?gmail=connected&email=owner%40gmail.com",
        },
      }).request.url,
    ).toBe(
      "https://recurmail.com/dashboard?gmail=connected&email=[Filtered email]",
    );
  });

  it("filters query fields that arrive on their own", () => {
    expect(
      scrubSentryEvent({
        extra: { "http.query": "?code=secret", "url.fragment": "secret" },
      }).extra,
    ).toEqual({ "http.query": "[Filtered]", "url.fragment": "[Filtered]" });
  });

  it("filters credential parameters inside other text", () => {
    expect(
      scrubSentryEvent({
        transaction: "GET /auth/callback?code=secret&state=xyz",
        extra: {
          detail:
            "Fetch https://x.test/cb?scope=email&refresh_token=secret&apikey=secret failed",
        },
      }),
    ).toEqual({
      transaction: "GET /auth/callback?code=[Filtered]&state=[Filtered]",
      extra: {
        detail:
          "Fetch https://x.test/cb?scope=email&refresh_token=[Filtered]&apikey=[Filtered] failed",
      },
    });
  });
});

describe("scrubbing headers and credentials", () => {
  it.each([
    "authorization",
    "Authorization",
    "proxy-authorization",
    "apikey",
    "x-recurmail-cron-secret",
    "X-RecurMail-Cron-Secret",
    "cookie",
    "set-cookie",
    "Set-Cookie",
    "x-forwarded-for",
    "X-Forwarded-For",
    "x-vercel-forwarded-for",
    "x-real-ip",
    "x-vercel-oidc-token",
  ])("filters the %s header", (name) => {
    expect(
      scrubSentryEvent({ request: { headers: { [name]: "secret" } } }).request
        .headers,
    ).toEqual({ [name]: "[Filtered]" });
  });

  it.each([
    "refresh_token",
    "access_token",
    "id_token",
    "client_secret",
    "code",
    "code_verifier",
    "token",
    "refreshToken",
    "accessToken",
    "clientSecret",
    "codeVerifier",
    "encrypted_refresh_token",
  ])("filters the %s field at any depth, whatever it holds", (name) => {
    const event = scrubSentryEvent({
      extra: {
        [name]: "secret",
        list: [{ nested: { [name]: { inner: "secret" } } }],
      },
    });
    expect(event.extra).toEqual({
      [name]: "[Filtered]",
      list: [{ nested: { [name]: "[Filtered]" } }],
    });
  });

  it("leaves the fields that make a report useful", () => {
    const event = {
      event_id: "0123456789abcdef",
      transaction: "GET /schedules/[id]",
      request: {
        method: "GET",
        url: "https://recurmail.com/schedules/new",
        headers: { host: "recurmail.com", "user-agent": "Mozilla/5.0" },
      },
      contexts: {
        response: { status_code: 503 },
        runtime: { name: "node", version: "v22.17.0" },
      },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "[Filtered error]",
            stacktrace: {
              frames: [
                {
                  // Sentry matches source maps on this name.
                  filename: "https://recurmail.com/_next/a.js?dpl=dpl_1",
                  function: "tokenIdentity",
                  context_line: "const value = foo?.bar ?? codes[0];",
                  lineno: 12,
                },
              ],
            },
          },
        ],
      },
      tags: { status_code: "503", tokens_used: 3, event: "refresh" },
    };
    expect(scrubSentryEvent(event)).toEqual(event);
  });

  it("does not change the event it was given", () => {
    const event = { request: { url: "/auth/callback?code=secret" } };
    scrubSentryEvent(event);
    expect(event.request.url).toBe("/auth/callback?code=secret");
  });
});
