"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/**
 * Width state for a resizable pane, remembered in localStorage per key.
 * Returns [width, setWidth(persisted), resetWidth].
 */
export function usePersistentWidth(
  storageKey: string,
  defaultWidth: number,
  min: number,
  max: number
): [number, (w: number) => void, () => void] {
  const [width, setWidthState] = useState<number>(defaultWidth);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved > 0) {
        setWidthState(clamp(saved, min, max));
      }
    } catch {
      // storage unavailable
    }
  }, [storageKey, min, max]);

  const setWidth = useCallback(
    (w: number) => {
      const next = Math.round(clamp(w, min, max));
      setWidthState(next);
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // ignore
      }
    },
    [storageKey, min, max]
  );

  const reset = useCallback(() => setWidth(defaultWidth), [setWidth, defaultWidth]);

  return [width, setWidth, reset];
}

/**
 * Persistent boolean state stored in localStorage.
 */
export function usePersistentBoolean(
  storageKey: string,
  defaultValue: boolean
): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [val, setVal] = useState<boolean>(defaultValue);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === "1" || raw === "true") setVal(true);
      else if (raw === "0" || raw === "false") setVal(false);
    } catch {
      // ignore
    }
  }, [storageKey]);

  const update = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setVal((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        try {
          window.localStorage.setItem(storageKey, resolved ? "1" : "0");
        } catch {
          // ignore
        }
        return resolved;
      });
    },
    [storageKey]
  );

  return [val, update];
}

interface ResizeHandleProps {
  /** Which side of the handle the resizable pane sits on. "left" = pane is left of the handle. */
  paneSide: "left" | "right";
  /** Ref to the pane element whose width is being resized. */
  paneRef: React.RefObject<HTMLElement | null>;
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
  onReset?: () => void;
  /** Dragging this far past the minimum collapses the pane. */
  onCollapse?: () => void;
  label: string;
  className?: string;
}

const COLLAPSE_OVERSHOOT = 68;

/**
 * Vertical drag handle between columns/windows.
 * - Visible tactile pill grip so users immediately discover resizable borders
 * - Live width badge while dragging (zero full-tree React re-renders during pointermove)
 * - Double-click to reset to default width
 * - Arrow keys (Shift = bigger steps) when focused
 * - Drag past minimum edge to smoothly collapse the pane
 */
export default function ResizeHandle({
  paneSide,
  paneRef,
  width,
  min,
  max,
  onResize,
  onReset,
  onCollapse,
  label,
  className = "",
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const [willCollapse, setWillCollapse] = useState(false);
  const [livePx, setLivePx] = useState<number>(Math.round(width));
  const dragState = useRef<{
    startX: number;
    startWidth: number;
    latest: number;
    collapse: boolean;
  } | null>(null);
  const rafRef = useRef<number | null>(null);

  const endDrag = useCallback(() => {
    document.body.classList.remove("is-col-resizing");
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const st = dragState.current;
    dragState.current = null;
    setDragging(false);
    setWillCollapse(false);
    if (!st) return;
    if (st.collapse && onCollapse) {
      if (paneRef.current) paneRef.current.style.width = "";
      paneRef.current?.classList.remove("is-collapse-preview");
      onCollapse();
      return;
    }
    paneRef.current?.classList.remove("is-collapse-preview");
    onResize(st.latest);
  }, [onCollapse, onResize, paneRef]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st) return;
      const delta = paneSide === "left" ? e.clientX - st.startX : st.startX - e.clientX;
      const raw = st.startWidth + delta;
      const collapse = Boolean(onCollapse) && raw < min - COLLAPSE_OVERSHOOT;
      st.latest = clamp(raw, min, max);
      st.collapse = collapse;
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          const pane = paneRef.current;
          const cur = dragState.current;
          if (!pane || !cur) return;
          pane.style.width = `${cur.latest}px`;
          pane.classList.toggle("is-collapse-preview", cur.collapse);
          setWillCollapse(cur.collapse);
          setLivePx(Math.round(cur.latest));
        });
      }
    };
    const onUp = () => endDrag();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, endDrag, max, min, onCollapse, paneRef, paneSide]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title={`${label} — drag to resize, double-click to reset${
        onCollapse ? ", drag past edge to hide" : ""
      }`}
      className={[
        "col-resize-handle",
        dragging ? "is-dragging" : "",
        willCollapse ? "will-collapse" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startWidth = paneRef.current?.getBoundingClientRect().width || width;
        dragState.current = {
          startX: e.clientX,
          startWidth,
          latest: startWidth,
          collapse: false,
        };
        setLivePx(Math.round(startWidth));
        document.body.classList.add("is-col-resizing");
        setDragging(true);
      }}
      onDoubleClick={() => onReset?.()}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 18;
        const grow = paneSide === "left" ? "ArrowRight" : "ArrowLeft";
        const shrink = paneSide === "left" ? "ArrowLeft" : "ArrowRight";
        if (e.key === grow) {
          e.preventDefault();
          onResize(clamp(width + step, min, max));
        } else if (e.key === shrink) {
          e.preventDefault();
          onResize(clamp(width - step, min, max));
        } else if (e.key === "Enter" || e.key === "Home") {
          e.preventDefault();
          onReset?.();
        }
      }}
    >
      <span className="col-resize-grip" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {dragging && (
        <span className="col-resize-readout" aria-hidden="true">
          {willCollapse ? "Release to hide" : `${livePx}px`}
        </span>
      )}
    </div>
  );
}
