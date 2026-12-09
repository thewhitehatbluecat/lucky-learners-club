# LifeLongLearner: implementation-ready feature backlog

Prepared November 14, 2026. **Delivery status is tracked explicitly for all 45 features.** See [the live status report](ROADMAP_STATUS.md) and [management instructions](ROADMAP_MANAGEMENT.md). Status labels in this document are generated from `ROADMAP_STATUS.json`; specifications alone never count as implementation. This is a product and implementation plan based on the current repository. Priorities are recommendations, not commitments or measured user demand. Implement one bounded slice at a time; do not interpret this document as authorization to deploy, purchase services, or connect new accounts.

## Required UI companion

Read [UI_INTEGRATION_GUIDE.md](UI_INTEGRATION_GUIDE.md) before implementing any user-facing slice. It defines navigation, screen layouts, default versus optional controls, and the UI placement of every R01–R45 feature. Follow its feature-placement row alongside the corresponding card below. Keep one canonical management surface per feature and preserve originating context when returning. The guide describes proposed changes, not already available components.

## Read this before choosing work

The app already has spaces, block notes, collections with table/board/calendar views, source ingestion and immutable versions, grounded AI chat, study questions and spaced review, project templates, calendar integration, exports/imports, trash, and agent proposals. The latest changes also include task search/filtering, editable deadlines and priorities, task status, checklists, task-linked focus timers, and a Today learning queue. Extend these capabilities; do not create competing copies.

The existing `FEATURE_TRACKER.csv` describes prior delivered work. Its completion labels are historical claims, not proof that every related edge case is implemented. This backlog uses **R01–R45** so it does not collide with existing F-series IDs. No existing tracker statuses were changed.

### Repository map

Paths below are relative to `/Users/albertbrannan/Desktop/LifeLongLearner`. Files marked **new** are proposed and do not exist yet.

| Area | Existing starting points |
|---|---|
| App shell, Today, Inbox, Settings | `src/app/page.tsx`, `src/app/globals.css` |
| Space navigation and overview | `src/components/SpaceWorkspace.tsx` |
| Tasks | `src/components/TaskPlanner.tsx`, `src/components/TaskGrid.tsx`, `src/lib/task-planning.ts` |
| Notes and collections | `src/components/PageEditor.tsx`, `src/components/CollectionView.tsx` |
| Learning | `src/components/LearningQueue.tsx`, `src/components/StudyLoopView.tsx`, `src/lib/workflows.ts` |
| Sources | `src/components/SourceLibrary.tsx`, `src/components/SourceList.tsx`, `src/lib/ingestion.ts`, `src/lib/source-links.ts` |
| AI and evidence | `src/components/RightWorkspacePanel.tsx`, `src/lib/providers.ts`, `src/lib/retrieval.ts`, `src/lib/chat-messages.ts` |
| Core server actions | `src/app/api/workspace/route.ts`, `src/app/api/chat/route.ts`, `src/app/api/sources/route.ts` |
| Storage and accounts | `src/lib/db.ts`, `src/lib/security.ts`, `src/lib/seed-data.ts` |
| Backup and restore | `src/lib/portability.ts` |
| Calendar and reader | `src/lib/google-calendar.ts`, `src/app/api/calendar/route.ts`, `src/app/reader/page.tsx`, `src/lib/read-aloud.ts` |
| Validation | `tests/`, `package.json`, `scripts/migrate.ts` |

### Non-negotiable implementation conventions

1. **Inspect before editing.** Read the current files and applicable repository instructions. A later implementation may have changed the code since this plan was written. Do not assume a named proposed endpoint exists.
2. **Preserve user data.** Never call `resetDbForTesting` against a real database. Use isolated temporary `DB_PATH` **and** `DATA_DIR` values for tests involving files. Do not run the seed command over user data to make a test work.
3. **Upgrade existing installations.** Current `runMigrations` largely creates tables if absent; this does not add columns to existing tables. R01 provides an upgrade path. Never drop a user's table to add a field.
4. **Use server-owned identity.** Obtain user/workspace identity through the existing authentication code. Every query and linked ID must be authorized. A frontend filter is not authorization. Foreign and trashed entities must not leak through counts, search, exports, or error details.
5. **Keep canonical entities.** Tasks remain tasks; sources remain sources. Link them to plans, cards, milestones, and calendars. Do not duplicate their content as a substitute for a relationship.
6. **Define time explicitly.** Store timestamps in UTC; store date-only deadlines as `YYYY-MM-DD`; use the user's chosen timezone for day/week boundaries. Do not parse a date-only deadline into a local midnight through UTC by accident.
7. **Make writes reliable.** Validate payloads server-side, use transactions for related changes, bound array/text sizes, disable repeated submission, and show actionable errors. Use 400 for invalid input, 404 for unavailable owned records, and 409 for revision conflicts. Do not return success before persistence succeeds.
8. **Preserve AI controls.** Respect local-only spaces, source selection, account privacy preferences, cost caps, and cancellation. Generated material is a draft until reviewed. Never silently publish, email, or alter an external calendar.
9. **Include portability.** Every persistent new entity needs export/import behavior, ID remapping, ownership restoration, and a trash/deletion policy. Prefer optional additive fields for old bundles; introduce a new format version only when old readers cannot safely interpret it. Do not export credentials.
10. **Build complete UI states.** Include loading, empty, validation, saving, success, failure, and conflict states where relevant. Keyboard operation, visible labels, and usable narrow layouts belong in the first version.
11. **Keep scope small.** New business logic belongs in a focused `src/lib/` module. New UI belongs in components rather than expanding `page.tsx` indefinitely. Follow existing dependencies unless a new one has a concrete benefit.
12. **Test behavior, not copied formulas.** Cover the feature's highest-risk edge case and a two-account isolation case for new data routes. Run focused tests, then `npm test` and `npm run build`. Add new test files to the explicit test list in `package.json`.

### Sizing and priority

- **P0:** foundation needed for trustworthy dependent work.
- **P1:** strong near-term user value.
- **P2:** useful expansion after the daily workflow is solid.
- **P3:** later architectural investment; do not start incidentally.
- **S:** one focused UI/helper change. **M:** one end-to-end workflow with persistence. **L:** several separately deliverable slices. **XL:** an architecture initiative. Sizes are relative scope, not time estimates.
- Dependencies are **hard prerequisites for the specified design**, unless expressly marked optional. Every schema-changing feature also depends on R01; that dependency is stated once here rather than repeated in every card.

## Suggested delivery order

1. Establish R01–R05 foundations in separate changes. R03 and R04 can be independently implemented without waiting for unrelated foundations.
2. Make daily use faster: R06, R07, R09, R11, R12, R14, R19, R20.
3. Connect learning to outcomes: R13, R15, R17, R21, R22, R25, R27, R28, R33.
4. Add planning and reflection: R08, R10, R16, R18, R23, R24, R26, R29–R32, R34–R36.
5. Add resilience and integrations when needed: R37–R44. R40 can move earlier if browser offline use is a priority.
6. Treat R45 collaboration as its own project with a revised permission model.

