# Production Runtime Audit — 2026-11-29

## Result

The production app is live on `https://validation-copilot.vercel.app`. Commit
`ca09842683c854b10dbe77e63a27634e5cf7b909` deployed successfully. The workflow
passed all four CI jobs. Local verification passed the production build,
TypeScript, ESLint, and 1,700 unit tests across 176 test files.

The live `/api/health` endpoint returned `ok`; Supabase, Redis, Gemini, and
Groq checks all passed. The six cron endpoints returned `401` without an
authorization header, confirming they remain protected.

## Repairs completed

- Registered all six existing maintenance routes in `apps/web/vercel.json`.
- Kept the code schedule registry in sync with Vercel configuration and added a
  test that rejects missing or mismatched cron registrations.
- Staggered proactive insights and the weekly summary to avoid launching them
  at the same minute as other workspace-wide jobs.
- Created production `CRON_SECRET` and
  `WEBHOOK_SECRET_ENCRYPTION_KEY` variables. Values were generated randomly;
  they are not stored in this report or repository.
- Confirmed the production `webhook_subscriptions` table had zero rows before
  adding the encryption key, so no existing encrypted secret could be stranded.
- Corrected the erasure route description: it records the written confirmation
  in the workspace audit trail; it does not deliver an email.

## Remaining gaps and verification limits

- **Email delivery is not implemented in v1.** Workspace invitations, admin
  resend, and erasure confirmations do not send email. The app has no configured
  `RESEND_API_KEY` or verified sender. Erasure confirmations are stored in the
  audit trail; invitation/admin resend operations are documented in source as
  platform-managed or out of scope. Email delivery needs a chosen provider and
  verified sender identity.
- **Authenticated production workflows were not exhaustively exercised.** The
  previous production trial journey had one agent-stream request abort after
  returning HTTP 200; CI smoke and the full local suite pass, but that specific
  live-model journey still needs a stable authenticated rerun.
- **Cron effects were not manually triggered.** The endpoints perform real
  retention and deletion work. Registration, deployment, health, and auth
  guards were checked; the first scheduled execution must be observed from
  Vercel logs.
- **Production dependency audit reports 10 advisories:** 7 high and 3 moderate.
  Available fixes include major-version upgrades (for example AI SDK, Next.js,
  and Zod). They need compatibility work and focused regression coverage; no
  broad automatic upgrade was applied during this deployment repair.
- The local Next build warns that multiple lockfiles make the workspace root
  ambiguous. The build succeeds; this warning should be resolved in a separate
  tracing-root review.

## Verification commands

- `npm run test:ci` — 1,700 passed, 176 files
- `npm run typecheck` — passed after the production build completed
- `npm run lint` — passed
- `npm run build` — passed; 97 static pages generated
- GitHub Actions run `46202248752` — success
- Vercel deployment — READY for commit `ca09842683c854b10dbe77e63a27634e5cf7b909`
