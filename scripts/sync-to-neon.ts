/**
 * Sync local database to Neon production.
 *
 * Modes:
 *   verify  — Compare local and Neon row counts.
 *   safe    — Run enrichment scripts directly against Neon (non-destructive updates).
 *   schema  — Replay EVERY scripts/sql file against Neon. Refuses without
 *             --i-know-this-replays-data-migrations: some files are one-shot
 *             data changes (e.g. reshape-eras + split-1970s-1980s re-create the
 *             1970s/1980s eras with new ids and no primers). Apply one new
 *             migration with psql instead (see CLAUDE.md).
 *
 * The former `full` mode (TRUNCATE every Neon content table, restore from a
 * local dump) was removed 2026-12-31: it wiped every admin edit on production.
 * Restore production from a backup instead (docs/RESTORE_RUNBOOK.md).
 *
 * Requires NEON_DIRECT_URL in .env (the non-pooler connection string).
 *
 * Usage:
 *   npx tsx scripts/sync-to-neon.ts --mode=safe       # Run safe enrichments against Neon
 *   npx tsx scripts/sync-to-neon.ts --mode=schema     # Apply SQL migrations
 *   npx tsx scripts/sync-to-neon.ts --mode=verify     # Compare row counts
 */

import { execSync } from 'child_process'
import { existsSync, readdirSync } from 'fs'
import pg from 'pg'
import './lib/config.js' // loads .env

const args = process.argv.slice(2)
const mode = args.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'verify'
const dryRun = args.includes('--dry-run')

// Load NEON_DIRECT_URL from environment
const NEON_URL = process.env.NEON_DIRECT_URL
const LOCAL_DB = 'rmbl_knowledge_hub'

if (!NEON_URL) {
  console.error('Error: NEON_DIRECT_URL environment variable is required.')
  console.error('Add it to your .env file (the direct/non-pooler Neon connection string).')
  process.exit(1)
}

// ---------------------------------------------------------------------------
// Tables in dependency order (parents before children)
// ---------------------------------------------------------------------------


const COUNT_TABLES = [
  'publications', 'datasets', 'documents', 'stories', 'authors', 'topics',
  'projects', 'references_cited', 'content_chunks', 'users',
]

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Replace the password in any postgres:// URL so commands can be logged. */
function maskConnectionStrings(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/[^:/@\s"']+):[^@\s"']+@/g, '$1:***@')
}

function run(cmd: string, opts?: { silent?: boolean }): string {
  const shown = maskConnectionStrings(cmd)
  if (!opts?.silent) console.log(`  $ ${shown.slice(0, 120)}${shown.length > 120 ? '...' : ''}`)
  if (dryRun) return '(dry run)'
  try {
    return execSync(cmd, { encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 }).trim()
  } catch (err) {
    // execSync's error message embeds the full command, credentials included.
    throw new Error(maskConnectionStrings(err instanceof Error ? err.message : String(err)))
  }
}

async function getRowCounts(connString: string): Promise<Map<string, number>> {
  const db = new pg.Pool({ connectionString: connString, max: 1, connectionTimeoutMillis: 10000 })
  const counts = new Map<string, number>()
  for (const table of COUNT_TABLES) {
    try {
      const { rows } = await db.query(`SELECT count(*)::int as n FROM ${table}`)
      counts.set(table, rows[0].n)
    } catch {
      counts.set(table, -1)
    }
  }
  await db.end()
  return counts
}

// ---------------------------------------------------------------------------
// Mode: verify — compare row counts
// ---------------------------------------------------------------------------

async function verify() {
  console.log('\nComparing local vs Neon row counts...\n')

  const [local, neon] = await Promise.all([
    getRowCounts(`postgresql://localhost:5432/${LOCAL_DB}`),
    getRowCounts(NEON_URL!),
  ])

  console.log('  Table                Local      Neon       Diff')
  console.log('  ' + '-'.repeat(55))
  let allMatch = true
  for (const table of COUNT_TABLES) {
    const l = local.get(table) ?? -1
    const n = neon.get(table) ?? -1
    const diff = l - n
    const marker = diff === 0 ? '✓' : '✗'
    console.log(`  ${marker} ${table.padEnd(20)} ${String(l).padStart(8)}  ${String(n).padStart(8)}  ${diff !== 0 ? (diff > 0 ? `+${diff}` : String(diff)) : ''}`)
    if (diff !== 0) allMatch = false
  }
  console.log()
  if (allMatch) console.log('  All counts match!')
  else console.log('  Counts differ — see the push sequence in the manual (sync-databases per collection, sync-bulk-to-neon, ...).')
}

// ---------------------------------------------------------------------------
// Mode: safe — run non-destructive enrichments directly against Neon
// ---------------------------------------------------------------------------

async function safeEnrich() {
  console.log('\n=== Safe Enrichment: Running directly against Neon ===')
  if (dryRun) console.log('(DRY RUN)')

  const scripts = [
    { name: 'Citation counts', cmd: 'npx tsx scripts/fetch-citation-counts.ts --step=all --stale-days=30' },
    { name: 'Embeddings (new items)', cmd: 'npx tsx scripts/generate-embeddings.ts --collection=all --level=summary' },
  ]

  for (const script of scripts) {
    console.log(`\n--- ${script.name} ---`)
    if (dryRun) {
      console.log(`  Would run: ${script.cmd} (with DATABASE_URL=<neon>)`)
      continue
    }
    try {
      execSync(script.cmd, {
        stdio: 'inherit',
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: NEON_URL },
      })
    } catch (err) {
      console.error(`  ${script.name} failed — continuing`)
    }
  }
}

