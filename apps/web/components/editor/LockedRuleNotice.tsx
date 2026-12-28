"use client";

import styles from "../ScheduleEditor.module.css";

/** A saved rule the builder cannot show: read-only until it is replaced. */
export default function LockedRuleNotice({
  summary,
  replaceLockedRule,
}: {
  summary: string;
  replaceLockedRule: () => void;
}) {
  return (
    <div className={styles.locked} data-testid="locked-rule">
      <p className={styles.lockedTitle}>
        This schedule uses a repeat pattern the editor can&rsquo;t change here.
      </p>
      <p className={styles.lockedSummary}>{summary}</p>
      <p className={styles.hint}>
        Saving keeps the pattern as it is. To pick a new one, start over with
        the options below.
      </p>
      <div>
        <button
          type="button"
          className={styles.secondary}
          onClick={replaceLockedRule}
        >
          Replace with a new schedule
        </button>
      </div>
    </div>
  );
}
