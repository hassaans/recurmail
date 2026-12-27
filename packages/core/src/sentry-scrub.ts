export type SentryEvent = Record<string, unknown>;

// Addresses also appear URL-encoded, as in the dashboard's `?email=owner%40gmail.com`.
const email = /\b[A-Z0-9._%+-]+(?:@|%40|%2540)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const privateContentKey =
  /^(?:body|body_text|body_html|subject|recipient|recipients|to|cc|bcc|email|raw|html|text|message|data|query_string|cookies?)$/i;
// Compared in lower case without separators, so `x-forwarded-for`,
// `X_Forwarded_For` and `xForwardedFor` are one name.
const credentialKey =
  /(?:token|secret|apikey|authorization|password|cookies?)$|^(?:code|codeverifier)$/;
const clientAddressKey =
  /^(?:x(?:vercel)?forwardedfor|xvercelproxiedfor|xrealip|forwarded|cfconnectingip|trueclientip|remoteaddr)$/;
const urlKey =
  /^(?:url|uri|href|path|request_path|referr?er|location|(?:http|url)\.(?:url|target|full))$/i;
const queryKey = /^(?:http|url)\.(?:query|fragment)$/i;
// Credentials in the query or fragment of a URL inside any other text.
const credentialParameter =
  /([?&#](?:[\w.-]*(?:token|secret|api_?key)|code|code_verifier|state|nonce)=)[^&#\s"'<>]*/gi;
const filteredEmail = "[Filtered email]";
const minifiedReactError = /^Minified React error #(\d+)\b/;

/** Returns the code of a production React error, which names the error without any page content. */
export function reactErrorCode(value: unknown): string | undefined {
  return typeof value === "string"
    ? minifiedReactError.exec(value)?.[1]
    : undefined;
}

function isPrivateKey(key: string): boolean {
  const name = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    privateContentKey.test(key) ||
    queryKey.test(key) ||
    credentialKey.test(name) ||
    clientAddressKey.test(name)
  );
}

/**
 * Drops the query and fragment of a URL. The one query kept is the dashboard's
 * own `?gmail=<outcome>&email=<address>`, whose address is already filtered
 * and whose outcome is needed to tell one landing from another.
 */
function scrubUrl(url: string): string {
  const [, base, query] = /^([^?#]*)\??([^#]*)/.exec(url) ?? [];
  const harmless = query
    ?.split("&")
    .every(
      (parameter) =>
        /^gmail=[a-z_]*$/.test(parameter) ||
        parameter === `email=${filteredEmail}`,
    );
  return query && harmless ? `${base}?${query}` : (base ?? "");
}

function scrubValue(value: unknown, key = ""): unknown {
  if (isPrivateKey(key)) return "[Filtered]";
  if (typeof value === "string") {
    const text = value.replace(email, filteredEmail);
    return urlKey.test(key)
      ? scrubUrl(text)
      : text.replace(credentialParameter, "$1[Filtered]");
  }
  if (Array.isArray(value)) return value.map((item) => scrubValue(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        scrubValue(childValue, childKey),
      ]),
    );
  }
  return value;
}

/** Removes recipient addresses, message content, credentials and client addresses before an event reaches a Sentry transport. */
export function scrubSentryEvent<T extends object>(event: T): T {
  const scrubbed = scrubValue(event) as T;
  if (typeof (scrubbed as { message?: unknown }).message === "string")
    (scrubbed as Record<string, unknown>).message = "[Filtered error]";
  const exception = (scrubbed as Record<string, unknown>).exception;
  if (exception && typeof exception === "object") {
    const values = (exception as { values?: unknown }).values;
    if (Array.isArray(values)) {
      (exception as { values: unknown[] }).values = values.map((item) => {
        if (!item || typeof item !== "object") return item;
        // React's code is kept; its arguments are dropped with the rest of the message.
        const code = reactErrorCode((item as { value?: unknown }).value);
        const value = code
          ? `Minified React error #${code}`
          : "[Filtered error]";
        return { ...item, value };
      });
    }
  }
  return scrubbed;
}
