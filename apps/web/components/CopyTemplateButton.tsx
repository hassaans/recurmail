"use client";

import { useState } from "react";
import controls from "./controls.module.css";
import styles from "./GuidePage.module.css";

type CopyTemplateButtonProps = {
  subject: string;
  body: string;
};

export function CopyTemplateButton({ subject, body }: CopyTemplateButtonProps) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleCopy() {
    const text = `Subject: ${subject}\n\n${body}`;
    setFailed(false);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (cause) {
      console.error(cause);
      setCopied(false);
      setFailed(true);
    }
  }

  // The parent row wraps, so the message takes a full line under the button.
  return (
    <>
      <button
        type="button"
        className={styles.copyBtn}
        onClick={handleCopy}
        aria-live="polite"
      >
        {copied ? "Copied" : "Copy email"}
      </button>
      {failed ? (
        <p
          className={controls.error}
          role="alert"
          style={{ flexBasis: "100%", margin: 0 }}
        >
          Copying did not work. Select the text below and copy it instead.
        </p>
      ) : null}
    </>
  );
}
