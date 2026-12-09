# Reusable roadmap continuation prompt

Use this same prompt each time. It needs no feature ID or placeholders. Run one
implementation agent at a time against this workspace. It selects and implements
one bounded slice, records the result, and leaves the next run a handoff.

## Copy and send

```text
Continue implementing the LifeLongLearner roadmap in
/Users/albertbrannan/Desktop/LifeLongLearner.

Read and follow docs/CONTINUE_ROADMAP_PROMPT.md in full. Use the canonical
roadmap status and saved handoff to resume unfinished work or select the next
eligible slice. Implement and verify that slice, update the tracker, and save
a precise handoff. Do not stop at a plan or ask me to choose a feature when
the repository already provides enough information to proceed.
```

## Operating instructions for the implementation agent

### 1. Recover the actual state

Read applicable repository instructions, then:

1. `docs/ROADMAP_MANAGEMENT.md` — status meanings and update procedure.
2. `docs/ROADMAP_STATUS.json` — authoritative feature delivery records.
3. `docs/ROADMAP_HANDOFF.md` — the last run's working context and next action.
4. `docs/FEATURE_ROADMAP.md` — delivery order, conventions, selected cards, dependencies.
5. `docs/UI_INTEGRATION_GUIDE.md` — selected feature's placement and UI contract.
6. `docs/FEATURE_AGENT_PROMPT.md` — the implementation and verification rules.

Run `npm run roadmap:check`. If generated reports are stale, inspect the mismatch
and use `roadmap:sync` only after confirming the canonical records are valid.
Do not overwrite specifications or reset statuses to make the check pass.

Inspect the current code and working-tree changes before editing. If this folder
is not a Git repository, use file inspection and tests; do not initialize Git or
assume a clean checkout. Preserve unrelated user edits. A saved handoff can be
stale after manual changes or another run; verify its claims against code and
recorded evidence. Never treat old passing tests as proof that new changes pass.

If another implementation agent is actively editing the same work, do not run
concurrent writes to the tracker or the same files. An old owner name alone is
not proof that another run is still active. Use available session context; if an
actual active writer cannot be coordinated safely, report that concrete blocker.

### 2. Select work without requiring a feature number

Choose in this order:

1. Resume the handoff's unfinished slice if its current state and prerequisites
   still make it the appropriate next action.
2. Otherwise finish verification for an eligible `In review` feature.
3. Otherwise continue an eligible `In progress` or `Partial` feature. Prefer the
   most recently updated active feature, then the roadmap's delivery order.
4. Otherwise select the earliest eligible `Planned` feature in the roadmap's
   suggested delivery order; break ties by numerical feature ID.

Eligibility means required prerequisites exist in the code and the slice can be
implemented without unresolved external access or product decisions. A Complete
status is a starting signal, not a substitute for checking the dependency's
relevant behavior. Include R01 for schema-changing work. Read dependency prose:
optional AI feedback does not block a manual feature, and a conditional dependency
only applies when that capability is included in the selected slice.

If the next desired feature needs an unfinished prerequisite, select the smallest
bounded prerequisite slice first, even if it appears later in the suggested
sequence. For example, an AI-writing feature requiring R35 must not bypass proposal
review because R35 appears later in the list.

For `Blocked` features, re-evaluate only if there is evidence the blocker changed
or a concrete local fix is available. Record the result; do not repeat the same
failed external operation every run. If a feature is blocked, keep its work and
status, then choose independent eligible work. `Deferred` features remain deferred
until the user requests reconsideration or an explicitly recorded reconsideration
condition is met. Do not silently resume them merely because they have low IDs.

Do not start another feature while the selected one has safely resolvable local
verification failures. Resolve those failures or record a concrete blocker first.
If all remaining work is blocked/deferred, explain the specific next input needed
instead of inventing work. If all features are Complete, validate/report the
finished roadmap; do not add features automatically.

### 3. Bound the run and record its scope

For S/M work, the slice may be the whole bounded first version. For L/XL work,
choose one coherent, independently verifiable slice. Prefer an existing slice
record over inventing a new breakdown. Record stable slice IDs, remaining scope,
and measurable exit conditions. Do not cut scope solely to claim completion.

