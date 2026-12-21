"use client";

import { useEffect, useRef, useState } from "react";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  DEFAULT_TRANSFORM,
  MAX_USER_ZOOM,
  MIN_USER_ZOOM,
  drawScene,
  panTransform,
  photoGeometry,
  zoomTransform,
  type FrameStyleId,
  type PhotoTransform,
} from "@/lib/frame-renderer";
import { MinusIcon, MoveIcon, PlusIcon, ResetIcon } from "./icons";
import { Modal } from "./modal";

/**
 * Full-screen editor for the photo's position and zoom inside the frame.
 * Changes are a draft until Done; Cancel (or Escape) throws them away.
 */
export function PhotoEditor({
  image,
  overlay,
  styleId,
  initial,
  onDone,
  onCancel,
}: {
  image: ImageBitmap;
  overlay: HTMLImageElement | null;
  styleId: FrameStyleId;
  initial: PhotoTransform;
  onDone: (t: PhotoTransform) => void;
  onCancel: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [transform, setTransform] = useState(initial);
  /** Active pointers on the canvas, in canvas pixels, for drag and pinch. */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const [panning, setPanning] = useState(false);
  const [touched, setTouched] = useState(false);

  const geometry = photoGeometry(image, styleId);
  const update = (fn: (t: PhotoTransform) => PhotoTransform) => {
    setTouched(true);
    setTransform(fn);
  };
  const zoomBy = (factor: number) => update((t) => zoomTransform(t, geometry, t.zoom * factor));
  const isDefault =
    transform.zoom === DEFAULT_TRANSFORM.zoom && transform.x === 0 && transform.y === 0;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) drawScene(ctx, { image, overlay, styleId, transform, time: 0, duration: 1 });
  }, [image, overlay, styleId, transform]);

  /** Client coordinates to canvas pixels. */
  const toCanvasPoint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (CANVAS_WIDTH / rect.width),
      y: (clientY - rect.top) * (CANVAS_HEIGHT / rect.height),
    };
  };

  // One finger (or the mouse) moves the photo; two fingers pinch-zoom and move.
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, toCanvasPoint(e.clientX, e.clientY));
    setPanning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const before = [...pointers.values()];
    const p = toCanvasPoint(e.clientX, e.clientY);
    pointers.set(e.pointerId, p);
    const after = [...pointers.values()];

    if (after.length === 1) {
      update((t) => panTransform(t, geometry, p.x - prev.x, p.y - prev.y));
      return;
    }
    const [a0, b0] = before;
    const [a1, b1] = after;
    const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
    const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
    const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
    const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
    update((t) => {
      const moved = panTransform(t, geometry, m1.x - m0.x, m1.y - m0.y);
      return d0 > 0 ? zoomTransform(moved, geometry, moved.zoom * (d1 / d0), m1) : moved;
    });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pointers = pointersRef.current;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) setPanning(false);
  };

  const handleKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const step = e.shiftKey ? 60 : 15;
    const pan = (dx: number, dy: number) => update((t) => panTransform(t, geometry, dx, dy));
    switch (e.key) {
      case "ArrowLeft":
        pan(-step, 0);
        break;
      case "ArrowRight":
        pan(step, 0);
        break;
      case "ArrowUp":
        pan(0, -step);
        break;
      case "ArrowDown":
        pan(0, step);
        break;
      case "+":
      case "=":
        zoomBy(1.1);
        break;
      case "-":
      case "_":
        zoomBy(1 / 1.1);
        break;
      case "0":
        setTransform(DEFAULT_TRANSFORM);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // Scroll wheel / trackpad pinch zooms around the cursor. React's onWheel is
  // passive, so it can't stop the page scrolling; attach the listener directly.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const focal = {
        x: (e.clientX - rect.left) * (CANVAS_WIDTH / rect.width),
        y: (e.clientY - rect.top) * (CANVAS_HEIGHT / rect.height),
      };
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // ctrlKey is set for trackpad pinches, which send small deltas.
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015));
      const g = photoGeometry(image, styleId);
      setTouched(true);
      setTransform((t) => zoomTransform(t, g, t.zoom * factor, focal));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [image, styleId]);

  return (
    <Modal variant="fullscreen" onClose={onCancel} labelledBy="photo-editor-title">
      <div className="flex h-full flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
        <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 rounded-full px-4 text-[15px] font-medium text-zinc-300 transition active:bg-white/10"
          >
            Cancel
          </button>
          <h2 id="photo-editor-title" className="text-[15px] font-semibold">
            Adjust photo
          </h2>
          <button
            type="button"
            autoFocus
            onClick={() => onDone(transform)}
            className="min-h-11 rounded-full bg-emerald-500 px-5 text-[15px] font-semibold text-zinc-950 transition active:scale-95"
          >
            Done
          </button>
        </header>

        <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <canvas
              ref={canvasRef}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              tabIndex={0}
              aria-label="Photo position. Drag to move the photo, pinch or scroll to zoom. Arrow keys move, plus and minus zoom, 0 resets."
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              onLostPointerCapture={handlePointerEnd}
              onKeyDown={handleKey}
              onDoubleClick={() => setTransform(DEFAULT_TRANSFORM)}
              className={`h-auto max-h-full w-auto max-w-full touch-none select-none rounded-xl shadow-2xl outline-none ring-white/20 focus-visible:ring-4 ${
                panning ? "cursor-grabbing" : "cursor-grab"
              }`}
            />
          </div>
          <p
            aria-hidden
            className={`pointer-events-none absolute inset-x-0 bottom-6 mx-auto flex w-fit items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm font-medium backdrop-blur transition-opacity duration-500 ${
              touched ? "opacity-0" : "opacity-100"
            }`}
          >
            <MoveIcon />
            Drag to move · Pinch to zoom
          </p>
        </div>

        <div className="shrink-0 space-y-4 px-5 pb-5 pt-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={transform.zoom <= MIN_USER_ZOOM}
              onClick={() => zoomBy(1 / 1.2)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 transition active:bg-white/20 disabled:opacity-30"
            >
              <MinusIcon />
            </button>
            <input
              type="range"
              aria-label="Zoom"
              min={MIN_USER_ZOOM}
              max={MAX_USER_ZOOM}
              step={0.01}
              value={transform.zoom}
              onChange={(e) => {
                const zoom = Number(e.currentTarget.value);
                update((t) => zoomTransform(t, geometry, zoom));
              }}
              className="range-light h-11 min-w-0 flex-1 cursor-pointer"
            />
            <button
              type="button"
              aria-label="Zoom in"
              disabled={transform.zoom >= MAX_USER_ZOOM}
              onClick={() => zoomBy(1.2)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 transition active:bg-white/20 disabled:opacity-30"
            >
              <PlusIcon />
            </button>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm tabular-nums text-zinc-400">
              Zoom {Math.round(transform.zoom * 100)}%
            </span>
            <button
              type="button"
              disabled={isDefault}
              onClick={() => setTransform(DEFAULT_TRANSFORM)}
              className="flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-zinc-300 transition active:bg-white/10 disabled:opacity-30"
            >
              <ResetIcon />
              Reset
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
