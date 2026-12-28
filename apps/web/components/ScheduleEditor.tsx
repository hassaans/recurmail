"use client";

import { nextOccurrence, type Weekday } from "@recurmail/core";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { track } from "../lib/analytics-client";
import {
  type CustomRule,
  changedRuleFields,
  currentRule,
  defaultCustomRule,
  describeRuleText,
  describeSchedule,
  isClockTime,
  isKnownTimeZone,
  type LoadedRule,
  limitWarningQuery,
  loadSavedRule,
  type Repeat,
  scheduleDefaults,
  timeZoneRegionName,
} from "../lib/schedule-editor";
import type { SenderAccount } from "../lib/schedule-summary";
import Callout from "./editor/Callout";
import CustomRepeatBuilder from "./editor/CustomRepeatBuilder";
import type { FieldErrors } from "./editor/fieldErrors";
import LockedRuleNotice from "./editor/LockedRuleNotice";
import MessageField from "./editor/MessageField";
import NextSendsPreview from "./editor/NextSendsPreview";
import RepeatPicker from "./editor/RepeatPicker";
import SenderField from "./editor/SenderField";
import TestSendPanel from "./editor/TestSendPanel";
import { useMessageFormatting } from "./editor/useMessageFormatting";
import { useUnsavedChangesGuard } from "./editor/useUnsavedChangesGuard";
import RecipientField, {
  emptyRecipients,
  invalidRecipientCount,
  type RecipientValue,
  recipientList,
} from "./RecipientField";
import styles from "./ScheduleEditor.module.css";
import TimeZoneField, { browserTimeZone } from "./TimeZoneField";
import Toast, { type ToastMessage } from "./Toast";

interface ExistingSchedule {
  gmail_connection_id: string | null;
  subject: string;
  body_text: string;
  body_html: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  rrule: string;
  timezone: string;
}

