# R01 quality review and corrective changes

Review date: November 14, 2026.

## Scope

Reviewed the completed R01 migration runner, startup/database initialization,
read-only diagnostics helpers/API/authentication, Settings diagnostics and startup
error presentation, CLI, and their tests. R02 is now Partial; its migration and
client/action integration were inspected for compatibility, but this review does
not certify all of R02 or advance its delivery status.

## Findings corrected

1. **Invalid ledger structure/entries:** A table named schema_migrations was
   accepted without validating its column contract. Missing columns produced raw
   SQLite errors, and arbitrary ledger values could be copied into diagnostics.
   The runner now checks required column types/key/nullability and validates
   version format, uniqueness, and parseable timestamps before any migration
   writes. Invalid history produces a safe invalid_ledger error with no raw row
   contents. Diagnostics omit invalid ledger rows.
2. **Transaction ownership:** The runner now explicitly refuses a caller-owned
   transaction before attempting an upgrade, preserving the caller's pending work.
   Lock acquisition failures are wrapped as migration_failed, without claiming a
   rollback occurred when no transaction began. Rollback is conditional on an
   actual active transaction.
3. **Read-only session expiry:** Invalid/unparseable expiry values previously
   compared as NaN and could authenticate. Diagnostics authentication now rejects
   non-finite expiry dates and expiry at or before the current instant. Rejected
   sessions are not deleted by the read-only path.
4. **Misleading recovery copy:** The startup error card no longer claims no data
   changed when earlier migrations may already have committed. The diagnostics
   pending section no longer claims all migrations are applied merely because an
   error report has an empty pending array. Invalid-ledger guidance now describes
   invalid structure or entries rather than only a non-table object.

## Verification actually performed

- Added five behavioral regression tests across migrations and diagnostics:
  malformed ledger schema/entries without writes, lock contention between two
  SQLite connections, caller transaction preservation, invalid-ledger output
  redaction/read-only behavior, and malformed session-expiry rejection.
- Updated synthetic future-version test timestamps to valid ISO values, so those
  cases continue testing unsupported-version behavior rather than invalid history.
- Final `npm test`: **94 passed, 0 failed, 0 skipped**, using temporary DATA_DIR
  and DB_PATH. Log: `/tmp/lll-quality-tests-final.log`.
- Final `npm run build`: exit **0**, including TypeScript checks; existing build
  configuration skips lint. Used temporary DATA_DIR and DB_PATH.
  Log: `/tmp/lll-quality-build.log`.
- UI text changes were reviewed in source and compiled successfully. No new live
  browser/keyboard/mobile review was performed during this audit; prior R01.2
  browser evidence remains historical, not a claim of a new browser run.
- Roadmap synchronization is checked after recording this review.

No new migration definition was added or delivered migration definition changed.
No live user database was reset or migrated by verification. No server was started.
R01 retains Complete status with this additional corrective-review evidence.

## Limits

This is a targeted correctness review, not proof that every possible schema
corruption or concurrency scenario is handled. Baseline schema recognition checks
column compatibility; it does not certify all possible legacy constraints or
repair corrupted data. A parseable ledger timestamp is validated as metadata,
not as proof that a migration was genuinely executed. R02's remaining callers
and follow-up slices remain unfinished in their own tracking record.
