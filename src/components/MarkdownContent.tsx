"use client";

import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { normalizeMathMarkdown } from "../lib/math-format.ts";

const LOCAL_STUDIO_IMAGE_RE = /^\/api\/images\/file\?id=img_[a-zA-Z0-9_-]+$/;

/**
 * Render model/note text as Markdown with KaTeX math support without executing
 * raw HTML or loading remote tracking images. Only locally generated Studio
 * visuals (`/api/images/file?id=...`) render as images.
 */
export default function MarkdownContent({
  content,
  inline = false,
}: {
  content: string;
  inline?: boolean;
}) {
  const prepared = normalizeMathMarkdown(content || "");

  return (
    <div className={inline ? "response-markdown is-inline" : "response-markdown"}>
      <Markdown
        remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }]]}
        skipHtml
        components={{
          a: ({ href, children }) =>
            href && /^https?:\/\/|^\//i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ src, alt }) => {
            const safeSrc = typeof src === "string" ? src.trim() : "";
            if (LOCAL_STUDIO_IMAGE_RE.test(safeSrc)) {
              return (
                <figure className="response-local-figure">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={safeSrc}
                    alt={alt || "Generated visual"}
                    loading="lazy"
                    className="response-local-img"
                  />
                  {alt ? <figcaption>{alt}</figcaption> : null}
                </figure>
              );
            }
            return <span className="response-image-label">{alt || "Image omitted"}</span>;
          },
          table: ({ children }) => (
            <div className="response-table-scroll">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {prepared}
      </Markdown>
    </div>
  );
}