// ---------------------------------------------------------------------------
// Mode: schema — apply SQL migrations to Neon
// ---------------------------------------------------------------------------

async function applySchema() {
  console.log('\n=== Apply SQL Migrations to Neon ===')
  if (dryRun) console.log('(DRY RUN)')

  const sqlDir = `${process.cwd()}/scripts/sql`
  if (!existsSync(sqlDir)) {
    console.log('  No SQL migrations directory found.')
    return
  }

  const files = readdirSync(sqlDir).filter((f) => f.endsWith('.sql')).sort()
  console.log(`  Found ${files.length} migration files:`)

  for (const file of files) {
    console.log(`\n  --- ${file} ---`)
    if (dryRun) {
      console.log(`  Would run: psql "$NEON_DIRECT_URL" < scripts/sql/${file}`)
      continue
    }
    try {
      run(`psql "${NEON_URL}" < ${sqlDir}/${file}`)
    } catch (err) {
      console.error(`  Warning: ${file} had errors (may be OK if already applied)`)
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('RMBL Knowledge Commons — Neon Sync')
  console.log('==============================')
  console.log(`Mode: ${mode}`)
  console.log(`Neon: ${maskConnectionStrings(NEON_URL!)}`)
  if (dryRun) console.log('(DRY RUN)')

  switch (mode) {
    case 'verify':
      await verify()
      break
    case 'safe':
      await safeEnrich()
      break
    case 'schema':
      if (!args.includes('--i-know-this-replays-data-migrations')) {
        console.error('Refusing: --mode=schema replays every scripts/sql file, including one-shot data migrations')
        console.error('(reshape-eras + split-1970s-1980s re-create eras with new ids and lose their primers).')
        console.error('Apply one new migration instead:  psql "$NEON_DIRECT_URL" -v ON_ERROR_STOP=1 < scripts/sql/<file>.sql')
        process.exit(1)
      }
      await applySchema()
      break
    default:
      console.error(`Unknown mode: ${mode}. Use: verify, safe, or schema`)
      process.exit(1)
  }
}

main().catch((err) => {
  console.error('Error:', err)
  process.exit(1)
})
