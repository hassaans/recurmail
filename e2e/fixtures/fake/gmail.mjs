// The Gmail API: sending a message.

import { bearerToken, body } from "./http.mjs";
import { scenarios } from "./scenarios.mjs";

/** RFC 2822 headers from a Gmail `raw` message; folded lines are unfolded. */
function parseMimeHeaders(raw) {
  const message = Buffer.from(raw, "base64url").toString("utf8");
  const [block, ...parts] = message.split("\r\n\r\n");
  const headers = {};
  for (const line of block.replace(/\r\n[ \t]/g, " ").split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon > 0)
      headers[line.slice(0, colon).toLowerCase()] = line
        .slice(colon + 1)
        .trim();
  }
  // Body parts are base64 wrapped at 76 characters, a multiple of 4, so each
  // line decodes alone. `text` holds the words the user typed.
  const text = parts
    .join("\r\n\r\n")
    .split("\r\n")
    .filter((line) => /^[A-Za-z0-9+/]+=*$/.test(line))
    .map((line) => Buffer.from(line, "base64").toString("utf8"))
    .join("\n");
  return { headers, message, text };
}

export async function sendMessage({ req, reply }) {
  const token = bearerToken(req);
  const scenario = [...scenarios.values()].find(
    (candidate) => candidate.gmailAccessToken === token,
  );
  if (!scenario)
    return reply(401, { error: { code: 401, message: "invalid grant" } });
  if (scenario.gmailFails)
    return reply(500, { error: { code: 500, message: "backend error" } });
  const { raw } = JSON.parse(await body(req));
  if (typeof raw !== "string" || !raw)
    return reply(400, { error: { code: 400, message: "raw required" } });
  scenario.gmailMessages.push(parseMimeHeaders(raw));
  return reply(200, {
    id: `fake-gmail-message-${scenario.gmailMessages.length}`,
    threadId: "fake-gmail-thread",
    labelIds: ["SENT"],
  });
}
