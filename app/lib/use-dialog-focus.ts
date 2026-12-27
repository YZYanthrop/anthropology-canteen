import { useEffect, useRef } from "react";

type ElementRef<T extends HTMLElement> = { current: T | null };

export function useDialogFocus(
  open: boolean,
  dialogRef: ElementRef<HTMLElement>,
  initialFocusRef: ElementRef<HTMLElement>,
  returnFocusRef: ElementRef<HTMLElement>,
  onRequestClose: () => void,
) {
  const closeRef = useRef(onRequestClose);

  useEffect(() => {
    closeRef.current = onRequestClose;
  }, [onRequestClose]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const returnTarget = returnFocusRef.current;
    const focusableSelector = [
      "button:not([disabled])",
      "a[href]",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      '[tabindex]:not([tabindex="-1"])',
    ].join(",");
    const focusable = () =>
      [...dialog.querySelectorAll<HTMLElement>(focusableSelector)].filter(
        (element) => element.getAttribute("aria-hidden") !== "true",
      );
    const focusTimer = window.setTimeout(() => {
      const target = initialFocusRef.current || focusable()[0] || dialog;
      target.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      window.setTimeout(() => {
        if (returnTarget?.isConnected) returnTarget.focus();
      }, 0);
    };
  }, [dialogRef, initialFocusRef, open, returnFocusRef]);
}

export function rememberDialogTrigger(target: ElementRef<HTMLElement>) {
  if (document.activeElement instanceof HTMLElement) {
    target.current = document.activeElement;
  }
}
