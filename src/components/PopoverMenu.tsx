"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface PopoverMenuProps {
  trigger: React.ReactNode;
  triggerClassName?: string;
  triggerTitle?: string;
  ariaLabel?: string;
  align?: "left" | "right";
  minWidth?: number;
  maxWidth?: number;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode;
}

export default function PopoverMenu({
  trigger,
  triggerClassName = "btn-ghost btn-sm",
  triggerTitle,
  ariaLabel,
  align = "right",
  minWidth = 190,
  maxWidth = 300,
  disabled = false,
  children,
}: PopoverMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width?: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const close = () => setOpen(false);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === "undefined") {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popRect = popoverRef.current?.getBoundingClientRect();
      const estWidth = Math.min(maxWidth, Math.max(minWidth, popRect?.width || minWidth));
      const estHeight = popRect?.height || 240;

      let left = align === "right" ? rect.right - estWidth : rect.left;
      left = Math.max(8, Math.min(left, vw - estWidth - 8));

      let top = rect.bottom + 6;
      if (top + estHeight > vh - 8 && rect.top - estHeight - 6 >= 8) {
        top = rect.top - estHeight - 6;
      } else {
        top = Math.max(8, Math.min(top, vh - 40));
      }

      setCoords({ top: Math.round(top), left: Math.round(left) });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener("resize", close);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", close);
    };
  }, [open, align, minWidth, maxWidth]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        title={triggerTitle}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        {trigger}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            className="studio-popover"
            role="menu"
            style={{
              top: coords ? `${coords.top}px` : "-9999px",
              left: coords ? `${coords.left}px` : "-9999px",
              minWidth: `${minWidth}px`,
              maxWidth: `${maxWidth}px`,
              visibility: coords ? "visible" : "hidden",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {children(close)}
          </div>,
          document.body
        )}
    </>
  );
}
