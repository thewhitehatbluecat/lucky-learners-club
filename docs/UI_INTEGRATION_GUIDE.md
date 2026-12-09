# LifeLongLearner UI integration guide

Companion to [the 45-feature roadmap](FEATURE_ROADMAP.md) and [the implementation prompt](FEATURE_AGENT_PROMPT.md). Prepared November 14, 2026.

**Status: proposed design instructions, not implemented UI.** This guide defines how to integrate features without turning every feature into a separate destination. Feature cards define behavior/data; this guide defines placement and interaction. If the two conflict, record and resolve the conflict before changing the UI. Do not silently expand a single-feature assignment into a full redesign.

## 1. The organizing idea

The user should need to understand five concepts:

| Concept | Plain-language meaning | Typical question |
|---|---|---|
| Today | What I intend to move forward now | “Where should I start?” |
| Inbox | Things I captured but have not organized | “Where can I put this thought?” |
| Space | One subject, project, or creative effort | “Where does this work belong?” |
| Note or source | What I wrote, or the reference I learned from | “Where is the information?” |
| Task or practice | An action to do, or something to recall | “How do I make progress?” |

Milestones, flashcards, tags, metrics, templates, AI runs, and calendar events are tools supporting those concepts. They do not each need a main-navigation item. Use the existing term **Space** consistently; describe a project as a project space rather than inventing an unrelated “Project” container.

Give each capability one full management screen. Other screens can show previews or contextual shortcuts to it. A task viewed in Today, a milestone, and Tasks is always the same task; opening it should use the same editor and labels.

## 2. Navigation architecture

### Stable application shell

Keep the existing six main destinations: **Today, Inbox, Spaces, Sources, Tasks, Settings**. “Sources” is the proposed shorter visible label for the existing Source library; preserve internal route names and compatibility. Place Settings in the lower utility section. No feature in R01–R45 adds another top-level destination without an explicit information-architecture review.

Proposed desktop arrangement:

```text
LEFT NAV                     MAIN WORK AREA                  OPTIONAL SIDE PANEL
LifeLongLearner               Breadcrumb / screen title      Assistant OR source
Search…                      Local view controls            inspector; one at a time
+ Capture                    Primary action

Today                        Content for the current job
Inbox [unassigned count]
Spaces
Sources
Tasks

Favorites (up to 5)
Your spaces (bounded list)
All spaces →

Read aloud
Settings
```

Search and Capture are global actions, not pages. The existing Read aloud route remains a utility and is also reachable from source/note actions. Notifications live behind one labeled bell button when R37 exists. The focus timer appears as a compact session control when active; a **Start focus** action remains available from Today or a task. Do not keep every timer duration as a permanent global toolbar button.

Move current social publishing launchers into **Studio → Publish**, retaining a contextual launch action for creator material. AI remains an **Assistant** button, not both a permanent space tab and a competing full-screen navigation destination. These are proposed shell changes; implement them only with the relevant feature slice and preserve existing capabilities.

Do not render disabled “coming soon” entries for unimplemented roadmap items. Do not introduce a global onboarding feature checklist with 45 entries.

### Inside a space

Use four stable tabs and one optional workflow tab:

| Always available | Fifth tab | When it appears |
|---|---|---|
| Overview · Notes · Sources · Tasks | Study | A study/research space, or when study tools are explicitly enabled |
| Overview · Notes · Sources · Tasks | Plan | A personal/coding project space |
| Overview · Notes · Sources · Tasks | Studio | A creator space |

The fifth tab follows the space's primary purpose; do not change its label based on the current record. Additional enabled tools appear in that tab's **Tools** menu or in the space **More** menu, not as sixth, seventh, and eighth tabs. A project can enable study tools without duplicating itself as a second space.

The existing Collections tab must remain reachable through **Tools → Collections** in the relevant workflow tab (or **More → Collections** if there is no workflow tab). Existing collection data and deep links must continue to open. Do not hide it merely because a new milestone interface exists.

The current Study & recall disclosure on Overview becomes a compact **Continue learning** preview linking to Study when that tab is implemented. Never maintain two independent full study interfaces on Overview and Study.

### Tool navigation versus display modes

