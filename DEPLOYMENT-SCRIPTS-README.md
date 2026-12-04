# Supabase migrations

The repository's canonical Supabase project config and migrations are in `supabase/`.
Do not run migration commands from `apps/web/`.

## Apply pending migrations

1. Install and authenticate the Supabase CLI.
2. Set `SUPABASE_PROJECT_REF` to the intended project ref.
3. Run `run-migrations.cmd` from any directory.
4. Review the local and remote migration list, then type `y` to apply pending files.

The runner uses `supabase migration up --remote` with the repository root as its
workdir. It does not read credentials from files or apply migrations to a local
database by accident. From the repository root, run this for read-only status:

```cmd
supabase migration list --remote=%SUPABASE_PROJECT_REF% --workdir="%CD%"
```

Keep new SQL files under `supabase/migrations/` and create them with
`supabase migration new <descriptive_name>`.
