"use client";

import { useEffect, useState } from "react";
import styles from "./DashboardNotices.module.css";
import { DismissIcon, StatusIcon, SUCCESS_DISMISS_MS } from "./Toast";

export type DashboardNotice = {
  tone: "success" | "warn";
  text: string;
};

type DashboardNoticesProps = {
  notices: DashboardNotice[];
};

// Page-load notices such as "Schedule saved." or "Gmail is connected." They
// share the action toasts' look and behaviour: a success notice goes away on
// its own after a few seconds, a warning stays until closed, and the status
// region leaves the DOM once nothing is left to show.
//
// They describe the page load, so the first set is kept. Pausing or deleting a
// schedule refreshes the page's data, and by then a notice can come back
// worded differently (the cookie naming the Gmail account lasts a minute),
// which would bring a dismissed notice back.
export default function DashboardNotices({
  notices: loaded,
}: DashboardNoticesProps) {
  const [notices] = useState(loaded);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const successTexts = notices
    .filter((notice) => notice.tone === "success")
    .map((notice) => notice.text);
  const successKey = successTexts.join("\n");

  useEffect(() => {
    if (!successKey) return;
    const texts = successKey.split("\n");
    const timer = setTimeout(
      () => setDismissed((current) => [...current, ...texts]),
      SUCCESS_DISMISS_MS,
    );
    return () => clearTimeout(timer);
  }, [successKey]);

  const visible = notices.filter((notice) => !dismissed.includes(notice.text));
  if (visible.length === 0) return null;
  return (
    <div className={styles.notices} role="status">
      {visible.map((notice) => (
        <div
          className={`${styles.notice} ${styles[notice.tone]}`}
          key={notice.text}
        >
          <span className={styles.icon} aria-hidden="true">
            <StatusIcon success={notice.tone === "success"} />
          </span>
          <p className={styles.text}>{notice.text}</p>
          <button
            className={styles.dismiss}
            type="button"
            onClick={() => setDismissed((current) => [...current, notice.text])}
            aria-label="Dismiss"
          >
            <DismissIcon />
          </button>
        </div>
      ))}
    </div>
  );
}