Use a **tool picker** when changing the kind of work: Topics, Learning paths, Evidence matrix, Exam plan, or Collections. It should show the selected tool as the page heading and expose all enabled choices in a named menu.

Use a **view switcher** when viewing the same records differently: task List / Board / Week. Switching a view preserves scope, query, filters, and selected task.

Use a **filter** to narrow records: open tasks, a tag, a space, or overdue reviews. Active filters are visible chips with individual removal and **Clear filters**.

Do not nest horizontal tab bars inside other horizontal tab bars. A route may be deep, but the user should see one space tab row and one local tool/view control, not three competing navigation rows.

## 3. Default visibility and progressive disclosure

Every feature must declare one of these levels in its implementation checklist:

| Level | Meaning | Examples |
|---|---|---|
| Default | Essential to the current task and immediately visible | Task title, completion control, Add task, next review |
| Contextual | Shown when a selected item makes it relevant | Create flashcard from a passage, Schedule task, citation details |
| Optional | Discoverable through a named tool/action, closed initially | Milestones, saved views, advanced filters, question generation |
| Administrative | Lives in Settings or diagnostics | Backups, provider connections, cost history, cache management |

These are starting states, not permission levels. A user can explicitly enable or pin an optional tool. Keep enabled tool locations stable; do not rearrange tabs because counts change. A space with existing study data must continue exposing its Study entry even when no reviews are due.

For an empty optional feature, show a small description and one setup action in its home, not an empty dashboard widget everywhere. For populated optional features, show relevant concise previews without forcing the full tool open.

Default complexity budgets are design constraints, not universal usability laws:

- One visually dominant primary action per screen or active form. Row actions use quieter styling.
- A screen toolbar contains search, the essential scope/view control, one Filters action, and its primary action. Extra utilities go in a labeled More menu.
- Today has three main sections. New features must contribute to those sections or open a detail page; do not append a dashboard card for every feature.
- Lists begin with at most three useful metadata values per row. The detail editor can expose the rest.
- Start with at most five favorites and five recent items. Provide View all instead of an unbounded sidebar.
- A simple creation form asks for required fields and up to two frequently useful fields. **More options** reveals the rest; it must preserve entered values when collapsed.
- Use one modal at a time. Longer workflows open a page or drawer; avoid modal-inside-modal flows.

## 4. Screen specifications

### Today: choose and begin, then reflect

Use this order on desktop and mobile:

```text
Today, [local date]                             [Plan my day]

1. MY PLAN
   Up to three priorities (task links or text)
   “Today is complete when…”
   [Edit plan] [Previous days]

2. START SOMETHING
   Next action: title, reason, time estimate     [Start]
   Due reviews: count and one suggested topic   [Review]
   [Choose another] [View all reviews]

3. CONTINUE
   Up to three recent notes / sources / spaces
   [Open item]

Optional after activity: [Reflect on today]
```

The main primary action changes by state: no plan → **Plan my day**; ready plan → **Start next action**; running focus → **Resume session**. Keep the other actions accessible with neutral styling.

Do not put accuracy charts, complete task forms, all milestones, a weekly calendar, and AI history on Today. **Review** opens a dedicated practice surface with **Back to Today** and a return context. A compact source preview may open an inspector; multi-step study should not expand into a tiny dashboard column.

R11 daily plans use a visible date; viewing yesterday must never look like editing today's plan. R34 suggestions include a short reason such as “Due today · fits 15 minutes” and a **Choose another** action. Never imply the user must accept the ranking.

### Inbox: capture first, organize second

Use a compact quick-entry row above the unassigned list. Each item shows title, type, age, and a space suggestion only when available. Selecting an item opens its body and **Create note**, **Create task**, or **Assign** actions with a destination selector.

Selection checkboxes appear in **Select items** mode. Batch controls replace the normal toolbar only while selection is active. Before a batch apply, show item → destination/result mappings, selected count, and **Apply N changes**. Cancel returns to the same selected items.

Success offers **Open created task/note**. Do not automatically navigate away from Inbox after each conversion. Assigned history is a filter, not mixed into the default unassigned list.

### Tasks: a small entry point with a complete detail editor

Proposed default task creation:

```text
[What is the next action?________________] [Add task]
[Space, prefilled when in a space] [15 minutes] [More options]
```

