/**
 * Draws the framed photo onto a canvas. The same function renders the live
 * preview and every frame of the exported video, so they always match.
 */

export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1350; // 4:5 portrait, good for social feeds
export const VIDEO_DURATION = 30; // seconds

export type FrameStyleId = "walnut" | "gold" | "gallery";

interface FrameStyle {
  label: string;
  background: [string, string];
  /** Gradient stops for the frame moulding, top-left to bottom-right. */
  moulding: string[];
  mouldingWidth: number;
  mat: string;
  matWidth: number;
  /** Thin line where the mat meets the photo. */
  bevel: string;
}

export const FRAME_STYLES: Record<FrameStyleId, FrameStyle> = {
  walnut: {
    label: "Walnut",
    background: ["#e9e2d6", "#cfc4b2"],
    moulding: ["#6b4226", "#4a2c17", "#7a4d2c", "#3d2412"],
    mouldingWidth: 62,
    mat: "#f6f1e7",
    matWidth: 54,
    bevel: "#d8ceb9",
  },
  gold: {
    label: "Gold",
    background: ["#2b2622", "#151210"],
    moulding: ["#f3d98b", "#b8893a", "#f8e6a8", "#8c6424"],
    mouldingWidth: 58,
    mat: "#fbf8f1",
    matWidth: 48,
    bevel: "#e2d6b8",
  },
  gallery: {
    label: "Gallery white",
    background: ["#d9dde2", "#b9c0c8"],
    moulding: ["#ffffff", "#eceef0", "#ffffff", "#dfe2e6"],
    mouldingWidth: 34,
    mat: "#ffffff",
    matWidth: 72,
    bevel: "#e3e5e8",
  },
};

export interface SceneOptions {
  image: CanvasImageSource & { width: number; height: number } | null;
  styleId: FrameStyleId;
  /** Seconds since the start of the video. */
  time: number;
  /** Fade in from / out to black at the ends (used for the export). */
  fade?: boolean;
}

// Outer bounds of the frame, centred, 4:5.
const FRAME_W = 860;
const FRAME_H = 1075;
const FRAME_X = (CANVAS_WIDTH - FRAME_W) / 2;
const FRAME_Y = (CANVAS_HEIGHT - FRAME_H) / 2;

const FADE_IN = 0.6;
const FADE_OUT = 1.2;
const MAX_ZOOM = 0.08; // slow push-in over the whole video

export function drawScene(ctx: CanvasRenderingContext2D, opts: SceneOptions) {
  const style = FRAME_STYLES[opts.styleId];
  const t = Math.max(0, Math.min(opts.time, VIDEO_DURATION));

  ctx.save();
  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  drawBackground(ctx, style);
  drawMoulding(ctx, style);

  // Mat (passe-partout)
  const m = style.mouldingWidth;
  const matX = FRAME_X + m;
  const matY = FRAME_Y + m;
  const matW = FRAME_W - m * 2;
  const matH = FRAME_H - m * 2;
  ctx.fillStyle = style.mat;
  ctx.fillRect(matX, matY, matW, matH);
  // Soft inner shadow cast by the moulding onto the mat
  const shadow = ctx.createLinearGradient(0, matY, 0, matY + 24);
  shadow.addColorStop(0, "rgba(0,0,0,0.18)");
  shadow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = shadow;
  ctx.fillRect(matX, matY, matW, 24);

  // Photo window
  const p = style.matWidth;
  const photoX = matX + p;
  const photoY = matY + p;
  const photoW = matW - p * 2;
  const photoH = matH - p * 2;

  ctx.fillStyle = style.bevel;
  ctx.fillRect(photoX - 4, photoY - 4, photoW + 8, photoH + 8);

  ctx.save();
  ctx.beginPath();
  ctx.rect(photoX, photoY, photoW, photoH);
  ctx.clip();
  if (opts.image) {
    const zoom = 1 + MAX_ZOOM * (t / VIDEO_DURATION);
    drawCover(ctx, opts.image, photoX, photoY, photoW, photoH, zoom);
  } else {
    drawPlaceholder(ctx, photoX, photoY, photoW, photoH);
  }
  ctx.restore();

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

function drawBackground(ctx: CanvasRenderingContext2D, style: FrameStyle) {
  const bg = ctx.createRadialGradient(
    CANVAS_WIDTH / 2,
    CANVAS_HEIGHT * 0.4,
    100,
    CANVAS_WIDTH / 2,
    CANVAS_HEIGHT / 2,
    CANVAS_HEIGHT * 0.8,
  );
  bg.addColorStop(0, style.background[0]);
  bg.addColorStop(1, style.background[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Drop shadow of the frame on the wall
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 28;
  ctx.fillStyle = "#000";
  ctx.fillRect(FRAME_X, FRAME_Y, FRAME_W, FRAME_H);
  ctx.restore();
}

function drawMoulding(ctx: CanvasRenderingContext2D, style: FrameStyle) {
  const grad = ctx.createLinearGradient(
    FRAME_X,
    FRAME_Y,
    FRAME_X + FRAME_W,
    FRAME_Y + FRAME_H,
  );
  style.moulding.forEach((c, i) =>
    grad.addColorStop(i / (style.moulding.length - 1), c),
  );
  ctx.fillStyle = grad;
  ctx.fillRect(FRAME_X, FRAME_Y, FRAME_W, FRAME_H);

  // Bevel: light from the top-left, so each side gets its own shade.
  const x0 = FRAME_X;
  const y0 = FRAME_Y;
  const x1 = FRAME_X + FRAME_W;
  const y1 = FRAME_Y + FRAME_H;
  const m = style.mouldingWidth;
  const sides: [number[][], string][] = [
    [[[x0, y0], [x1, y0], [x1 - m, y0 + m], [x0 + m, y0 + m]], "rgba(255,255,255,0.22)"], // top
    [[[x0, y0], [x0 + m, y0 + m], [x0 + m, y1 - m], [x0, y1]], "rgba(255,255,255,0.10)"], // left
    [[[x1, y0], [x1, y1], [x1 - m, y1 - m], [x1 - m, y0 + m]], "rgba(0,0,0,0.16)"], // right
    [[[x0, y1], [x0 + m, y1 - m], [x1 - m, y1 - m], [x1, y1]], "rgba(0,0,0,0.28)"], // bottom
  ];
  for (const [pts, fill] of sides) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  // Fine outer and inner edge lines
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.strokeRect(x0 + 1, y0 + 1, FRAME_W - 2, FRAME_H - 2);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.strokeRect(x0 + m * 0.35, y0 + m * 0.35, FRAME_W - m * 0.7, FRAME_H - m * 0.7);
}

/** Draws the image like CSS `object-fit: cover`, scaled about its centre. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & { width: number; height: number },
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
  ctx.font = "500 40px system-ui, sans-serif";
  ctx.fillText("Your photo here", x + w / 2, y + h / 2 - 20);
  ctx.font = "28px system-ui, sans-serif";
  ctx.fillText("Upload or drop an image", x + w / 2, y + h / 2 + 30);
}
