# Local Learners Club — Multi-User AI Notebook Studio

**Local Learners Club (LLC)** is a clean, focused 3-pane notebook studio with built-in SQLite user accounts, per-user workspace & file isolation, Markdown notes, source-grounded citations, active-recall quizzes, local Read Aloud, and **100% local `qwen4:latest` AI** via Ollama.

---

## Multi-User Accounts & Product Mode

LLC ships with its own built-in SQLite authentication and workspace isolation so multiple individuals can share one deployment safely:

1. **First-Run Owner Setup**: The very first user who registers becomes the studio **Administrator**.
2. **Self-Service Sign-Up & Invite Codes**:
   - By default, anyone can create their own account (with their own isolated notebooks, sources, notes, study decks, AI chats, generated images, and podcast audio).
   - Administrators can open **Account Menu → Users & Access** (or **Settings → Users & Access**) to disable self-registration, require invite codes, generate multi-use or expiring invite codes, create accounts directly, reset passwords, disable accounts, or manage roles.
3. **Host Desktop & DB Access**:
   - Browsing `~/Desktop` and switching `.sqlite` database files are restricted to **Administrators** (and can be turned off completely via `ENABLE_DESKTOP_ACCESS=false` or the **Users & Access** policy toggle).
   - Standard members use document uploads, YouTube transcripts, pasted text/webpages, and portable JSON backups.
4. **Optional Personal Single-User Mode**:
   - Set `AUTH_MODE=local` in `.env.local` if you are running LLC locally for yourself and want automatic local sign-in without a login prompt.

### Auth & Deployment Environment Variables (`.env.local`)
- `APP_SECRET_KEY`: Encryption key seed for stored provider secrets (auto-generated into `data/.app-secret` if unset).
- `AUTH_MODE`: `accounts` (default) or `local`.
- `ALLOW_SIGNUP`: Set to `false` to prevent public sign-ups at the environment level.
- `INVITE_CODE`: Optional static shared invite code required for new sign-ups.
- `ENABLE_DESKTOP_ACCESS`: Set to `false` to disable host filesystem and `.sqlite` switching for everyone, including Admins.
- `COOKIE_SECURE`: Auto-detected from HTTPS headers by default; set to `true` or `false` to override.

---

## Layout Overview

1. **Sources (Left Pane)**
   - **Uploads, YouTube & Text**: Upload PDF/Markdown/Text/Transcript files, pull timestamped YouTube transcripts, link notes, or paste text/URLs.
   - **Admin Desktop Connection**: Admins (when enabled) can reference files directly on `~/Desktop` without duplicate copies and sync updates in place.
   - Check/uncheck sources to control which documents the local model uses right now.
2. **Studio (Center Pane)**
   - **Notes**: Distraction-free Markdown editor with `Write`, `Split`, and `Read` views, autosave, `.md` export, and preserved source citations.
   - **Study & Quiz**: Generate multiple-choice practice questions directly from your checked sources using local Qwen/Gemma, or add custom flashcards.
   - **Source Reader**: Click any source or `[Citation]` chip to inspect extracted passages, search within the document, jump to YouTube timestamps, or listen hands-free.
   - **Local Read Aloud**: Built-in system/local speech synthesis right inside Notes, Source Reader, and `/reader`.
3. **Ask Lucky (Right Pane)**
   - Chat privately with your local **`qwen4:latest`** model in `Strict Sources`, `Explain`, or `Brainstorm` mode.
   - Save any response directly as a Note with clickable citations.

---

## Quick Start

### Prerequisites
- **Node.js**: v22.5+ or v26+ (uses built-in `node:sqlite`)
- **Local AI**: `ollama` running locally at `http://127.0.0.1:11434` with `qwen4:latest` installed (`ollama pull qwen4:latest`)

### Run Locally
```bash
# Run database migrations
pnpm run db:migrate

# Run the automated test suite
pnpm test

# Start the studio on http://localhost:3000
pnpm run dev
```

On first visit, create your Administrator account in the browser setup screen.

---

## Connecting a Database File on Your Desktop (Admins)

Open **Settings (gear icon) → Desktop & Database** to:
- Create or connect to a portable `.sqlite` database file directly on `~/Desktop` (e.g. `~/Desktop/CybersecurityNotes.sqlite`).
- Switch between `.sqlite` files on your Desktop, reconnect to archived databases in `data/archive/`, or return to the default studio database at any time.