export default function ScheduleEditor({
  scheduleId,
  userEmail,
  accounts,
}: {
  scheduleId?: string;
  /** The signed-in account; the only address a test email ever goes to. */
  userEmail: string;
  /** Every Gmail account the user has connected, oldest first. */
  accounts: SenderAccount[];
}) {
  const router = useRouter();
  const bodyRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // The account this schedule sends from. A new schedule starts on the first
  // account that can send; an existing one keeps what was saved, which is
  // empty once that account has been disconnected.
  const [sender, setSender] = useState(() =>
    scheduleId
      ? ""
      : (accounts.find((account) => account.status === "connected")?.id ?? ""),
  );
  const [subject, setSubject] = useState("");
  const [to, setTo] = useState<RecipientValue>(emptyRecipients);
  const [cc, setCc] = useState<RecipientValue>(emptyRecipients);
  const [bcc, setBcc] = useState<RecipientValue>(emptyRecipients);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [repeat, setRepeat] = useState<Repeat>("weekly");
  const [selectedDays, setSelectedDays] = useState<Weekday[]>(["MO"]);
  const [monthDay, setMonthDay] = useState(1);
  const [time, setTime] = useState("09:00");
  const [timezone, setTimezone] = useState("UTC");
  const [custom, setCustom] = useState<CustomRule>(() =>
    defaultCustomRule(new Date(), "UTC"),
  );
  // A saved rule the builder cannot show (for example one with BYSETPOS). It
  // is kept verbatim and shown as a read-only summary until replaced.
  const [lockedRule, setLockedRule] = useState<string | null>(null);
  // The rule and zone as stored, to tell what the user has changed.
  const [savedRule, setSavedRule] = useState<LoadedRule | null>(null);
  const [loading, setLoading] = useState(Boolean(scheduleId));
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  // Set when the saved schedule could not be read. The form is not shown then:
  // it would hold defaults, and saving them would overwrite the schedule.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [messageEmpty, setMessageEmpty] = useState(true);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const [bodyContent, setBodyContent] = useState<{
    html: string | null;
    text: string;
  } | null>(null);
  const openedRef = useRef(false);

  useEffect(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    track("editor_opened", { mode: scheduleId ? "edit" : "new" });
  }, [scheduleId]);

  // New schedules start in the browser's zone at the next whole hour on today's
  // weekday. Existing schedules keep what was saved.
  useEffect(() => {
    if (scheduleId) return;
    const zone = browserTimeZone() ?? "UTC";
    const defaults = scheduleDefaults(new Date(), zone);
    setTimezone(zone);
    setSelectedDays([defaults.weekday]);
    setTime(defaults.time);
    setCustom(defaultCustomRule(new Date(), zone));
    setReady(true);
  }, [scheduleId]);

  useEffect(() => {
    if (loading || !bodyContent || !bodyRef.current) return;
    bodyRef.current.innerHTML = bodyContent.html ?? "";
    if (!bodyContent.html) bodyRef.current.textContent = bodyContent.text;
    setMessageEmpty(!bodyRef.current.innerText.trim());
    setReady(true);
  }, [bodyContent, loading]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: loadAttempt re-runs the load when the user retries.
  useEffect(() => {
    if (!scheduleId) return;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    fetch(`/api/schedules/${encodeURIComponent(scheduleId)}`, {
      credentials: "same-origin",
    })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.error?.message ??
              result.message ??
              "Could not load schedule",
          );
        return result.schedule as ExistingSchedule;
      })
      .then((existing) => {
        if (cancelled) return;
        setSender(existing.gmail_connection_id ?? "");
        setSubject(existing.subject);
        setTo({ values: existing.to, draft: "" });
        setCc({ values: existing.cc, draft: "" });
        setBcc({ values: existing.bcc, draft: "" });
        setShowCc(existing.cc.length > 0);
        setShowBcc(existing.bcc.length > 0);
        // Schedules saved before the picker mapped legacy ids load under the
        // canonical name; the API keeps accepting either.
        const loaded = loadSavedRule(existing.rrule, existing.timezone);
        setSavedRule(loaded);
        setTimezone(loaded.timeZone);
        setRepeat(loaded.state.repeat);
        setSelectedDays(loaded.state.days);
        setMonthDay(loaded.state.monthDay);
        setTime(loaded.state.time);
        setCustom(loaded.state.custom);
        setLockedRule(loaded.locked ? loaded.rule : null);
        setBodyContent({ html: existing.body_html, text: existing.body_text });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        console.error(
          "[ERROR] schedule_load_failed",
          cause instanceof Error ? cause.message : "unknown",
        );
        setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scheduleId, loadAttempt]);

  const { activeFormats, format } = useMessageFormatting(bodyRef);

  const rrule = useMemo(() => {
    if (lockedRule) return lockedRule;
    return currentRule(
      { repeat, days: selectedDays, monthDay, time, custom },
      timezone,
      savedRule,
    );
  }, [
    custom,
    lockedRule,
    monthDay,
    repeat,
    savedRule,
    selectedDays,
    time,
    timezone,
  ]);

  const nextSends = useMemo(() => {
    if (!rrule || !isKnownTimeZone(timezone)) return [];
    try {
      const sends: Date[] = [];
      let after = new Date();
      for (let index = 0; index < 5; index++) {
        const next = nextOccurrence(rrule, timezone, after);
        if (!next) break;
        sends.push(next);
        after = next;
      }
      return sends;
    } catch {
      return [];
    }
  }, [rrule, timezone]);

  // Everything that ends up in the saved schedule, except the message body.
  const fingerprint = JSON.stringify({
    sender,
    subject,
    to,
    cc,
    bcc,
    repeat,
    selectedDays,
    monthDay,
    time,
    timezone,
    custom,
    lockedRule,
  });
  const { bodyEditedRef, dirtyRef, leavingRef } = useUnsavedChangesGuard(
    ready,
    fingerprint,
  );

  const replaceLockedRule = useCallback(() => {
    const defaults = scheduleDefaults(new Date(), timezone);
    setLockedRule(null);
    setRepeat("weekly");
    setSelectedDays([defaults.weekday]);
    setTime(defaults.time);
    setCustom(defaultCustomRule(new Date(), timezone));
    requestAnimationFrame(() =>
      document.getElementById("repeat-weekly")?.focus(),
    );
  }, [timezone]);

  function updateCustom(patch: Partial<CustomRule>) {
    setCustom((current) => ({ ...current, ...patch }));
  }

  const summary = lockedRule
    ? describeRuleText(lockedRule, timezone)
    : describeSchedule({
        repeat,
        days: selectedDays,
        monthDay,
        time,
        timeZone: timezone,
        custom,
      });
  const zoneName = isKnownTimeZone(timezone)
    ? timeZoneRegionName(timezone, new Date())
    : timezone;

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!sender) errors.sender = "Choose a Gmail account to send from.";
    const toList = recipientList(to);
    if (toList.length === 0) errors.to = "Add at least one recipient.";
    else if (invalidRecipientCount(to) > 0)
      errors.to = "Fix or remove the highlighted addresses.";
    if (invalidRecipientCount(cc) > 0)
      errors.cc = "Fix or remove the highlighted addresses.";
    if (invalidRecipientCount(bcc) > 0)
      errors.bcc = "Fix or remove the highlighted addresses.";
    if (!subject.trim()) errors.subject = "Add a subject.";
    if (messageEmpty) errors.message = "Write a message.";
    if (repeat === "weekly" && selectedDays.length === 0)
      errors.days = "Pick at least one day.";
    const timeMissing = !lockedRule && !isClockTime(time);
    if (timeMissing) errors.time = "Pick a time.";
    if (repeat === "custom" && !lockedRule) {
      if (custom.unit === "weeks" && custom.days.length === 0)
        errors.days = "Pick at least one day.";
      if (!(custom.interval >= 1))
        errors.custom = "Enter how often it repeats, 1 or more.";
      else if (custom.ends === "after" && !(custom.endCount >= 1))
        errors.custom = "Enter how many sends, 1 or more.";
      else if (custom.ends === "on" && !custom.endDate)
        errors.custom = "Pick an end date.";
      else if (!rrule && !timeMissing)
        errors.custom = "Finish the repeat pattern.";
      else if (rrule && isKnownTimeZone(timezone) && nextSends.length === 0)
        errors.custom =
          "This schedule has no upcoming sends. Change the end date or count.";
    }
    if (!isKnownTimeZone(timezone))
      errors.timezone = "Pick a time zone from the list.";
    return errors;
  }

  const fieldErrors = submitted ? validate() : {};

  function focusFirstError(errors: FieldErrors) {
    const order: [keyof FieldErrors, string][] = [
      ["sender", "sender"],
      ["to", "to"],
      ["cc", "cc"],
      ["bcc", "bcc"],
      ["subject", "subject"],
      ["message", "message"],
      ["days", "day-MO"],
      ["custom", "custom-interval"],
      ["time", "time"],
      ["timezone", "timezone"],
    ];
    for (const [key, id] of order) {
      if (errors[key]) {
        document.getElementById(id)?.focus();
        return;
      }
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setWarning("");
    setSubmitted(true);
    const errors = validate();
    if (Object.keys(errors).length > 0) {
      focusFirstError(errors);
      return;
    }
    const bodyHtml = bodyRef.current?.innerHTML ?? "";
    const bodyText = bodyRef.current?.innerText ?? "";
    const payload = {
      gmail_connection_id: sender,
      subject,
      body_text: bodyText,
      body_html: bodyHtml,
      to: recipientList(to),
      cc: recipientList(cc),
      bcc: recipientList(bcc),
      ...(savedRule
        ? changedRuleFields(savedRule, rrule, timezone)
        : { rrule, timezone }),
    };
    setSaving(true);
    try {
      const response = await fetch(
        scheduleId
          ? `/api/schedules/${encodeURIComponent(scheduleId)}`
          : "/api/schedules",
        {
          method: scheduleId ? "PATCH" : "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error?.message ?? result.message ?? "Could not save schedule",
        );
      const returnedWarning =
        typeof result.warning === "string" ? result.warning : "";
      setWarning(returnedWarning);
      const query = new URLSearchParams({
        saved: "1",
        id: result.schedule.id,
        ...(returnedWarning ? limitWarningQuery(result.dailyLimitCheck) : {}),
      });
      leavingRef.current = true;
      dirtyRef.current = false;
      router.push(`/dashboard?${query.toString()}`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save schedule",
      );
      setSaving(false);
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
  }

  const selectedAccount = accounts.find((account) => account.id === sender);

  return (
    <div className={styles.main}>
      <p className={styles.eyebrow}>Set up a repeating email</p>
      <h1>{scheduleId ? "Edit schedule" : "New schedule"}</h1>
      {warning ? (
        <Callout tone="warn" role="status">
          {warning}
        </Callout>
      ) : null}
      {loading ? (
        <p className={styles.loading} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          Loading schedule…
        </p>
      ) : loadFailed ? (
        <>
          <Callout tone="danger" role="alert">
            Could not load this schedule. Nothing has been changed. Try again,
            or go back to your schedules.
          </Callout>
          <div className={styles.actions}>
            <a className={styles.secondary} href="/dashboard">
              Back to your schedules
            </a>
            <button
              className={styles.primary}
              type="button"
              onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            >
              Retry
            </button>
          </div>
        </>
      ) : (
        <form className={styles.form} onSubmit={save} noValidate>
          <section className={styles.card} aria-labelledby="message-title">
            <div className={styles.cardHead}>
              <h2 id="message-title">Email</h2>
              <p>Who sends it, who gets it and what it says.</p>
            </div>
            <SenderField
              accounts={accounts}
              sender={sender}
              setSender={setSender}
              selectedAccount={selectedAccount}
              fieldErrors={fieldErrors}
            />
            <RecipientField
              id="to"
              label="To"
              value={to}
              onChange={setTo}
              error={fieldErrors.to}
              placeholder="name@example.com"
              aside={
                showCc && showBcc ? null : (
                  <>
                    {showCc ? null : (
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={() => setShowCc(true)}
                      >
                        Add Cc
                      </button>
                    )}
                    {showBcc ? null : (
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={() => setShowBcc(true)}
                      >
                        Add Bcc
                      </button>
                    )}
                  </>
                )
              }
            />
            {showCc ? (
              <RecipientField
                id="cc"
                label="Cc"
                value={cc}
                onChange={setCc}
                error={fieldErrors.cc}
                placeholder="Copy someone"
                focusOnMount={cc.values.length === 0}
              />
            ) : null}
            {showBcc ? (
              <RecipientField
                id="bcc"
                label="Bcc"
                value={bcc}
                onChange={setBcc}
                error={fieldErrors.bcc}
                placeholder="Copy someone privately"
                focusOnMount={bcc.values.length === 0}
              />
            ) : null}
            <div className={styles.field}>
              <label htmlFor="subject">Subject</label>
              <input
                id="subject"
                className={fieldErrors.subject ? styles.invalid : ""}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                required
                maxLength={998}
                aria-invalid={fieldErrors.subject ? true : undefined}
                aria-describedby={
                  fieldErrors.subject ? "subject-error" : undefined
                }
              />
              {fieldErrors.subject ? (
                <p id="subject-error" className={styles.fieldError}>
                  {fieldErrors.subject}
                </p>
              ) : null}
            </div>
            <MessageField
              bodyRef={bodyRef}
              activeFormats={activeFormats}
              format={format}
              onInput={(event) => {
                bodyEditedRef.current = true;
                dirtyRef.current = true;
                setMessageEmpty(!event.currentTarget.innerText.trim());
              }}
              fieldErrors={fieldErrors}
            />
            <TestSendPanel
              userEmail={userEmail}
              accounts={accounts}
              sender={sender}
              selectedAccount={selectedAccount}
              subject={subject}
              messageEmpty={messageEmpty}
              bodyRef={bodyRef}
              setToast={setToast}
            />
          </section>

          <section className={styles.card} aria-labelledby="schedule-title">
            <div className={styles.cardHead}>
              <h2 id="schedule-title">Schedule</h2>
              <p>How often it goes out, and when.</p>
            </div>
            {lockedRule ? (
              <LockedRuleNotice
                summary={summary}
                replaceLockedRule={replaceLockedRule}
              />
            ) : (
              <RepeatPicker
                repeat={repeat}
                setRepeat={setRepeat}
                selectedDays={selectedDays}
                setSelectedDays={setSelectedDays}
                monthDay={monthDay}
                setMonthDay={setMonthDay}
                fieldErrors={fieldErrors}
              />
            )}
            {!lockedRule && repeat === "custom" ? (
              <CustomRepeatBuilder
                custom={custom}
                updateCustom={updateCustom}
                fieldErrors={fieldErrors}
              />
            ) : null}
            {lockedRule ? null : (
              <div className={styles.whenRow}>
                <div className={styles.field}>
                  <label htmlFor="time">Time</label>
                  <input
                    id="time"
                    type="time"
                    className={fieldErrors.time ? styles.invalid : ""}
                    value={time}
                    onChange={(event) => setTime(event.target.value)}
                    required
                    aria-invalid={fieldErrors.time ? true : undefined}
                    aria-describedby={
                      fieldErrors.time ? "time-error" : undefined
                    }
                  />
                  {fieldErrors.time ? (
                    <p id="time-error" className={styles.fieldError}>
                      {fieldErrors.time}
                    </p>
                  ) : null}
                </div>
                <TimeZoneField
                  id="timezone"
                  value={timezone}
                  onChange={setTimezone}
                  error={fieldErrors.timezone}
                />
              </div>
            )}

            <NextSendsPreview
              summary={summary}
              nextSends={nextSends}
              timezone={timezone}
              zoneName={zoneName}
            />
          </section>

          {error ? (
            <Callout tone="danger" role="alert" calloutRef={errorRef}>
              {error}
            </Callout>
          ) : null}

          <div className={styles.actions}>
            <a className={styles.secondary} href="/dashboard">
              Cancel
            </a>
            <button
              className={styles.primary}
              type="submit"
              disabled={saving}
              aria-busy={saving || undefined}
            >
              {saving ? "Saving…" : "Save schedule"}
            </button>
          </div>
        </form>
      )}
      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}
