"use client";

import type { SenderAccount } from "../../lib/schedule-summary";
import styles from "../ScheduleEditor.module.css";
import type { FieldErrors } from "./fieldErrors";

export default function SenderField({
  accounts,
  sender,
  setSender,
  selectedAccount,
  fieldErrors,
}: {
  accounts: SenderAccount[];
  sender: string;
  setSender: (id: string) => void;
  selectedAccount: SenderAccount | undefined;
  fieldErrors: FieldErrors;
}) {
  return (
    <div className={styles.field}>
      <label htmlFor="sender">From</label>
      <div className={styles.selectWrap}>
        <select
          id="sender"
          className={fieldErrors.sender ? styles.invalid : ""}
          value={sender}
          onChange={(event) => setSender(event.target.value)}
          aria-invalid={fieldErrors.sender ? true : undefined}
          aria-describedby={fieldErrors.sender ? "sender-error" : "sender-hint"}
        >
          {sender ? null : <option value="">Choose a Gmail account</option>}
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.status === "connected"
                ? account.email
                : `${account.email} (needs reconnect)`}
            </option>
          ))}
        </select>
      </div>
      {fieldErrors.sender ? (
        <p id="sender-error" className={styles.fieldError}>
          {fieldErrors.sender}
        </p>
      ) : (
        <p id="sender-hint" className={styles.hint}>
          {!sender
            ? "No sender. Choose a Gmail account."
            : selectedAccount && selectedAccount.status !== "connected"
              ? "This account needs reconnecting from your dashboard before it can send."
              : "Recipients see this address as the sender."}
        </p>
      )}
    </div>
  );
}
