/**
 * Schema migrations with a ledger. Replaces `sync-to-neon --mode=schema`,
 * which replayed every scripts/sql file on each run.
 *
 * - Migrations: scripts/sql/*.sql (top level only), applied in filename order.
 *   One-shot data changes live in scripts/sql/data/ and are never run here.
 * - Ledger: schema_migrations(filename, sha256, applied_at, applied_by, note)
 *   in each database. A file is applied once; editing it afterwards is reported
 *   (sha mismatch) but never re-run — write a new migration instead.
 * - Each file runs through psql (several use \set / \echo) in one transaction
 *   with ON_ERROR_STOP; the first failure stops the run.
 * - Baseline: scripts/sql/baseline/ holds the Neon schema as of 2026-12-31
 *   (`schema.sql`), the small reference tables (`reference-data.sql`), and the
 *   list of migrations that schema already contains (`included.txt`). A fresh
 *   database = schema.sql + reference-data.sql, then `--bootstrap`, then
 *   `--apply` for anything newer. setup-local.sh does exactly that.
 *
 * Usage:
 *   npx tsx scripts/migrate.ts [--target=local|neon]                 # status: pending + edited files
 *   npx tsx scripts/migrate.ts --apply [--target=neon --yes]          # run pending files
 *   npx tsx scripts/migrate.ts --bootstrap [--also=a.sql,b.sql] [--target=neon --yes]
 *        # empty ledger only: record included.txt (+ --also) as applied, run nothing
 */

import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listFlag, parseCli } from './lib/cli.js'
import { maskUrl, openDb, resolveDatabase } from './lib/db.js'

const args = parseCli({
  usage: 'npx tsx scripts/migrate.ts [--target=local|neon] [--apply | --bootstrap [--also=a.sql,b.sql]] [--yes]',
  description: 'Schema migrations with a per-database ledger (schema_migrations). Status by default.',
  options: {
    apply: { type: 'boolean', default: false, description: 'run pending migrations' },
    bootstrap: { type: 'boolean', default: false, description: 'empty ledger only: record baseline/included.txt as applied' },
    also: { type: 'string', description: 'with --bootstrap: more files already applied here' },
  },
  db: true,
})
const target = args.target
const apply = args.apply
const bootstrap = args.bootstrap
const also = listFlag(args.also)
if (apply && bootstrap) { console.error('Use --apply or --bootstrap, not both.'); process.exit(2) }
const writes = apply || bootstrap
// psql needs the URL itself; resolveDatabase applies the same checks openDb does.
const { libpqUrl: url } = (() => { try { return resolveDatabase({ target, write: writes, yes: args.yes }) } catch (e) { console.error((e as Error).message); process.exit(2) } })()

const SQL_DIR = path.join('scripts', 'sql')
const BASELINE_LIST = path.join(SQL_DIR, 'baseline', 'included.txt')
const mask = maskUrl
const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')

function migrationFiles(): string[] {
  return fs.readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql')).sort()
}

function runPsql(file: string): { ok: boolean; out: string } {
  const r = spawnSync('psql', [url!, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', file], { encoding: 'utf-8' })
  return { ok: r.status === 0, out: mask(`${r.stdout ?? ''}${r.stderr ?? ''}`.trim()) }
}

async function main() {
  const db = await openDb({ target, write: writes, yes: args.yes, max: 1 })
  try {
    const { rows: [{ exists }] } = await db.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`)
    if (!exists && (apply || bootstrap)) await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      sha256 text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(),
      applied_by text,
      note text
    )`)
    const { rows } = exists || apply || bootstrap ? await db.query(`SELECT filename, sha256 FROM schema_migrations`) : { rows: [] as any[] }
    const applied = new Map(rows.map((r) => [r.filename as string, r.sha256 as string]))
    const files = migrationFiles()
    const who = `${os.userInfo().username}@${os.hostname()}`

    if (bootstrap) {
      if (applied.size) { console.error(`Refusing: the ledger already has ${applied.size} rows. --bootstrap is for an empty ledger.`); process.exit(1) }
      const listed = fs.readFileSync(BASELINE_LIST, 'utf-8').split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'))
      const marks = [...new Set([...listed, ...also])]
      const missing = marks.filter((f) => !files.includes(f))
      if (missing.length) { console.error(`Not in scripts/sql/: ${missing.join(', ')}`); process.exit(1) }
      for (const f of marks) {
        await db.query(`INSERT INTO schema_migrations (filename, sha256, applied_by, note) VALUES ($1, $2, $3, $4)`,
          [f, sha(path.join(SQL_DIR, f)), who, also.includes(f) ? 'bootstrap --also (already applied here)' : 'in baseline 2026-12-31'])
      }
      console.log(`Recorded ${marks.length} migration(s) as applied. Pending now: ${files.filter((f) => !marks.includes(f)).join(', ') || 'none'}`)
      return
    }

    const pending = files.filter((f) => !applied.has(f))
    const edited = files.filter((f) => applied.has(f) && applied.get(f) !== sha(path.join(SQL_DIR, f)))
    const vanished = [...applied.keys()].filter((f) => !files.includes(f))
    console.log(`Applied: ${applied.size}  Pending: ${pending.length}`)
    for (const f of pending) console.log(`  pending  ${f}`)
    for (const f of edited) console.log(`  EDITED after it was applied (not re-run; write a new migration): ${f}`)
    for (const f of vanished) console.log(`  in the ledger but no longer in scripts/sql/: ${f}`)
    if (!applied.size) console.log('  The ledger is empty: on an existing database run --bootstrap first, or every file would be re-run.')

    if (!apply) { if (pending.length) console.log('\nRe-run with --apply to run the pending files.'); return }
    if (!applied.size) { console.error('Refusing --apply on an empty ledger. Run --bootstrap first.'); process.exit(1) }

    for (const f of pending) {
      process.stdout.write(`Applying ${f} ... `)
      const r = runPsql(path.join(SQL_DIR, f))
      if (!r.ok) {
        console.log('FAILED')
        console.error(r.out)
        console.error(`\nStopped at ${f}; it was rolled back and later files were not run.`)
        process.exit(1)
      }
      await db.query(`INSERT INTO schema_migrations (filename, sha256, applied_by) VALUES ($1, $2, $3)`, [f, sha(path.join(SQL_DIR, f)), who])
      console.log('ok')
    }
    console.log(pending.length ? `\nApplied ${pending.length} migration(s).` : 'Nothing to apply.')
  } finally {
    await db.close()
  }
}

main().catch((err) => { console.error(mask(String(err?.stack ?? err))); process.exit(1) })
