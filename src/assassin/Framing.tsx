import { type PointerEvent, useEffect, useRef, useState } from "react";
import css from "./assassin.module.css";
import type { Crop } from "./selfie";

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/**
 * Where the photo sits in the circle: its zoom, from 1 (just filling the
 * circle's box) to MAX_ZOOM, and the photo's pixel at the circle's center.
 */
interface View extends Point {
  zoom: number;
}

const MAX_ZOOM = 5;

/** The photo's size on screen: CSS pixels per photo pixel. */
const scaleOf = (box: Size, photo: Size, zoom: number) =>
  zoom * Math.max(box.width / photo.width, box.height / photo.height);

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** A view within its limits, the photo always covering the circle's box. */
function within(view: View, box: Size, photo: Size): View {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const scale = scaleOf(box, photo, zoom);
  const half = { x: box.width / 2 / scale, y: box.height / 2 / scale };
  return {
    zoom,
    x: clamp(view.x, half.x, photo.width - half.x),
    y: clamp(view.y, half.y, photo.height - half.y),
  };
}

const middle = (points: Point[]) => ({
  x: (points[0].x + points[1].x) / 2,
  y: (points[0].y + points[1].y) / 2,
});

const apart = (points: Point[]) =>
  Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);

/**
 * The view after the fingers on the circle moved from `before` to `after`
 * (points in the circle's box): one finger drags the photo, two pinch it,
 * keeping the photo's pixel between them under them.
 */
function moved(
  view: View,
  box: Size,
  photo: Size,
  before: Point[],
  after: Point[],
): View {
  // Two fingers on one spot can't pinch.
  const pinch = before.length > 1 && apart(before) > 0;
  const from = pinch ? middle(before) : before[0];
  const to = pinch ? middle(after) : after[0];
  const zoom = clamp(
    pinch ? (view.zoom * apart(after)) / apart(before) : view.zoom,
    1,
    MAX_ZOOM,
  );
  const was = scaleOf(box, photo, view.zoom);
  const is = scaleOf(box, photo, zoom);
  return within(
    {
      zoom,
      x: view.x + (from.x - box.width / 2) / was - (to.x - box.width / 2) / is,
      y:
        view.y + (from.y - box.height / 2) / was - (to.y - box.height / 2) / is,
    },
    box,
    photo,
  );
}

/**
 * The photo step's confirmation: the photo in the portrait's circle, centered
 * and just filling it, to drag into place and pinch to zoom. Use photo keeps
 * the part of the photo the circle's box shows; Retake goes back.
 */
const Framing = ({
  src,
  busy,
  onUse,
  onRetake,
}: {
  src: string;
  busy: boolean;
  onUse: (crop: Crop) => void;
  onRetake: () => void;
}) => {
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [photo, setPhoto] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  /** The fingers on the circle, by pointer id. */
  const fingers = useRef(new Map<number, Point>());

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() =>
      setBox({ width: node.clientWidth, height: node.clientHeight }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const shown = box && photo && view && within(view, box, photo);
  const scale = shown ? scaleOf(box, photo, shown.zoom) : 0;

  const use = () => {
    if (!box || !shown) return;
    const width = box.width / scale;
    const height = box.height / scale;
    onUse({ x: shown.x - width / 2, y: shown.y - height / 2, width, height });
  };

  const point = (e: PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const lift = (e: PointerEvent) => fingers.current.delete(e.pointerId);

  return (
    <>
      <div
        ref={frame}
        className={`${css.portrait} ${css.sitter} ${css.framing}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fingers.current.set(e.pointerId, point(e));
        }}
        onPointerMove={(e) => {
          const { current } = fingers;
          if (!current.has(e.pointerId) || !box || !photo) return;
          const before = [...current.values()].slice(0, 2);
          current.set(e.pointerId, point(e));
          const after = [...current.values()].slice(0, 2);
          // Each finger's move builds on the last, even within one frame.
          setView(
            (last) =>
              last &&
              moved(within(last, box, photo), box, photo, before, after),
          );
        }}
        onPointerUp={lift}
        onPointerCancel={lift}
      >
        <img
          src={src}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const { naturalWidth: width, naturalHeight: height } =
              e.currentTarget;
            setPhoto({ width, height });
            setView({ zoom: 1, x: width / 2, y: height / 2 });
          }}
          style={
            shown
              ? {
                  width: photo.width * scale,
                  height: photo.height * scale,
                  transform: `translate(${box.width / 2 - shown.x * scale}px, ${box.height / 2 - shown.y * scale}px)`,
                }
              : { visibility: "hidden" }
          }
        />
      </div>
      <p className={css.fit}>Fit your face in the circle</p>
      <button
        type="button"
        disabled={busy || !shown}
        onClick={use}
        className={css.button}
      >
        Use photo
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onRetake}
        className={css.button}
      >
        Retake
      </button>
    </>
  );
};

export default Framing;