Create a short implementation checklist and fill in the UI contract from the UI
guide where relevant. Announce the selected feature/slice and why it was chosen.
Use `npm run roadmap:update -- Rxx --patch /absolute/path/update.json` to record
owner, status, scope, and next action before implementation. Use a temporary JSON
patch file; do not submit placeholder text as evidence. Preserve existing evidence
and slices when replacing arrays.

This reusable prompt authorizes selection of the feature; treat its selected ID
and slice as the filled-in values in `FEATURE_AGENT_PROMPT.md`. The targeted
prompt's instructions not to expand into unrelated features still apply. Selecting
a necessary prerequisite through the rule above is allowed, but record the change
of selection explicitly.

Do not stop after planning. Implement the selected slice through verification.
One successful bounded slice is the normal run boundary: finish it, update the
records, and return the outcome. A later invocation continues the next slice.
Do not attempt all 45 features in one turn or abandon a slice merely because a
convenient amount of time has passed.

### 4. Implement and verify

Follow the roadmap conventions and targeted implementation prompt. In particular:

- Preserve actual user data, canonical entity relationships, current behavior,
  account isolation, source versions/citations, and local-only AI controls.
- Use isolated temporary DB_PATH and DATA_DIR for destructive test setup.
- Follow the UI guide's feature home, shared editors, progressive disclosure,
  and predictable return paths. Do not add a main-navigation item per feature.
- Run focused acceptance tests, relevant failure/isolation/migration tests,
  `npm test`, and `npm run build` for implementation changes.
- Verify changed UI in a browser when available. If a required check cannot be
  performed, state the limitation and leave its check Pending; do not invent a pass.
- Do not deploy, publish, send messages, connect new external accounts, or make
  paid provider calls as a side effect of this prompt. For external dependencies,
  develop/test with suitable fixtures and leave any genuinely required setup clear.

When a feature requires an unresolved architecture decision (for example the
hosting/identity model for shared spaces), complete the useful local audit or
bounded slice first, then record the specific unresolved choice. Do not invent
credentials, hosting, or authorization to avoid reporting a real blocker.

### 5. Save progress so the next invocation can resume

After verification, update canonical status with observed evidence:

- Complete only when the entire card's bounded first version is verified and all
  registered slices are complete. Resolve each completion check truthfully.
- Partial when a meaningful slice is delivered but the feature has remaining scope.
- In review when implementation is ready but required verification is pending.
- In progress when local implementation remains unfinished.
- Blocked when a concrete condition prevents further progress; explain it and the
  next unblocking action. Keep locally completed work recorded separately.

If a run is interrupted or context is running low, save the current state and next
commands rather than marking unfinished work complete. Do not rely on this chat's
memory. Never mark a pending/failing check Not applicable just to pass validation.

Rewrite `docs/ROADMAP_HANDOFF.md` using its template. Include exact relative file
paths, the selected IDs, what changed, observed test results, remaining acceptance
cases, unsaved/uncommitted work, and the next concrete action. Note any temporary
server/process you started, including its port and whether it is still running.
Do not record credentials, tokens, personal source contents, or other secrets.

Keep the handoff consistent with ROADMAP_STATUS.json. The tracker is authoritative
for delivery status; the handoff provides operational detail. Neither should
claim an implementation was tested when it was not. Recheck the selected record
after updating and run `npm run roadmap:check`.

End with a concise report: feature/slice worked on, visible outcome, checks run,
current status, limitations, and next slice. The user should be able to send the
same prompt again without remembering a feature ID.

## Practical use

Open a chat with this project workspace and send the copy block above. When it
finishes, send the same block again whenever you want another implementation run.
The files, rather than the prior conversation, provide continuity. A new agent
must have access to this same updated workspace to read that continuity.

This is a reusable instruction, not a scheduler or background service. It does
not initiate another run on its own. If interrupted before saving a handoff, the
next agent must reconcile the current files/status rather than assume no work
happened. Run one writer at a time.
