/**
 * Records the canvas plus background audio into a video file using
 * MediaRecorder. Recording happens in real time, so a 30 second video takes
 * 30 seconds to export.
 */

const CANDIDATE_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function pickVideoMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return CANDIDATE_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

export interface ExportOptions {
  canvas: HTMLCanvasElement;
  /** Draws the frame for a time in seconds. */
  render: (time: number) => void;
  audioCtx: AudioContext;
  audio: AudioBuffer;
  duration: number;
  fps?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  extension: "mp4" | "webm";
}

const AUDIO_FADE_IN = 0.5;
const AUDIO_FADE_OUT = 1.5;

export async function exportVideo({
  canvas,
  render,
  audioCtx,
  audio,
  duration,
  fps = 30,
  onProgress,
  signal,
}: ExportOptions): Promise<ExportResult> {
  const mimeType = pickVideoMimeType();
  if (!mimeType) {
    throw new Error("This browser cannot record video. Try a recent Chrome, Edge, Firefox or Safari.");
  }

  await audioCtx.resume();
  render(0);

  // Audio graph: looped track → fade envelope → recorder (and speakers, so the
  // user hears what is being recorded).
  const source = audioCtx.createBufferSource();
  source.buffer = audio;
  source.loop = true;
  const gain = audioCtx.createGain();
  const audioDest = audioCtx.createMediaStreamDestination();
  source.connect(gain);
  gain.connect(audioDest);
  gain.connect(audioCtx.destination);

  const videoStream = canvas.captureStream(fps);
  const stream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...audioDest.stream.getAudioTracks(),
  ]);

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (e) => reject((e as ErrorEvent).error ?? new Error("Recording failed"));
  });

  const t0 = audioCtx.currentTime;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(1, t0 + AUDIO_FADE_IN);
  gain.gain.setValueAtTime(1, t0 + duration - AUDIO_FADE_OUT);
  gain.gain.linearRampToValueAtTime(0, t0 + duration);

  recorder.start(1000);
  source.start(t0);

  // Drive frames from the audio clock so picture and sound stay in sync.
  // setInterval (not requestAnimationFrame) keeps running if the tab is hidden.
  let aborted = false;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearInterval(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      aborted = true;
      finish();
    };
    const tick = () => {
      const elapsed = audioCtx.currentTime - t0;
      render(Math.min(elapsed, duration));
      onProgress?.(Math.min(elapsed / duration, 1));
      if (elapsed >= duration) finish();
    };
    const timer = setInterval(tick, 1000 / fps);
    signal?.addEventListener("abort", onAbort);
  });

  source.stop();
  source.disconnect();
  gain.disconnect();
  recorder.stop();
  await stopped;
  stream.getTracks().forEach((t) => t.stop());
  videoStream.getTracks().forEach((t) => t.stop());

  if (aborted) throw new DOMException("Export cancelled", "AbortError");

  const type = recorder.mimeType || mimeType;
  return {
    blob: new Blob(chunks, { type: type.split(";")[0] }),
    extension: type.startsWith("video/mp4") ? "mp4" : "webm",
  };
}
