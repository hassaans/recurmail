"use client";

import type { Weekday } from "@recurmail/core";
import { ordinal, type Repeat, WEEKDAYS } from "../../lib/schedule-editor";
import styles from "../ScheduleEditor.module.css";
import DayChips from "./DayChips";
import type { FieldErrors } from "./fieldErrors";
import { MONTH_DAYS } from "./monthDays";

const REPEAT_OPTIONS: { value: Repeat; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "custom", label: "Custom" },
];

const WEEKDAY_KEYS: Weekday[] = ["MO", "TU", "WE", "TH", "FR"];
const ALL_DAYS: Weekday[] = WEEKDAYS.map((day) => day.key);

/** The repeat choice, then the days or the date for the weekly and monthly ones. */
export default function RepeatPicker({
  repeat,
  setRepeat,
  selectedDays,
  setSelectedDays,
  monthDay,
  setMonthDay,
  fieldErrors,
}: {
  repeat: Repeat;
  setRepeat: (repeat: Repeat) => void;
  selectedDays: Weekday[];
  setSelectedDays: (days: Weekday[]) => void;
  monthDay: number;
  setMonthDay: (day: number) => void;
  fieldErrors: FieldErrors;
}) {
  return (
    <>
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Repeat</legend>
        <div className={styles.segmented}>
          {REPEAT_OPTIONS.map((option) => (
            <label key={option.value} className={styles.segment}>
              <input
                id={`repeat-${option.value}`}
                type="radio"
                name="repeat"
                value={option.value}
                checked={repeat === option.value}
                onChange={() => setRepeat(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {repeat === "weekly" ? (
        <fieldset
          className={styles.fieldset}
          aria-describedby={fieldErrors.days ? "days-error" : undefined}
        >
          <legend className={styles.legend}>Days</legend>
          <DayChips
            value={selectedDays}
            onChange={setSelectedDays}
            invalid={Boolean(fieldErrors.days)}
          />
          <div className={styles.quickPicks}>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setSelectedDays(WEEKDAY_KEYS)}
            >
              Weekdays
            </button>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setSelectedDays(ALL_DAYS)}
            >
              Every day
            </button>
          </div>
          {fieldErrors.days ? (
            <p id="days-error" className={styles.fieldError}>
              {fieldErrors.days}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {repeat === "monthly" ? (
        <div className={styles.field}>
          <label htmlFor="month-day">Date of month</label>
          <div className={styles.selectWrap}>
            <select
              id="month-day"
              value={monthDay}
              onChange={(event) => setMonthDay(Number(event.target.value))}
              aria-describedby="month-day-hint"
            >
              {MONTH_DAYS.map((day) => (
                <option key={day} value={day}>
                  {ordinal(day)}
                </option>
              ))}
            </select>
          </div>
          {monthDay > 28 ? (
            <p id="month-day-hint" className={styles.hint}>
              Months without a {ordinal(monthDay)} are skipped.
            </p>
          ) : (
            <p id="month-day-hint" className={styles.srOnly}>
              Months without this date are skipped.
            </p>
          )}
        </div>
      ) : null}
    </>
  );
}
