"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AUDIO_TRACKS,
  DEFAULT_TRACK_ID,
  PRESET_TRACK_IDS,
  decodeAudioFile,
  loadAudioUrl,
  type PresetTrackId,
} from "@/lib/audio";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  DEFAULT_FRAME_ID,
  DEFAULT_TRANSFORM,
  FRAME_IDS,
  FRAME_STYLES,
  drawScene,
  type FrameStyleId,
  type PhotoTransform,
} from "@/lib/frame-renderer";
import { exportVideo } from "@/lib/video-export";
import {
  ExportDialog,
  ImageResultDialog,
  formatDuration,
  type ExportState,
} from "./export-dialog";
import {
  CheckIcon,
  DownloadIcon,
  EqualizerIcon,
  ImageIcon,
  MoveIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  Spinner,
  UploadIcon,
  VideoIcon,
} from "./icons";
import { PhotoEditor } from "./photo-editor";

type TrackId = PresetTrackId | "custom";

export default function FrameStudio() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exportPreviewRef = useRef<HTMLCanvasElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const presetCacheRef = useRef(new Map<PresetTrackId, Promise<AudioBuffer>>());
  const previewRef = useRef<{
    source: AudioBufferSourceNode;
    startedAt: number;
    duration: number;
  } | null>(null);
  const previewTokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [styleId, setStyleId] = useState<FrameStyleId>(DEFAULT_FRAME_ID);
  const [overlays, setOverlays] = useState<Partial<Record<FrameStyleId, HTMLImageElement>>>({});
  const [trackId, setTrackId] = useState<TrackId>(DEFAULT_TRACK_ID);
  const [customAudio, setCustomAudio] = useState<{ buffer: AudioBuffer; name: string } | null>(null);
  const [durations, setDurations] = useState<Partial<Record<TrackId, number>>>({});
  const [loadingTrack, setLoadingTrack] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ExportState>({ status: "idle" });
  const [exportOpen, setExportOpen] = useState(false);
  const [imageResult, setImageResult] = useState<{ url: string; file: File } | null>(null);
  const [savingImage, setSavingImage] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [transform, setTransform] = useState<PhotoTransform>(DEFAULT_TRANSFORM);
  const transformRef = useRef(transform);

  const busy =
    exportState.status === "preparing" ||
    exportState.status === "recording" ||
    exportState.status === "finalizing";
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

  const loadPreset = useCallback((id: PresetTrackId) => {
    const cache = presetCacheRef.current;
    let promise = cache.get(id);
    if (!promise) {
      // An offline context can decode before any user gesture; the buffer
      // still plays in the real AudioContext later.
      const decoder = new OfflineAudioContext(2, 1, 44100);
      promise = loadAudioUrl(decoder, AUDIO_TRACKS[id].src).then((buffer) => {
        setDurations((prev) => ({ ...prev, [id]: buffer.duration }));
        return buffer;
      });
      // Let a failed load be retried next time.
      promise.catch(() => cache.delete(id));
      cache.set(id, promise);
    }
    return promise;
  }, []);

  // Load the built-in tracks up front so their lengths are known.
  useEffect(() => {
    for (const id of PRESET_TRACK_IDS) {
      loadPreset(id).catch(() => setMessage(`Could not load "${AUDIO_TRACKS[id].label}".`));
    }
  }, [loadPreset]);

  /** The buffer for a track id (default: the selected one), or a buffer as-is. */
  const getTrack = useCallback(
    (which: TrackId | AudioBuffer = trackId): Promise<AudioBuffer> => {
      if (which instanceof AudioBuffer) return Promise.resolve(which);
      if (which === "custom") {
        if (customAudio) return Promise.resolve(customAudio.buffer);
        which = DEFAULT_TRACK_ID;
      }
      return loadPreset(which);
    },
    [trackId, customAudio, loadPreset],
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
    setLoadingTrack(false);
  }, []);

  const startPreview = useCallback(
    async (which?: TrackId | AudioBuffer) => {
      stopPreview();
      const token = previewTokenRef.current;
      const ctx = getAudioCtx();
      // Browsers only allow audio after a user gesture; don't wait forever.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
      let buffer: AudioBuffer;
      setLoadingTrack(true);
      try {
        buffer = await getTrack(which);
      } catch {
        if (token === previewTokenRef.current) setMessage("Could not load that music track.");
        return;
      } finally {
        if (token === previewTokenRef.current) setLoadingTrack(false);
      }
      if (token !== previewTokenRef.current) return; // superseded
      if (ctx.state !== "running") return; // blocked until the user taps play
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(ctx.destination);
      source.start();
      previewRef.current = { source, startedAt: ctx.currentTime, duration: buffer.duration };
      setPlaying(true);
    },
    [getAudioCtx, getTrack, stopPreview],
  );

  // ---------- drawing ----------

  // Static frame while idle
  useEffect(() => {
    if (playing || busy) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) drawScene(ctx, { image, overlay, styleId, transform, time: 0, duration: 1 });
  }, [image, overlay, styleId, transform, playing, busy]);

  // The animation loop reads the latest transform without restarting.
  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  // Animated preview in sync with the music
  useEffect(() => {
    if (!playing) return;
    const ctx = canvasRef.current?.getContext("2d");
    const audioCtx = audioCtxRef.current;
    if (!ctx || !audioCtx) return;
    let raf = 0;
    const loop = () => {
      const preview = previewRef.current;
      const duration = preview?.duration ?? 1;
      const t = preview ? (audioCtx.currentTime - preview.startedAt) % duration : 0;
      drawScene(ctx, { image, overlay, styleId, transform: transformRef.current, time: t, duration });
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

  // Messages disappear after a few seconds.
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message]);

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
      setTransform(DEFAULT_TRANSFORM);
      setMessage(null);
      clearResult();
      if (!playing) void startPreview();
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
      setCustomAudio({ buffer, name: file.name.replace(/\.[^.]+$/, "") });
      setDurations((prev) => ({ ...prev, custom: buffer.duration }));
      setTrackId("custom");
      setMessage(null);
      clearResult();
      void startPreview(buffer);
    } catch {
      setMessage("Could not read that audio file. Try an MP3, M4A or WAV file.");
    }
  };

  /** Tapping a track selects and plays it; tapping the playing one pauses. */
  const tapTrack = (id: TrackId) => {
    if (id === trackId && (playing || loadingTrack)) {
      stopPreview();
      return;
    }
    if (id !== trackId) clearResult();
    setTrackId(id);
    setMessage(null);
    void startPreview(id === "custom" && customAudio ? customAudio.buffer : id);
  };

  const selectFrame = (id: FrameStyleId) => {
    if (id === styleId) return;
    setStyleId(id);
    clearResult();
  };

  const trackOptions: { id: TrackId; label: string; custom?: boolean }[] = [
    ...PRESET_TRACK_IDS.map((id) => ({ id, label: AUDIO_TRACKS[id].label })),
    ...(customAudio ? [{ id: "custom" as const, label: customAudio.name, custom: true }] : []),
  ];
  const trackLabel = trackOptions.find((o) => o.id === trackId)?.label ?? "";
  const selectedDuration = durations[trackId];

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (file.type.startsWith("audio/")) void handleAudio(file);
    else void handlePhoto(file);
  };

  // Unlock audio on the tap that opens a file picker, so playback can start
  // as soon as the file is chosen.
  const primeAudio = () => void getAudioCtx().resume();

  const choosePhoto = () => {
    primeAudio();
    photoInputRef.current?.click();
  };

  // ---------- export ----------

  const handleExport = async () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !image || !overlay) return;

    // Unlock audio and keep the screen on while still inside the tap.
    const audioCtx = getAudioCtx();
    void audioCtx.resume();
    const wakeLock = navigator.wakeLock?.request("screen").catch(() => null);

    stopPreview();
    clearResult();
    setMessage(null);
    setExportOpen(true);
    setExportState({ status: "preparing" });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const audio = await getTrack();
      if (controller.signal.aborted) throw new DOMException("Export cancelled", "AbortError");
      // The video is exactly as long as the music.
      const duration = audio.duration;
      setExportState({ status: "recording", progress: 0, duration });
      const { blob, extension } = await exportVideo({
        canvas,
        render: (time) => {
          drawScene(ctx, { image, overlay, styleId, transform, time, duration, fade: true });
          const mirror = exportPreviewRef.current?.getContext("2d");
          mirror?.drawImage(canvas, 0, 0, mirror.canvas.width, mirror.canvas.height);
        },
        audioCtx,
        audio,
        duration,
        onProgress: (progress) =>
          setExportState(
            progress >= 1 ? { status: "finalizing" } : { status: "recording", progress, duration },
          ),
        signal: controller.signal,
      });
      const file = new File([blob], `framed-video.${extension}`, { type: blob.type });
      const url = URL.createObjectURL(file);
      resultUrlRef.current = url;
      setExportState({ status: "done", url, file });
      navigator.vibrate?.(40);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setExportState({ status: "idle" });
        setExportOpen(false);
      } else {
        setExportState({
          status: "error",
          message: err instanceof Error ? err.message : "Could not create the video.",
        });
      }
    } finally {
      abortRef.current = null;
      void wakeLock?.then((lock) => lock?.release());
    }
  };

  /** A still of the framed photo, as it looks in the preview (no fade or zoom). */
  const handleImageExport = async () => {
    if (!image || !overlay || savingImage) return;
    setSavingImage(true);
    setMessage(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = CANVAS_WIDTH;
      canvas.height = CANVAS_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no canvas");
      drawScene(ctx, { image, overlay, styleId, transform, time: 0, duration: 1 });
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("no blob");
      const file = new File([blob], "framed-photo.png", { type: "image/png" });
      setImageResult({ url: URL.createObjectURL(file), file });
      navigator.vibrate?.(40);
    } catch {
      setMessage("Could not create the image.");
    } finally {
      setSavingImage(false);
    }
  };

  const closeImageResult = () => {
    if (imageResult) URL.revokeObjectURL(imageResult.url);
    setImageResult(null);
  };

  // ---------- UI ----------

  const ready = !!image && !!overlay;
  const hasResult = exportState.status === "done";

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 dark:bg-zinc-950">
      {/* App bar */}
      <header className="sticky top-0 z-20 border-b border-zinc-200/70 bg-white/85 pt-[env(safe-area-inset-top)] backdrop-blur-lg dark:border-zinc-800/70 dark:bg-zinc-950/85">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <VideoIcon className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold leading-tight">Photo Frame Video</h1>
            <p className="truncate text-xs text-zinc-500">Photo · Frame · Music → Video</p>
          </div>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 content-start gap-5 px-4 pb-32 pt-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8 lg:pb-10 lg:pt-8">
        {/* Preview */}
        <section
          aria-label="Preview"
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className="lg:sticky lg:top-22 lg:self-start"
        >
          <div
            className={`relative mx-auto aspect-square w-full max-w-[min(100%,72dvh)] overflow-hidden rounded-3xl bg-white shadow-xl shadow-zinc-900/10 ring-1 ring-zinc-900/5 transition dark:bg-zinc-900 dark:ring-white/10 ${
              dragging ? "ring-4 ring-emerald-500/70" : ""
            }`}
          >
            <canvas
              ref={canvasRef}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              aria-hidden
              className="h-full w-full"
            />

            {/* The whole preview is one big tap target. */}
            <button
              type="button"
              disabled={busy}
              onClick={() => (image ? setEditorOpen(true) : choosePhoto())}
              aria-label={image ? "Adjust photo position" : "Add your photo"}
              className="group absolute inset-0 outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-emerald-500/70"
            >
              {image && (
                <span className="absolute bottom-3 right-3 flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-black/65 px-3.5 text-[13px] font-medium text-white shadow-lg backdrop-blur transition group-active:scale-95">
                  <MoveIcon />
                  Adjust
                </span>
              )}
            </button>

            {image && (
              <button
                type="button"
                disabled={busy}
                onClick={choosePhoto}
                className="absolute bottom-3 left-3 flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-black/65 px-3.5 text-[13px] font-medium text-white shadow-lg backdrop-blur transition active:scale-95"
              >
                <ImageIcon className="h-4 w-4" />
                Change photo
              </button>
            )}

            {image && (
              <button
                type="button"
                disabled={busy}
                onClick={() => (playing ? stopPreview() : void startPreview())}
                aria-label={playing ? "Pause music" : "Play music"}
                className="absolute right-3 top-3 flex h-10 max-w-[60%] items-center gap-2 rounded-full bg-black/65 pl-3 pr-3.5 text-[13px] font-medium text-white shadow-lg backdrop-blur transition active:scale-95"
              >
                {loadingTrack ? (
                  <Spinner className="h-4 w-4" />
                ) : playing ? (
                  <PauseIcon />
                ) : (
                  <PlayIcon />
                )}
                <span className="truncate">{trackLabel}</span>
              </button>
            )}
          </div>
        </section>

        {/* Steps */}
        <div className="flex min-w-0 flex-col gap-4">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void handlePhoto(file);
            }}
          />

          {/* 1. Frame */}
          <Step n={1} title="Choose a frame" done={!!image}>
            <div
              role="radiogroup"
              aria-label="Frame"
              className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 py-1.5 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-2 lg:overflow-visible lg:px-0"
            >
              {FRAME_IDS.map((id) => (
                <FrameOption
                  key={id}
                  id={id}
                  active={id === styleId}
                  disabled={busy}
                  image={image}
                  overlay={overlays[id] ?? null}
                  transform={transform}
                  onSelect={() => selectFrame(id)}
                />
              ))}
            </div>
          </Step>

          {/* 2. Music */}
          <Step n={2} title="Pick the music" done={!!image}>
            <div role="radiogroup" aria-label="Music" className="flex flex-col gap-2">
              {trackOptions.map((opt) => {
                const active = opt.id === trackId;
                const duration = durations[opt.id];
                const isPlaying = active && playing;
                const isLoading = active && loadingTrack;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => tapTrack(opt.id)}
                    className={`flex min-h-16 items-center gap-3 rounded-2xl border-2 p-2.5 pr-4 text-left transition active:scale-[0.99] disabled:opacity-50 ${
                      active
                        ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30"
                        : "border-transparent bg-white ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800"
                    }`}
                  >
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition ${
                        active
                          ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/30"
                          : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      {isLoading ? (
                        <Spinner className="h-4 w-4" />
                      ) : isPlaying ? (
                        <EqualizerIcon className="h-4 w-4" />
                      ) : (
                        <PlayIcon />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold" title={opt.label}>
                        {opt.label}
                      </span>
                      <span className="block text-[13px] tabular-nums text-zinc-500">
                        {[
                          opt.custom ? "Your music" : null,
                          duration !== undefined ? formatDuration(duration) : "Loading…",
                          isPlaying ? "Playing" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                        active
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-zinc-300 dark:border-zinc-600"
                      }`}
                    >
                      {active && <CheckIcon className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
              <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed border-zinc-300 p-2.5 pr-4 text-left transition active:scale-[0.99] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-500 dark:border-zinc-700">
                <input
                  type="file"
                  accept="audio/*"
                  disabled={busy}
                  className="sr-only"
                  onClick={primeAudio}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (file) void handleAudio(file);
                  }}
                />
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-500">
                  <UploadIcon />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">
                    {customAudio ? "Use different music" : "Upload your own"}
                  </span>
                  <span className="block text-[13px] text-zinc-500">MP3, M4A or WAV</span>
                </span>
                <MusicIcon className="h-4 w-4 text-zinc-400" />
              </label>
            </div>
            <p className="text-[13px] text-zinc-500">
              The video is as long as the music you pick.
            </p>
            <a
              href={encodeURI(AUDIO_TRACKS.full.src)}
              download="Full version.mp3"
              className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-white px-4 text-[15px] font-semibold text-emerald-700 ring-1 ring-zinc-200 transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:bg-zinc-900 dark:text-emerald-400 dark:ring-zinc-800"
            >
              <DownloadIcon className="h-4 w-4" />
              Download full version (MP3)
            </a>
          </Step>

          {/* Create — a bar pinned to the bottom on phones, inline on desktop. */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/70 bg-white/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-lg lg:static lg:z-auto lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none dark:border-zinc-800/70 dark:bg-zinc-950/90 lg:dark:bg-transparent">
            <div className="mx-auto flex max-w-6xl gap-2.5 [&>*:last-child]:flex-1">
              {image && (
                <button
                  type="button"
                  disabled={!ready || busy || savingImage}
                  onClick={handleImageExport}
                  className="flex min-h-14 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white px-4 text-base font-semibold text-zinc-900 ring-1 ring-zinc-300 transition active:scale-[0.98] disabled:opacity-50 dark:bg-zinc-900 dark:text-white dark:ring-zinc-700"
                >
                  {savingImage ? <Spinner /> : <ImageIcon className="h-5 w-5" />}
                  Image
                </button>
              )}
              {!image ? (
                <button
                  type="button"
                  onClick={choosePhoto}
                  className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-semibold text-white shadow-lg shadow-emerald-600/30 transition active:scale-[0.98]"
                >
                  <ImageIcon className="h-5 w-5" />
                  Add your photo
                </button>
              ) : hasResult ? (
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-semibold text-white shadow-lg shadow-emerald-600/30 transition active:scale-[0.98]"
                >
                  <PlayIcon />
                  View your video
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={handleExport}
                  className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-semibold text-white shadow-lg shadow-emerald-600/30 transition active:scale-[0.98] disabled:bg-zinc-300 disabled:text-zinc-500 disabled:shadow-none dark:disabled:bg-zinc-800"
                >
                  {busy ? <Spinner /> : <VideoIcon />}
                  {busy
                    ? "Creating video…"
                    : selectedDuration !== undefined
                      ? `Create video · ${formatDuration(selectedDuration)}`
                      : "Create video"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {message && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-28 z-40 mx-auto max-w-md animate-sheet-up rounded-2xl bg-zinc-900 px-4 py-3 text-sm text-white shadow-xl lg:bottom-6 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {message}
        </div>
      )}

      {editorOpen && image && (
        <PhotoEditor
          image={image}
          overlay={overlay}
          styleId={styleId}
          initial={transform}
          onCancel={() => setEditorOpen(false)}
          onDone={(t) => {
            setEditorOpen(false);
            if (t.zoom !== transform.zoom || t.x !== transform.x || t.y !== transform.y) {
              setTransform(t);
              clearResult();
            }
          }}
        />
      )}

      {imageResult && (
        <ImageResultDialog
          url={imageResult.url}
          file={imageResult.file}
          onClose={closeImageResult}
        />
      )}

      {exportOpen && exportState.status !== "idle" && (
        <ExportDialog
          state={exportState}
          previewRef={exportPreviewRef}
          onCancel={() => abortRef.current?.abort()}
          onClose={() => setExportOpen(false)}
          onRetry={() => void handleExport()}
        />
      )}
    </div>
  );
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-zinc-900/5 dark:bg-zinc-900 dark:ring-white/10">
      <h2 className="flex items-center gap-2.5 text-[15px] font-semibold">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold transition ${
            done
              ? "bg-emerald-600 text-white"
              : "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
          }`}
        >
          {done ? <CheckIcon className="h-3.5 w-3.5" /> : n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

const THUMB_SIZE = 240;

/** A frame choice, drawn with the user's own photo in it. */
function FrameOption({
  id,
  active,
  disabled,
  image,
  overlay,
  transform,
  onSelect,
}: {
  id: FrameStyleId;
  active: boolean;
  disabled: boolean;
  image: ImageBitmap | null;
  overlay: HTMLImageElement | null;
  transform: PhotoTransform;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(THUMB_SIZE / CANVAS_WIDTH, 0, 0, THUMB_SIZE / CANVAS_HEIGHT, 0, 0);
    drawScene(ctx, { image, overlay, styleId: id, transform, time: 0, duration: 1 });
  }, [id, image, overlay, transform]);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      className="flex w-[7.5rem] shrink-0 snap-start flex-col items-center gap-2 text-[13px] font-medium transition active:scale-[0.97] disabled:opacity-50 lg:w-auto"
    >
      <span
        className={`relative block aspect-square w-full overflow-hidden rounded-2xl transition ${
          active
            ? "ring-[3px] ring-emerald-600 ring-offset-2 ring-offset-white dark:ring-offset-zinc-900"
            : "ring-1 ring-zinc-200 dark:ring-zinc-700"
        }`}
      >
        <canvas ref={ref} width={THUMB_SIZE} height={THUMB_SIZE} className="h-full w-full" aria-hidden />
        {active && (
          <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white shadow">
            <CheckIcon className="h-3.5 w-3.5" />
          </span>
        )}
      </span>
      <span className={active ? "text-emerald-700 dark:text-emerald-400" : "text-zinc-600 dark:text-zinc-400"}>
        {FRAME_STYLES[id].label}
      </span>
    </button>
  );
}
