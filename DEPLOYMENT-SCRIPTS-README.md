# Deployment and database migrations

## Hosted Supabase migrations

The canonical migration directory is `supabase/migrations/`. Set these values in
an authenticated shell or secret manager before running a migration helper:

- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_PROJECT_REF`

From the repository root, run:

```cmd
scripts\push-remote-migrations.cmd
```

The helper uses `db push --remote=<project-ref> --dry-run`, shows the pending
migrations, and requires typing `APPLY` before it runs the remote push. Review
the entire dry-run output: the command applies every pending migration in the
root migration directory, not only the Telegram migration. Do not use a local
migration command for production.

## Vercel deployment

Set `VERCEL_TOKEN` in the process environment, authenticate/link the Vercel
project as needed, and run the intended deployment helper from the repository
root. The CLI reads the token from the environment. Deployment helpers stop on
a failed migration or deploy command; verify the deployment is ready before
calling it complete.

## Telegram bot

Set `TELEGRAM_BOT_TOKEN` in the process environment when running a script that
checks or registers the webhook. Never put the token in a script, URL checked
into source, browser HTML, or command output. The bot token, cloud access tokens,
service-role key, and HMAC secret previously present in helper files should be
rotated because deleting their source copies does not revoke them.

## Secret-scanning blocks

Do not approve secret-scanning bypass links or force-push a credential into the
repository. Rotate the credential, remove the secret from the working tree and
Git history as appropriate, then use the normal push review flow.

## Legacy production entrypoints

The old one-click batch files and Railway/Vercel synchronization scripts are retired. They could stage the whole working tree, bypass secret scanning or commit hooks, store credentials in plaintext, replace existing environment variables, apply schema before compatible application code, or force a production deployment. They now fail before running Git, Supabase, Railway, Telegram, or Vercel commands. No such script was run during this audit.

`vercel-final.ps1` and `vercel-vars.ps1` only list environment-variable names through the authenticated Vercel CLI; they do not read values or mutate configuration. `set-exa.ps1` uses the interactive Vercel CLI to add `EXA_API_KEY` as a production-only Secret and does not write a local env file or trigger a deploy. `set-telegram-vercel-env.ps1` targets the Telegram bot token to production only and uses Vercel Secret visibility; preview/development must use separate bot credentials.

A production release still requires a clean, reviewed commit, verified source-to-deployment identity, passing release checks, and a coordinated app/database rollout. Keep migrations separate from old app deploy scripts; never apply a pending guard migration before deploying the compatible application.
