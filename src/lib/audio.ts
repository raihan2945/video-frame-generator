/**
 * Background audio helpers.
 *
 * The built-in tracks live in /public/audios. Users can also upload their own.
 */
import { withBasePath } from "./base-path";

export const AUDIO_TRACKS = {
  short: { label: "Short version", src: withBasePath("/audios/audio short.mp3") },
  full: { label: "Full version", src: withBasePath("/audios/audio full.mp3") },
} as const;

export type PresetTrackId = keyof typeof AUDIO_TRACKS;

export const PRESET_TRACK_IDS = Object.keys(AUDIO_TRACKS) as PresetTrackId[];
export const DEFAULT_TRACK_ID: PresetTrackId = "short";

export async function loadAudioUrl(ctx: BaseAudioContext, url: string) {
  const res = await fetch(encodeURI(url));
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return ctx.decodeAudioData(await res.arrayBuffer());
}

export async function decodeAudioFile(ctx: BaseAudioContext, file: File) {
  const data = await file.arrayBuffer();
  return ctx.decodeAudioData(data);
}
