/**
 * Pull admin edits on authors and projects from Neon down to local, matched by
 * a natural key — never by id. Author and project ids differ between the two
 * databases (same id can be a different person: Neon 25648 "Michael A.
 * Zimmerman" vs local 25648 "Marian A. Zimmerman"), so `sync-databases
 * --match-by-id` is wrong for them and its name matcher can pick the wrong
 * compatible row.
 *
 * Keys:
 *  - authors: authors.author_key (uuid, registry A1). Neon needs A1's Neon half
 *    (z-2026-12-18-01 + assign-author-keys --target=neon); until then the
 *    authors part, and project PI links, report "blocked" and do nothing.
 *    A Neon author held without a key is never touched.
 *  - projects: plan_id, else the trimmed lowercased name (13 programs/campaigns).
 *    A key held by two rows on either side is ambiguous and skipped.
 *
 * What moves (only fields in the Neon row's curated_fields — a human decision):
 *  - authors: displayName, familyName, givenName, orcid, affiliation
 *  - projects: the scalar fields; piAuthor (remapped through author_key);
 *    parentProject / renewsProject (remapped through the project key); the
 *    publications / datasets / documents item lists (item ids are aligned;
 *    each item's title is checked on both sides, a mismatch skips the list).
 *    researchTopics is not curation-tracked and is not pulled.
 *  - Local's curated_fields gains each field taken, so local pipelines keep it.
 * If local also curated the same field with a different value, both sides made
 * a decision: it is reported as a conflict and left alone.
 * Rows that exist only on Neon are listed, not inserted.
 *
 * Output: scripts/output/pull-keyed-edits/{changes,neon-only}.csv
 *
 * Usage:
 *   npx tsx scripts/pull-keyed-edits.ts                     # dry run, both collections
 *   npx tsx scripts/pull-keyed-edits.ts --collection=projects
 *   npx tsx scripts/pull-keyed-edits.ts --apply             # write local, one transaction
 */

import fs from 'node:fs'
import path from 'node:path'
import type pg from 'pg'
import { parseCli } from './lib/cli.js'
import { openDb } from './lib/db.js'
import { curatedList, decideField, indexByKey, mergeCurated, projectKey, sameList, sameValue } from './lib/keyed-pull.js'

const args = parseCli({
  usage: 'npx tsx scripts/pull-keyed-edits.ts [--collection=authors|projects] [--apply]',
  description: 'Bring admin edits on authors and projects from Neon down to local, matched by natural key. Dry run unless --apply.',
  options: {
    collection: { type: 'string', description: 'authors or projects (default both)' },
    apply: { type: 'boolean', default: false, description: 'write the changes to local (one transaction)' },
  },
})
const apply = args.apply
const only = args.collection
if (only && !['authors', 'projects'].includes(only)) {
  console.error(`--collection must be authors or projects (got "${only}")`)
  process.exit(2)
}
const OUT = path.join('scripts', 'output', 'pull-keyed-edits')

const AUTHOR_FIELDS: Record<string, string> = {
  displayName: 'display_name', familyName: 'family_name', givenName: 'given_name', orcid: 'orcid', affiliation: 'affiliation',
}
const PROJECT_SCALARS: Record<string, string> = {
  name: 'name', description: 'description', projectType: 'project_type', status: 'status', pi: 'pi',
  fieldOfScience: 'field_of_science', researchAreas: 'research_areas', startYear: 'start_year', endYear: 'end_year',
  discoveryKeywords: 'discovery_keywords', autoDiscoveryEnabled: 'auto_discovery_enabled',
}
const PROJECT_REFS: Record<string, { col: string; via: 'author' | 'project' }> = {
  piAuthor: { col: 'pi_author_id', via: 'author' },
  parentProject: { col: 'parent_project_id', via: 'project' },
  renewsProject: { col: 'renews_project_id', via: 'project' },
}
const PROJECT_LISTS: Record<string, string> = { publications: 'publications_id', datasets: 'datasets_id', documents: 'documents_id' }

