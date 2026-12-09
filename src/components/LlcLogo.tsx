"use client";

import React, { useId } from "react";

interface LlcLogoProps {
  size?: number;
  variant?: "auto" | "vector" | "artwork";
}

export default function LlcLogo({ size = 26, variant = "auto" }: LlcLogoProps) {
  const uid = useId().replace(/:/g, "");
  const useArtwork = variant !== "vector";

  if (useArtwork) {
    return (
      <img
        src="/brand/app-icon.png?v=5"
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          flexShrink: 0,
          display: "block",
          objectFit: "contain",
          filter:
            size >= 40
              ? "drop-shadow(0 8px 20px rgba(31, 92, 62, 0.3))"
              : "drop-shadow(0 2px 5px rgba(24, 56, 38, 0.2))",
        }}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0, display: "block" }}
    >
      <defs>
        <linearGradient id={`llc-bg-${uid}`} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4A7C63" />
          <stop offset="55%" stopColor="#2D5A45" />
          <stop offset="100%" stopColor="#193327" />
        </linearGradient>
        <radialGradient id={`llc-glow-${uid}`} cx="50%" cy="38%" r="48%">
          <stop offset="0%" stopColor="#F5D782" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#F5D782" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`llc-page-${uid}`} x1="14" y1="24" x2="50" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF7" />
          <stop offset="100%" stopColor="#F2E4B7" />
        </linearGradient>
        <linearGradient id={`llc-spark-${uid}`} x1="25" y1="9" x2="39" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF6D6" />
          <stop offset="55%" stopColor="#F4CF65" />
          <stop offset="100%" stopColor="#D4963A" />
        </linearGradient>
      </defs>

      {/* Subtle Botanical Forest-Sage Squircle */}
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill={`url(#llc-bg-${uid})`}
        stroke="#98C4AA"
        strokeOpacity="0.5"
        strokeWidth="1.8"
      />
      <circle cx="32" cy="29" r="24" fill={`url(#llc-glow-${uid})`} />

      {/* Soft Sage Under-Cover Book Jacket */}
      <path
        d="M10.5 46.2C17.2 43.2 25.1 43.6 32 47.6C38.9 43.6 46.8 43.2 53.5 46.2"
        stroke="#74C69D"
        strokeWidth="2.8"
        strokeLinecap="round"
      />

      {/* Warm Cream Open Storybook Pages */}
      <path
        d="M32 46.8C26.4 42.2 19.2 41.2 12.2 43.2L15.4 26.5C21.6 24.8 27.6 26.2 32 30.4V46.8Z"
        fill={`url(#llc-page-${uid})`}
        stroke="#FFFDF7"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M32 46.8C37.6 42.2 44.8 41.2 51.8 43.2L48.6 26.5C42.4 24.8 36.4 26.2 32 30.4V46.8Z"
        fill={`url(#llc-page-${uid})`}
        fillOpacity="0.92"
        stroke="#E8D8A6"
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Warm Moss-Terracotta Bookmark Ribbon */}
      <path
        d="M39.5 27.5V41.5L42.5 39.2L45.5 41.5V27.2"
        fill="#C98A5B"
      />

      {/* Soft Golden Star Spark + Mint Dew Dots */}
      <path
        d="M32 9.5L34.5 15.6L40.6 18.1L34.5 20.6L32 26.7L29.5 20.6L23.4 18.1L29.5 15.6L32 9.5Z"
        fill={`url(#llc-spark-${uid})`}
      />
      <circle cx="19" cy="17" r="2.3" fill="#74C69D" />
      <circle cx="46" cy="16.5" r="2.1" fill="#A9C788" />
    </svg>
  );
}
