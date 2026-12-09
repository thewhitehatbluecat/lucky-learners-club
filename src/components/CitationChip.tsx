"use client";

import React, { useState } from "react";
import { formatSmartCitationLabel } from "@/lib/citation-format";

interface CitationChipProps {
  label: string;
  quote?: string | null;
  sectionHeading?: string | null;
  danger?: boolean;
  title?: string;
  onClick?: () => void;
}

/**
 * Source citation pill that always preserves citation index (`[1]`) and page/timestamp
 * locator (`· p.28`) while supporting inline title expansion and rich hover tooltip.
 */
export default function CitationChip({
  label,
  quote,
  sectionHeading,
  danger = false,
  title,
  onClick,
}: CitationChipProps) {
  const [expanded, setExpanded] = useState(false);
  const compact = formatSmartCitationLabel(label, 32);
  const displayText = expanded || !compact.truncated ? label : compact.text;
  const variantClass = danger ? "citation-chip citation-chip-danger" : "citation-chip";

  const richTooltip =
    title ||
    [
      label,
      sectionHeading ? `Section: ${sectionHeading}` : "",
      quote ? `“${quote}”` : "",
      onClick ? "Click to open in reader" : "",
    ]
      .filter(Boolean)
      .join("\n");

  return (
    <span className={`${variantClass} citation-chip-wrap ${expanded ? "is-expanded" : ""}`} title={richTooltip}>
      {onClick ? (
        <button type="button" className="citation-chip-trigger" onClick={onClick}>
          {displayText}
        </button>
      ) : (
        <span className="citation-chip-label">{displayText}</span>
      )}
      {compact.truncated && (
        <button
          type="button"
          className="citation-chip-toggle"
          aria-expanded={expanded}
          aria-label={expanded ? "Collapse source title" : "Show full source title"}
          title={expanded ? "Shorten title" : "Show full source title"}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((prev) => !prev);
          }}
        >
          {expanded ? "−" : "+"}
        </button>
      )}
    </span>
  );
}
