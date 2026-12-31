# `scripts/lib/` — shared utilities for the pipeline + scripts

This directory holds modules used by multiple pipeline scripts. Keep modules
small, single-purpose, and dependency-light.

## Opening a database and reading flags (`db.ts`, `cli.ts`, `env.ts`)

New scripts, and old ones when they are next touched, use these instead of their own
`new pg.Pool` and `process.argv` handling:

```ts
import { intFlag, parseCli } from './lib/cli'
import { openDb } from './lib/db'

const args = parseCli({
  usage: 'npx tsx scripts/foo.ts [--dry-run] [--target=local|neon [--yes]] [--limit=N]',
  description: 'One line on what it does.',
  options: { limit: { type: 'string', description: 'stop after N rows' } },
  db: true, // --target (default local), --dry-run, --yes
})
const db = await openDb({ target: args.target, write: !args['dry-run'], yes: args.yes })
try { /* db.query(…), db.transaction(async (c) => …) */ } finally { await db.close() }
```

- `parseCli`: `--help`; unknown flags are an error; `--x=a=b` keeps `a=b` (the old
  `split('=')[1]` cut it to `a`). `intFlag` / `listFlag` for numbers and lists.
- `openDb`: local must be this machine and Neon must not; prints `Target: … (host)`;
  a Neon write without `--yes` stops before connecting; `sslmode=require` is passed as
  `verify-full` (pg 8's behavior, minus its warning). `resolveDatabase(...).libpqUrl`
  is the unrewritten string for `psql` / `pg_dump`.
- `env.ts` loads `.env` (quotes stripped; the shell still wins, but `openDb` says when a
  connection string came from the shell). Importing `config.ts` also loads it, but
  `config.ts` requires `PAYLOAD_ADMIN_PASSWORD`; database-only scripts don't need it.
- A script that always reads Neon and writes local (e.g. `pull-keyed-edits.ts`) calls
  `openDb` twice with fixed targets and skips `db: true`.

Converted so far: `migrate.ts`, `pull-keyed-edits.ts`, `link-plan-pis.ts`,
`assign-author-keys.ts`.

## Author deduplication policy

Module: `author-dedup.ts`

Authors are deduplicated in two phases:

1. **ORCID-based merge.** Strict. Two `authors` rows with the same ORCID
   collapse to one. This is the reliable signal — if we have it, we trust
   it.

2. **Name-based merge.** Fallback for authors without ORCID. Groups by
   family name, then tries to match given names via `initialsMatch` plus a
   prefix-or-equality check on long-form names.

The fallback is necessarily liberal — without ORCID, we can't be certain
two records refer to the same person. Two cases where it can over-merge:

- **Common surname + shared first initial, different middle.** Caught by
  `initialsMatch` requiring all overlapping initial positions to match
  (e.g. "R. J. Smith" and "R. A. Smith" do *not* merge).
- **Shared first initial, one has middle, other doesn't.** *Not* caught.
  "R. Smith" merges with "R. J. Smith" today even though they could be
  different people who happen to share a surname and a first initial.

The conservative direction is to require additional evidence (shared
coauthors, decade overlap, same venue) before merging in this last case
when neither author has ORCID. Implementing it cleanly requires the
caller to pass coauthor/venue/year context into the dedup step, which
isn't there today — so the change is staged:

1. **Audit (shipped, issue #46).** `scripts/audit-author-conflations.ts`
   scans existing authors for likely over-merges using time-span,
   publication-gap, and bimodal-active-period signals. Output:
   `scripts/output/author-conflation-audit.csv`. Read-only.
2. **Tighten the heuristic (planned).** Decline to auto-merge name pairs
   where the initial *count* differs and neither has ORCID; surface as a
   "needs review" pair instead.
3. **Curator merge/split UI (planned).** Admin-facing tools to merge two
   authors known to be the same person and split a single author known to
   aggregate multiple people. The Payload curation pattern (see project
   CLAUDE.md → *Curation & Deletion*) is the right home.

## Other modules

See file headers — each is documented at the top.
