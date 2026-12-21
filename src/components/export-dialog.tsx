"use client";

import { useState } from "react";
import { CANVAS_HEIGHT, CANVAS_WIDTH } from "@/lib/frame-renderer";
import { CheckIcon, CloseIcon, DownloadIcon, ShareIcon, Spinner } from "./icons";
import { Modal } from "./modal";

export type ExportState =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "recording"; progress: number; duration: number }
  | { status: "finalizing" }
  | { status: "done"; url: string; file: File }
  | { status: "error"; message: string };

export function formatDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const STEPS = ["Prepare", "Record", "Finish"] as const;

/**
 * Bottom sheet that shows the video being made, then the finished video with
 * Save and Share.
 */
export function ExportDialog({
  state,
  previewRef,
  onCancel,
  onClose,
  onRetry,
}: {
  state: ExportState;
  /** The studio mirrors each recorded frame into this canvas. */
  previewRef: React.RefObject<HTMLCanvasElement | null>;
  onCancel: () => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const busy =
    state.status === "preparing" || state.status === "recording" || state.status === "finalizing";
  const step = state.status === "preparing" ? 0 : state.status === "recording" ? 1 : 2;

  return (
    <Modal variant="sheet" dismissible={!busy} onClose={onClose} labelledBy="export-title">
      <div className="flex flex-col gap-5 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto h-1.5 w-10 rounded-full bg-zinc-300 sm:hidden dark:bg-zinc-700" aria-hidden />

        {busy && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="export-title" className="text-lg font-semibold">
                  Creating your video
                </h2>
                <p className="mt-0.5 text-sm text-zinc-500">
                  Keep this screen open until it finishes.
                </p>
              </div>
            </div>

            <div className="relative mx-auto aspect-square w-full max-w-[16rem] overflow-hidden rounded-2xl bg-zinc-100 shadow-inner dark:bg-zinc-800">
              <canvas
                ref={previewRef}
                width={CANVAS_WIDTH / 3}
                height={CANVAS_HEIGHT / 3}
                aria-hidden
                className="h-full w-full"
              />
              {state.status === "recording" && (
                <span className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-xs font-semibold text-white">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                  REC
                </span>
              )}
              {state.status !== "recording" && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/60 backdrop-blur-sm dark:bg-zinc-900/60">
                  <Spinner className="h-8 w-8 text-emerald-600" />
                </div>
              )}
            </div>

            <Progress state={state} />

            <ol className="flex items-center gap-2" aria-label="Steps">
              {STEPS.map((label, i) => {
                const doneStep = i < step;
                const current = i === step;
                return (
                  <li key={label} className="flex flex-1 items-center gap-2">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                        doneStep
                          ? "bg-emerald-600 text-white"
                          : current
                            ? "bg-emerald-100 text-emerald-700 ring-2 ring-emerald-600 dark:bg-emerald-950 dark:text-emerald-300"
                            : "bg-zinc-100 text-zinc-400 dark:bg-zinc-800"
                      }`}
                    >
                      {doneStep ? <CheckIcon className="h-3.5 w-3.5" /> : i + 1}
                    </span>
                    <span
                      className={`text-xs font-medium ${current ? "" : "text-zinc-500"}`}
                      aria-current={current ? "step" : undefined}
                    >
                      {label}
                    </span>
                  </li>
                );
              })}
            </ol>

            <button
              type="button"
              disabled={state.status === "finalizing"}
              onClick={onCancel}
              className="min-h-12 rounded-2xl border border-zinc-300 text-[15px] font-semibold transition active:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:active:bg-zinc-800"
            >
              Cancel
            </button>
          </>
        )}

        {state.status === "done" && <Result url={state.url} file={state.file} onClose={onClose} />}

        {state.status === "error" && (
          <>
            <div className="flex items-start justify-between gap-3">
              <h2 id="export-title" className="text-lg font-semibold">
                Something went wrong
              </h2>
              <CloseButton onClick={onClose} />
            </div>
            <p className="rounded-2xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {state.message}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-12 rounded-2xl bg-emerald-600 text-[15px] font-semibold text-white transition active:scale-[0.98]"
            >
              Try again
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

function Progress({ state }: { state: ExportState }) {
  if (state.status !== "recording") {
    return (
      <div className="flex flex-col gap-2" role="status">
        <div className="h-2.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            className={`h-full rounded-full bg-emerald-600 ${
              state.status === "finalizing" ? "w-full animate-pulse" : "w-1/4 animate-indeterminate"
            }`}
          />
        </div>
        <p className="text-sm text-zinc-500">
          {state.status === "finalizing" ? "Finishing the video file…" : "Getting the music ready…"}
        </p>
      </div>
    );
  }
  const pct = Math.round(state.progress * 100);
  const elapsed = state.progress * state.duration;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-3xl font-bold tabular-nums tracking-tight">{pct}%</span>
        <span className="text-sm tabular-nums text-zinc-500">
          {formatDuration(state.duration - elapsed)} left
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Video progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-2.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-700 transition-[width] duration-200 ease-linear"
          style={{ width: `${state.progress * 100}%` }}
        />
      </div>
      <p className="text-sm tabular-nums text-zinc-500">
        Recording {formatDuration(elapsed)} of {formatDuration(state.duration)}
      </p>
    </div>
  );
}

/** Bottom sheet with a finished still image, with Save and Share. */
export function ImageResultDialog({
  url,
  file,
  onClose,
}: {
  url: string;
  file: File;
  onClose: () => void;
}) {
  return (
    <Modal variant="sheet" onClose={onClose} labelledBy="export-title">
      <div className="flex flex-col gap-5 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto h-1.5 w-10 rounded-full bg-zinc-300 sm:hidden dark:bg-zinc-700" aria-hidden />
        <Result url={url} file={file} onClose={onClose} />
      </div>
    </Modal>
  );
}

function Result({ url, file, onClose }: { url: string; file: File; onClose: () => void }) {
  const [canShare] = useState(
    () => typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] }),
  );
  const [shareError, setShareError] = useState<string | null>(null);
  const extension = file.name.split(".").pop();
  const kind = file.type.startsWith("image/") ? "image" : "video";
  const size =
    file.size < 1024 * 1024
      ? `${Math.max(1, Math.round(file.size / 1024))} KB`
      : `${(file.size / 1024 / 1024).toFixed(1)} MB`;

  const share = async () => {
    setShareError(null);
    try {
      await navigator.share({ files: [file], title: `My framed ${kind}` });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setShareError(`Sharing didn't work here. Use Save ${kind} instead.`);
      }
    }
  };

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="export-title" className="flex items-center gap-2 text-lg font-semibold">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white">
              <CheckIcon className="h-3.5 w-3.5" />
            </span>
            Your {kind} is ready
          </h2>
          <p className="mt-0.5 text-sm text-zinc-500">
            {extension?.toUpperCase()} · {size}
          </p>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      {kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local blob URL
        <img
          src={url}
          alt="Your framed photo"
          className="mx-auto aspect-square w-full max-w-sm rounded-2xl bg-zinc-100 object-contain dark:bg-zinc-800"
        />
      ) : (
        <video
          src={url}
          controls
          playsInline
          autoPlay
          className="mx-auto aspect-square w-full max-w-sm rounded-2xl bg-black"
        />
      )}
      <div className={`grid gap-3 ${canShare ? "grid-cols-2" : "grid-cols-1"}`}>
        <a
          href={url}
          download={file.name}
          className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-[15px] font-semibold text-white transition active:scale-[0.98]"
        >
          <DownloadIcon />
          Save {kind}
        </a>
        {canShare && (
          <button
            type="button"
            onClick={share}
            className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-[15px] font-semibold text-white transition active:scale-[0.98] dark:bg-white dark:text-zinc-900"
          >
            <ShareIcon />
            Share
          </button>
        )}
      </div>
      {shareError && <p className="text-sm text-red-600">{shareError}</p>}
    </>
  );
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClick}
      className="-mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-500 transition active:bg-zinc-100 dark:active:bg-zinc-800"
    >
      <CloseIcon />
    </button>
  );
}