More options contains priority, deadline, notes, milestone, recurrence, and dependencies **as those features ship**. On the all-workspace Tasks page, no-space is a valid visible default; do not silently use the last visited space. Inside a space, prefill and visibly show that scope.

Use a shared task detail drawer/page for all editable fields, steps, blocking relationships, activity, and scheduling. A row shows a completion control, title, and up to three relevant indicators: space (global view only), deadline, estimate. Show a blocked indicator when needed, replacing less important metadata. Put priority styling in a labeled badge when it changes the decision; do not rely on color alone.

List is the initial default. Board and Week are view options, not new sections in the primary sidebar. Remember a user's explicit view choice within its scope. **Save view** appears only after filters differ from the default.

Completing a task shows Undo and preserves list position briefly before removing it from Open results. Completing the last checklist step must not silently complete the parent task; offer **All steps finished — complete task?** Recurrence belongs in details and always distinguishes “This occurrence” from “Series.”

### Space overview: understand the purpose and resume

Use a title, a one-sentence purpose/outcome, and a primary continuation action. Below it, show recent notes and one purpose-specific progress preview:

- Study space: next topic/review and a link to Study.
- Project space: current milestone and its next actionable task.
- Creator space: current production stage and its next draft.

Do not show every possible metric, collection, and tool as an equally weighted tile. Offer **Customize tools** in the space menu for enabling optional workflows. Disabling a tool hides its entry, retains its data, and explains how to re-enable it. A tool with existing data requires a clear “Hide tool; keep data” message.

### Study: separate setup, practice, and reflection

The Study home defaults to **Topics**. Show **Continue learning** when a session exists and **Add topic** as the empty-state action. Additional tools live in the tool picker: Review queue, Cards, Paths, Progress, Mistakes, Exam plan, Evidence matrix, Collections. Render only implemented/enabled tools.

Practice uses a focused page with topic name, progress, one current step, and **Save & exit** or **Exit** with truthful save behavior. Keep source/evidence inspection available without exposing the answer. The existing six-step study loop stays the canonical loop; new flashcard and question views feed it or use clearly named practice modes. Do not create three competing “study modes” with unclear differences.

Question authoring is labeled **Edit questions**, never mixed with the learner's pre-answer view. A question list may show answer keys to its author; the practice view must maintain server-side answer withholding. Source selection, exam mapping, generation options, and rubric setup remain outside the active answer form.

Progress reports use **Practice accuracy**, **Attempts**, and **Last practiced**. Show **Not enough evidence** where appropriate; do not make opening a topic look like mastery. Mistake details and teach-back history open from a selected attempt/topic, rather than adding more default columns.

### Plan: connect outcomes, milestones, and tasks

Default Plan shows the outcome and milestones in a vertical list. Selecting a milestone opens its success criteria and linked tasks. **Add milestone** is primary only while defining the plan; after setup, **Work on next task** is more useful.

Capacity planning opens Tasks → Week with the space scope preselected. Project review opens as a focused page, followed by an explicit archive choice. Archived spaces live under a Spaces filter; archive is never presented as a synonym for delete.

### Sources: a library and one reading surface

Default Sources is a searchable list, not an ingestion configuration form. **Add source** opens a type chooser and only the fields for that type. Type/status/reading filters are available under Filters; Reading list is a saved view or view choice.

Selecting a source opens the shared reading surface. Its contextual actions include Annotate, Create note, Create card, Read aloud, and More. Keep quote selection visible while opening an annotation form. Ask only for annotation text initially; color/tags are optional.

Version comparison opens from **Source details → Versions → Compare**. Evidence impact is shown there, not as a warning banner on every source. A saved citation always indicates the exact version when it matters.

Offer **Continue reading** for a saved position; do not automatically scroll past the title without explaining the resume state. Source-version changes prompt a choice without overwriting old reading progress.

### Assistant: help with the current context

Maintain one Assistant panel with visible scope (“This space,” “Selected sources,” or “Workspace”), selected model/provider, and a source summary. Advanced settings are initially collapsed; privacy constraints and the action's transmission scope remain visible before sending.

