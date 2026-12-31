/**
 * Author registry A1 (specification/roadmap.md): give every author a stable `author_key`
 * and seed `author_name_variants`.
 *
 * Local is the authority. A local run gives each author without a key a new one. A
 * `--target=neon` run pairs every Neon author with the local row for the same person
 * (lib/author-identity.ts pairAuthors: same id + compatible name, then ORCID, then same
 * full name with a linked work in common) and copies that row's key. Rows it cannot pair
 * are left without a key and written to a review CSV — nothing is guessed. Decisions made
 * from that CSV go in `--decisions=<csv>` (columns `neon_id,local_id,action`; action is
 * pair | new — a different person, gets a key of its own | hold — no key yet; other
 * columns are ignored, so the file can carry notes).
 *
 * Name variants: the registry name of each author, plus the form of that name on each
 * linked publication (the publications_authors row with the same surname and first
 * initial, when there is exactly one). On Neon the variants are copied from local by key.
 *
 * Never deletes, merges or renumbers authors; never changes a key once set. Idempotent.
 * Needs scripts/sql/z-2026-12-18-01-author-keys.sql on the target first.
 *
 * Usage:
 *   npx tsx scripts/assign-author-keys.ts [--dry-run] [--target=neon --yes] [--decisions=<csv>]
 */
import fs from 'fs'
import path from 'path'
import type pg from 'pg'
import { parseCli } from './lib/cli'
import { OUTPUT_DIR } from './lib/config'
import { openDb } from './lib/db'
import { readCsvFile } from './lib/csv'
import { type AuthorRow, compareGiven, familyKey, givenKey, nameKey, pairAuthors } from './lib/author-identity'

const args = parseCli({
  usage: 'npx tsx scripts/assign-author-keys.ts [--dry-run] [--target=local|neon [--yes]] [--decisions=<csv>]',
  description: 'Give every author a stable author_key and seed author_name_variants (local); copy keys to Neon by pairing.',
  options: { decisions: { type: 'string', description: 'reviewed pairing decisions CSV (neon_id,local_id,action)' } },
  db: true,
})
const dryRun = args['dry-run']
const target = args.target
const decisionsPath = args.decisions
const OUT = path.join(OUTPUT_DIR, 'author-keys')

type Row = AuthorRow & { author_key: string | null }

