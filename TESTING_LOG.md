# Testing log

Tracks progress toward the project's testing-strategy goal (TDD workflow, 80% coverage
target — decided 2026-12-13). Updated whenever a `vitest run --coverage` baseline changes
meaningfully (a new test file is added/ported, or an existing one gains/loses cases) —
not on every commit. Each entry is append-only; don't rewrite history above it.

## How to reproduce a run

```bash
npm run test            # vitest run (no coverage, fast)
npm run test:coverage   # vitest run --coverage (text + html + json-summary reporters)
```

`coverage/` is gitignored — the HTML report (`coverage/index.html`) and the machine-readable
`coverage/coverage-summary.json` are regenerated locally, not committed.

## Coverage scope (read this before the number below)

`vitest.config.ts`'s `coverage.include` is scoped to `src/lib/**`, `src/data/**`, and the
ported Edge Function logic modules under `supabase/functions/**` — **not** the whole `src/`
tree. `App.tsx` and the React UI components have no component-level tests yet (no jsdom/React
Testing Library configured — `environment: 'node'`, pure-logic tests only), so including them
would mostly count untested UI code and bury the real signal on the logic layer this number is
meant to track. Widen this scope deliberately (update this doc when you do) once component
tests exist — don't let the % silently jump or drop from a scope change without a note here.

## Baseline — 2026-12-16

First `--coverage` run since `@vitest/coverage-v8` was installed. Previously (per the
2026-12-13 Phase 1 audit) there was no coverage tooling at all and no measured number — this
is the project's actual starting point for the 80% target, not an estimate.

```
Statements   : 23.15% ( 1034/4466 )
Branches     : 19.6%  (  740/3775 )
Functions    : 18.89% (  175/926  )
Lines        : 24.79% (  917/3698 )
```

16 test files, 223 test cases, all passing. Two directories are far ahead of the rest —
`src/data` (lines 86.1%, driven almost entirely by `customRolesAndCapabilities.test.ts`) and
several individually well-covered `src/lib` modules — while most of `src/lib` and all of
`supabase/functions/ai-router`'s non-pure-logic files (`index.ts`, `taskRunner.ts`, the
provider adapters) sit at or near 0%, since they're either integration glue (Deno/Supabase
client calls) nothing here exercises yet, or simply not ported/tested yet.

### Per-file goal and result

