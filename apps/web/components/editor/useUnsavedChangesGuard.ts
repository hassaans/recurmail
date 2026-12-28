import { useEffect, useRef } from "react";

const LEAVE_MESSAGE =
  "Leave without saving? The changes to this schedule will be lost.";

/**
 * Asks before the user leaves with unsaved edits. The caller sets the refs:
 * bodyEditedRef and dirtyRef on a message edit, and leavingRef and dirtyRef
 * when a save is about to navigate.
 */
export function useUnsavedChangesGuard(ready: boolean, fingerprint: string) {
  // Unsaved-changes guard: a fingerprint of the form taken once it is ready,
  // plus a flag for message edits (the editor body lives outside React state).
  const baselineRef = useRef<string | null>(null);
  const bodyEditedRef = useRef(false);
  const leavingRef = useRef(false);
  const dirtyRef = useRef(false);
  useEffect(() => {
    if (!ready) return;
    if (baselineRef.current === null) baselineRef.current = fingerprint;
    dirtyRef.current =
      fingerprint !== baselineRef.current || bodyEditedRef.current;
  }, [ready, fingerprint]);

  // Leaving with unsaved edits asks first: browser close, reload and back go
  // through beforeunload; same-tab link clicks (Cancel, the shell navigation, logo) get a
  // confirm dialog. Saving clears the guard before it navigates.
  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current || leavingRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    function handleLinkClick(event: MouseEvent) {
      if (!dirtyRef.current || leavingRef.current) return;
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const target = event.target as Element | null;
      const anchor = target?.closest?.("a[href]");
      if (!anchor || anchor.closest("[contenteditable]")) return;
      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("#") || anchor.getAttribute("target") === "_blank")
        return;
      if (window.confirm(LEAVE_MESSAGE)) {
        leavingRef.current = true;
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleLinkClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleLinkClick, true);
    };
  }, []);

  return { bodyEditedRef, dirtyRef, leavingRef };
}
