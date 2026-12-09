"use client";

import React from "react";
import Link from "next/link";

export default function ReaderErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="studio-loading-screen">
      <div className="studio-loading-card">
        <h2>Reader ran into an error</h2>
        <p style={{ marginBottom: 14 }}>
          {error?.message || "Something went wrong while displaying this document."}
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn-primary" onClick={() => reset()}>
            Reload Reader
          </button>
          <Link href="/" className="btn-ghost" style={{ textDecoration: "none" }}>
            Back to Studio
          </Link>
        </div>
      </div>
    </div>
  );
}