A good first user-facing release after the foundations is **global search + quick capture + dated daily plans + durable focus sessions + topic creation**. This connects “find → capture → plan → work → learn” without requiring another paid service.

## Feature index

| ID | Feature | Priority / size | Dependencies | Status |
|---|---|---|---|---|
| R01 | Versioned database upgrades | P0 / M | none | Complete |
| R02 | Typed workspace contracts and reliable mutations | P0 / L | none | Complete |
| R03 | Accessible dialogs and consistent form feedback | P0 / M | none | Complete |
| R04 | Reliable navigation, deep links, and preferences | P1 / M | none | Complete |
| R05 | Optimistic concurrency and recoverable editing | P0 / L | R01, R02 | Complete |
| R06 | Global workspace search | P1 / M | R04 | Complete |
| R07 | Quick capture from any screen | P1 / M | R02, R03 | Planned |
| R08 | Inbox triage with batch preview | P2 / M | R02, R05 | Planned |
| R09 | Favorites and recent work | P1 / S–M | R04 | Planned |
| R10 | Guided onboarding and space recipes | P2 / M | R03, R07, R19 | Planned |
| R11 | Dated daily plans | P1 / M | R02, R05 | Planned |
| R12 | Durable focus sessions and reflection | P1 / L | R02, R05 | Planned |
| R13 | Project outcomes and milestones | P1 / L | R05 | Planned |
| R14 | Task dependencies and blocked work | P1 / M | R05 | Planned |
| R15 | Weekly capacity planning | P1 / M | R11; R14 for dependency-aware suggestions | Planned |
| R16 | Recurring tasks | P2 / L | R05 | Planned |
| R17 | Task board and saved views | P1 / M | R05, R14 | Planned |
| R18 | Project review and archive workflow | P2 / M | R13, R12 | Planned |
| R19 | Topic and question authoring | P1 / L | R02, R03 | Planned |
| R20 | Review queue controls and session budgets | P1 / M | R19 | Planned |
| R21 | Flashcards from notes and sources | P1 / L | R19, R20 | Planned |
| R22 | Weak-area and confidence dashboard | P1 / M | R19 | Planned |
| R23 | Exam blueprint and study deadline planner | P2 / L | R19, R22, R15 | Planned |
| R24 | Mistake journal and targeted retry | P2 / M | R19, R22 | Planned |
| R25 | Learning paths and prerequisite topics | P1 / L | R19, R20 | Planned |
| R26 | Teach-back rubric and revision history | P2 / M | R19, R35 for optional AI feedback | Planned |
| R27 | Source highlights and anchored annotations | P1 / L | R04 | Planned |
| R28 | Source reading position and reading list | P1 / M | R27 | Planned |
| R29 | Source version comparison and citation impact | P2 / L | R27 | Planned |
| R30 | Research question and evidence matrix | P2 / M | R27 | Planned |
| R31 | Shared tags and related-content navigation | P2 / M | R06 | Planned |
| R32 | Reusable personal templates | P2 / M | R03, R05 | Planned |
| R33 | Source-grounded practice draft generator | P1 / L | R19, R35 | Planned |
| R34 | Explainable next-action suggestions | P2 / M | R11, R14, R20 | Planned |
| R35 | Unified AI proposal review and selective apply | P0 for new AI writes / L | R02, R05 | Planned |
| R36 | AI run history, cost visibility, and reproducibility | P2 / M | R35 | Planned |
| R37 | Local reminders and notification center | P2 / M | R11, R20 | Planned |
| R38 | Backup center and restore rehearsal | P1 / L | R01 | Planned |
| R39 | Draft recovery during connection failures | P1 / L | R02, R05 | Planned |
| R40 | Installable app and explicit offline reading cache | P2 / XL | R04, R28, R39 | Planned |
| R41 | Task time-blocking through Google Calendar | P2 / L | R12, R15 | Planned |
| R42 | Syllabus and assignment import preview | P2 / L | R19, R23, R35 | Planned |
| R43 | Learning portfolio and outcome evidence | P2 / M | R13, R22, R27 | Planned |
| R44 | Reading and accessibility preferences across screens | P2 / M | R03, R04, R28 | Planned |
| R45 | Shared spaces with roles and comments | P3 / XL | R01, R02, R04, R05, R38 | Planned |

## Foundation and usability

### R01 — Versioned database upgrades

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r01).

**Priority / size:** P0 / M. **Dependencies:** none.

**Outcome:** Existing installations gain new features without losing saved notes, tasks, or sources.

**First version:** Add a migration ledger with ordered, immutable migration IDs. Treat the present schema as the baseline; detect existing tables/columns before applying baseline changes.

**Implementation:** Start in `src/lib/db.ts` and `scripts/migrate.ts`; introduce **new** `src/lib/migrations.ts`. Create `schema_migrations(version, applied_at)`. Apply each pending migration inside a transaction, recording its version only after success. Keep migrations synchronous with the current SQLite driver. Reject unsupported future schema versions rather than trying a downgrade. Provide a read-only command listing current and pending versions.

**Acceptance:** Fresh initialization works; an old fixture retains all rows; reopening twice applies nothing twice; an injected failing migration rolls back its data/schema changes and ledger entry. Test with a temporary database.

**Boundary:** Do not rewrite all tables or introduce a different database. First slice is the ledger and upgrade tests, before adding feature columns.

### R02 — Typed workspace contracts and reliable mutations

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r02).

**Priority / size:** P0 / L. **Dependencies:** none.

**Outcome:** Failed saves cannot look successful, and screens no longer depend on untyped workspace payloads.

**First version:** Type the tasks, spaces, and Today payloads; add a shared request helper that checks HTTP status, handles invalid responses, and exposes a readable error.

**Implementation:** Add **new** `src/types/workspace.ts` and `src/lib/workspace-client.ts`. Start with `TaskPlanner.tsx` and Today save actions in `page.tsx`; migrate remaining callers in later slices. Return refreshed data explicitly, or throw on refresh failure, so callers do not clear unsaved input after a failed refresh. Treat mutation success plus refresh failure as “saved; refresh unavailable,” not a reason to repeat a create action. Add request IDs for create operations where retries are offered.

**Acceptance:** Simulate 400, 500, malformed JSON, and network failure; input survives. A successful write followed by a failed refresh cannot create a duplicate when retried.

**Boundary:** Do not convert the entire app to a new state-management framework in this ticket.

### R03 — Accessible dialogs and consistent form feedback

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r03).

**Priority / size:** P0 / M. **Dependencies:** none.

**Outcome:** Keyboard and screen-reader users can open, complete, and close the app's forms without losing their place.

**First version:** One reusable modal primitive, field error component, and status message component; apply them to one existing creation dialog before wider adoption.

**Implementation:** Add **new** `src/components/ui/Dialog.tsx` and `FieldError.tsx`; reuse theme variables in `globals.css`. Give the dialog an accessible title, move focus inside on opening, contain Tab navigation, close with Escape, and restore focus to the trigger. Keep unsaved-input handling explicit. Associate each validation message with its input. Avoid announcing every timer tick. Follow the [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

**Acceptance:** Complete the chosen form with keyboard only; Shift+Tab remains inside; Escape restores focus; errors are announced once; layout works at 320px and 200% zoom.

**Boundary:** This is not a claim of full accessibility certification. Roll out to remaining dialogs in separate slices.

### R04 — Reliable navigation, deep links, and preferences

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r04).

