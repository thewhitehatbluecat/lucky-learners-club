# Targeted implementation prompt

For automatic selection and continuation, use [CONTINUE_ROADMAP_PROMPT.md](CONTINUE_ROADMAP_PROMPT.md). It chooses the next eligible slice using the tracker and saved handoff; no feature ID is required. The prompt below remains useful when you want a specific feature. Replace its bracketed fields for targeted use. The reusable continuation workflow supplies those values itself.

```text
Work in /Users/albertbrannan/Desktop/LifeLongLearner.

Implement roadmap feature [Rxx — title] from docs/FEATURE_ROADMAP.md.
Requested slice: [the bounded first version, or one explicitly named slice].

Read docs/ROADMAP_MANAGEMENT.md and inspect the feature in
docs/ROADMAP_STATUS.json. Use npm run roadmap:update with a JSON patch
to record starting status/owner/scope and each handoff. Do not edit generated
status labels manually. Only one coordinating agent should write tracking data.

Read applicable AGENTS.md instructions, the roadmap conventions, the chosen
feature card, and its dependency cards. Read docs/UI_INTEGRATION_GUIDE.md,
including the chosen feature’s placement row, relevant screen specification,
and UI contract template. Inspect the current implementation.
The roadmap is a design proposal: verify existing behavior before changing it.

Scope:
- Implement only the requested slice and the directly necessary support code.
- Do not implement other roadmap items just because they are related.
- Confirm hard prerequisites in the code, not only in documentation.
- If a missing prerequisite blocks the feature, report the exact gap and the
  smallest prerequisite slice needed; do not fake it or quietly expand scope.
- Preserve existing user changes, API compatibility, source versions, citations,
  account isolation, local-only AI settings, and recoverable trash behavior.
- Do not modify live user data, deploy, publish, connect accounts, send messages,
  or make paid provider calls as part of testing.

Before coding, produce a short implementation checklist covering:
1. Current behavior and intended change.
2. Exact existing files to edit and new files to add.
3. Database changes, migration behavior, and existing-data defaults.
4. Request/response shape and authorization checks for each new action.
5. UI entry point plus loading/empty/error/success/conflict states.
6. The feature card's acceptance cases and how to verify them.
7. The UI contract: canonical home, entry label, default versus optional
   controls, origin/return context, and mobile/keyboard behavior.
8. Any existing controls being moved and how their old entry points survive.

Then implement the work; do not stop after the checklist unless blocked.

Implementation rules:
- Start with a pure helper or server operation where behavior needs tests.
- Use existing patterns/dependencies and extract focused components/helpers.
- Derive identity from the authenticated session. Validate all related IDs.
- Use parameterized SQL and a transaction for related writes.
- Apply schema changes through the versioned migration mechanism when available.
- Do not drop/recreate populated tables as a migration shortcut.
- Handle duplicate submissions and stale revisions explicitly.
- Preserve form drafts on errors; never show success for a failed request.
- Add export/import handling and ID remapping for new persistent entities.
- Keep semantic HTML, labels, keyboard actions, and responsive layouts.
- Use the mapped UI home; do not add a sidebar destination for each feature.
- Reuse canonical detail editors and preserve filters/drafts on return.
- Keep one dominant action and disclose advanced controls when relevant.
- Do not render unimplemented roadmap tools as disabled placeholders.
- If a proposed UI host is not built yet, use the existing host or explicitly
  scope the smallest required navigation migration; do not create an orphan page.
- If a provider API or browser capability is needed, verify its current official
  documentation; do not invent methods, permissions, pricing, or model names.

Verification:
- Use temporary test DB_PATH and DATA_DIR; never reset the real database.
- Write focused behavior tests for the acceptance cases and relevant failures.
- Include two-account isolation tests for new server data access.
- Register new test files in package.json's explicit test command.
- Run focused tests, then npm test and npm run build.
- Verify the visible workflow in a browser against an isolated test database.
- Test keyboard operation, a narrow screen, save/reload, and one failure path.
- Apply the UI guide’s UX release gate: discoverability, clear scope, first-use
  path, return path, complexity, consistency, and existing-user continuity.
- For schema changes, test a populated older fixture and repeat migration.
- Do not claim a check passed if it was not run; state any concrete blocker.

Completion report:
- What the user can now do and where to find it.
- Files changed and important data/API decisions.
- Exact tests/build/browser checks and their results.
- Remaining limitations and deferred slices.
- Whether an application restart or migration is required.
- Update the canonical status using roadmap:update, with real verification
  evidence, completed slices, remaining work, blockers, and a next action.
- Use Partial when only a slice is complete. Use Complete only when the full
  bounded feature meets all acceptance/UI checks and no registered work remains.
- Run npm run roadmap:check and report the resulting feature status.
```

## Three starter assignments

Choose one; do not assign all three as a single small-agent task.

### Starter A: R01, migration infrastructure only

Requested slice: Add the migration ledger and prove fresh/legacy/repeated/failed
migration behavior. Do not add any product feature columns yet.

Suggested sequence:

1. Read `src/lib/db.ts`, `scripts/migrate.ts`, and the database setup in tests.
2. Build a temporary fixture using the current schema and representative rows.
3. Implement baseline recognition and a ledger without destructive changes.
4. Introduce a test-only additive migration and test rollback on failure.
5. Verify normal application startup still creates and reads its current schema.
6. Document how future migrations are appended and never edited after delivery.

Exit condition: the current app behaves the same, but future schema changes have
a tested upgrade path. This assignment does not include a backup UI.

### Starter B: R07, button-triggered text capture only

Requested slice: A global Capture button and accessible text/URL capture form
that uses the existing Inbox action. No keyboard shortcut or file upload yet.

Prerequisites: Confirm R02's request/error handling and R03's modal primitive
exist. If absent, identify the missing prerequisite rather than pretending the
shared helper/component is available.

Suggested sequence:

1. Trace the existing Inbox creation request and response.
2. Reuse it from a separate QuickCapture component.
3. Keep input on failure; clear only after a confirmed successful create.
4. Refresh the inbox count without resetting an editor draft or navigation.
5. Test keyboard close/focus restoration and a simulated server failure.

Exit condition: capture from a partially edited note, then return to the same
unchanged draft and find the captured item in Inbox after reload.

### Starter C: R19, manual topic creation only

Requested slice: Create one topic in an existing study space and select it in
the existing study loop. Question authoring/versioning remains a later slice.

Prerequisites: R02 and R03; R01 if the inspected design needs schema additions.

Suggested sequence:

1. Inspect `study_topics`, existing topic reads, and study-space ownership checks.
2. Add a create-topic server action with bounded title/summary validation.
3. Derive account/workspace IDs from the session and verify the space is owned.
4. Add a small creation form near the study section's empty state and header.
5. Refresh/select the new topic without adding questions or fake review history.
6. Test create/reload, blank title, missing space, and another account's space.

Exit condition: a new user can create a real study topic without seeded content
or an AI provider, and the topic survives reload and export/import.

## How to avoid overwhelming a smaller agent

Give the agent the chosen card, shared conventions, and relevant code paths.
Keep the entire roadmap available as reference, but explicitly constrain scope
to one slice. Ask for an implementation, not an unbounded redesign. If context
runs short, save a handoff with completed changes, tests run, exact remaining
steps, and unresolved decisions. Never equate a token/time limit with completion.
