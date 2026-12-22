"use client";

import { useState } from "react";
import styles from "./GuidePage.module.css";

type CopyTemplateButtonProps = {
  subject: string;
  body: string;
};

export function CopyTemplateButton({ subject, body }: CopyTemplateButtonProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const text = `Subject: ${subject}\n\n${body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      className={styles.copyBtn}
      onClick={handleCopy}
      aria-live="polite"
    >
      {copied ? "Copied" : "Copy email"}
    </button>
  );
}