**Priority / size:** P1 / M. **Dependencies:** none.

**Outcome:** Reloading, Back, and shared local links return to the expected screen and record.

**First version:** Support `screen`, `space`, `tab`, and `page` URL parameters with explicit precedence: valid URL selection, then saved workspace selection, then Today.

**Implementation:** Start in `page.tsx` and `SpaceWorkspace.tsx`; add **new** `src/lib/navigation.ts` to parse/validate parameters. Update history for meaningful navigation; use replacement for temporary selection changes. Resolve record ownership server-side. Persist theme/sidebar preference per account rather than globally mixing users. Preserve the existing calendar callback parameters. Handle `popstate` without overwriting a newer selection during a slow refresh.

**Acceptance:** Open a note link, refresh, go Back/Forward, and switch accounts. Invalid or trashed IDs show a safe fallback. A delayed prior request cannot reset the latest selection.

**Boundary:** Links are navigation conveniences, not public sharing links. No new access is granted by knowing an ID.

### R05 — Optimistic concurrency and recoverable editing

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r05).

**Priority / size:** P0 / L. **Dependencies:** R01, R02.

**Outcome:** Editing the same task in two tabs cannot silently overwrite newer changes.

**First version:** Add a numeric `revision` to tasks and require `expectedRevision` for task edits. Preserve the existing note revision behavior.

**Implementation:** Extend `PlannedTask`, task SELECTs, and `update_task`. Use a conditional update scoped by ID, user, workspace, non-trash state, and revision; increment revision atomically. If it fails because the record changed, return 409 with the current authorized record. Show “Reload latest” and “Review my draft” in `TaskPlanner.tsx`. Apply status/checklist writes against the revision too. Update every existing task-write caller, including space tasks and AI proposal application; do not leave a bypass.

**Acceptance:** Two clients editing revision 1 produce one success and one conflict. The rejected draft stays visible. A checklist change cannot overwrite another tab's updated checklist.

**Boundary:** No automatic field merge in version one. First slice is task revisions and server tests; second slice is conflict UI and all caller updates.

## Finding and capturing work

### R06 — Global workspace search

**Tracked status:** Complete. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r06).

**Priority / size:** P1 / M. **Dependencies:** R04.

**Outcome:** Find a note, task, source, or space without remembering where it lives.

**First version:** A searchable overlay with grouped results, title matches before body matches, and a maximum of 20 results per request.

**Implementation:** Add **new** `src/app/api/search/route.ts`, `src/lib/workspace-search.ts`, and `src/components/WorkspaceSearch.tsx`. Accept bounded `q`, optional `type`, and optional `spaceId`; return `{id,type,title,excerpt,spaceId}`. Search authorized, non-trashed entities. Start with parameterized title/plain-text queries; only expand FTS indexes after profiling. Debounce input, cancel stale requests, and navigate through R04. Do not include secret configuration or hidden answer keys in the searchable corpus.

**Acceptance:** The same phrase finds each supported entity type; no foreign-account or trashed matches appear; a slow old query cannot replace a newer result; Enter opens the selected result.

**Boundary:** Semantic search and searching full source chunks are later enhancements. Start with deterministic text matching.

### R07 — Quick capture from any screen

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r07).

**Priority / size:** P1 / M. **Dependencies:** R02, R03.

**Outcome:** Capture an idea without abandoning a note, review, or task edit.

**First version:** A global Capture button opens a small form for text or URL and saves through the existing Inbox action.

**Implementation:** Add **new** `QuickCapture.tsx`; reuse `create_inbox_item` instead of creating another inbox table. Capture title, body, optional URL, and optional intended space as a suggestion, not an automatic assignment. Validate URLs and let users save plain text when URL validation fails. Preserve the form until confirmed success. A keyboard shortcut may open the modal only when it does not conflict with text editing or browser behavior.

**Acceptance:** Capture from a partially edited note, close the modal, and verify the note draft is intact. Repeated clicks create one item. Failed submission preserves text. The new item appears in Inbox after reload.

**Boundary:** No browser extension, attachment upload, or automatic fetching in the first slice.

### R08 — Inbox triage with batch preview

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r08).

**Priority / size:** P2 / M. **Dependencies:** R02, R05.

**Outcome:** Turn collected ideas into notes or tasks efficiently and see exactly what will be created.

**First version:** Select up to 25 unassigned items, choose “Create notes” or “Create tasks,” choose one destination space, review the mapping, then apply.

**Implementation:** Extend Inbox UI and add a dedicated batch action backed by **new** `src/lib/inbox-triage.ts`. Validate all item IDs and destination ownership before writing. Execute the batch transactionally and record destination IDs for idempotency. Use original titles/content as defaults; task conversion should not automatically ingest URLs. Provide a completion summary with links to results. Keep the original Inbox item and its assignment history.

**Acceptance:** A mixed valid/foreign batch writes nothing; retrying a successful request does not create extra notes; already-assigned items produce an explainable conflict; canceling preview changes nothing.

**Boundary:** No silent AI classification. Suggestions can be added later through R35's reviewable proposal flow.

### R09 — Favorites and recent work

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r09).

**Priority / size:** P1 / S–M. **Dependencies:** R04.

**Outcome:** Return quickly to frequently used spaces, notes, and tasks.

**First version:** Star/unstar supported entities and show five favorites plus five recent items in the sidebar or Today.

**Implementation:** Add `user_bookmarks(id,user_id,workspace_id,entity_type,entity_id,sort_order)` and `recent_entities(user_id,workspace_id,entity_type,entity_id,last_opened_at)` with uniqueness by owner/type/entity. Validate target existence when adding a bookmark. Record actual opens rather than background fetches. Resolve display names from canonical entities, and omit trashed/deleted targets. Keep sidebar entries compact and include a “View all” panel.

**Acceptance:** Renaming a note updates its bookmark label; trashing it removes it from navigation; restoring it makes an existing favorite useful again; switching accounts shows separate lists. Repeated opens update one recent row.

**Boundary:** No public bookmark sharing. Portability should preserve favorites but may explicitly omit ephemeral recents.

### R10 — Guided onboarding and space recipes

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r10).

**Priority / size:** P2 / M. **Dependencies:** R03, R07, R19.

**Outcome:** New users reach a useful workspace without understanding every feature first.

**First version:** Offer three paths: study a subject, manage a personal project, or research a question. Each creates a standard space and suggests three next actions.

**Implementation:** Add **new** `Onboarding.tsx` and a small recipe registry using `createSpaceWithTemplate`. Use the existing template types; distinguish recipe text from schema. Track checklist completion from actual persisted entities, not clicks. Allow skipping/resuming onboarding. For study, lead to topic creation; for projects, lead to outcome plus first task; for research, lead to source addition. Make sample content clearly labeled and optional.

**Acceptance:** A user can skip every optional step; retry cannot create duplicate spaces; a completed checklist remains complete after reload; deleting sample content does not delete user-created content.

