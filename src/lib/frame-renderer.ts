/**
 * Draws the framed photo onto a canvas. The same function renders the live
 * preview and every frame of the exported video, so they always match.
 *
 * Each frame is a square PNG overlay (in /public/frames) with a transparent
 * photo window. The photo is drawn into that window first, then the overlay
 * is drawn on top so the frame artwork covers the photo's edges.
 */

export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1080; // square, to match the frame artwork
export const VIDEO_DURATION = 30; // seconds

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
    src: "/frames/green-circle.png",
    window: { shape: "circle", cx: 622, cy: 623, r: 592 },
    background: "#eef5ea",
  },
  "green-classic": {
    label: "Green classic",
    src: "/frames/green-classic.png",
    window: { shape: "rect", x: 40, y: 278, w: 1172, h: 777 },
    background: "#ffffff",
  },
  "blue-classic": {
    label: "Blue classic",
    src: "/frames/blue-classic.png",
    window: { shape: "rect", x: 46, y: 279, w: 1162, h: 781 },
    background: "#ffffff",
  },
  "blue-circle": {
    label: "Blue circle",
    src: "/frames/blue-circle.png",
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

export interface SceneOptions {
  image: Drawable | null;
  /** The loaded frame PNG for styleId; null while it is still loading. */
  overlay: Drawable | null;
  styleId: FrameStyleId;
  /** Seconds since the start of the video. */
  time: number;
  /** Fade in from / out to black at the ends (used for the export). */
  fade?: boolean;
}

const FADE_IN = 0.6;
const FADE_OUT = 1.2;
const MAX_ZOOM = 0.08; // slow push-in over the whole video

export function drawScene(ctx: CanvasRenderingContext2D, opts: SceneOptions) {
  const style: FrameStyle = FRAME_STYLES[opts.styleId];
  const t = Math.max(0, Math.min(opts.time, VIDEO_DURATION));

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
    const zoom = 1 + MAX_ZOOM * (t / VIDEO_DURATION);
    drawCover(ctx, opts.image, bx, by, bw, bh, zoom);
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
        : t > VIDEO_DURATION - FADE_OUT
          ? (t - (VIDEO_DURATION - FADE_OUT)) / FADE_OUT
          : 0;
    if (alpha > 0) {
      ctx.fillStyle = `rgba(0,0,0,${alpha})`;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }
  }

  ctx.restore();
}

/** Draws the image like CSS `object-fit: cover`, scaled about its centre. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: Drawable,
  x: number,
  y: number,
  w: number,
  h: number,
  zoom: number,
) {
  const scale = Math.max(w / img.width, h / img.height) * zoom;
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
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