Contextual actions such as **Draft practice questions** open the assistant with the intended topic/sources and a draft request. They do not send it automatically. Generation shows progress/cancel; results are **Drafts** with review controls, not already-saved question cards.

Proposal review lists a concise summary, expandable changes, and selection checkboxes. The primary button names the effect: **Apply 3 selected changes**. Conflicts stay next to affected changes. Applied items show links to their canonical destinations. Run history is secondary navigation from the panel; global usage/budget settings remain in Settings.

If an evidence inspector needs the same right-hand area, preserve the assistant draft and provide a visible **Back to assistant** control. On narrow screens, use a full-screen surface with a return action instead of squeezing two panels beside the main workspace.

### Settings: grouped utilities, not a long numbered wall

Use a Settings landing list or local navigation with these proposed groups:

- **Profile & preferences:** account profile, appearance, reading preferences, notifications.
- **AI & privacy:** providers/models, source-sharing preferences, local-only behavior, usage/budget.
- **Connections:** Google Calendar and publishing accounts; disconnected state includes a specific setup action.
- **Data & recovery:** backups, restore preview, Trash, local drafts, offline cache.
- **Diagnostics:** app/schema version, read-only status, troubleshooting information.

Open one group at a time. Secrets remain masked, with deliberate edit controls. Hide migration internals behind Diagnostics; normal users see a useful error only when action is required. Backup restore previews show counts and effects before the final action.

Portfolio is a tool under **Spaces → More → Portfolio**, optionally favorited; it is not an account setting or new top-level sidebar item. Sharing, when R45 is built, belongs in the selected space header and only appears when that capability is actually available.

## 5. Feature placement map

Each row is the required UI integration plan for its corresponding roadmap card. “Later/detail” controls remain discoverable but do not occupy the default screen.