| Test file | What it locks in | Cases |
|---|---|---|
| `src/data/customRolesAndCapabilities.test.ts` | The RLS/authorization-mirroring layer: `getRoleInfo()`, `can()`, `resolveClientsForSubject()`/`serviceFilterForRole()`, `isEmployeeAccessibleUnderRLS()`, department/custom-role CRUD rollback-on-failure, id/slug generators, fail-closed-before-load behavior. Highest data-leak risk if broken, so the largest and first-ported suite. | 53 passed |
| `src/lib/designerScheduling.test.ts` | The designer-scheduling suggestion algorithm: 6-tasks/day cap, Saturday–Thursday work week (Friday always skipped), today-vs-future counting rule, carry-over handling, never blocks even on a fully-booked 90-day window. | 25 passed |
| `src/lib/paginationHelper.test.ts` | Keyset (seek) pagination shared by `fetchAllRows`/`fetchRowsSince`/`fetchRowsInRange`/`fetchTasksWindowed`/etc. — every row returned exactly once in order, correct cursor column (including composite keysets with no `id` column), errors propagate without silently dropping already-fetched pages. | 16 passed |
| `src/lib/bulkTaskActions.test.ts` | Table view's bulk-action toolbar never grants more than the single-task UI would: close/assignee/duplicate permission checks, add/remove/replace assignee resolution, descendant-task collection, the 100-task batch cap. | 16 passed |
| `supabase/functions/ai-router/workItemGrouping.test.ts` | `WORK_ITEM_GROUP` validator: accepts correctly-counted/shaped merges, discards (never crashes on) a miscounted group, a group mixing two employees, an invented id, a banned trailing-count phrase; never double-counts a reused id; keys off `employeeKey` not display name (the 2026-11-05 root-cause regression). | 13 passed |
| `supabase/functions/ai-router/reportRewriteGrounding.test.ts` | `buildSavedReportFacts`: converts task/daily_log/extra_note sources into fact strings correctly, defaults missing fields instead of throwing, rejects bad `source_kind`/shape, enforces the 200-source and 1000-char-per-fact limits at their exact boundaries. | 13 passed |
| `src/lib/employeeWork.test.ts` | Daily Operations Module's "Delivered today: N / target" card — both the plain and by-actor delivered-today counters. | 12 passed |
| `src/lib/inReviewNotWorkload.test.ts` | Pure-JS mirror of the "in_review is not workload" owner decision (see `20261112000000_in_review_not_workload.sql`) — must match the SQL-side behavior exactly. | 11 passed |
| `src/lib/taskWindowing.test.ts` | The 2026-12-15 CPU-load mitigation: open tasks windowed by `due_date` floor OR the caller's own assigned-task ids (never excludes your own work), legacy unwindowed fallback preserved, still paginates past 1000 rows windowed. | 9 passed |
| `src/lib/taskLifecycle.test.ts` | `canCloseTask()` (the Close Task UI gate) matches `task_closable()` on the database side exactly. | 9 passed |
| `src/lib/capacity.test.ts` | `getUserCapacityData`: creative roles measured by today's delivered count; team leads informational-only regardless of `capacity_limit`; default capacity 12; a client reachable via both `am_agent_id` and `task_assignees`/`assignments` counted once, not twice. | 9 passed |
| `src/data/loadDataRoleGating.test.ts` | The `shouldLoadXModule` role-gating flags added 2026-12-15 (daily_logs/extra_notes/capacity_logs/task_types/platforms/client_portal_users/daily_log_attachments) — role-by-role, including the executive bypass. | 9 passed |
| `src/lib/clientServicesAccess.test.ts` | Repo-wide guard: nothing outside `clientServices.ts` reads `client.services`/`client.other_services` directly (several detection-pattern edge cases, including a self-check that the scan isn't vacuously passing). | 8 passed |
| `supabase/functions/ai-router/campaignSummaryCreatorNote.test.ts` | `CAMPAIGN_SUMMARY`'s `creator_note` handling: omitted (not empty-string) when absent, wrapped correctly for the model, truncated at exactly 500 chars, prompt-injection text passed through as inert plain text. | 7 passed |
| `src/lib/renewalTeamSizes.test.ts` | Baseline/regression lock on the Team Size additive formula (base 4 + per-service increments) so a future change fails a test instead of shipping silently. | 7 passed |
| `src/lib/workLogServiceClassification.test.ts` | `classifyWorkLogServiceWithAssignmentFallback` — the 2026-11-05 work-log service-classification fix. | 6 passed |

**Total: 223 passed, 0 failed.**

## Next steps toward 80%

Not started yet (flagging here so the next session picks up from a documented point, not a
guess):
- `src/lib` has the most files sitting at or near 0% (`reportHtmlExport.ts` 0.58%,
  `retry.ts`/`versionCheck.ts`/`dailyLogs.ts`/`taskTypePoints.ts`/`reportServiceFilter.ts`/
  `reportContracts.ts` all 0%) — highest-leverage next targets by raw statement count.
- `supabase/functions/ai-router`'s non-pure-logic files (`index.ts`, `taskRunner.ts`,
  `providers/*`) are Deno/HTTP integration glue, not pure logic — porting these needs either a
  fake-fetch/fake-Deno harness or is better left for an integration-test layer later, not
  ported as unit tests like the files above.
- No component-level (React UI) tests exist at all; `App.tsx` and every component are entirely
  outside today's coverage scope (see "Coverage scope" above) — a decision on whether/when to
  add jsdom + React Testing Library is still open.
