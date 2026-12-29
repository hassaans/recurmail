// Addresses and the request helpers every fake service shares.

// Ports default to 3100/3101 (CI); both env vars let a second copy run alongside.
export const fakePort = process.env.RECURMAIL_E2E_FAKE_PORT?.trim() || "3101";
const webPort = process.env.RECURMAIL_E2E_WEB_PORT?.trim() || "3100";
const origin = `http://127.0.0.1:${fakePort}`;
export const appOrigin = `http://127.0.0.1:${webPort}`;

export async function body(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw;
}

/** The request, its URL and the ways a handler can answer it. */
export function createExchange(req, res) {
  const url = new URL(req.url, origin);
  const reply = (status, data) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const redirect = (callback) => {
    res.writeHead(302, { Location: callback.toString() });
    res.end();
  };
  // The fake has no such route. The message goes to the caller and to stderr,
  // which Playwright prints. It leaves out the query, which can hold user data.
  const notImplemented = () => {
    const error = `fake Supabase has no handler for ${req.method} ${url.pathname}; add one to e2e/fixtures/supabase.mjs`;
    console.error(`[ERROR] ${error}`);
    return reply(501, { error });
  };
  return { req, url, reply, redirect, notImplemented };
}

export const bearerToken = (req) =>
  req.headers.authorization?.replace(/^Bearer /, "");
