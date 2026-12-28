import { sendTimeParts } from "../../lib/schedule-editor";
import styles from "../ScheduleEditor.module.css";
import RepeatIcon from "./RepeatIcon";

/** The schedule in words, then its next send times. */
export default function NextSendsPreview({
  summary,
  nextSends,
  timezone,
  zoneName,
}: {
  summary: string;
  nextSends: Date[];
  timezone: string;
  zoneName: string;
}) {
  const firstSend = nextSends[0] ? sendTimeParts(nextSends[0], timezone) : null;

  return (
    <>
      <div className={styles.summary} data-testid="schedule-summary">
        <RepeatIcon />
        <div>
          <strong>{summary}</strong>
          <small>
            {firstSend
              ? `First send ${firstSend.weekday}, ${firstSend.month} ${firstSend.day} at ${firstSend.time}`
              : "Finish the schedule to see the first send."}
          </small>
        </div>
      </div>

      <div className={styles.previewHead}>
        <h3>Next 5 send times</h3>
        <span className={styles.zoneTag}>{zoneName}</span>
      </div>
      <ol className={styles.preview} data-testid="next-send-preview">
        {nextSends.length ? (
          nextSends.map((date) => {
            const parts = sendTimeParts(date, timezone);
            const longWeekday = new Intl.DateTimeFormat("en-US", {
              weekday: "long",
              timeZone: timezone,
            }).format(date);
            return (
              <li key={date.toISOString()}>
                <span className={styles.dateTile} aria-hidden="true">
                  <span className={styles.tileMonth}>{parts.month}</span>
                  <strong className={styles.tileDay}>{parts.day}</strong>
                </span>
                <span className={styles.when}>
                  <strong className={styles.whenTitle}>
                    {longWeekday} · {parts.time}
                  </strong>
                  <span className={styles.whenDate}>
                    {parts.month} {parts.day}, {parts.year}
                  </span>
                </span>
              </li>
            );
          })
        ) : (
          <li className={styles.previewEmpty}>
            Finish the repeat pattern and time zone to preview send times.
          </li>
        )}
      </ol>
    </>
  );
}
