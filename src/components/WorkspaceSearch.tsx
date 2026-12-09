"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import type { SearchResult, SearchType } from "@/lib/workspace-search";

const labels: Record<SearchType, string> = {
  space: "Notebooks",
  page: "Notes",
  source: "Sources",
  task: "Tasks",
};
const order: SearchType[] = ["space", "page", "source"];

export default function WorkspaceSearch({
  open,
  onClose,
  onOpenResult,
}: {
  open: boolean;
  onClose: () => void;
  onOpenResult: (result: SearchResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
    else {
      setQuery("");
      setResults([]);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults([]);
      setPending(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    let current = true;
    const timer = window.setTimeout(async () => {
      setPending(true);
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`, {
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Search failed.");
        if (current) {
          setResults((body.results || []).filter((r: SearchResult) => r.type !== "task"));
          setSelected(0);
          setError("");
        }
      } catch (cause) {
        if (current && !controller.signal.aborted) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "Search failed.");
        }
      } finally {
        if (current) setPending(false);
      }
    }, 180);
    return () => {
      current = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  if (!open) return null;
  const ordered = order.flatMap((type) => results.filter((result) => result.type === type));

  return (
    <div
      className="studio-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="workspace-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Search studio"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setSelected((value) => Math.min(value + 1, ordered.length - 1));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setSelected((value) => Math.max(0, value - 1));
          }
          if (event.key === "Enter" && ordered[selected]) {
            event.preventDefault();
            onOpenResult(ordered[selected]);
            onClose();
          }
        }}
      >
        <div className="workspace-search-input">
          <Search size={18} />
          <input
            ref={input}
            value={query}
            maxLength={100}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search notebooks, notes, and sources…"
            aria-label="Search studio"
          />
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close search">
            <X size={18} />
          </button>
        </div>
        <div className="workspace-search-results" role="listbox" aria-label="Search results">
          {pending && <p role="status">Searching…</p>}
          {error && <p role="alert">{error}</p>}
          {!pending && !error && query.trim() && ordered.length === 0 && <p>No matches found.</p>}
          {order.map((type) => {
            const group = ordered.filter((result) => result.type === type);
            if (!group.length) return null;
            return (
              <div key={type}>
                <h3>{labels[type]}</h3>
                {group.map((result) => {
                  const index = ordered.findIndex(
                    (item) => item.type === result.type && item.id === result.id
                  );
                  return (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected === index}
                      className={selected === index ? "is-selected" : ""}
                      key={result.id}
                      onMouseEnter={() => setSelected(index)}
                      onClick={() => {
                        onOpenResult(result);
                        onClose();
                      }}
                    >
                      <strong>{result.title}</strong>
                      {result.excerpt && <span>{result.excerpt}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
