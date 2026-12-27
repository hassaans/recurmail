import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";

/** The app origin every handler and runtime under test is configured with. */
export const TEST_ORIGIN = "https://app.test";

/** The signed-in user, where a test needs a real UUID instead of "owner". */
export const OWNER_USER_ID = "00000000-0000-4000-8000-000000000051";

/** The owner's two Gmail connections: a personal account and a work one. */
export const PERSONAL_CONNECTION_ID = "11111111-1111-4111-8111-111111111111";
export const WORK_CONNECTION_ID = "22222222-2222-4222-8222-222222222222";

/** A fresh base64 key. Only 32 bytes is valid; pass another size to get a bad key. */
export function testEncryptionKey(bytes = 32): string {
  return randomBytes(bytes).toString("base64");
}

/** Silences console.error and returns the spy, for asserting on what was logged. */
export function silenceConsoleError() {
  return vi.spyOn(console, "error").mockImplementation(() => {});
}

/**
 * Silences console.error for every test in the calling file or describe block,
 * and restores all mocks after each one.
 */
export function silenceConsoleErrorEachTest(): void {
  beforeEach(() => {
    silenceConsoleError();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
}

/**
 * The name=value pair of a Set-Cookie header, ready to send back as a Cookie
 * header. A missing header gives an empty string.
 */
export function cookiePair(setCookie: string | null | undefined): string {
  return setCookie?.split(";")[0] ?? "";
}
