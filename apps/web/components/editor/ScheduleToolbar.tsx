"use client";

import { useRef } from "react";
import styles from "../ScheduleEditor.module.css";

export type FormatCommand =
  | "bold"
  | "italic"
  | "insertUnorderedList"
  | "insertOrderedList"
  | "createLink";

const TOOLBAR: {
  command: FormatCommand;
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
}[] = [
  {
    command: "bold",
    label: "Bold",
    shortcut: "Ctrl+B",
    icon: (
      <path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z" />
    ),
  },
  {
    command: "italic",
    label: "Italic",
    shortcut: "Ctrl+I",
    icon: <path d="M14 5h5M5 19h5M14 5l-4 14" />,
  },
  {
    command: "insertUnorderedList",
    label: "Bulleted list",
    icon: (
      <>
        <path d="M9 6h11M9 12h11M9 18h11" />
        <circle cx="4.5" cy="6" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="4.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="4.5" cy="18" r="1.4" fill="currentColor" stroke="none" />
      </>
    ),
  },
  {
    command: "insertOrderedList",
    label: "Numbered list",
    icon: (
      <>
        <path d="M10 6h10M10 12h10M10 18h10" />
        <path d="M4 4.5h1.3V8M3.4 10.6h2.3l-2.3 2.8h2.3M3.4 15.8h2a1.1 1.1 0 0 1 0 2.2h-.6a1.1 1.1 0 0 1 0 2.2h-2" />
      </>
    ),
  },
  {
    command: "createLink",
    label: "Insert link",
    shortcut: "Ctrl+K",
    icon: (
      <>
        <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5" />
        <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5" />
      </>
    ),
  },
];

export default function ScheduleToolbar({
  activeFormats,
  format,
}: {
  activeFormats: Partial<Record<FormatCommand, boolean>>;
  format: (command: FormatCommand) => void;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);

  function handleToolbarKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const buttons = Array.from(
      toolbarRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    const current = buttons.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (current < 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = (current + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  return (
    <div
      ref={toolbarRef}
      className={styles.toolbar}
      role="toolbar"
      aria-label="Message formatting"
      aria-controls="message"
      onKeyDown={handleToolbarKeys}
    >
      {TOOLBAR.map((tool, index) => (
        <button
          key={tool.command}
          type="button"
          className={styles.tool}
          aria-label={tool.label}
          title={
            tool.shortcut ? `${tool.label} (${tool.shortcut})` : tool.label
          }
          aria-pressed={
            tool.command === "createLink"
              ? undefined
              : Boolean(activeFormats[tool.command])
          }
          tabIndex={index === 0 ? 0 : -1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => format(tool.command)}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {tool.icon}
          </svg>
        </button>
      ))}
    </div>
  );
}
