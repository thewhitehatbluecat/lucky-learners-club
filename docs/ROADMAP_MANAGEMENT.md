# Managing roadmap delivery

## Where to look

- **[ROADMAP_STATUS.md](ROADMAP_STATUS.md):** readable dashboard with counts, all 45 feature statuses, owners, next actions, slices, verification, and update history.
- **[FEATURE_ROADMAP.md](FEATURE_ROADMAP.md):** specifications with synchronized status labels in the index and every card.
- **[ROADMAP_STATUS.json](ROADMAP_STATUS.json):** canonical editable records; the source of truth for delivery status.
- **[UI_INTEGRATION_GUIDE.md](UI_INTEGRATION_GUIDE.md):** UI requirements used when evaluating completion.

Initially all 45 roadmap items are **Planned**. The documentation and tracking infrastructure are available; the roadmap features themselves are not marked implemented. Some existing app capabilities may support them, but partial pre-existing behavior is not evidence that a complete card has shipped. The older F-series `FEATURE_TRACKER.csv` remains separate and unchanged.

## Status meanings

| Status | When to use it |
|---|---|
| Planned | No implementation slice has started; specifications alone do not count. |
| In progress | An owner is actively implementing a defined slice. |
| Partial | One or more meaningful slices are delivered, but the feature's specified first version is unfinished. |
| In review | Implementation is ready for verification, but acceptance/build/UI/data checks are not yet resolved. |
| Blocked | Work cannot continue; record the exact blocker and the next action needed to unblock it. |
| Complete | The full bounded first version meets its acceptance and UI requirements, all registered slices are complete, and evidence is recorded. |
| Deferred | Intentionally postponed; record why and what should trigger reconsideration. |

Completion means the first version specified in the card, not every future enhancement listed in its exclusions. It also does not mean “the first slice of this large feature is done.” Do not shrink a card's agreed scope merely to get a green status. If scope changes intentionally, update the specification and record the decision in the status history.

Only **Complete** contributes to the completion total. Do not invent percent-complete estimates. Completed-slice counts are factual only when slices have been explicitly defined; zero defined slices does not mean no work is needed.

## Continuing without choosing a feature

Use [CONTINUE_ROADMAP_PROMPT.md](CONTINUE_ROADMAP_PROMPT.md) for automatic next-slice selection. Each run reads canonical status and [ROADMAP_HANDOFF.md](ROADMAP_HANDOFF.md), resumes eligible unfinished work before starting planned work, and saves progress for the next invocation. The tracker remains authoritative; the handoff records file-level context and next actions. Send the same prompt again to start another run. Only one agent should write to this workspace at a time.

## Update procedure

1. Read the feature card, UI placement row, and current status record.
2. Define the next slice and check prerequisites. Assign an owner (person, agent, or chat reference).
3. Write an update patch file using the examples below.
4. Run the update command. It validates, updates the canonical record, records an audit entry, and synchronizes both Markdown views.
5. Run `roadmap:check` before handoff. Report the feature status, completed work, remaining work, and any verification not run.

```sh
npm run roadmap:status
npm run roadmap:status -- R01
npm run roadmap:update -- R01 --patch /absolute/path/roadmap-update.json
npm run roadmap:check
```

The patch is JSON, not a shell fragment. Arrays replace the corresponding array; include any evidence/slices you intend to retain. `checks` merges by check name, but each supplied check replaces its own result/details. Only listed mutable fields are accepted; IDs, titles, history, and completion timestamps cannot be overwritten through a patch.

Start work with a patch such as:

```json
{
  "status": "In progress",
  "owner": "Implementation agent / chat reference",
  "nextAction": "Implement the migration ledger and legacy-schema fixture tests.",
  "remainingWork": [
    "Migration ledger and baseline detection",
    "Upgrade, repeat-run, and rollback verification",
    "Regression tests and build"
  ],
  "slices": [
    {"id": "R01.1", "title": "Migration ledger and baseline", "status": "In progress", "evidence": []},
    {"id": "R01.2", "title": "Upgrade and rollback verification", "status": "Planned", "evidence": []}
  ],
  "note": "Started the first bounded implementation slice; full feature remains unfinished."
}
```

