"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePersistentWidth } from "./ResizeHandle";
import LuckyCatMascot from "./LuckyCatMascot";

interface FloatingAiShellProps {
  open: boolean;
  onOpen: () => void;
  badgeText?: string;
  storageKeyPrefix?: string;
  children: React.ReactNode;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/**
 * Space-saving floating launcher button + 2D resizable floating window (width & height)
 * for "Ask a local", allowing full-width PDF reading and note writing without losing AI access.
 */
export default function FloatingAiShell({
  open,
  onOpen,
  badgeText,
  storageKeyPrefix = "llc.float.ask",
  children,
}: FloatingAiShellProps) {
  const [width, setWidth] = usePersistentWidth(`${storageKeyPrefix}.w`, 420, 320, 780);
  const [height, setHeight] = usePersistentWidth(`${storageKeyPrefix}.h`, 560, 360, 860);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [resizingEdge, setResizingEdge] = useState<"left" | "top" | "corner" | null>(null);
  const dragRef = useRef<{
    edge: "left" | "top" | "corner";
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    nextW: number;
    nextH: number;
  } | null>(null);

  useEffect(() => {
    if (!resizingEdge) return;
    const onMove = (e: PointerEvent) => {
      const st = dragRef.current;
      const el = panelRef.current;
      if (!st || !el) return;
      const maxW = Math.min(780, window.innerWidth - 32);
      const maxH = Math.min(860, window.innerHeight - 76);

      if (st.edge === "left" || st.edge === "corner") {
        st.nextW = clamp(st.startW + (st.startX - e.clientX), 320, maxW);
        el.style.width = `${Math.round(st.nextW)}px`;
      }
      if (st.edge === "top" || st.edge === "corner") {
        st.nextH = clamp(st.startH + (st.startY - e.clientY), 360, maxH);
        el.style.height = `${Math.round(st.nextH)}px`;
      }
    };
    const onUp = () => {
      document.body.classList.remove("is-col-resizing");
      const st = dragRef.current;
      dragRef.current = null;
      setResizingEdge(null);
      if (st) {
        setWidth(st.nextW);
        setHeight(st.nextH);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [resizingEdge, setWidth, setHeight]);

  const startResize = (edge: "left" | "top" | "corner") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = panelRef.current?.getBoundingClientRect();
    const startW = rect?.width || width;
    const startH = rect?.height || height;
    dragRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startW,
      startH,
      nextW: startW,
      nextH: startH,
    };
    document.body.classList.add("is-col-resizing");
    setResizingEdge(edge);
  };

  if (!open) {
    return (
      <button
        type="button"
        className="floating-ai-fab"
        onClick={onOpen}
        title="Expand Ask Lucky (⌘/)"
        aria-label="Open Ask Lucky"
      >
        <span className="floating-ai-fab-icon">
          <LuckyCatMascot variant="avatar" size={24} />
        </span>
        <span className="floating-ai-fab-label">Ask Lucky</span>
        {badgeText && <span className="floating-ai-fab-badge">{badgeText}</span>}
      </button>
    );
  }

  return (
    <div
      ref={panelRef}
      className={`floating-ai-window ${resizingEdge ? "is-resizing" : ""}`}
      style={{
        width: `min(${width}px, calc(100vw - 28px))`,
        height: `min(${height}px, calc(100vh - 76px))`,
      }}
      role="region"
      aria-label="Floating Ask Lucky window"
    >
      {/* 2D Resize Handles: Top-Left Corner, Left Edge, Top Edge */}
      <div
        className="floating-resize-corner"
        title="Drag corner to resize window"
        onPointerDown={startResize("corner")}
      />
      <div
        className="floating-resize-left"
        title="Drag left edge to resize width"
        onPointerDown={startResize("left")}
      />
      <div
        className="floating-resize-top"
        title="Drag top edge to resize height"
        onPointerDown={startResize("top")}
      />
      {children}
    </div>
  );
}