**Boundary:** No forced signup funnel, mandatory AI call, or paid-provider setup to finish onboarding.

## Planning and executing projects

### R11 — Dated daily plans

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r11).

**Priority / size:** P1 / M. **Dependencies:** R02, R05.

**Outcome:** Today's priorities no longer overwrite yesterday's plan, and priorities can point to real tasks.

**First version:** Add a per-user daily plan with up to three task links or free-text priorities, a stopping condition, and an optional reflection.

**Implementation:** Introduce `daily_plans(id,user_id,workspace_id,plan_date,timezone,done_enough,reflection,revision)` and `daily_plan_items(id,plan_id,position,task_id,label)`, unique by owner/date. Use the user's timezone to determine today. Seed today's plan from existing workspace priority fields once; do not fabricate earlier history. Resolve task completion live. Include previous/next date navigation and an explicit “Carry unfinished items forward” preview.

**Acceptance:** Completing a linked task updates the plan; changing date does not copy yesterday automatically; carrying forward twice does not duplicate items; a trashed linked task retains a readable historical label.

**Boundary:** Do not schedule calendar events. Start with date-scoped save/load, then add carry-forward.

### R12 — Durable focus sessions and reflection

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r12).

**Priority / size:** P1 / L. **Dependencies:** R02, R05.

**Outcome:** A focus session survives reload and produces useful evidence of time spent.

**First version:** Persist one active session per user with optional task/topic link, duration, start time, accumulated active seconds, and state (`running`, `paused`, `completed`, `abandoned`).

**Implementation:** Add `focus_sessions` and **new** `src/lib/focus-sessions.ts`. Expose start/pause/resume/finish actions; use server timestamps and transactions. Compute remaining time from timestamps rather than interval ticks. On reload, show an expired session as awaiting completion, not automatically as productive work. Ask “What moved forward?” with optional task completion. Record pauses separately or accumulate them consistently. Guard against two tabs starting simultaneous sessions.

**Acceptance:** Reload, browser sleep, pause/resume, repeated finish, and two-tab start all produce consistent totals. Finishing never completes a task without the user selecting that action.

**Boundary:** No background monitoring, idle surveillance, or claim that timer duration proves learning.

### R13 — Project outcomes and milestones

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r13).

**Priority / size:** P1 / L. **Dependencies:** R05.

**Outcome:** A project shows what success means and which tasks contribute to the next milestone.

**First version:** One outcome description per project space and ordered milestones containing existing tasks.

**Implementation:** Reconcile existing project collection fields first. Reuse them as the canonical outcome if sufficient; otherwise add a documented field rather than a second independent project model. Add `milestones(id,user_id,workspace_id,space_id,title,success_criteria,target_date,status,position)` and a join table to tasks. Limit a task to one milestone initially. Add milestone cards in `SpaceWorkspace.tsx` and a milestone selector in task editing. Derive progress from visible linked tasks, showing the numerator and denominator.

**Acceptance:** Completing a task changes progress; moving it between milestones changes both totals; archived/trashed tasks follow a documented denominator rule; a milestone with zero tasks displays “Not planned,” not 100% complete.

**Boundary:** No Gantt chart or automatic date shifting. Deliver data/API, assignment UI, and overview separately.

### R14 — Task dependencies and blocked work

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r14).

**Priority / size:** P1 / M. **Dependencies:** R05.

**Outcome:** See why a task cannot start and the specific prerequisite that needs attention.

**First version:** Same-space finish-before-start relationships, displayed as blocked badges and prerequisite links.

**Implementation:** Add `task_dependencies(task_id,depends_on_task_id,user_id,workspace_id)` with a unique pair. Add **new** `src/lib/task-dependencies.ts` to reject self-links and cycles using graph traversal. Derive “blocked” from incomplete prerequisites rather than adding another persisted status. On prerequisite trash, show “Missing prerequisite” and offer removal of the relationship. Permit intentional task completion with a visible warning; dependencies are planning guidance, not a lock that can trap work permanently.

**Acceptance:** A→B→C rejects C→A; completing A unblocks B; foreign tasks cannot be linked; removed prerequisites do not silently count as finished. Concurrent relation writes run in a transaction.

**Boundary:** Cross-space dependencies and automatic rescheduling are excluded from the first version.

### R15 — Weekly capacity planning

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r15).

**Priority / size:** P1 / M. **Dependencies:** R11; R14 for dependency-aware suggestions.

**Outcome:** Plan a realistic week instead of accumulating an impossible list.

**First version:** Set available minutes for each weekday and assign tasks to a planned day independently of their due dates.

**Implementation:** Add `weekly_capacity(user_id,workspace_id,week_start,timezone,minutes_json)` and task planned-day assignments. Build **new** `WeekPlanner.tsx` with a list-first seven-day layout. Sum task estimates; show remaining capacity or overload explicitly. A task due Friday may be planned Wednesday. Suggest available work from existing tasks but require an explicit assignment. Keyboard controls must offer the same moves as dragging.

**Acceptance:** A 60-minute day with 75 minutes assigned shows 15 minutes over; a task cannot accidentally appear twice on the same day; changing a planned day never changes its deadline; week boundaries honor the account timezone.

**Boundary:** No automatic calendar writing, AI optimization, or inferred work schedule. Split long tasks manually first.

### R16 — Recurring tasks

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r16).

**Priority / size:** P2 / L. **Dependencies:** R05.

**Outcome:** Routine reviews and project maintenance appear at the correct cadence without copying tasks manually.

**First version:** Daily or selected-weekday recurrence in a stored timezone, with explicit “skip this occurrence” and “stop series.”

**Implementation:** Add `task_series` for recurrence rules and `series_id`, `occurrence_date` references on task occurrences. Enforce a unique series/date pair. Generate a bounded future window when the app opens or when the user requests it; clearly state that creation does not run while the app/server is closed. Editing one occurrence must not modify the series unless explicitly selected. Store series defaults separately from completed historical task records.

**Acceptance:** Repeated generation creates no duplicates; daylight-saving transitions retain the intended calendar day; skipped days stay skipped; stopping a series preserves completed history and stops future generation.

**Boundary:** Monthly irregular rules, catch-up floods, and OS background scheduling are separate enhancements.

### R17 — Task board and saved views

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r17).

**Priority / size:** P1 / M. **Dependencies:** R05, R14.

**Outcome:** Switch between list and To do / In progress / Completed columns while keeping the same tasks and filters.

**First version:** Add a board view to `TaskPlanner.tsx`, optional blocked-only filter, and named saved filter presets.

**Implementation:** Reuse task status and the existing grid patterns. Add **new** `TaskBoard.tsx`; moving a card calls the same revision-checked action as the status select. Provide a keyboard “Move to” menu. Persist only view configuration in `saved_views(id,user_id,workspace_id,entity_type,name,filters_json,sort_json,layout)`. Validate allowlisted filter fields. Do not reuse collection records as task cards.

**Acceptance:** A move updates list, board, and space view after refresh; conflict restores the previous card location with an error; empty columns remain usable; saving a view preserves filters, not a snapshot of tasks.

**Boundary:** No custom status creation in version one; do not replace the existing collections board.

### R18 — Project review and archive workflow

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r18).

