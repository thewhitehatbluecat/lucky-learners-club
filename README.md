# Local Learners Club — Local AI Notebook Studio

**Local Learners Club (LLC)** is a clean, focused 3-pane notebook studio combining Markdown notes, source-grounded citations, active-recall quizzes, local Read Aloud, and **100% local `qwen4:latest` AI** via Ollama.

---

## Layout Overview

1. **Sources (Left Pane)**
   - **Desktop File Connection**: Reference PDFs, Markdown (`.md`), Text (`.txt`), or Transcripts (`.srt`, `.vtt`) directly on `~/Desktop` (or any folder inside your user directory) without duplicating files. Click **Sync from Desktop** anytime you update a file externally.
   - **Uploads, YouTube & Text**: Upload files, pull timestamped YouTube transcripts, or paste notes/URLs.
   - Check/uncheck sources to control which documents Gemma uses right now.
2. **Studio (Center Pane)**
   - **Notes**: Distraction-free Markdown editor with `Write`, `Split`, and `Read` views, autosave, `.md` export, and preserved source citations.
   - **Study & Quiz**: Generate multiple-choice practice questions directly from your checked sources using local Gemma, or add custom flashcards.
   - **Source Reader**: Click any source or `[Citation]` chip to inspect extracted passages, search within the document, jump to YouTube timestamps, or listen hands-free.
   - **Local Read Aloud**: Built-in system speech synthesis right inside Notes, Source Reader, and `/reader`—zero cloud TTS keys.
3. **Ask Gemma (Right Pane)**
   - Chat privately with your local **`qwen4:latest`** model in `Strict Sources`, `Explain`, or `Brainstorm` mode.
   - Save any response directly as a Note with clickable citations.

---

## Quick Start

### Prerequisites
- **Node.js**: v22.5+ or v26+ (uses built-in `node:sqlite`)
- **Local AI**: `ollama` running locally at `http://127.0.0.1:11434` with `qwen4:latest` installed (`ollama pull qwen4:latest`)

### Run Locally
```bash
# Run database migrations & starter notebook setup
pnpm run db:migrate
pnpm run db:seed

# Run the automated test suite
pnpm test

# Start the studio on http://localhost:3000
pnpm run dev
```

---

## Connecting a Database File on Your Desktop

Open **Settings (gear icon) → Desktop & Database File** (or click the **Studio DB** pill in the top bar) to:
- Create or connect to a portable `.sqlite` database file directly on `~/Desktop` (e.g. `~/Desktop/CybersecurityNotes.sqlite`).
- Switch between `.sqlite` files on your Desktop, reconnect to archived databases in `data/archive/`, or return to the default studio database at any time.
