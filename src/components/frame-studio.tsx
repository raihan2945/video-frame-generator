"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createDefaultTrack, decodeAudioFile } from "@/lib/audio";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  DEFAULT_FRAME_ID,
  FRAME_IDS,
  FRAME_STYLES,
  VIDEO_DURATION,
  drawScene,
  windowBox,
  type FrameStyleId,
} from "@/lib/frame-renderer";
import { exportVideo } from "@/lib/video-export";

type ExportState =
  | { status: "idle" }
  | { status: "recording"; progress: number }
  | { status: "done"; url: string; extension: string; size: number }
  | { status: "error"; message: string };

const DEFAULT_TRACK_NAME = "Soft ambient (built-in)";

export default function FrameStudio() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const defaultTrackRef = useRef<Promise<AudioBuffer> | null>(null);
  const previewRef = useRef<{ source: AudioBufferSourceNode; startedAt: number } | null>(null);
  const previewTokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [styleId, setStyleId] = useState<FrameStyleId>(DEFAULT_FRAME_ID);
  const [overlays, setOverlays] = useState<Partial<Record<FrameStyleId, HTMLImageElement>>>({});
  const [customAudio, setCustomAudio] = useState<AudioBuffer | null>(null);
  const [audioName, setAudioName] = useState(DEFAULT_TRACK_NAME);
  const [playing, setPlaying] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState>({ status: "idle" });
  const [dragging, setDragging] = useState(false);

  const recording = exportState.status === "recording";
  const overlay = overlays[styleId] ?? null;

  // ---------- frame artwork ----------

  useEffect(() => {
    let cancelled = false;
    for (const id of FRAME_IDS) {
      const img = new Image();
      img.src = FRAME_STYLES[id].src;
      img
        .decode()
        .then(() => {
          if (!cancelled) setOverlays((prev) => ({ ...prev, [id]: img }));
        })
        .catch(() => {
          if (!cancelled) setMessage(`Could not load the "${FRAME_STYLES[id].label}" frame.`);
        });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // ---------- audio ----------

  const getAudioCtx = useCallback(() => {
    if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
    return audioCtxRef.current;
  }, []);

  const getTrack = useCallback(
    (override?: AudioBuffer | null) => {
      const custom = override === undefined ? customAudio : override;
      if (custom) return Promise.resolve(custom);
      defaultTrackRef.current ??= createDefaultTrack(VIDEO_DURATION);
      return defaultTrackRef.current;
    },
    [customAudio],
  );

  const stopPreview = useCallback(() => {
    previewTokenRef.current++;
    const current = previewRef.current;
    if (current) {
      current.source.stop();
      current.source.disconnect();
      previewRef.current = null;
    }
    setPlaying(false);
  }, []);

  const startPreview = useCallback(
    async (override?: AudioBuffer | null) => {
      stopPreview();
      const token = previewTokenRef.current;
      const ctx = getAudioCtx();
      // Browsers only allow audio after a user gesture; don't wait forever.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
      const buffer = await getTrack(override);
      if (token !== previewTokenRef.current) return; // superseded
      if (ctx.state !== "running") {
        setNeedsTapToPlay(true);
        return;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(ctx.destination);
      source.start();
      previewRef.current = { source, startedAt: ctx.currentTime };
      setNeedsTapToPlay(false);
      setPlaying(true);
    },
    [getAudioCtx, getTrack, stopPreview],
  );

  // ---------- drawing ----------

  // Static frame while idle
  useEffect(() => {
    if (playing || recording) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) drawScene(ctx, { image, overlay, styleId, time: 0 });
  }, [image, overlay, styleId, playing, recording]);

  // Animated preview in sync with the music
  useEffect(() => {
    if (!playing) return;
    const ctx = canvasRef.current?.getContext("2d");
    const audioCtx = audioCtxRef.current;
    if (!ctx || !audioCtx) return;
    let raf = 0;
    const loop = () => {
      const startedAt = previewRef.current?.startedAt ?? audioCtx.currentTime;
      const t = (audioCtx.currentTime - startedAt) % VIDEO_DURATION;
      drawScene(ctx, { image, overlay, styleId, time: t });
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [playing, image, overlay, styleId]);

  // Clean up audio, export and object URLs on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      previewRef.current?.source.stop();
      void audioCtxRef.current?.close();
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    };
  }, []);

  // ---------- inputs ----------

  const clearResult = () => {
    if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    resultUrlRef.current = null;
    setExportState({ status: "idle" });
  };

  const handlePhoto = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setMessage("That file is not an image.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      setImage(bitmap);
      setMessage(null);
      clearResult();
      void startPreview();
    } catch {
      setMessage("Could not read that image. Try a JPG, PNG or WebP file.");
    }
  };

  const handleAudio = async (file: File) => {
    if (!file.type.startsWith("audio/")) {
      setMessage("That file is not an audio file.");
      return;
    }
    try {
      const buffer = await decodeAudioFile(getAudioCtx(), file);
      setCustomAudio(buffer);
      setAudioName(file.name);
      setMessage(null);
      clearResult();
      void startPreview(buffer);
    } catch {
      setMessage("Could not decode that audio file. Try an MP3, M4A or WAV file.");
    }
  };

  const resetToBuiltInAudio = () => {
    setCustomAudio(null);
    setAudioName(DEFAULT_TRACK_NAME);
    clearResult();
    if (playing) void startPreview(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (recording) return;
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (file.type.startsWith("audio/")) void handleAudio(file);
    else void handlePhoto(file);
  };

  // Unlock audio on the click that opens a file picker, so playback can start
  // as soon as the file is chosen.
  const primeAudio = () => void getAudioCtx().resume();

  // ---------- export ----------

  const handleExport = async () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !image || !overlay) return;

    stopPreview();
    clearResult();
    setMessage(null);
    setExportState({ status: "recording", progress: 0 });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const audio = await getTrack();
      const { blob, extension } = await exportVideo({
        canvas,
        render: (time) => drawScene(ctx, { image, overlay, styleId, time, fade: true }),
        audioCtx: getAudioCtx(),
        audio,
        duration: VIDEO_DURATION,
        onProgress: (progress) => setExportState({ status: "recording", progress }),
        signal: controller.signal,
      });
      const url = URL.createObjectURL(blob);
      resultUrlRef.current = url;
      setExportState({ status: "done", url, extension, size: blob.size });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setExportState({ status: "idle" });
      } else {
        setExportState({
          status: "error",
          message: err instanceof Error ? err.message : "Export failed.",
        });
      }
    } finally {
      abortRef.current = null;
    }
  };

  // ---------- UI ----------

  const secondsLeft =
    exportState.status === "recording"
      ? Math.ceil(VIDEO_DURATION * (1 - exportState.progress))
      : 0;

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:py-12">
      {/* Preview */}
      <section
        aria-label="Framed photo preview"
        onDragOver={(e) => {
          e.preventDefault();
          if (!recording) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`relative flex items-center justify-center rounded-2xl bg-zinc-100 p-4 transition dark:bg-zinc-900 ${
          dragging ? "ring-4 ring-amber-500/60" : ""
        }`}
      >
        <canvas
          ref={canvasRef}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          className="h-auto max-h-[80vh] w-auto max-w-full rounded-lg shadow-lg"
        />
        {recording && (
          <div className="absolute left-6 top-6 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-sm font-medium text-white">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
            Recording · {secondsLeft}s left
          </div>
        )}
      </section>

      {/* Controls */}
      <aside className="flex flex-col gap-6">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">Photo Frame Video</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Frame your photo, add music, and export a {VIDEO_DURATION}-second video.
          </p>
        </header>

        <Panel step={1} title="Your photo">
          <FileButton
            accept="image/*"
            disabled={recording}
            onClick={primeAudio}
            onFile={handlePhoto}
            primary={!image}
          >
            {image ? "Change photo" : "Upload photo"}
          </FileButton>
          <p className="text-xs text-zinc-500">Or drop an image onto the frame.</p>
        </Panel>

        <Panel step={2} title="Frame">
          <div className="grid grid-cols-2 gap-2">
            {FRAME_IDS.map((id) => {
              const s = FRAME_STYLES[id];
              const box = windowBox(s.window);
              const active = id === styleId;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={recording}
                  aria-pressed={active}
                  onClick={() => {
                    setStyleId(id);
                    clearResult();
                  }}
                  className={`flex flex-col items-center gap-2 rounded-lg border p-2 text-xs transition disabled:opacity-50 ${
                    active
                      ? "border-amber-600 bg-amber-50 dark:bg-amber-950/40"
                      : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-700"
                  }`}
                >
                  <span
                    className="relative block aspect-square w-full overflow-hidden rounded-md shadow-sm"
                    style={{ background: s.background }}
                  >
                    <span
                      className={`absolute bg-zinc-300 ${s.window.shape === "circle" ? "rounded-full" : ""}`}
                      style={{
                        left: `${box.x * 100}%`,
                        top: `${box.y * 100}%`,
                        width: `${box.w * 100}%`,
                        height: `${box.h * 100}%`,
                      }}
                    />
                    {/* Same file the canvas uses, so it is only downloaded once. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.src} alt="" className="absolute inset-0 h-full w-full" />
                  </span>
                  {s.label}
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel step={3} title="Background music">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={recording}
              onClick={() => (playing ? stopPreview() : void startPreview())}
              aria-label={playing ? "Pause music" : "Play music"}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" title={audioName}>
                {audioName}
              </p>
              <p className="text-xs text-zinc-500">
                {playing ? "Playing" : needsTapToPlay ? "Press play to hear the music" : "Paused"}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <FileButton accept="audio/*" disabled={recording} onClick={primeAudio} onFile={handleAudio}>
              Upload audio
            </FileButton>
            {customAudio && (
              <button
                type="button"
                disabled={recording}
                onClick={resetToBuiltInAudio}
                className="rounded-lg px-3 py-2 text-sm text-zinc-600 underline-offset-2 hover:underline disabled:opacity-50 dark:text-zinc-400"
              >
                Use built-in music
              </button>
            )}
          </div>
          <p className="text-xs text-zinc-500">
            Audio shorter than {VIDEO_DURATION}s is looped; longer audio is cut at {VIDEO_DURATION}s.
          </p>
        </Panel>

        <Panel step={4} title="Export video">
          {exportState.status === "recording" ? (
            <div className="flex flex-col gap-2">
              <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full bg-amber-600 transition-[width] duration-200"
                  style={{ width: `${exportState.progress * 100}%` }}
                />
              </div>
              <p className="text-xs text-zinc-500">
                Recording in real time. Keep this tab open · {secondsLeft}s left
              </p>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="self-start rounded-lg border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!image || !overlay}
              onClick={handleExport}
              className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {exportState.status === "done" ? "Export again" : `Export ${VIDEO_DURATION}s video`}
            </button>
          )}
          {!image && <p className="text-xs text-zinc-500">Upload a photo first.</p>}

          {exportState.status === "error" && (
            <p className="text-sm text-red-600">{exportState.message}</p>
          )}

          {exportState.status === "done" && (
            <div className="flex flex-col gap-2">
              <video src={exportState.url} controls playsInline className="w-full rounded-lg bg-black" />
              <a
                href={exportState.url}
                download={`framed-photo.${exportState.extension}`}
                className="rounded-lg bg-zinc-900 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
              >
                Download .{exportState.extension} ({(exportState.size / 1024 / 1024).toFixed(1)} MB)
              </a>
            </div>
          )}
        </Panel>

        {message && (
          <p role="alert" className="text-sm text-red-600">
            {message}
          </p>
        )}
      </aside>
    </div>
  );
}

function Panel({
  step,
  title,
  children,
}: {
  step: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-[11px] text-white dark:bg-zinc-100 dark:text-zinc-900">
          {step}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function FileButton({
  accept,
  disabled,
  primary,
  onClick,
  onFile,
  children,
}: {
  accept: string;
  disabled?: boolean;
  primary?: boolean;
  onClick?: () => void;
  onFile: (file: File) => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-500 ${
        primary
          ? "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
          : "border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      }`}
    >
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        className="sr-only"
        onClick={onClick}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
      {children}
    </label>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 translate-x-px" fill="currentColor" aria-hidden>
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
    </svg>
  );
}
