# Security Policy

## Responsible Disclosure

If you discover a security vulnerability in this project, please **do not** open a public GitHub issue.

Instead, email the maintainers privately at:

> **security@example.com** _(replace with real address before going public)_

Please include:
- A description of the vulnerability and its potential impact
- Steps to reproduce (proof-of-concept code, screenshots, or logs)
- Affected versions / components

We will acknowledge your report within **48 hours** and aim to release a patch within **14 days** for critical issues. We follow [coordinated disclosure](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerability_Disclosure_Cheat_Sheet.html).

---

## Secrets That Must Never Be Committed

The following values are **classified as secrets** and must never appear in source code, commit messages, PR descriptions, or log output:

| Secret | Where to store it |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel environment variable (server-only) |
| `SUPABASE_JWT_SECRET` | Vercel environment variable (server-only) |
| `GROQ_API_KEY` | Vercel environment variable (server-only) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Vercel environment variable (server-only) |
| `APOLLO_API_KEY` | Vercel environment variable (server-only) |
| `SNOV_IO_CLIENT_SECRET` | Vercel environment variable (server-only) |
| `EXA_API_KEY` | Vercel environment variable (server-only) |
| `OPENAI_API_KEY` | Vercel environment variable (server-only) |
| Any `*.pem` / `*.key` file | Encrypted secret store; never the repo |
| `credentials.json` (OAuth / service accounts) | Encrypted secret store; never the repo |

> [!CAUTION]
> Any key with `SERVICE_ROLE` or `SECRET` in its name has **admin-level** database access. Exposure allows full data exfiltration. Rotate immediately if leaked.

---

## Rotating an Exposed Credential

If a secret is accidentally committed or otherwise exposed, follow these steps **immediately**:

1. **Revoke / rotate the secret** at the issuing service (Supabase dashboard, Google Cloud Console, provider portal).
2. **Remove from git history** using [`git filter-repo`](https://github.com/newren/git-filter-repo) — do **not** use `git filter-branch`.
3. **Force-push** all affected branches and tags (coordinate with the team first).
4. **Notify** the security contact above with the incident timeline.
5. **Audit logs** at the affected service for any unauthorised access that occurred during the exposure window.
6. **Update** the secret in Vercel / CI and redeploy.

```bash
# Example: remove a file from all history
git filter-repo --path path/to/secret.env --invert-paths
git push origin --force --all
git push origin --force --tags
```

---

## Audit Reports

Internal security audit reports are stored in the **private** `eval/` directory and are excluded from the public repository via `.gitignore` (`eval/report.json`).

For third-party penetration test results, contact the security team.

---

## Phase 0 Hardening Checklist

- [x] HTTP security headers added to `next.config.js` (CSP, HSTS, X-Frame-Options, etc.)
- [x] Server Action `allowedOrigins` explicitly whitelisted
- [x] `.gitignore` updated to block `*.pem`, `*.key`, `.secrets/`, `credentials.json`
- [ ] CSP `'unsafe-inline'` / `'unsafe-eval'` replaced with nonces (Phase 1)
- [ ] Supabase RLS policies audited (Phase 1)
- [ ] Rate limiting on auth endpoints (Phase 1)
