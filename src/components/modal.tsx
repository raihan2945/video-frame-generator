"use client";

import { useEffect, useRef } from "react";

/**
 * A native <dialog> shown with showModal() while mounted: the page behind is
 * inert, focus stays inside and Escape asks to close. Mount it to open it.
 */
export function Modal({
  onClose,
  dismissible = true,
  variant,
  labelledBy,
  children,
}: {
  onClose: () => void;
  /** When false, Escape and backdrop taps do nothing. */
  dismissible?: boolean;
  /** fullscreen: covers the screen. sheet: slides up from the bottom on
   * phones and is a centred card on larger screens. */
  variant: "fullscreen" | "sheet";
  labelledBy?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(e) => {
        // A click on the dialog element itself is a click on the backdrop.
        if (variant === "sheet" && dismissible && e.target === e.currentTarget) onClose();
      }}
      className={
        variant === "fullscreen"
          ? "m-0 h-dvh max-h-none w-full max-w-none animate-fade-in overflow-hidden bg-zinc-950 p-0 text-white backdrop:bg-black"
          : "mx-auto mb-0 mt-auto max-h-[92dvh] w-full max-w-none animate-sheet-up overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm sm:mb-auto sm:max-w-md sm:rounded-3xl dark:bg-zinc-900 dark:text-zinc-100"
      }
    >
      {children}
    </dialog>
  );
}
