"use client";

import styles from "../ScheduleEditor.module.css";
import type { FieldErrors } from "./fieldErrors";
import ScheduleToolbar, { type FormatCommand } from "./ScheduleToolbar";

export default function MessageField({
  bodyRef,
  activeFormats,
  format,
  onInput,
  fieldErrors,
}: {
  bodyRef: React.Ref<HTMLDivElement>;
  activeFormats: Partial<Record<FormatCommand, boolean>>;
  format: (command: FormatCommand) => void;
  onInput: React.FormEventHandler<HTMLDivElement>;
  fieldErrors: FieldErrors;
}) {
  function handleEditorKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      format("createLink");
    }
  }

  return (
    <div className={styles.field}>
      <label htmlFor="message">Message</label>
      <div
        className={`${styles.editor} ${fieldErrors.message ? styles.invalid : ""}`}
      >
        <ScheduleToolbar activeFormats={activeFormats} format={format} />
        {/* biome-ignore lint/a11y/useSemanticElements: a contenteditable region provides rich text editing */}
        <div
          id="message"
          ref={bodyRef}
          className={styles.body}
          role="textbox"
          aria-label="Message"
          aria-multiline="true"
          data-placeholder="Write the message that goes out each time."
          aria-invalid={fieldErrors.message ? true : undefined}
          aria-describedby={fieldErrors.message ? "message-error" : undefined}
          tabIndex={0}
          contentEditable
          suppressContentEditableWarning
          onInput={onInput}
          onKeyDown={handleEditorKeys}
        />
      </div>
      {fieldErrors.message ? (
        <p id="message-error" className={styles.fieldError}>
          {fieldErrors.message}
        </p>
      ) : null}
    </div>
  );
}