| ID | Canonical home / entry | Visible by default | Later/detail interaction and return behavior |
|---|---|---|---|
| R01 | Settings → Diagnostics | Nothing in ordinary workflows | Schema status and actionable upgrade error; no migration dashboard on Today. |
| R02 | Shared forms and request feedback | Save state near the active control | Inline recovery action; retain draft, selection, and current screen. |
| R03 | Shared dialog/form primitives | Labels, close control, readable errors | Advanced options disclose inside the same form; focus returns to its trigger. |
| R04 | Shell, breadcrumbs, URL state | Current destination and selected space | Back/Forward restores view/filter context; preference controls stay in Settings. |
| R05 | Shared task editor | Saving/Saved state | Conflict panel inside editor with latest-versus-draft comparison; no silent dismissal. |
| R06 | Global Search action | Search trigger | Overlay groups result types; More results opens search page; result opens canonical detail. |
| R07 | Global Capture action | Capture trigger | Small text/URL modal; save returns to unchanged originating work. |
| R08 | Inbox | Unassigned list and individual organize action | Batch toolbar appears only in selection mode; preview before apply; stay in Inbox. |
| R09 | Sidebar Favorites; Today Continue | Bounded favorites/recents | Star in item menu; View all opens management list; never an endless sidebar. |
| R10 | First-use Today card; Spaces → New space | One dismissible getting-started entry when appropriate | Short recipe chooser; resume from Help/setup action; no forced tour. |
| R11 | Today → My plan | Today's priorities and stopping condition | Date history and carry-forward preview in plan editor; display date throughout. |
| R12 | Today Start / task Focus action | Compact active-session strip while running | Session/reflection page on finish; explicit optional task completion; return to origin. |
| R13 | Project space → Plan | Outcome and current milestone summary | Milestone detail contains linked tasks; overview shows one summary only. |
| R14 | Task detail → Dependencies | Blocked indicator only when relevant | Prerequisite picker and links in details; missing prerequisite has a repair action. |
| R15 | Tasks → Week | Daily totals and available capacity in Week mode | Capacity editor and assignment controls; deadline remains visually distinct from planned day. |
| R16 | Task detail → Repeat | Small repeat indicator on recurring items | Rule editor explains this occurrence versus series; no recurrence fields in quick add. |
| R17 | Tasks → List / Board; view menu | Current view and active filter chips | Save/manage views in view menu; switch modes without clearing filters or selection. |
| R18 | Project space → Plan → Review project | Quiet review action | Focused review page, then archive decision; historical snapshot has visible date. |
| R19 | Study → Topics → Add topic / Edit questions | Topic list and relevant authoring action | Topic detail, question editor; practice stays separate from answer-key authoring. |
| R20 | Today → View all reviews; Study → Review queue | Count/next topic on Today; queue list in its home | Space filters, snooze, session size; active session returns to the originating queue. |
| R21 | Study → Cards; passage → Create card | Card tool when enabled; contextual creation | Front/back editor with citation preview; practice is a focused page, not a modal stack. |
| R22 | Study → Progress | Nothing new on Today by default | Period selector and interpretable metrics; topic drilldown exposes contributing attempts. |
| R23 | Study → Exam plan | Setup entry only in that tool | Objective mapping and allocation preview; exam date can be a compact Study header reminder. |
| R24 | Study → Mistakes; wrong-answer review action | Correction action after an incorrect attempt | Journal entry with original attempt and retry; return to the same session/list position. |
| R25 | Study → Paths | Selected path's next-topic link when a path is active | Path editor and prerequisites are optional tools; initial view is ordered list. |
| R26 | Study → topic → Explain step | Current explanation and save action | Prior attempts/rubric disclosure; optional feedback separate from original learner text. |
| R27 | Source reader → select passage → Annotate | Selection action when text is selected | Annotation rail/editor; preserve visible quote and exact version when returning. |
| R28 | Sources → Reading list; source reader | Continue reading when a position exists | Reading status and version/resume choice; no automatic mastery changes. |
| R29 | Source details → Versions → Compare | Version indicator only where relevant | Full comparison surface and citation-impact list; Back returns to the same source. |
| R30 | Study → Tools → Evidence matrix | Tool entry when enabled | Research question → claims → evidence detail; no extra top-level research dashboard. |
| R31 | Item detail → Tags; search filters | Existing tag labels only when useful | Tag picker/management in filter menu; clicking a tag opens a scoped results list. |
| R32 | Notes → New note → From template | Blank note remains the simple default | Template picker/preview and Save as template in note menu; creation returns to new note. |
| R33 | Topic → Edit questions → Draft with AI | Optional generation action | Source/options form → draft review → explicit save; cancel returns without publishing questions. |
| R34 | Today → Start something | One suggested action and its reason | Choose another opens up to three candidates/time budget; no dedicated recommendation feed. |
| R35 | Assistant → proposal review | Draft summary and selected-change count | Expand diffs; Apply N selected changes; receipt links to created/updated items. |
| R36 | Assistant → History; Settings → AI usage | Current run's status | Run detail, source versions, cost/usage; Prepare rerun opens an unsent draft. |
| R37 | Global Notifications button | Quiet unread indicator, no repeated popup | Notification center with dismiss/snooze; action navigates to the real task/topic. |
| R38 | Settings → Data & recovery → Backups | Latest verified backup status in that group | Export, validate, restore preview; final restore result returns to recovery screen. |
| R39 | Current editor recovery notice; Data & recovery → Local drafts | “Saved locally; not synced” when applicable | Recovery/conflict comparison; user explicitly chooses which draft to save. |
| R40 | Source menu → Available offline; Data & recovery → Offline storage | Offline/cached status when relevant | Explicit cache action/size controls; unsupported operations explain why unavailable. |
| R41 | Task detail → Schedule | Calendar link after scheduling | Time/calendar/conflict preview → Schedule event; return to the same task. |
| R42 | Study → Topics → Import syllabus | Optional import action | Choose source → preview rows/dates → Apply selected; links to resulting topics/tasks. |
| R43 | Spaces → More → Portfolio | No default dashboard card | Private entry editor and export preview; optional favorite for frequent users. |
| R44 | Settings → Profile & preferences → Reading; reader menu | Readable inherited defaults | Local preview and Reset preferences; preserve reading position and account scope. |
| R45 | Shared-capable space header → Share | Shared status only for genuinely shared spaces | Role/invite manager; comments within record detail; no disabled Share buttons before delivery. |

## 6. Shared interaction contracts

### List to detail and back