async function loadAuthors(db: pg.Pool): Promise<Row[]> {
  // A dry run may look at a database the migration has not reached yet.
  const { rows: col } = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'authors' AND column_name = 'author_key'`)
  if (!col.length && !dryRun) throw new Error('authors.author_key is missing — apply scripts/sql/z-2026-12-18-01-author-keys.sql to this database first.')
  const { rows } = await db.query(
    `SELECT a.id, a.display_name, a.family_name, a.given_name, a.orcid, ${col.length ? 'a.author_key' : 'NULL::uuid AS author_key'},
            coalesce(array_agg(r.publications_id) FILTER (WHERE r.publications_id IS NOT NULL), '{}') AS works
       FROM authors a LEFT JOIN authors_rels r ON r.parent_id = a.id
      GROUP BY a.id ORDER BY a.id`,
  )
  return rows.map((r: any) => ({ ...r, works: new Set<number>(r.works) }))
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

async function seedVariantsLocal(db: pg.Pool) {
  const authors = await loadAuthors(db)
  const { rows: links } = await db.query(`SELECT parent_id, publications_id FROM authors_rels WHERE publications_id IS NOT NULL`)
  const { rows: listed } = await db.query(`SELECT _parent_id AS pub, family, given FROM publications_authors`)
  const byPub = new Map<number, { family: string; given: string }[]>()
  for (const r of listed) byPub.set(r.pub, [...(byPub.get(r.pub) || []), r])
  const byId = new Map(authors.map((a) => [a.id, a]))

  // key → name_key → variant
  const variants = new Map<string, Map<string, { family: string; given: string; source: string; confirmed: boolean }>>()
  const add = (key: string, family: string, given: string, source: string, confirmed: boolean) => {
    const nk = nameKey(family, given)
    if (!familyKey(family)) return
    if (!variants.has(key)) variants.set(key, new Map())
    if (!variants.get(key)!.has(nk)) variants.get(key)!.set(nk, { family, given, source, confirmed })
  }
  for (const a of authors) if (a.author_key) add(a.author_key, a.family_name, a.given_name || '', 'registry', true)
  // A linked paper teaches a new name form only when that form is compatible with the
  // registry name ("J. T. Anderson" for "Jill Theresa Anderson"). A paper whose only
  // same-surname author is incompatible ("John L. Anderson") means the LINK is suspect:
  // it goes to an audit list and teaches nothing.
  let unmatchedLinks = 0
  const suspect: string[] = []
  for (const l of links) {
    const a = byId.get(l.parent_id)
    if (!a?.author_key) continue
    const initial = givenKey(a.given_name || '').slice(0, 1)
    const same = (byPub.get(l.publications_id) || []).filter(
      (p) => familyKey(p.family) === familyKey(a.family_name) && (!initial || givenKey(p.given).slice(0, 1) === initial),
    )
    if (same.length !== 1) { unmatchedLinks++; continue }
    const g = same[0].given || ''
    if (compareGiven(a.given_name || '', g) !== 'conflict') add(a.author_key, same[0].family, g, 'publication', false)
    else suspect.push([a.id, a.display_name, l.publications_id, `${g} ${same[0].family}`].map(csvCell).join(','))
  }
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, 'suspect-links.csv'), ['author_id,author_name,publication_id,name_on_paper'].concat(suspect).join('\n') + '\n')
  console.log(`  links where the name on the paper conflicts with the registry name: ${suspect.length} → ${path.join(OUT, 'suspect-links.csv')}`)

  const rows = [...variants].flatMap(([key, m]) => [...m].map(([nk, v]) => ({ key, nk, ...v })))
  const { rows: have } = await db.query(`SELECT count(*)::int AS n FROM author_name_variants`)
  console.log(`  name variants: ${rows.length} derived (${rows.filter((r) => r.source === 'publication').length} from publication author lists); ${have[0].n} already stored`)
  console.log(`  author↔publication links with no single matching name on the paper: ${unmatchedLinks}`)
  if (dryRun) return
  let inserted = 0
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000)
    const res = await db.query(
      `INSERT INTO author_name_variants (author_key, family, given, name_key, source, confirmed)
       SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[])
       ON CONFLICT (author_key, name_key) DO NOTHING`,
      [chunk.map((r) => r.key), chunk.map((r) => r.family), chunk.map((r) => r.given), chunk.map((r) => r.nk), chunk.map((r) => r.source), chunk.map((r) => r.confirmed)],
    )
    inserted += res.rowCount ?? 0
  }
  console.log(`  inserted ${inserted} variants`)
}

async function runLocal(local: pg.Pool) {
  const { rows } = await local.query(`SELECT count(*)::int AS n, count(author_key)::int AS keyed FROM authors`)
  console.log(`  authors: ${rows[0].n}; with a key: ${rows[0].keyed}; to assign: ${rows[0].n - rows[0].keyed}`)
  if (!dryRun) {
    const res = await local.query(`UPDATE authors SET author_key = gen_random_uuid() WHERE author_key IS NULL`)
    console.log(`  assigned ${res.rowCount} keys`)
  }
  await seedVariantsLocal(local)
}

async function runNeon(local: pg.Pool, neon: pg.Pool) {
  const source = await loadAuthors(local)
  const remote = await loadAuthors(neon)
  if (source.some((s) => !s.author_key)) throw new Error('Local authors without a key — run this script locally first.')
  const localById = new Map(source.map((s) => [s.id, s]))

  const { pairs, basis, review, sourceOnly } = pairAuthors(source, remote)

  // Reviewed decisions override the automatic result.
  const newPerson = new Set<number>()
  const held = new Set<number>()
  if (decisionsPath) {
    for (const d of readCsvFile(decisionsPath)) {
      const neonId = Number(d.neon_id)
      if (!neonId) continue
      // action: pair (needs local_id) | new (a different person: own key) | hold (no key yet,
      // also undoing an automatic pairing). Without an action column: local_id → pair, else new.
      const action = (d.action || (d.local_id ? 'pair' : 'new')).trim().toLowerCase()
      if (action === 'pair') {
        if (!localById.has(Number(d.local_id))) throw new Error(`decisions: local author ${d.local_id || '(blank)'} does not exist (neon_id ${neonId})`)
        for (const [n, l] of pairs) if (l === Number(d.local_id) && n !== neonId) pairs.delete(n) // the decision takes the local row
        pairs.set(neonId, Number(d.local_id))
      } else if (action === 'new') {
        pairs.delete(neonId)
        newPerson.add(neonId)
      } else if (action === 'hold') {
        pairs.delete(neonId)
        held.add(neonId)
      } else throw new Error(`decisions: unknown action "${d.action}" (neon_id ${neonId})`)
    }
  }
  const stillOpen = review.filter((r) => !pairs.has(r.remote.id) && !newPerson.has(r.remote.id) && !held.has(r.remote.id))
  const usedSource = new Set(pairs.values())
  if (usedSource.size !== pairs.size) throw new Error('Two Neon authors are paired with the same local author — fix the decisions file.')

  const tally: Record<string, number> = {}
  for (const how of basis.values()) tally[how] = (tally[how] || 0) + 1
  console.log(`  local ${source.length}, Neon ${remote.length}`)
  console.log(`  paired automatically: ${JSON.stringify(tally)}`)
  console.log(`  from decisions file: ${decisionsPath ? `${newPerson.size} marked as a different person, ${held.size} held without a key` : '(none given)'}`)
  console.log(`  left for review: ${stillOpen.length} Neon rows; local rows with no Neon counterpart: ${source.filter((s) => !usedSource.has(s.id)).length} (auto: ${sourceOnly.length})`)

  fs.mkdirSync(OUT, { recursive: true })
  const reviewFile = path.join(OUT, 'neon-unpaired.csv')
  fs.writeFileSync(
    reviewFile,
    ['neon_id,neon_name,neon_orcid,neon_works,reason,candidate_local_ids,candidate_names,candidate_shared_works']
      .concat(
        stillOpen.map((r) =>
          [
            r.remote.id, r.remote.display_name, r.remote.orcid, r.remote.works.size, r.reason,
            r.candidates.map((c) => c.id).join('; '), r.candidates.map((c) => c.display_name).join('; '),
            r.candidates.map((c) => [...c.works].filter((w) => r.remote.works.has(w)).length).join('; '),
          ].map(csvCell).join(','),
        ),
      )
      .join('\n') + '\n',
  )
  const localOnlyFile = path.join(OUT, 'local-unpaired.csv')
  fs.writeFileSync(
    localOnlyFile,
    ['local_id,local_name,local_orcid,local_works']
      .concat(source.filter((s) => !usedSource.has(s.id)).map((s) => [s.id, s.display_name, s.orcid, s.works.size].map(csvCell).join(',')))
      .join('\n') + '\n',
  )
  console.log(`  review → ${reviewFile}\n           ${localOnlyFile}`)

  // A key already on Neon is never changed.
  const remoteById = new Map(remote.map((r) => [r.id, r]))
  const writes: { id: number; key: string }[] = []
  let clash = 0
  for (const [neonId, localId] of pairs) {
    const key = localById.get(localId)!.author_key!
    const have = remoteById.get(neonId)!.author_key
    if (have && have !== key) clash++
    else if (!have) writes.push({ id: neonId, key })
  }
  console.log(`  keys to write on Neon: ${writes.length}; Neon rows already holding a different key (left alone): ${clash}; new keys for "different person" rows: ${[...newPerson].filter((id) => !remoteById.get(id)?.author_key).length}`)
  if (dryRun) return

  for (let i = 0; i < writes.length; i += 1000) {
    const chunk = writes.slice(i, i + 1000)
    await neon.query(
      `UPDATE authors a SET author_key = v.key FROM unnest($1::int[], $2::uuid[]) AS v(id, key) WHERE a.id = v.id AND a.author_key IS NULL`,
      [chunk.map((w) => w.id), chunk.map((w) => w.key)],
    )
  }
  if (newPerson.size) await neon.query(`UPDATE authors SET author_key = gen_random_uuid() WHERE id = ANY($1) AND author_key IS NULL`, [[...newPerson]])

  const { rows: variants } = await local.query(`SELECT author_key, family, given, name_key, source, confirmed FROM author_name_variants`)
  const { rows: keyed } = await neon.query(`SELECT author_key FROM authors WHERE author_key IS NOT NULL`)
  const onNeon = new Set(keyed.map((r: any) => r.author_key))
  const copy = variants.filter((v: any) => onNeon.has(v.author_key))
  let inserted = 0
  for (let i = 0; i < copy.length; i += 1000) {
    const chunk = copy.slice(i, i + 1000)
    const res = await neon.query(
      `INSERT INTO author_name_variants (author_key, family, given, name_key, source, confirmed)
       SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[])
       ON CONFLICT (author_key, name_key) DO NOTHING`,
      [chunk.map((r: any) => r.author_key), chunk.map((r: any) => r.family), chunk.map((r: any) => r.given), chunk.map((r: any) => r.name_key), chunk.map((r: any) => r.source), chunk.map((r: any) => r.confirmed)],
    )
    inserted += res.rowCount ?? 0
  }
  console.log(`  wrote ${writes.length} keys; copied ${inserted} name variants`)
}

async function main() {
  console.log(`Author keys (${target}${dryRun ? ', dry run' : ''})`)
  // Local is the source of keys; it is only written by a local run.
  const local = await openDb({ target: 'local', write: target === 'local' && !dryRun })
  try {
    if (target === 'local') await runLocal(local.pool)
    else {
      const neon = await openDb({ target: 'neon', write: !dryRun, yes: args.yes })
      try {
        await runNeon(local.pool, neon.pool)
      } finally {
        await neon.close()
      }
    }
  } finally {
    await local.close()
  }
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
