"use client";

import type { Weekday } from "@recurmail/core";
import { sortWeekdays, WEEKDAYS } from "../../lib/schedule-editor";
import styles from "../ScheduleEditor.module.css";

export default function DayChips({
  value,
  onChange,
  invalid,
}: {
  value: Weekday[];
  onChange: (days: Weekday[]) => void;
  invalid: boolean;
}) {
  return (
    <div className={`${styles.days} ${invalid ? styles.daysInvalid : ""}`}>
      {WEEKDAYS.map((day) => (
        <label
          key={day.key}
          className={styles.day}
          data-testid={`day-chip-${day.key}`}
        >
          <input
            id={`day-${day.key}`}
            type="checkbox"
            aria-label={day.name}
            checked={value.includes(day.key)}
            onChange={(event) =>
              onChange(
                sortWeekdays(
                  event.target.checked
                    ? [...value, day.key]
                    : value.filter((item) => item !== day.key),
                ),
              )
            }
          />
          <span aria-hidden="true">{day.letter}</span>
        </label>
      ))}
    </div>
  );
}