A list owns its query, filters, sort, scroll position, and selected ID. Opening detail must not reset those values. Desktop detail can be a drawer when editing remains short; a rich note, practice session, version comparison, or portfolio editor uses a page. Mobile details use a full screen with **Back to [origin]**. Deep links open the same detail component, with a sensible fallback if no origin exists.

Create/update/delete actions return a useful destination: newly created item, updated existing detail, or original list. Do not send the user to Today after every successful save.

### Success, failure, and draft language

| State | UI behavior | Example language |
|---|---|---|
| Loading | Local skeleton/spinner; retain existing stable content | “Loading reviews…” |
| No data | Explain the feature and offer its one first step | “No topics yet. Add a topic you want to learn.” |
| No matches | Keep filters visible and offer Clear filters | “No tasks match these filters.” |
| Invalid field | Inline message, preserve all other values | “Choose a valid due date.” |
| Saving | Disable the submitting action, not the entire app | “Saving…” |
| Saved | Quiet status or concise toast | “Task saved.” |
| Write failed | Persistent inline error and safe retry | “Couldn’t save. Your changes are still here.” |
| Saved, refresh failed | Do not encourage duplicate creation | “Saved. The list couldn’t refresh. Refresh list.” |
| Local draft only | Different from server-saved status | “Saved on this device. Not synced.” |
| Concurrent change | Preserve draft and offer comparison | “This task changed elsewhere. Review both versions.” |
| Missing access/item | Safe fallback without disclosing foreign titles | “This item isn’t available. Back to Tasks.” |

Use a polite live region for meaningful statuses and an alert for actionable errors. Do not announce every timer tick. Destructive actions belong in an item menu; the primary path should not position Delete beside Start with equal emphasis. Prefer recoverable Trash and a correct Undo action where supported. Confirm consequential irreversible operations with their specific effect.

### Naming and visible relationships

Prefer **Add task, Add topic, Start review, Create note, Schedule event, Save changes**. Avoid “canonical entity,” “mutation,” “agent run ID,” “immutable source object,” or database terminology in normal product copy. Use technical details in Diagnostics when useful.

Every detail screen identifies its scope: **Task · Home Lab**, **Topic · Cloud Security**, or **Source · linked to 3 spaces**. Changing a source's reading status does not change a task's completion. The UI must explain these relationships through links and labels rather than duplicate records.

### Accessibility and responsive behavior

Use semantic buttons/inputs, visible field labels, readable focus indicators, and a keyboard alternative to dragging. Modal focus behavior follows the [W3C dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/): focus enters the dialog, stays within it while modal, and returns appropriately when it closes.

At narrow widths, show one primary working surface. Collapse navigation behind a clearly labeled Menu button, move secondary actions into More, and open the assistant/inspector as full-screen views with Back. Preserve the same labels and ordering. Do not remove functionality solely because the viewport is narrow.

Allow text wrapping for task titles and errors. Use horizontal scrolling only for genuinely wide artifacts such as a comparison table, with a visible hint; ordinary forms must not overflow. Verify 320px width, a typical desktop width, and 200% zoom. These are test targets, not proof of comprehensive accessibility compliance.

## 7. Implementation instructions for smaller agents

Before adding UI, fill out this short contract in the task's implementation notes:

```text
Feature ID / slice:
Canonical home:
User's immediate goal:
Entry action and exact visible label:
Default-visible controls:
Contextual / optional / administrative controls:
Existing component to reuse:
New component only if necessary:
Context carried into the feature (space, item, source version, filters):
Where success returns:
Where cancel/back returns:
Loading / empty / no matches / error / conflict behavior:
Keyboard and mobile behavior:
Existing behavior being replaced or moved:
How old entry points/deep links continue to work:
```

If an essential proposed host does not exist yet—for example Study is still inside an Overview disclosure—either use the existing host for the scoped first slice or explicitly include the minimum navigation migration in the implementation plan. Do not make an orphan page or expose the entire future tool menu. The feature must remain discoverable through at least one visible ordinary UI action; a keyboard shortcut or guessed URL alone is insufficient.

For shell changes, first extract reusable navigation/host components from `page.tsx` or `SpaceWorkspace.tsx`; do not duplicate their local state. Preserve the established theme variables, spacing, and typography. Extend the current design rather than adding a different visual language per feature.

