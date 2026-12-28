// Recipient addresses as typed or pasted into the schedule editor.

export { isMailboxAddress as isValidAddress } from "@recurmail/core";

/** Split pasted or typed text into candidate addresses, keeping first-seen order. */
export function splitAddresses(value: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of value.split(/[\s,;]+/)) {
    const item = raw.trim().replace(/^<|>$/g, "");
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}