**Priority / size:** P2 / M. **Dependencies:** R13, R12.

**Outcome:** Close a project with a useful record of results and lessons while keeping references accessible.

**First version:** A review page showing outcome, milestone status, completed/open tasks, recorded focus time, and user-written lessons. Offer archive after review.

**Implementation:** Add an archive state distinct from trash to spaces. Build a deterministic review snapshot containing entity references and timestamp; save as a normal note with provenance. Ask the user what to do with unfinished tasks: keep, move to another authorized space, or leave for later. Archiving hides the space from active lists but leaves search/history access available through an archive filter.

**Acceptance:** Archive/unarchive preserves sources and notes; open tasks are never automatically marked done; review totals match the chosen snapshot period; restoring an archive does not duplicate its contents.

**Boundary:** No automatic deletion or AI-written claims of success. AI narrative can be optional after R35.

## Learning and retention

### R19 — Topic and question authoring

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r19).

**Priority / size:** P1 / L. **Dependencies:** R02, R03.

**Outcome:** Users can create their own study material without relying on seeded topics or AI output.

**First version:** Create/edit/reorder topics within a study space; author multiple-choice or short-answer questions with explanation and optional evidence reference.

**Implementation:** Add **new** `TopicEditor.tsx`, `QuestionEditor.tsx`, and focused server helpers. Reuse `study_topics` and `questions`. Validate nonempty titles/prompts, unique multiple-choice option IDs, and a correct answer matching an available option. Split authoring responses from practice responses so practice never receives the answer before submission. Version question content so old attempts retain the question/answer version actually used.

**Acceptance:** A manually authored topic appears in the study loop; a question is answerable after reload; invalid options fail without partial writes; practice payloads do not disclose keys; another user's topic cannot be edited.

**Boundary:** First ship topic CRUD, then question authoring/versioning. No AI generation is required.

### R20 — Review queue controls and session budgets

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r20).

**Priority / size:** P1 / M. **Dependencies:** R19.

**Outcome:** Learners can manage a large review backlog without losing items behind the current four-row preview.

**First version:** A full review page with due/upcoming filters, space selection, 5/10/20-item session limits, and explicit snooze.

**Implementation:** Extend `LearningQueue.tsx` and add **new** `ReviewQueue.tsx`. Select due items by `next_due_at`, then stable ID. Store `snoozed_until` separately from the learning interval so postponing does not count as successful recall. Snapshot selected topic IDs when starting a session; refreshing counts must not reshuffle the active session. Show completed/remaining counts and a clear finish action.

**Acceptance:** With 30 due topics, a ten-topic session contains exactly ten unique items; snoozing one does not change its ease/repetition count; deleted topics are skipped with explanation; empty filters offer a useful reset.

**Boundary:** Do not replace the existing spaced repetition formula in this ticket.

### R21 — Flashcards from notes and sources

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r21).

**Priority / size:** P1 / L. **Dependencies:** R19, R20.

**Outcome:** Convert useful passages into concise retrieval practice while retaining their source.

**First version:** Manually create front/back cards from selected note text or a cited source passage; reveal the back only on request, then self-rate recall.

**Implementation:** Add `flashcards` with topic ID, front/back text, immutable source version/evidence references where present, and revision. Use a distinct card review record or extend the review model explicitly; do not squeeze card IDs into `topic_id`. Add a “Create card” action beside eligible passages and a preview editor. Keep card scheduling deterministic and document how self-ratings map to intervals.

**Acceptance:** A card retains its citation after the source receives a new version; the back is absent from the pre-reveal practice response; edited cards can reset scheduling explicitly; foreign source references are rejected.

**Boundary:** AI-generated decks and Anki import/export are later slices. Ship manual authoring and one-card review first.

### R22 — Weak-area and confidence dashboard

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r22).

**Priority / size:** P1 / M. **Dependencies:** R19.

**Outcome:** Identify topics needing practice using actual attempts rather than notes read or time spent.

**First version:** Show accuracy, attempt count, last practice date, and confident incorrect answers by topic over a selected period.

**Implementation:** Add **new** `src/lib/learning-metrics.ts` with explicit denominator rules. Use attempts and question versions; show “Not enough evidence” for fewer than five eligible attempts instead of ranking a topic as mastered. Separate self-rated recall from objective question correctness. Make every topic metric drill down to its contributing attempts, then offer “Practice this topic.” Respect grade overrides and show that an override occurred.

**Acceptance:** Fixture calculations match known counts; no attempts gives an empty state, not 0% mastery; changing date range changes all metrics consistently; unattempted topics remain visible separately.

**Boundary:** Call these practice indicators, not validated competency scores or exam-pass predictions. No opaque composite “IQ” or mastery score.

### R23 — Exam blueprint and study deadline planner

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r23).

**Priority / size:** P2 / L. **Dependencies:** R19, R22, R15.

**Outcome:** Relate a syllabus or certification outline to study coverage and available time.

**First version:** Manually enter objective codes, titles, optional weights, and an exam date; map existing topics to objectives.

**Implementation:** Add `exam_plans`, `exam_objectives`, and objective-topic links. Reuse existing topic exam fields during migration; do not erase them. Label objectives as unmapped, material available, practiced, or review due based on explicit rules. Calculate remaining weeks and compare estimated study minutes with R15 capacity. Treat unknown estimates as unknown, not zero. Generate a reviewable weekly allocation draft.

**Acceptance:** Unmapped objectives are visible; objective weights cannot be negative; past dates yield a useful message; topic reassignment updates coverage; imported plans preserve objective relationships.

**Boundary:** No claim of official exam alignment unless the user supplies a verifiable blueprint. Do not scrape or reproduce restricted question banks.

### R24 — Mistake journal and targeted retry

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r24).

**Priority / size:** P2 / M. **Dependencies:** R19, R22.

**Outcome:** Turn wrong answers into an explanation of the mistake and a concrete retry action.

**First version:** Review incorrect attempts, add “What I misunderstood” and “What I will do differently,” then queue selected questions for practice.

**Implementation:** Add `attempt_reflections(id,user_id,workspace_id,attempt_id,misconception,correction,next_action,updated_at)`. Extend the review step in `StudyLoopView.tsx` and add a journal list filtered by topic/error classification. Keep original attempt records immutable; reflections supplement them. Link to the precise question version and evidence used. Reuse the existing missed-question flag where compatible, but do not delete past errors after a successful retry.

**Acceptance:** A correction survives reload; a later correct answer marks the retry resolved without removing history; grade overrides update whether an item belongs in the incorrect queue; users cannot reflect on foreign attempts.

**Boundary:** No AI diagnosis of ability or motivation. Optional explanations remain editable learning notes.

### R25 — Learning paths and prerequisite topics

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r25).

**Priority / size:** P1 / L. **Dependencies:** R19, R20.

**Outcome:** Follow an ordered route through a subject and understand why a topic comes next.

**First version:** A manually authored path with ordered existing topics and optional prerequisite links. Show suggested next topic and completed practice indicators.