When only a slice is delivered, use **Partial**, mark that slice Complete with evidence, and retain the unfinished slices and remaining-work list. For a blocker, use **Blocked**, populate `blockers`, and specify a concrete `nextAction`. Clear blockers when resolved.

For large features, use stable slice IDs such as `R45.1`, `R45.2`. Do not delete unfinished slices to make completion pass. If a slice is intentionally removed from scope, document the decision and update the card before changing the slice list.

## Completion gate

A Complete update is rejected unless:

- There is at least one evidence entry.
- `remainingWork` and `blockers` are empty.
- Every registered slice is Complete and has evidence.
- All six verification checks are resolved.
- `implementation` and `acceptanceTests` are specifically Pass.
- Every Pass or Not applicable check includes a concrete explanation.

The checks are:

| Check | Evidence to record |
|---|---|
| implementation | Files/commit/change reference and a short description of delivered behavior. |
| acceptanceTests | The card's acceptance cases, test command or manual procedure, result, and date. |
| regressionTests | `npm test` result and date, or a justified reason it does not apply. |
| build | `npm run build` result and date, or a justified reason it does not apply. |
| uiReview | UI guide checks, tested entry/return paths, keyboard/narrow layout, or why no UI changed. |
| dataAndIsolation | Migration/reload/export-import/account-isolation checks as applicable, or why no persistent data/access changed. |

A completion patch has this structure. **Replace all example text with real observed results; do not submit these placeholders as evidence.** Include the full completed slice list if slices were previously registered.

```json
{
  "status": "Complete",
  "nextAction": "",
  "remainingWork": [],
  "blockers": [],
  "evidence": ["Actual change reference and saved verification report path"],
  "checks": {
    "implementation": {"result": "Pass", "details": "Actual files/change reference and delivered behavior"},
    "acceptanceTests": {"result": "Pass", "details": "Actual acceptance cases, command/results, and date"},
    "regressionTests": {"result": "Pass", "details": "Actual npm test result and date"},
    "build": {"result": "Pass", "details": "Actual npm run build result and date"},
    "uiReview": {"result": "Not applicable", "details": "Use only if this feature has no user-facing changes; explain why"},
    "dataAndIsolation": {"result": "Pass", "details": "Actual persistence and access verification results"}
  },
  "note": "Describe why the complete bounded first version is now verified."
}
```

The script checks record consistency, **not whether evidence is truthful or whether tests actually passed**. Implementing agents must run the checks and record real outputs. For UI features, marking UI review Not applicable is inappropriate. A failing relevant check is not Not applicable: leave it Pending, describe the failure in details, and use In progress, In review, or Blocked as appropriate.

## Reopening a feature

If a regression is found, change Complete to In progress, Partial, or Blocked, record the newly remaining work, and reset affected checks to Pending. The script clears the current completion timestamp and retains the previous state in history. Prior evidence remains historical; it must not be presented as proof that a regressed feature still works.

## Synchronization and safe editing

Use `roadmap:update` for routine edits so changes have an audit note. If you intentionally edit the canonical JSON manually, preserve IDs/history and run:

```sh
npm run roadmap:sync
npm run roadmap:check
```

Do not edit generated status lines or `ROADMAP_STATUS.md` directly; synchronization replaces them. Specifications in `FEATURE_ROADMAP.md` remain manually editable. A changed title/count must be reconciled with the canonical JSON; the checker rejects mismatches. Adding a new feature requires adding its status record and specification, and updating the UI map and relevant tests.

Updates validate and render before writing. Each file replacement is atomic, but the three files are not one cross-file transaction. If interrupted between writes, `roadmap:sync` repairs generated views from canonical JSON. There is no concurrent-write lock: only one agent/person should update tracking records at a time. Other agents should send progress to the coordinating owner rather than overwrite the shared record.

The existing `tracker:sync` command only manages the historical F-series tracker. Use `roadmap:*` commands for R-series work.
