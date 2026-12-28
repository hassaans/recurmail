import * as Sentry from "@sentry/nextjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GmailSendError } from "../lib/google";
import { reportFailure } from "../lib/report-error";
import { beforeSend } from "../lib/sentry";
import { silenceConsoleErrorEachTest } from "./support";

silenceConsoleErrorEachTest();

type SentEvent = {
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  fingerprint?: string[];
  exception?: { values?: { type?: string; value?: string }[] };
};

// Stack frames quote source lines, and those of this file hold the very
// secrets the tests look for. Everything else in an event is kept.
const sourceContext = new Set(["pre_context", "context_line", "post_context"]);

// The real SDK with the app's beforeSend: `events` is what would leave the
// server. It is started once because the SDK ignores a second init.
const events: SentEvent[] = [];
beforeAll(() => {
  Sentry.init({
    dsn: "https://public@sentry.test/1",
    beforeSend: (event) => {
      const scrubbed = beforeSend(event);
      events.push(
        JSON.parse(
          JSON.stringify(scrubbed, (key, value) =>
            sourceContext.has(key) ? undefined : value,
          ),
        ),
      );
      return scrubbed;
    },
    sendDefaultPii: false,
    transport: () => ({
      send: async () => ({ statusCode: 200 }),
      flush: async () => true,
    }),
  });
});
afterAll(async () => {
  await Sentry.close(2000);
});

async function sent(report: () => void): Promise<SentEvent[]> {
  await Sentry.flush(2000);
  events.length = 0;
  report();
  await Sentry.flush(2000);
  return [...events];
}

describe("reportFailure", () => {
  it("logs only the event name, whatever the error says", () => {
    reportFailure(
      "gmail_callback_failed",
      new Error("owner@gmail.com fake-refresh-token"),
    );
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ["[ERROR] gmail_callback_failed"],
    ]);
  });

  it("logs the extra codes after the event name, with addresses filtered", () => {
    reportFailure("schedule_request_failed", new Error("fake-secret"), {
      operation: "list",
      upstream_status: 503,
      note: "for owner@gmail.com",
      token: "fake-refresh-token",
    });
    expect(vi.mocked(console.error).mock.calls).toEqual([
      [
        "[ERROR] schedule_request_failed",
        '{"operation":"list","upstream_status":503,"note":"for [Filtered email]","token":"[Filtered]"}',
      ],
    ]);
  });

  it("sends the event name and upstream status in fields that survive scrubbing", async () => {
    const [event, ...rest] = await sent(() =>
      reportFailure("test_send_gmail_failed", new GmailSendError(503), {
        operation: "send",
      }),
    );
    expect(rest).toEqual([]);
    expect(event.tags).toMatchObject({
      event: "test_send_gmail_failed",
      upstream_status: 503,
    });
    expect(event.extra).toMatchObject({ operation: "send" });
    expect(event.fingerprint).toEqual([
      "{{ default }}",
      "test_send_gmail_failed",
    ]);
    expect(event.exception?.values?.[0]?.value).toBe("[Filtered error]");
  });

  it.each([undefined, null, "owner@gmail.com", { token: "fake-secret" }])(
    "sends a new error named for the event when given %j",
    async (thrown) => {
      const [event] = await sent(() => reportFailure("some_failure", thrown));
      expect(event.tags).toMatchObject({ event: "some_failure" });
      expect(event.exception?.values).toHaveLength(1);
      expect(JSON.stringify(event)).not.toMatch(/owner@gmail|fake-secret/);
    },
  );

  it("lets no address or token out through the message or the cause chain", async () => {
    const cause = new Error("token fake-refresh-token for owner@gmail.com");
    const [event] = await sent(() =>
      reportFailure(
        "gmail_disconnect_failed",
        new Error("revoke failed for owner%40gmail.com", { cause }),
      ),
    );
    // The cause is sent too, so this covers both messages.
    expect(event.exception?.values?.map(({ value }) => value)).toEqual([
      "[Filtered error]",
      "[Filtered error]",
    ]);
    expect(JSON.stringify(event)).not.toMatch(
      /fake-refresh-token|owner(?:@|%40)gmail/,
    );
  });

  it("never throws: not for a failing Sentry, nor for extra it cannot serialize", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const failing = new Error("read");
    Object.defineProperty(failing, "status", {
      get() {
        throw new Error("getter failed");
      },
    });
    expect(() => reportFailure("circular", undefined, circular)).not.toThrow();
    expect(() => reportFailure("bigint", undefined, { n: 1n })).not.toThrow();
    expect(() => reportFailure("getter", failing)).not.toThrow();
    // An SDK that fails while it handles the capture.
    vi.spyOn(Sentry.getCurrentScope(), "captureException").mockImplementation(
      () => {
        throw new Error("Sentry is down");
      },
    );
    expect(() => reportFailure("sentry_down", new Error("x"))).not.toThrow();
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ["[ERROR] circular"],
      ["[ERROR] bigint"],
      ["[ERROR] getter"],
      ["[ERROR] sentry_down"],
    ]);
  });
});
