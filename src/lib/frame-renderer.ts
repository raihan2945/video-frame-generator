/**
 * Draws the framed photo onto a canvas. The same function renders the live
 * preview and every frame of the exported video, so they always match.
 *
 * Each frame is a square PNG overlay (in /public/frames) with a transparent
 * photo window. The photo is drawn into that window first, then the overlay
 * is drawn on top so the frame artwork covers the photo's edges.
 */
import { withBasePath } from "./base-path";

export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1080; // square, to match the frame artwork

/** Pixel size of the frame PNGs; window coordinates below use this space. */
const SOURCE_SIZE = 1254;

export type PhotoWindow =
  | { shape: "circle"; cx: number; cy: number; r: number }
  | { shape: "rect"; x: number; y: number; w: number; h: number };

interface FrameStyle {
  label: string;
  src: string;
  /** Where the photo goes, in SOURCE_SIZE pixels. Slightly larger than the
   * transparent hole so the photo tucks under the frame's inner edge. */
  window: PhotoWindow;
  /** Fills anything the overlay leaves transparent outside the window
   * (the corners around the round frames). */
  background: string;
}

export const FRAME_STYLES = {
  "green-circle": {
    label: "Green circle",
    src: withBasePath("/frames/green-circle.png"),
    window: { shape: "circle", cx: 622, cy: 623, r: 592 },
    background: "#eef5ea",
  },
  "green-classic": {
    label: "Green classic",
    src: withBasePath("/frames/green-classic.png"),
    window: { shape: "rect", x: 40, y: 278, w: 1172, h: 777 },
    background: "#ffffff",
  },
  "blue-classic": {
    label: "Blue classic",
    src: withBasePath("/frames/blue-classic.png"),
    window: { shape: "rect", x: 46, y: 279, w: 1162, h: 781 },
    background: "#ffffff",
  },
  "blue-circle": {
    label: "Blue circle",
    src: withBasePath("/frames/blue-circle.png"),
    window: { shape: "circle", cx: 624, cy: 623, r: 604 },
    background: "#f1f3fb",
  },
} satisfies Record<string, FrameStyle>;

export type FrameStyleId = keyof typeof FRAME_STYLES;

export const FRAME_IDS = Object.keys(FRAME_STYLES) as FrameStyleId[];
export const DEFAULT_FRAME_ID: FrameStyleId = "green-circle";

/** Bounding box of a photo window, as fractions (0–1) of the frame size. */
export function windowBox(w: PhotoWindow) {
  const box =
    w.shape === "circle"
      ? { x: w.cx - w.r, y: w.cy - w.r, w: w.r * 2, h: w.r * 2 }
      : { x: w.x, y: w.y, w: w.w, h: w.h };
  return {
    x: box.x / SOURCE_SIZE,
    y: box.y / SOURCE_SIZE,
    w: box.w / SOURCE_SIZE,
    h: box.h / SOURCE_SIZE,
  };
}

type Drawable = CanvasImageSource & { width: number; height: number };

// ---------- photo position & zoom ----------

/**
 * How the user placed the photo in the window. zoom 1 = just covers the
 * window. x/y run from -1 to 1 across the photo's spare width/height beyond
 * the window, so any value keeps the window fully covered.
 */
export interface PhotoTransform {
  zoom: number;
  x: number;
  y: number;
}

export const DEFAULT_TRANSFORM: PhotoTransform = { zoom: 1, x: 0, y: 0 };
export const MIN_USER_ZOOM = 1;
export const MAX_USER_ZOOM = 5;

/** Where the photo window sits on the canvas, and the photo's size at zoom 1,
 * all in canvas pixels. */
export interface PhotoGeometry {
  cx: number;
  cy: number;
  w: number;
  h: number;
  baseW: number;
  baseH: number;
}