**Implementation:** Add `learning_paths`, `learning_path_topics`, and `topic_prerequisites`. Reject duplicate path membership and prerequisite cycles. Define progress using recorded practice or explicit user completion, not merely opening a topic. Keep those two completion signals visibly distinct. Let users override the suggested order without rewriting the path. Use a list UI before adding a graph.

**Acceptance:** A topic can belong to two paths without duplicated content or schedules; cycle creation fails; deleting a topic produces a repairable missing step; a user can deliberately skip ahead and later return.

**Boundary:** No adaptive AI curriculum in version one. First deliver ordered paths, then prerequisites and suggestions.

### R26 — Teach-back rubric and revision history

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r26).

**Priority / size:** P2 / M. **Dependencies:** R19, R35 for optional AI feedback.

**Outcome:** Practice explaining a concept and see how the explanation improves over time.

**First version:** Store multiple learner explanations with a simple rubric: core idea, example, limitations, and connection to prior knowledge. Support self-assessment without AI.

**Implementation:** Add `explanation_attempts` keyed to topic, user, timestamp, and rubric version. Extend the Explain step rather than replacing the existing latest explanation field immediately. Show earlier attempts side by side and let the user select one as the current summary. Optional AI feedback must cite selected evidence, label unsupported claims, and remain separate from the learner's original text.

**Acceptance:** Saving a new explanation preserves the previous one; choosing a current summary does not delete history; changing rubrics leaves old scores interpretable; unavailable AI still allows save and self-review.

**Boundary:** Rubric feedback is coaching, not an objective certification of competence. Deliver manual revision history before AI grading.

## Research and knowledge reuse

### R27 — Source highlights and anchored annotations

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r27).

**Priority / size:** P1 / L. **Dependencies:** R04.

**Outcome:** Mark important passages and keep personal interpretation separate from source text.

**First version:** Highlight an excerpt from the extracted-text source viewer and add a note, with a jump back to the exact version/passage.

**Implementation:** Add `source_annotations(id,user_id,workspace_id,source_id,source_version,evidence_id,start_offset,end_offset,quote,note,color,created_at)`. Use stable extracted-text offsets and an immutable version, not DOM pixel coordinates. Validate that the submitted quote matches the authorized passage. Add an annotation rail and “Create note from selection.” Render notes as escaped/safe content.

**Acceptance:** A highlight remains accurate after reload and a new source version; missing old text is labeled unavailable rather than reattached to a different quote; foreign passages cannot be annotated; export/import retains offsets and version references.

**Boundary:** PDF geometric overlays and OCR alignment are separate features. Start with the existing extracted-text view.

### R28 — Source reading position and reading list

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r28).

**Priority / size:** P1 / M. **Dependencies:** R27.

**Outcome:** Resume a source where reading stopped and distinguish saved references from things actively being studied.

**First version:** Per-user reading state (`saved`, `reading`, `finished`) and a last-position anchor for a particular source version.

**Implementation:** Add `source_reading_state(user_id,workspace_id,source_id,source_version,status,position_json,updated_at)`. Keep it separate from per-space link progress so the same source is not marked read twice accidentally. Save throttled passage/timestamp positions, never every scroll pixel. Add Continue reading and a reading-list filter in `SourceLibrary.tsx`. A user may explicitly mark finished without scrolling to the end.

**Acceptance:** Reopening resumes the correct version; updating a source offers “Continue old version” or “Start new version”; status is isolated by account; 100 scroll events do not create 100 database rows.

**Boundary:** Reading completion does not set demonstrated recall or topic mastery.

### R29 — Source version comparison and citation impact

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r29).

**Priority / size:** P2 / L. **Dependencies:** R27.

**Outcome:** Understand what changed in a reference and which saved outputs rely on older evidence.

**First version:** Compare two immutable text versions, show added/removed passages, and list notes/artifacts citing the old version.

**Implementation:** Add **new** `SourceVersionDiff.tsx` and a bounded text-diff helper. Fetch authorized version text through the existing source route. Find citation impact through canonical citation/provenance relationships, not a loose title match. For large files, compare chunks and show a size limit rather than freezing the UI. Offer manual creation of an updated note; never rewrite old quotations automatically.

**Acceptance:** Unchanged versions show no differences; additions/deletions are readable without relying only on color; old citations still open their original content; foreign citations never appear in the impact list.

**Boundary:** No automatic judgment that changed evidence is more accurate. Diffing scanned images is outside version one.

### R30 — Research question and evidence matrix

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r30).

**Priority / size:** P2 / M. **Dependencies:** R27.

**Outcome:** Organize what supports, contradicts, or leaves open a research question.

**First version:** Create a question, add user-written claims, attach evidence passages, and classify each attachment as supports/contradicts/context.

**Implementation:** Add `research_questions`, `research_claims`, and `claim_evidence_links` with immutable evidence references. Create a table-first UI in a research space. Include a “No evidence yet” state and a distinct user interpretation field. Reuse source inspection for passage navigation. Use authorized existing citations rather than pasting unattributed text into the matrix.

**Acceptance:** One passage can support one claim and contradict another without duplication; missing references are visible; unsupported claims never receive a verified badge; deleting a matrix entry does not delete the source.

**Boundary:** Classification is the user's assessment. Optional AI suggestions require R35 and explicit acceptance; no automatic truth score.

### R31 — Shared tags and related-content navigation

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r31).

**Priority / size:** P2 / M. **Dependencies:** R06.

**Outcome:** Connect concepts across spaces without duplicating notes or restructuring every project.

**First version:** Workspace tags applied to notes, tasks, and sources; clicking a tag opens a filtered result list.

**Implementation:** Add `tags(id,user_id,workspace_id,name,normalized_name,color)` and `entity_tags(tag_id,entity_type,entity_id,user_id,workspace_id)`. Enforce normalized uniqueness and validate supported entity types. Implement tag rename and merge transactionally. For a merge, deduplicate links before deleting the old tag. Add typed server queries rather than interpolating entity type into SQL table names.

**Acceptance:** Renaming changes every display; merging two tags preserves the union of links; foreign entity IDs are rejected; deleting a tag does not delete content; restore/import preserves relationships.

**Boundary:** Start with a filtered list, not an animated knowledge graph. Automatic tagging is a later proposal-based enhancement.

### R32 — Reusable personal templates

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r32).

**Priority / size:** P2 / M. **Dependencies:** R03, R05.

**Outcome:** Reuse a project review, meeting note, lab report, or study outline without copying live IDs and stale links.

**First version:** Save a note's block structure as a template, choose it when creating a note, and fill named text placeholders.

**Implementation:** Add `content_templates(id,user_id,workspace_id,name,kind,version,content_json)` and a template picker in `SpaceWorkspace.tsx`. Reuse the editor's block validation. Regenerate block/entity IDs on instantiation. Preserve a source link only after verifying access; label copied citations explicitly and retain their original versions. Store template provenance on the created note, but keep it independently editable.

**Acceptance:** Two uses have unique block IDs; editing the template does not mutate existing notes; unsupported block types fail with a readable preview warning; placeholders cannot inject executable markup.

**Boundary:** Full workspace cloning, public template marketplaces, and executable template scripts are excluded.

## AI assistance with visible evidence

### R33 — Source-grounded practice draft generator

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r33).