Reusable components worth introducing **when first needed**, not as speculative scaffolding:

- `ScreenHeader`: title, scope/breadcrumb, one primary action, optional More menu.
- `ListToolbar`: search, essential view/scope control, filters, active-filter chips.
- `TaskDetail`: canonical editor shared by global Tasks, space Tasks, Today, and milestones.
- `EmptyState` / `InlineFeedback`: consistent recovery and first-action guidance.
- `DetailSurface`: drawer on suitable desktop layouts, full-screen on mobile.
- `StudyHome`: topics and a single named tool picker; existing study loop remains reusable.

New component names are proposals. Inspect for equivalents before creating them. Preserve server-side access enforcement regardless of what the UI hides.

## 8. Example integration: flashcards without another app section

1. The user opens a source from a study space. The reader knows the source version and originating space.
2. Selecting a passage exposes **Create card** next to Annotate; nothing new is added to the main sidebar.
3. A single editor asks for the question/front and answer/back. The source quote and topic destination are visible; tags and scheduling options are secondary.
4. Saving creates one card and shows **Card saved · Practice now · View cards**. It leaves the source position intact.
5. **Practice now** opens a focused practice page. **Back to source** returns to the original passage.
6. Later, the card appears in Study → Cards and eligible reviews appear in the existing review queue. Today shows the queue count, not an additional Flashcards dashboard card.
7. The card's due schedule remains distinct from the topic schedule, with no duplicated count for the same review occurrence.

## 9. Example integration: milestones without a second task system

1. The user opens a project space and chooses Plan.
2. They add one milestone with a title; success criteria and target date can be filled in its detail view.
3. **Link tasks** selects existing tasks; **Add task** creates through the shared task form with space and milestone visibly prefilled.
4. A task displays identically when opened from the milestone or global Tasks. Completing it updates the milestone's derived progress.
5. Overview shows the current milestone and next task; the full milestone list stays in Plan.
6. **Plan this week** opens Tasks → Week filtered to the project. Back returns to that milestone with selection preserved.
7. Project review uses the same tasks and outcomes, then offers Archive. No silent task completion or duplicate collection records are introduced.

## 10. UX verification and release gate

For every feature, record the observed result of these checks. A documentation-only task need not run app tests; an implemented feature does.

1. **Discoverability:** Starting from its ordinary home, can a user find the feature by visible labels without being told a shortcut or URL?
2. **Scope:** Can they tell which space/item/source version will be affected before saving?
3. **First-use path:** Does an empty account have one clear next action rather than a collection of unexplained controls?
4. **Return path:** Do Back, Cancel, close, and browser history preserve the originating draft, filters, and selection?
5. **Failure path:** Does a failed save keep input and explain a safe next step without reporting success?
6. **Complexity:** Is there one dominant action, one local navigation level, and no extra top-level destination?
7. **Consistency:** Does the same task/topic/source have the same labels and editor when opened from another screen?
8. **Keyboard/mobile:** Complete the main flow without a mouse and at 320px; verify focus, wrapping, menus, and no stranded panels.
9. **Existing-user continuity:** Existing records, tools, bookmarks, and deep links remain accessible when navigation moves.
10. **Honest states:** A draft is not saved content, reading is not demonstrated recall, a plan is not a calendar event, and archive is not delete.

After a meaningful release, ask a person unfamiliar with the implementation to perform: capture an idea, turn it into a task, plan it for today, start focus, create a topic, and open a due review. Record hesitation and wrong turns. These are proposed usability checks; no user study has been conducted or validated by this document.

## 11. Rollout order

Apply the navigation changes incrementally alongside useful features:

1. Standardize labels, error/saving states, shared detail behavior, and contextual scope.
2. Introduce Search and Capture without expanding the main navigation.
3. Simplify Today and task quick-add while retaining all current editing controls in details.
4. Promote the existing study workflow into Study when topic/review tools require it; preserve old links.
5. Add Plan/Studio tool hosts only as their features ship; keep Collections reachable throughout.
6. Add advanced research, analytics, offline, and collaboration tools in their mapped homes.

Do not ship an empty framework full of disabled tools. Each release should introduce a small complete workflow, a clear entry point, and a reliable route back.
