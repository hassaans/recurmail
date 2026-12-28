"use client";

import type { Weekday } from "@recurmail/core";
import {
  type CustomRule,
  INTERVAL_UNITS,
  type IntervalUnit,
  MONTH_NAMES,
  ORDINAL_POSITIONS,
  ordinal,
  WEEKDAYS,
} from "../../lib/schedule-editor";
import styles from "../ScheduleEditor.module.css";
import DayChips from "./DayChips";
import type { FieldErrors } from "./fieldErrors";
import { MONTH_DAYS } from "./monthDays";

export default function CustomRepeatBuilder({
  custom,
  updateCustom,
  fieldErrors,
}: {
  custom: CustomRule;
  updateCustom: (patch: Partial<CustomRule>) => void;
  fieldErrors: FieldErrors;
}) {
  return (
    <div className={styles.builder} data-testid="custom-builder">
      <div className={styles.builderRow}>
        <label htmlFor="custom-interval" className={styles.builderText}>
          Every
        </label>
        <input
          id="custom-interval"
          className={`${styles.numberInput} ${fieldErrors.custom ? styles.invalid : ""}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={999}
          step={1}
          aria-label="Repeat every"
          value={custom.interval > 0 ? custom.interval : ""}
          onChange={(event) =>
            updateCustom({
              interval: Math.min(
                999,
                Math.max(0, Math.floor(Number(event.target.value))),
              ),
            })
          }
          aria-invalid={fieldErrors.custom ? true : undefined}
          aria-describedby={fieldErrors.custom ? "custom-error" : undefined}
        />
        <div className={styles.selectWrap}>
          <select
            id="custom-unit"
            aria-label="Repeat unit"
            value={custom.unit}
            onChange={(event) =>
              updateCustom({
                unit: event.target.value as IntervalUnit,
              })
            }
          >
            {INTERVAL_UNITS.map((unit) => (
              <option key={unit.key} value={unit.key}>
                {custom.interval === 1 ? unit.singular : unit.plural}
              </option>
            ))}
          </select>
        </div>
      </div>
      {custom.unit === "weeks" ? (
        <fieldset
          className={styles.fieldset}
          aria-describedby={fieldErrors.days ? "days-error" : undefined}
        >
          <legend className={styles.legend}>On</legend>
          <DayChips
            value={custom.days}
            onChange={(days) => updateCustom({ days })}
            invalid={Boolean(fieldErrors.days)}
          />
          {fieldErrors.days ? (
            <p id="days-error" className={styles.fieldError}>
              {fieldErrors.days}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {custom.unit === "months" ? (
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>On</legend>
          <div className={styles.modeRow}>
            <input
              id="custom-month-mode-day"
              type="radio"
              name="custom-month-mode"
              value="day"
              checked={custom.monthlyMode === "day"}
              onChange={() => updateCustom({ monthlyMode: "day" })}
            />
            <label
              htmlFor="custom-month-mode-day"
              className={styles.builderText}
            >
              day
            </label>
            <div className={styles.selectWrap}>
              <select
                id="custom-month-day"
                aria-label="Day of the month"
                value={custom.monthDay}
                disabled={custom.monthlyMode !== "day"}
                onChange={(event) =>
                  updateCustom({
                    monthDay: Number(event.target.value),
                  })
                }
              >
                {MONTH_DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className={styles.modeRow}>
            <input
              id="custom-month-mode-weekday"
              type="radio"
              name="custom-month-mode"
              value="weekday"
              checked={custom.monthlyMode === "weekday"}
              onChange={() => updateCustom({ monthlyMode: "weekday" })}
            />
            <label
              htmlFor="custom-month-mode-weekday"
              className={styles.builderText}
            >
              the
            </label>
            <div className={styles.selectWrap}>
              <select
                id="custom-ordinal"
                aria-label="Week of the month"
                value={custom.ordinal}
                disabled={custom.monthlyMode !== "weekday"}
                onChange={(event) =>
                  updateCustom({
                    ordinal: Number(
                      event.target.value,
                    ) as CustomRule["ordinal"],
                  })
                }
              >
                {ORDINAL_POSITIONS.map((position) => (
                  <option key={position.value} value={position.value}>
                    {position.name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.selectWrap}>
              <select
                id="custom-weekday"
                aria-label="Weekday"
                value={custom.weekday}
                disabled={custom.monthlyMode !== "weekday"}
                onChange={(event) =>
                  updateCustom({
                    weekday: event.target.value as Weekday,
                  })
                }
              >
                {WEEKDAYS.map((day) => (
                  <option key={day.key} value={day.key}>
                    {day.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {custom.monthlyMode === "day" && custom.monthDay > 28 ? (
            <p className={styles.hint}>
              Months without a {ordinal(custom.monthDay)} are skipped.
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {custom.unit === "years" ? (
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>On</legend>
          <div className={styles.builderRow}>
            <div className={styles.selectWrap}>
              <select
                id="custom-month"
                aria-label="Month"
                value={custom.month}
                onChange={(event) =>
                  updateCustom({
                    month: Number(event.target.value),
                  })
                }
              >
                {MONTH_NAMES.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.selectWrap}>
              <select
                id="custom-month-day"
                aria-label="Day of the month"
                value={custom.monthDay}
                onChange={(event) =>
                  updateCustom({
                    monthDay: Number(event.target.value),
                  })
                }
              >
                {MONTH_DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </fieldset>
      ) : null}
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Ends</legend>
        <div className={styles.builderRow}>
          <div className={styles.selectWrap}>
            <select
              id="custom-ends"
              aria-label="Ends"
              value={custom.ends}
              onChange={(event) =>
                updateCustom({
                  ends: event.target.value as CustomRule["ends"],
                })
              }
            >
              <option value="never">Never</option>
              <option value="on">On</option>
              <option value="after">After</option>
            </select>
          </div>
          {custom.ends === "on" ? (
            <input
              id="custom-end-date"
              className={styles.dateInput}
              type="date"
              aria-label="End date"
              value={custom.endDate}
              onChange={(event) =>
                updateCustom({ endDate: event.target.value })
              }
            />
          ) : null}
          {custom.ends === "after" ? (
            <>
              <input
                id="custom-end-count"
                className={styles.numberInput}
                type="number"
                inputMode="numeric"
                min={1}
                max={999}
                step={1}
                aria-label="Number of sends"
                value={custom.endCount > 0 ? custom.endCount : ""}
                onChange={(event) =>
                  updateCustom({
                    endCount: Math.min(
                      999,
                      Math.max(0, Math.floor(Number(event.target.value))),
                    ),
                  })
                }
              />
              <span className={styles.builderText}>
                {custom.endCount === 1 ? "send" : "sends"}
              </span>
            </>
          ) : null}
        </div>
      </fieldset>
      {fieldErrors.custom ? (
        <p id="custom-error" className={styles.fieldError}>
          {fieldErrors.custom}
        </p>
      ) : null}
    </div>
  );
}