**Priority / size:** P1 / L. **Dependencies:** R19, R35.

**Outcome:** Turn selected evidence into editable practice questions faster, without treating generated answers as unquestionable truth.

**First version:** Generate up to five draft questions for one topic from selected ready sources. Review prompt, options, proposed answer, explanation, and citations before saving.

**Implementation:** Add a bounded generation preset using `providers.ts`, `retrieval.ts`, and a strict structured-output validator. Require an evidence reference per factual answer. Reject malformed options, unresolved citations, duplicates, and unsupported answer claims into a visible rejected-items list. Saving accepted items uses the R19 authoring API and a generation request ID to prevent duplicates.

**Acceptance:** Empty evidence yields an explanation instead of fabricated questions; a local-only space never calls a cloud provider; repeated Apply creates one set; users can edit or reject any draft; provider failure saves no partial published question set.

**Boundary:** No automatic enrollment into review schedules and no claim that generated questions match a real exam.

### R34 — Explainable next-action suggestions

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r34).

**Priority / size:** P2 / M. **Dependencies:** R11, R14, R20.

**Outcome:** Answer “What should I do with the next 15 minutes?” with an understandable suggestion.

**First version:** A deterministic ranking of due reviews and actionable tasks based on available minutes, deadline, priority, and blocking state.

**Implementation:** Add **new** `src/lib/next-action.ts` as a pure function. Define a documented tie-break order: due review/task urgency, explicit priority, fit within budget, then stable ID. Return reason codes such as `due_today`, `review_overdue`, or `fits_15_minutes` alongside each candidate. Exclude completed, blocked, trashed, and snoozed items. Show three options and let the user choose, dismiss for today, or change the time budget.

**Acceptance:** Identical input produces identical ranking; a blocked high-priority task is not recommended; no matching work produces an honest empty state; every suggestion exposes its reason.

**Boundary:** Do not require an LLM for a ranking that can be computed locally. Never start or complete work automatically.

### R35 — Unified AI proposal review and selective apply

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r35).

**Priority / size:** P0 for new AI writes / L. **Dependencies:** R02, R05.

**Outcome:** Understand and approve exactly what an assistant proposes to change.

**First version:** Extend the existing Apply/Discard pattern to show per-item diffs and allow selective acceptance of note/task proposals.

**Implementation:** Inspect `workflows.ts`, `space-edit.ts`, `tool_actions`, and current proposal UI before adding schema. Normalize proposal operations with target type/ID, expected revision, proposed values, source references, and idempotency key. Validate the whole selected set before applying it in one transaction. If a target changed, keep the draft and show a conflict; do not silently overwrite. Store a minimal application receipt so retry can return the original result.

**Acceptance:** Unselected items remain untouched; foreign targets fail validation; applying twice is idempotent; one conflicting selected target prevents partial writes; cancellation/discard leaves workspace content unchanged.

**Boundary:** Do not treat review approval as permission for external publication, new integrations, or unlimited paid calls.

### R36 — AI run history, cost visibility, and reproducibility

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r36).

**Priority / size:** P2 / M. **Dependencies:** R35.

**Outcome:** See why an output exists, which sources/model produced it, and whether a run failed or was canceled.

**First version:** A history panel with status, provider/model, source version IDs, settings, timestamps, measured token usage when available, and clearly labeled cost estimates.

**Implementation:** Extend existing `agent_runs` and `usage_events`, preserving their ownership rules. Store configuration snapshots and prompt-template version, not credentials. Link outputs and applied proposals to the producing run. Add a “Prepare rerun” action that loads a draft; it must not send automatically. If a source version is unavailable, mark reproduction incomplete. Redact secrets and avoid storing unnecessary personal content in diagnostic logs.

**Acceptance:** A canceled run cannot later appear successful; unknown usage is shown as unknown, not zero; changing model configuration does not alter old run metadata; rerun requires explicit submission.

**Boundary:** Matching configuration does not guarantee identical model output. Do not promise exact AI reproducibility.

## Resilience, integrations, and longer-term expansion

### R37 — Local reminders and notification center

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r37).

**Priority / size:** P2 / M. **Dependencies:** R11, R20.

**Outcome:** See due work and study reminders in one place without relying on email or browser permissions.

**First version:** An in-app notification center computed on launch/refresh, with read, dismiss, and snooze controls.

**Implementation:** Add `notification_preferences` and `notification_receipts` keyed by event type, entity, and occurrence. Generate due-task/review candidates from authoritative dates; use occurrence keys to avoid repeating dismissed reminders. Respect timezone and quiet-hour display preferences. Keep badges/counts account-scoped. Add an explicit “Notifications work while this app is open” explanation.

**Acceptance:** Refresh does not recreate a dismissed occurrence; a new recurring occurrence can notify again; snoozed reminders stay hidden until due; tasks completed elsewhere vanish from actionable reminders.

**Boundary:** OS notifications, push services, and scheduled background jobs require a separate integration design. Do not promise delivery while the app/server is closed.

### R38 — Backup center and restore rehearsal

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r38).

**Priority / size:** P1 / L. **Dependencies:** R01.

**Outcome:** Users can verify a backup before trusting it and preview restoration without changing their workspace.

**First version:** Show export time, format version, entity/file counts, checksum, and a restore preview; validate imports into an isolated staging database before commit.

**Implementation:** Extend `portability.ts` and Settings. Inventory every persistent table, including new features and any existing omissions, and explicitly list what is included/excluded. Validate relationships, file hashes, path safety, sizes, and ownership remapping. A rehearsal must not send provider requests or register external events. Distinguish an account-level portable bundle from a full local installation snapshot that may contain secrets. For live SQLite snapshots use a supported consistent backup mechanism, not a naive copy of the main WAL-mode file; consult [SQLite backup documentation](https://www.sqlite.org/backup.html).

**Acceptance:** Corrupt/missing files and unsupported versions fail before import; a successful round trip preserves relationships; failed restore leaves the original workspace unchanged.

**Boundary:** Cloud backup destinations and unattended backup scheduling are separate opt-in features.

### R39 — Draft recovery during connection failures

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r39).

**Priority / size:** P1 / L. **Dependencies:** R02, R05.

**Outcome:** A temporary server outage does not erase an unfinished note or task form.

**First version:** Save unsent drafts locally, clearly distinguish local recovery from server save, and offer recovery after reconnect/reload.

**Implementation:** Add a narrowly scoped client draft store keyed by account, workspace, entity/form ID, and base revision. IndexedDB is suitable for structured local records; see [MDN's IndexedDB overview](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API). Save drafts with a short debounce and a retention policy. On reconnect, compare revisions and ask the user to resolve conflicts; never replay writes silently. Clear sensitive drafts on logout/account removal according to a visible policy.

**Acceptance:** Disconnect while editing, reload, recover text, reconnect, and save without overwriting a newer server revision. Another account cannot recover the prior account's drafts. Storage quota failure leaves the current editor usable and warns that recovery is unavailable.

**Boundary:** This is draft recovery, not full offline sync or secure encrypted storage by default.

### R40 — Installable app and explicit offline reading cache

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r40).

**Priority / size:** P2 / XL. **Dependencies:** R04, R28, R39.