export function photoGeometry(img: Drawable, styleId: FrameStyleId): PhotoGeometry {
  const box = windowBox(FRAME_STYLES[styleId].window);
  const w = box.w * CANVAS_WIDTH;
  const h = box.h * CANVAS_HEIGHT;
  const scale = Math.max(w / img.width, h / img.height);
  return {
    cx: (box.x + box.w / 2) * CANVAS_WIDTH,
    cy: (box.y + box.h / 2) * CANVAS_HEIGHT,
    w,
    h,
    baseW: img.width * scale,
    baseH: img.height * scale,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function slack(g: PhotoGeometry, zoom: number) {
  return {
    x: Math.max(0, (g.baseW * zoom - g.w) / 2),
    y: Math.max(0, (g.baseH * zoom - g.h) / 2),
  };
}

/** Photo centre in canvas pixels for a transform. */
function photoCentre(t: PhotoTransform, g: PhotoGeometry) {
  const s = slack(g, t.zoom);
  return { x: g.cx + t.x * s.x, y: g.cy + t.y * s.y };
}

function fromCentre(c: { x: number; y: number }, zoom: number, g: PhotoGeometry): PhotoTransform {
  const s = slack(g, zoom);
  return {
    zoom,
    x: s.x > 0 ? clamp((c.x - g.cx) / s.x, -1, 1) : 0,
    y: s.y > 0 ? clamp((c.y - g.cy) / s.y, -1, 1) : 0,
  };
}

/** Moves the photo by dx/dy canvas pixels, stopping at the window's edges. */
export function panTransform(
  t: PhotoTransform,
  g: PhotoGeometry,
  dx: number,
  dy: number,
): PhotoTransform {
  const c = photoCentre(t, g);
  return fromCentre({ x: c.x + dx, y: c.y + dy }, t.zoom, g);
}

/** Zooms to `zoom`, keeping the canvas point `focal` (default: the window's
 * centre) over the same spot of the photo. */
export function zoomTransform(
  t: PhotoTransform,
  g: PhotoGeometry,
  zoom: number,
  focal: { x: number; y: number } = { x: g.cx, y: g.cy },
): PhotoTransform {
  const z = clamp(zoom, MIN_USER_ZOOM, MAX_USER_ZOOM);
  const c = photoCentre(t, g);
  const k = z / t.zoom;
  return fromCentre({ x: focal.x - (focal.x - c.x) * k, y: focal.y - (focal.y - c.y) * k }, z, g);
}

export interface SceneOptions {
  image: Drawable | null;
  /** User's position and zoom for the photo. */
  transform?: PhotoTransform;
  /** The loaded frame PNG for styleId; null while it is still loading. */
  overlay: Drawable | null;
  styleId: FrameStyleId;
  /** Seconds since the start of the video. */
  time: number;
  /** Length of the whole video in seconds (the music's length). */
  duration: number;
  /** Fade in from / out to black at the ends (used for the export). */
  fade?: boolean;
}

const FADE_IN = 0.6;
const FADE_OUT = 1.2;
const MAX_ZOOM = 0.08; // slow push-in over the whole video

export function drawScene(ctx: CanvasRenderingContext2D, opts: SceneOptions) {
  const style: FrameStyle = FRAME_STYLES[opts.styleId];
  const duration = Math.max(opts.duration, 0.001);
  const t = Math.max(0, Math.min(opts.time, duration));

  ctx.save();
  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.imageSmoothingQuality = "high";

  ctx.fillStyle = style.background;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Photo, clipped to the window, in frame-artwork coordinates.
  ctx.save();
  ctx.scale(CANVAS_WIDTH / SOURCE_SIZE, CANVAS_HEIGHT / SOURCE_SIZE);
  const win = style.window;
  ctx.beginPath();
  if (win.shape === "circle") ctx.arc(win.cx, win.cy, win.r, 0, Math.PI * 2);
  else ctx.rect(win.x, win.y, win.w, win.h);
  ctx.clip();
  const box = windowBox(win);
  const bx = box.x * SOURCE_SIZE;
  const by = box.y * SOURCE_SIZE;
  const bw = box.w * SOURCE_SIZE;
  const bh = box.h * SOURCE_SIZE;
  if (opts.image) {
    const tf = opts.transform ?? DEFAULT_TRANSFORM;
    const zoom = tf.zoom * (1 + MAX_ZOOM * (t / duration));
    drawCover(ctx, opts.image, bx, by, bw, bh, zoom, tf.x, tf.y);
  } else {
    drawPlaceholder(ctx, bx, by, bw, bh);
  }
  ctx.restore();

  if (opts.overlay) {
    ctx.drawImage(opts.overlay, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  }

  if (opts.fade) {
    const alpha =
      t < FADE_IN
        ? 1 - t / FADE_IN
        : t > duration - FADE_OUT
          ? (t - (duration - FADE_OUT)) / FADE_OUT
          : 0;
    if (alpha > 0) {
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }
  }

  ctx.restore();
}

/** Draws the image like CSS `object-fit: cover`, scaled by `zoom` and shifted
 * by panX/panY (-1 to 1) across its spare width/height. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: Drawable,
  x: number,
  y: number,
  w: number,
  h: number,
  zoom: number,
  panX = 0,
  panY = 0,
) {
  const scale = Math.max(w / img.width, h / img.height) * zoom;
  const dw = img.width * scale;
  const dh = img.height * scale;
  const sx = Math.max(0, (dw - w) / 2);
  const sy = Math.max(0, (dh - h) / 2);
  ctx.drawImage(img, x + (w - dw) / 2 + panX * sx, y + (h - dh) / 2 + panY * sy, dw, dh);
}

function drawPlaceholder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.fillStyle = "#ecebe8";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#9a958c";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "500 46px system-ui, sans-serif";
  ctx.fillText("Your photo here", x + w / 2, y + h / 2 - 24);
  ctx.font = "32px system-ui, sans-serif";
  ctx.fillText("Upload or drop an image", x + w / 2, y + h / 2 + 34);
}
