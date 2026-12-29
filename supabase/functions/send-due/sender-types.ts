import type { GmailSchedule, sendSchedule } from "./gmail.ts";

export type ClaimedSchedule = GmailSchedule & {
  schedule_id: string;
  /** Names this claim, so a later claim or edit is not overwritten. */
  claim_id: string;
  user_id: string;
  /** The Gmail account this schedule sends from. */
  gmail_connection_id: string;
  scheduled_for: string;
  encrypted_refresh_token: string;
  rrule: string;
  timezone: string;
};

export type ReconnectNotice = {
  id: string;
  recipient: string;
  reconnect_url: string;
  attempts: number;
};

export type SenderStore = {
  claim(limit: number): Promise<ClaimedSchedule[]>;
  claimReconnectNotices(limit: number): Promise<ReconnectNotice[]>;
  markReconnectNoticeSent(id: string): Promise<void>;
  markReconnectNoticeFailed(id: string, errorCode: string): Promise<void>;
  reclaimStaleSending(olderThan: string): Promise<ClaimedSchedule[]>;
  recordFailure(input: {
    scheduleId: string;
    claimId: string;
    scheduledFor: string;
    errorCode: string;
  }): Promise<void>;
  complete(input: {
    scheduleId: string;
    claimId: string;
    scheduledFor: string;
    status: "sent" | "failed" | "deferred";
    nextSendAt: string | null;
    messageId?: string;
    errorCode?: string;
  }): Promise<void>;
  reconnect(input: {
    scheduleId: string;
    userId: string;
    connectionId: string;
    scheduledFor: string;
    recipient: string;
    reconnectUrl: string;
  }): Promise<void>;
  failureMetrics?(): Promise<{
    failed: number;
    attempted: number;
    rate: number;
  }>;
  reportFailureRate?(rate: number): void;
  heartbeat(input: {
    id: string;
    startedAt: string;
    finishedAt: string;
    claimed: number;
    sent: number;
    failed: number;
    deferred: number;
    noticesSent: number;
    noticesFailed: number;
    failureRateLastHour: number | null;
    failedLastHour: number | null;
    attemptedLastHour: number | null;
  }): Promise<void>;
};

export type SenderConfig = {
  key: string;
  clientId: string;
  clientSecret: string;
  appUrl: string;
  now?: () => Date;
  send?: typeof sendSchedule;
  fetcher?: typeof fetch;
  resendApiKey?: string;
  reconnectEmailFrom?: string;
  resendEndpoint?: string;
  // Write a heartbeat row even when the run found nothing to do. The daily
  // keepalive sets this so the project still gets one database write a day.
  recordIdleRun?: boolean;
};

/** How one claimed schedule ended. */
export type ScheduleOutcome = "sent" | "failed" | "deferred";

export type RunCounts = Record<ScheduleOutcome, number> & {
  claimed: number;
  noticesSent: number;
  noticesFailed: number;
};

/** State shared by the steps of one sender run. */
export type SenderRun = {
  store: SenderStore;
  config: SenderConfig;
  now: () => Date;
  startedAt: Date;
  /** True once the run may not start new work. */
  outOfTime: () => boolean;
  counts: RunCounts;
  /**
   * Accounts whose refresh token Google rejected during this run. Later
   * claims for the same account are failed without another send attempt,
   * while the user's other accounts keep sending.
   */
  reconnectConnections: Set<string>;
};