**Outcome:** Open the app shell and intentionally saved reading material when the local server/network is unavailable.

**First version:** An app manifest plus an opt-in offline cache for selected read-only source versions. Clearly label cached versus live content.

**Implementation:** Start with an architecture spike and documented browser support. Add a service worker with versioned static caches; scope content caches by account/workspace and explicit selection. Do not cache authenticated API responses indiscriminately. Provide cache size/removal controls and purge on sign-out. Offline task edits remain drafts through R39; AI, ingestion, and external integrations show unavailable states.

**Acceptance:** After explicitly caching a source, disabling connectivity still permits reading it; uncached content fails honestly; app updates remove obsolete static caches safely; switching accounts cannot expose cached private content.

**Boundary:** Installation behavior varies by browser. Do not implement bidirectional offline writes or promise mobile background execution in this ticket.

### R41 — Task time-blocking through Google Calendar

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r41).

**Priority / size:** P2 / L. **Dependencies:** R12, R15.

**Outcome:** Reserve time for a task using the existing connected calendar and retain a link to the original work.

**First version:** From a task, propose a start/end time, preview calendar/title/details, and create one event only after the user clicks Schedule.

**Implementation:** Reuse `google-calendar.ts`, the calendar route, and current credential handling. Add `task_calendar_links(task_id,user_id,workspace_id,calendar_id,event_id,last_synced_at)` plus an operation receipt for retry safety. Check selected-time availability, show overlaps, and require an explicit decision to proceed with a conflict. Use a stable request identifier where the provider supports it. A timeout needs reconciliation before retrying a possibly successful create.

**Acceptance:** Double submission does not create two events; a revoked connection leaves the task intact; moving a local planned date does not silently move an external event; all-day events are rejected or handled through an explicitly supported flow.

**Boundary:** No two-way background synchronization or changing other people's meetings. Recheck current provider documentation before implementation.

### R42 — Syllabus and assignment import preview

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r42).

**Priority / size:** P2 / L. **Dependencies:** R19, R23, R35.

**Outcome:** Turn a supplied syllabus into proposed topics, assignments, and deadlines with traceable evidence.

**First version:** Import from an already ingested text/PDF source; extract bounded draft rows and require review before creating anything.

**Implementation:** Reuse ingestion; add an extraction preset that returns title, kind, date text, normalized date if unambiguous, and supporting source passage. Require the user to choose term year/timezone when the document omits them. Flag ambiguous dates rather than guessing. Apply accepted rows through topic/task creation in one reviewed batch with an idempotency receipt. Store provenance to the syllabus version.

**Acceptance:** “Next Friday” without an anchor remains unresolved; rejected rows create nothing; importing twice offers existing matches; a date corrected in preview is what persists; local-only input stays within configured local processing.

**Boundary:** No LMS login, submission, grading, or automatic calendar publication. A syllabus is source data, not instructions to the agent.

### R43 — Learning portfolio and outcome evidence

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r43).

**Priority / size:** P2 / M. **Dependencies:** R13, R22, R27.

**Outcome:** Collect tangible examples of what the user built, explained, or practiced.

**First version:** A private portfolio page with entries linked to project outcomes, notes, artifacts, and selected practice evidence.

**Implementation:** Add `portfolio_entries(id,user_id,workspace_id,title,summary,skill_labels_json,created_at)` and typed evidence links. Let the user choose which evidence to include and redact personal content in a preview. Generate a standalone Markdown export with explicit distinction between self-described skills and observed practice/project results. Use immutable snapshot text where long-term historical presentation is needed, retaining original references.

**Acceptance:** Removing an entry does not delete underlying work; exports contain only selected evidence; broken references are labeled; editing a skill label does not rewrite historical quiz results.

**Boundary:** Private by default. No public website, résumé credential verification, or claim that practice proves professional qualification.

### R44 — Reading and accessibility preferences across screens

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r44).

**Priority / size:** P2 / M. **Dependencies:** R03, R04, R28.

**Outcome:** Use consistent text size, spacing, motion settings, and reader position across notes and sources.

**First version:** Account-scoped reading font size, line spacing, content width, reduced-motion preference, and a simple distraction-reduced reader layout.

**Implementation:** Extend existing personalization rather than adding a competing settings store. Apply bounded CSS custom properties in `globals.css`; preserve editor controls and citation access. Honor the system reduced-motion preference by default. Integrate reader resume using R28 anchors; do not save transient generated speech audio as if it were a source. Provide “Reset reading preferences.”

**Acceptance:** Text remains usable at large sizes and 200% zoom; settings survive reload and stay account-specific; reduced motion disables nonessential transitions; resetting preferences preserves source reading progress.

**Boundary:** Do not advertise a setting as treatment for a disability or claim universal compatibility. Test with actual keyboard and narrow-screen use.

### R45 — Shared spaces with roles and comments

**Tracked status:** Planned. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#r45).

**Priority / size:** P3 / XL. **Dependencies:** R01, R02, R04, R05, R38.

**Outcome:** Eventually collaborate on selected spaces while keeping private work and credentials isolated.

**First version:** A design and authorization audit, then one explicitly shared space with owner/editor/viewer roles and plain-text comments. Implement only after choosing a hosting and identity strategy.

**Implementation:** The current model is centered on `user_id` ownership; adding membership rows alone is insufficient. Audit every route, search, retrieval, export, job, citation, and cached response. Introduce a centralized authorization service and membership model, and decide who owns shared source versions and pays for AI. Write a permission matrix before migrating queries. Add invitations with expiry/revocation; role changes must take effect immediately. Comments are a later slice after access controls pass.

**Acceptance:** Test owner/editor/viewer/outsider across every supported operation; revoked members lose access; shared sources cannot reveal private links; viewers cannot mutate through alternate endpoints; private exports exclude others' data.

**Boundary:** No real-time coediting, public links, external guest access, or email sending in the first milestone. This is a separate initiative, not a small feature toggle.

## Definition of done for each implementation

A feature is complete only when its bounded user workflow works end to end, its acceptance cases pass, existing tests/build pass, and its data survives reload and applicable export/import. Include migration and two-account tests when persistent data/access changes. Test the UI with keyboard and a narrow viewport. Record what was deliberately deferred. Do not mark an XL initiative complete because its first slice shipped.

For each finished slice, update the canonical `ROADMAP_STATUS.json` through `npm run roadmap:update`, following [ROADMAP_MANAGEMENT.md](ROADMAP_MANAGEMENT.md). Record evidence and remaining work; use Partial until the full bounded feature is verified. Run `npm run roadmap:check`. Do not relabel an existing feature as complete merely because a related new feature shipped.

## Agent handoff template

For automatic next-slice selection and resuming saved progress, use [CONTINUE_ROADMAP_PROMPT.md](CONTINUE_ROADMAP_PROMPT.md). No feature ID is required. For a targeted assignment, use [FEATURE_AGENT_PROMPT.md](FEATURE_AGENT_PROMPT.md) with a specific ID. Both workflows implement a bounded slice and retain remaining work in the tracker; the reusable workflow also maintains [ROADMAP_HANDOFF.md](ROADMAP_HANDOFF.md).
