import { type RefObject, useEffect, useState } from "react";
import { normalizeLink } from "../../lib/schedule-editor";
import type { FormatCommand } from "./ScheduleToolbar";

/** Formatting commands for the message body, and which are on at the caret. */
export function useMessageFormatting(
  bodyRef: RefObject<HTMLDivElement | null>,
) {
  const [activeFormats, setActiveFormats] = useState<
    Partial<Record<FormatCommand, boolean>>
  >({});

  // Keep toolbar pressed states in sync with the caret position.
  useEffect(() => {
    function update() {
      const body = bodyRef.current;
      const selection = document.getSelection();
      if (
        !body ||
        !selection?.anchorNode ||
        !body.contains(selection.anchorNode)
      )
        return;
      setActiveFormats({
        bold: document.queryCommandState("bold"),
        italic: document.queryCommandState("italic"),
        insertUnorderedList: document.queryCommandState("insertUnorderedList"),
        insertOrderedList: document.queryCommandState("insertOrderedList"),
      });
    }
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [bodyRef]);

  function format(command: FormatCommand) {
    if (command === "createLink") {
      const url = normalizeLink(
        window.prompt("Link URL (http, https or mailto)") ?? "",
      );
      if (!url) return;
      document.execCommand(command, false, url);
    } else {
      document.execCommand(command);
    }
    bodyRef.current?.focus();
    setActiveFormats({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      insertUnorderedList: document.queryCommandState("insertUnorderedList"),
      insertOrderedList: document.queryCommandState("insertOrderedList"),
    });
  }

  return { activeFormats, format };
}
