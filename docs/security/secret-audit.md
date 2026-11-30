# Secret audit — 2026-11-30

Scope: full Git history (`git log --all -S…`), not just HEAD.

## Findings

| Pattern searched | Result |
| --- | --- |
| `-----BEGIN … PRIVATE KEY-----` | 0 commits — no Solana private key was ever committed |
| DB password (staging/prod) and `postgresql://postgres:<real>` | 0 commits — scripts only contain `<password>` placeholders |
| `sb_secret_` / `sb_publishable_` | Code only compares prefixes (`key.startsWith("sb_secret_")`); `.env.example` holds placeholders |
| `eyJhbGciOi…` in `docs/` | Truncated fragments only (`eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...`, 39 chars) — unusable |
| Hardcoded `service_role` JWT | **1 real leak** (below) |

### Leaked: service_role JWT for the staging project `zafbemoqtnhtbccubfgu`

- File: `scratch/browser-phase3-5.cjs` (never in HEAD; `scratch/` is gitignored, but the blob
  remains reachable in history).
- Commits: `16a26ed`, `49bb3d1`, `f9f29b4`, `13fdb65`, `fa78aa4`, `0668ca6`.
- Impact: full RLS bypass on staging for anyone who can read the repository or an old clone.

## Required remediation

1. **Rotate** the staging JWT secret (Supabase → project `zafbemoqtnhtbccubfgu` → Settings → API →
   JWT Settings → generate new secret) and revoke any `sb_secret_*` key that was shared.
2. Update `SUPABASE_SERVICE_ROLE_KEY` in the Fly app and in Vercel, then redeploy.
3. **Do not rewrite published history.** This repository is connected to Lovable; force-push,
   rebase or `filter-repo` would break their history. Rotation makes the leaked blob worthless,
   which is the effective fix.
4. Keep `scratch/` gitignored, and let the `secret-scan` workflow below block new leaks.

## Prevention

`.github/workflows/secret-scan.yml` runs gitleaks on every push and pull request, so a secret can
no longer reach `main` unnoticed.
