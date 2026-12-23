---
title: "تدقيق تكافؤ المصدر والنشر وإغلاق بوابات الإصدار"
labels:
  - wayfinder:task
status: open
assignee: release-parity-agent
parent: "تدقيق منطق واتساق وجودة كل وكلاء المنصة"
blocked_by: []
---

## Scope

Audit the current dirty worktree, committed HEAD, Vercel Preview and Production deployments, Supabase/Railway live state where safely readable, and existing migration/release records. Establish exact source identity and identify release blockers. Run read-only live checks and safe Preview smoke checks.

## Constraints

- Do not deploy to Production, apply migrations, rotate credentials or mutate production data.
- Do not print or copy secret values into the report.
- Do not stage/commit user changes or claim a dirty-source deployment is reproducible.
- Any Playwright live test must be anonymous/read-only unless fixtures have explicit test cleanup.

## Evidence (2026-12-23, Africa/Cairo)

### Local source

- Branch: `audit/aaw-20261203`.
- `git rev-parse HEAD`: `6ec09c245aaed89cd005f728502af3982693e653`.
- The worktree is dirty (196 changed/untracked paths at audit time). The changes include source and tests, so local test/build results cannot be attributed to the deployed artifact.

### Vercel source identity

Read-only `vercel api /v13/deployments/{id}` metadata and `vercel inspect` report:

| Environment | Deployment | Status | Created (Cairo) | Reported commit | `gitDirty` |
| --- | --- | --- | --- | --- | --- |
| Preview | `dpl_2WEyfq6bsAd5As2zuRFW7gLsUShu` | READY | 2026-12-23 00:27 | `6ec09c245aaed89cd005f728502af3982693e653` | `1` |
| Production | `dpl_GVfke2pJLh16Zur7N8oBmAYMVw3i` | READY | 2026-12-22 01:16 | `6ec09c245aaed89cd005f728502af3982693e653` | `1` |

Both records identify the same branch and commit as local HEAD, but both also explicitly indicate dirty CLI uploads. The commit SHA therefore does not identify the complete deployed file set; the Preview and Production snapshots cannot be proven equivalent to each other or to today's dirty workspace. Deployment metadata provides no content digest to close that gap.

### Live smoke checks

- `vercel curl https://validation-copilot.vercel.app/api/health` returned `status: ok`; Supabase, Redis, Gemini and Groq checks were `pass` (2026-12-23 14:04 Cairo).
- `vercel curl https://validation-copilot-ltylf3thz-marslinomongy2020-3040s-projects.vercel.app/api/health` returned `status: ok`; the same four checks were `pass` (2026-12-23 14:04 Cairo). `vercel curl` bypasses deployment protection, so this does not establish public access to the protected Preview API.
- Anonymous `POST /api/agent` with `{}` against both deployment IDs returned HTTP 401 with `UNAUTHENTICATED`. This confirms both deployed routes reject this unauthenticated request; it is not authenticated feature validation.
- Direct GET to Production `/ar` and the Preview immutable deployment `/ar` returned HTTP 200. Direct browser-style request to Preview `/api/health` returned Vercel's protection HTML; the authenticated CLI bypass above reached the handler.
- No database writes, migration commands, or deployments were made during this ticket.

## Disposition

**Open: source parity is not established.** Live health and anonymous auth smoke checks pass on both deployments, but they are deployment-level checks and do not validate current local changes or prove Preview/Production artifact identity. The previous full local suite/build results are code-source checks only.

Safe next step: review and commit the intended change set from a clean, isolated checkout, deploy that exact commit to Preview, and verify Vercel reports `gitDirty=0` and the expected SHA. Re-run smoke/regression checks against its immutable URL. Production parity can then be established separately with a production deployment only after the normal release gate is approved.