interface Change {
  collection: string; key: string; local_id: number | ''; neon_id: number; field: string
  local: unknown; neon: unknown; action: string; note?: string
}
interface RowWrite { table: string; id: number; sets: Record<string, unknown>; curated: string[] }
interface ListWrite { parent: number; path: string; col: string; items: { id: number; order: number | null }[] }

const changes: Change[] = []
const neonOnly: { collection: string; neon_id: number; key: string; name: string; curated: string }[] = []
const rowWrites: RowWrite[] = []
const listWrites: ListWrite[] = []

const show = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

async function hasAuthorKey(db: pg.Pool): Promise<boolean> {
  const { rows } = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'authors' AND column_name = 'author_key'`)
  return rows.length > 0
}

// ---------------------------------------------------------------------------
// Authors
// ---------------------------------------------------------------------------

async function pullAuthors(local: pg.Pool, neon: pg.Pool, neonKeys: boolean) {
  const cols = Object.values(AUTHOR_FIELDS).join(', ')
  const { rows: neonRows } = await neon.query(
    `SELECT id, ${cols}, curated_fields${neonKeys ? ', author_key' : ''} FROM authors
     WHERE CASE WHEN jsonb_typeof(curated_fields) = 'array' THEN jsonb_array_length(curated_fields) > 0 ELSE false END`,
  )
  console.log(`\nAuthors: ${neonRows.length} Neon rows carry admin edits`)
  if (!neonKeys) {
    console.log('  BLOCKED: Neon has no authors.author_key yet (run A1\'s Neon half first). Nothing pulled.')
    return
  }
  const { rows: localRows } = await local.query(`SELECT id, ${cols}, curated_fields, author_key FROM authors`)
  const localByKey = new Map(localRows.map((r) => [r.author_key as string, r]))

  let noKey = 0
  for (const n of neonRows) {
    const neonCur = curatedList(n.curated_fields)
    if (!n.author_key) { noKey++; continue }
    const l = localByKey.get(n.author_key)
    if (!l) {
      neonOnly.push({ collection: 'authors', neon_id: n.id, key: n.author_key, name: n.display_name, curated: neonCur.join(' ') })
      continue
    }
    const localCur = curatedList(l.curated_fields)
    const sets: Record<string, unknown> = {}
    const taken: string[] = []
    for (const f of neonCur) {
      const col = AUTHOR_FIELDS[f]
      if (!col) continue
      const action = decideField(n[col], l[col], localCur.includes(f))
      if (action !== 'conflict') taken.push(f)
      if (action === 'apply') sets[col] = n[col]
      if (action !== 'same') {
        changes.push({ collection: 'authors', key: n.author_key, local_id: l.id, neon_id: n.id, field: f, local: l[col], neon: n[col], action, note: `${l.display_name} → ${n.display_name}` })
      }
    }
    const curated = mergeCurated(localCur, taken)
    if (Object.keys(sets).length || curated.length !== localCur.length) rowWrites.push({ table: 'authors', id: l.id, sets, curated })
  }
  if (noKey) console.log(`  ${noKey} held on Neon without a key — left alone`)
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

async function itemTitles(db: pg.Pool, table: string, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map()
  const { rows } = await db.query(`SELECT id, title FROM ${table} WHERE id = ANY($1)`, [ids])
  return new Map(rows.map((r) => [r.id, r.title]))
}

async function pullProjects(local: pg.Pool, neon: pg.Pool, neonKeys: boolean) {
  const cols = ['id', 'plan_id', 'curated_fields', ...Object.values(PROJECT_SCALARS), ...Object.values(PROJECT_REFS).map((r) => r.col)]
  const sel = [...new Set(cols)].join(', ')
  const { rows: neonAll } = await neon.query(`SELECT ${sel} FROM projects`)
  const { rows: localAll } = await local.query(`SELECT ${sel} FROM projects`)
  const neonIdx = indexByKey(neonAll, (r) => projectKey(r))
  const localIdx = indexByKey(localAll, (r) => projectKey(r))
  const neonById = new Map(neonAll.map((r) => [r.id, r]))
  const edited = neonAll.filter((r) => curatedList(r.curated_fields).length > 0)
  console.log(`\nProjects: ${edited.length} of ${neonAll.length} Neon rows carry admin edits`)
  for (const k of new Set([...neonIdx.ambiguous, ...localIdx.ambiguous])) console.log(`  ambiguous key, skipped: ${k}`)

  // Remap helpers: a Neon id → the local id of the same author / project.
  let authorMap: Map<number, number> | null = null
  if (neonKeys) {
    const { rows: na } = await neon.query(`SELECT id, author_key FROM authors WHERE author_key IS NOT NULL`)
    const { rows: la } = await local.query(`SELECT id, author_key FROM authors`)
    const lk = new Map(la.map((r) => [r.author_key, r.id]))
    authorMap = new Map(na.filter((r) => lk.has(r.author_key)).map((r) => [r.id, lk.get(r.author_key)!]))
  }
  const mapProject = (neonId: number | null): number | null | undefined => {
    if (neonId === null) return null
    const n = neonById.get(neonId)
    const k = n && projectKey(n)
    return k ? localIdx.byKey.get(k)?.id : undefined
  }

  for (const n of edited) {
    const key = projectKey(n)
    if (!key || neonIdx.ambiguous.has(key) || localIdx.ambiguous.has(key)) continue
    const l = localIdx.byKey.get(key)
    const neonCur = curatedList(n.curated_fields)
    if (!l) {
      neonOnly.push({ collection: 'projects', neon_id: n.id, key, name: n.name, curated: neonCur.join(' ') })
      continue
    }
    const localCur = curatedList(l.curated_fields)
    const sets: Record<string, unknown> = {}
    const taken: string[] = []
    const record = (field: string, localV: unknown, neonV: unknown, action: string, note?: string) =>
      changes.push({ collection: 'projects', key, local_id: l.id, neon_id: n.id, field, local: localV, neon: neonV, action, note })

    for (const f of neonCur) {
      if (PROJECT_SCALARS[f]) {
        const col = PROJECT_SCALARS[f]
        const action = decideField(n[col], l[col], localCur.includes(f))
        if (action !== 'conflict') taken.push(f)
        if (action === 'apply') sets[col] = n[col]
        if (action !== 'same') record(f, l[col], n[col], action)
      } else if (PROJECT_REFS[f]) {
        const { col, via } = PROJECT_REFS[f]
        let mapped: number | null | undefined
        if (via === 'author') {
          if (!authorMap) { record(f, l[col], n[col], 'blocked', 'needs author keys on Neon'); continue }
          mapped = n[col] === null ? null : authorMap.get(n[col])
        } else mapped = mapProject(n[col])
        if (mapped === undefined) { record(f, l[col], n[col], 'skipped', 'no local counterpart for the linked row'); continue }
        const action = decideField(mapped, l[col], localCur.includes(f))
        if (action !== 'conflict') taken.push(f)
        if (action === 'apply') sets[col] = mapped
        if (action !== 'same') record(f, l[col], mapped, action, `Neon id ${show(n[col])}`)
      } else if (PROJECT_LISTS[f]) {
        const col = PROJECT_LISTS[f]
        const q = `SELECT ${col} AS item, "order" FROM projects_rels WHERE parent_id = $1 AND path = $2 AND ${col} IS NOT NULL ORDER BY "order" NULLS LAST, id`
        const { rows: nl } = await neon.query(q, [n.id, f])
        const { rows: ll } = await local.query(q, [l.id, f])
        const nIds = nl.map((r) => r.item as number)
        const lIds = ll.map((r) => r.item as number)
        if (sameList(nIds, lIds)) { taken.push(f); continue }
        if (localCur.includes(f)) { record(f, lIds.length, nIds.length, 'conflict', 'both sides curated this list'); continue }
        const [nt, lt] = await Promise.all([itemTitles(neon, f, nIds), itemTitles(local, f, nIds)])
        const bad = nIds.filter((id) => !lt.has(id) || !sameValue(nt.get(id), lt.get(id)))
        if (bad.length) { record(f, lIds.length, nIds.length, 'skipped', `items missing or retitled locally: ${bad.slice(0, 5).join(' ')}${bad.length > 5 ? ' …' : ''}`); continue }
        taken.push(f)
        listWrites.push({ parent: l.id, path: f, col, items: nl.map((r) => ({ id: r.item, order: r.order })) })
        const added = nIds.filter((id) => !lIds.includes(id)).length
        const removed = lIds.filter((id) => !nIds.includes(id)).length
        record(f, lIds.length, nIds.length, 'apply', `+${added} −${removed}${added + removed === 0 ? ' (reordered)' : ''}`)
      }
    }
    const curated = mergeCurated(localCur, taken)
    if (Object.keys(sets).length || curated.length !== localCur.length) rowWrites.push({ table: 'projects', id: l.id, sets, curated })
  }
}

// ---------------------------------------------------------------------------

function writeCsv(file: string, header: string[], rows: Record<string, unknown>[]) {
  const esc = (v: unknown) => { const s = show(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  fs.writeFileSync(file, [header.join(','), ...rows.map((r) => header.map((h) => esc(r[h])).join(','))].join('\n') + '\n')
}

async function main() {
  const localDb = await openDb({ target: 'local', write: apply, max: 3 })
  const neonDb = await openDb({ target: 'neon', write: false, max: 3 })
  const local = localDb.pool
  const neon = neonDb.pool
  try {
    const neonKeys = await hasAuthorKey(neon)
    console.log(`Neon → local, matched by key (${apply ? 'APPLY' : 'dry run'})`)
    if (!only || only === 'authors') await pullAuthors(local, neon, neonKeys)
    if (!only || only === 'projects') await pullProjects(local, neon, neonKeys)

    fs.mkdirSync(OUT, { recursive: true })
    writeCsv(path.join(OUT, 'changes.csv'), ['collection', 'key', 'local_id', 'neon_id', 'field', 'local', 'neon', 'action', 'note'], changes as any)
    writeCsv(path.join(OUT, 'neon-only.csv'), ['collection', 'neon_id', 'key', 'name', 'curated'], neonOnly as any)

    const count = (a: string) => changes.filter((c) => c.action === a).length
    console.log(`\n== ${count('apply')} field(s) to take from Neon, ${count('conflict')} conflict(s), ${count('skipped') + count('blocked')} skipped/blocked`)
    console.log(`   ${rowWrites.length} local row(s) to update, ${listWrites.length} item list(s) to replace, ${neonOnly.length} Neon-only row(s) listed`)
    console.log(`   review: ${path.join(OUT, 'changes.csv')}`)

    if (!apply) { console.log('\n[dry run] nothing written. Re-run with --apply.'); return }
    await localDb.transaction(async (client) => {
      for (const w of rowWrites) {
        const cols = Object.keys(w.sets)
        const assigns = [...cols.map((c, i) => `${c} = $${i + 2}`), `curated_fields = $${cols.length + 2}::jsonb`]
        await client.query(`UPDATE ${w.table} SET ${assigns.join(', ')} WHERE id = $1`, [w.id, ...cols.map((c) => w.sets[c]), JSON.stringify(w.curated)])
      }
      for (const w of listWrites) {
        await client.query(`DELETE FROM projects_rels WHERE parent_id = $1 AND path = $2`, [w.parent, w.path])
        for (const it of w.items) {
          await client.query(`INSERT INTO projects_rels ("order", parent_id, path, ${w.col}) VALUES ($1, $2, $3, $4)`, [it.order, w.parent, w.path, it.id])
        }
      }
    })
    console.log('\nCommitted to local.')
  } finally {
    await localDb.close()
    await neonDb.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
