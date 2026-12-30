/**
 * Author registry A2 (specification/roadmap.md): link the names on papers' author lists to
 * registry authors, one evidence-backed rule set (scripts/lib/author-resolver.ts).
 *
 * Works on every author position (publications_authors row) that has no registry link at
 * that position (authors_rels."order"). Additive only: never deletes, merges, renumbers or
 * re-points a link, so curated links are untouched. Each link it makes gets an author_links
 * row (method, confidence, evidence). New authors are created only for names on RMBL-research
 * papers (Ian, 2026-12-18); other papers link to existing authors or wait.
 *
 * Two passes: strong evidence first (ORCID, stored full name), then corroboration — a
 * co-author link (the candidate has published with someone already linked on this paper,
 * including pass-1 links) or topic similarity of the paper to the candidate's works.
 *
 * Output (always): scripts/output/author-resolve/{links,review,new-authors}.csv + summary.
 * Default is a dry run; --apply writes. Local only for now: Neon follows once A1's keys are
 * on Neon (assign-author-keys.ts --target=neon) — links can then be copied by author_key.
 *
 * Needs z-2026-12-18-01 (author keys) and z-2026-12-30-02 (author_links).
 *
 * Usage:
 *   npx tsx scripts/resolve-authors.ts            # dry run + CSVs
 *   npx tsx scripts/resolve-authors.ts --apply
 */
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import pg from 'pg'
import { OUTPUT_DIR } from './lib/config'
import { familyKey, givenKey, nameKey } from './lib/author-identity'
import { type Candidate, type Decision, type ListedName, candidatesFor, decide, decideStrong, initialsOnly } from './lib/author-resolver'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
if (args.some((a) => a.startsWith('--target=') && a !== '--target=local')) {
  throw new Error('resolve-authors.ts runs on the local database only (see header)')
}
const OUT = join(OUTPUT_DIR, 'author-resolve')

interface Position extends ListedName {
  pubId: number
  order: number
  rmbl: boolean
  title: string
}

function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((v) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }).join(',')).join('\n') + '\n'
}

/** "Patricia M. Fox" → "Patricia M." (undefined when the display name does not end in the surname). */
function displayGiven(display: string, family: string): string | undefined {
  const d = (display || '').trim()
  const f = (family || '').trim()
  return f && d.toLowerCase().endsWith(f.toLowerCase()) ? d.slice(0, d.length - f.length).trim() : undefined
}

async function main() {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  try {
    // --- Registry ---
    const { rows: authorRows } = await db.query(
      `SELECT id, author_key, display_name, family_name, coalesce(given_name, '') AS given_name, orcid FROM authors`)
    const { rows: variantRows } = await db.query(`SELECT author_key, name_key FROM author_name_variants`)
    const variantsByKey = new Map<string, Set<string>>()
    for (const v of variantRows) {
      if (!variantsByKey.has(v.author_key)) variantsByKey.set(v.author_key, new Set())
      variantsByKey.get(v.author_key)!.add(v.name_key)
    }
    const byFamily = new Map<string, Candidate[]>()
    const byOrcid = new Map<string, Candidate[]>()
    const keyOf = new Map<number, string>()
    const displayOf = new Map<number, string>()
    for (const a of authorRows) {
      const c: Candidate = {
        id: a.id, family: a.family_name, given: a.given_name, orcid: a.orcid,
        displayGiven: displayGiven(a.display_name, a.family_name),
        variantKeys: variantsByKey.get(a.author_key) ?? new Set([nameKey(a.family_name, a.given_name)]),
      }
      const fk = familyKey(a.family_name)
      byFamily.set(fk, [...(byFamily.get(fk) ?? []), c])
      if (a.orcid) byOrcid.set(a.orcid.toUpperCase(), [...(byOrcid.get(a.orcid.toUpperCase()) ?? []), c])
      keyOf.set(a.id, a.author_key)
      displayOf.set(a.id, a.display_name)
    }
    const poolFor = (n: ListedName): Candidate[] => {
      const fam = byFamily.get(familyKey(n.family)) ?? []
      const orc = n.orcid ? byOrcid.get(n.orcid.replace(/^https?:\/\/orcid\.org\//i, '').toUpperCase()) ?? [] : []
      return [...new Set([...fam, ...orc])].map((c) => ({ ...c }))
    }

    // Existing links: author → works, paper → linked authors and positions.
    const { rows: linkRows } = await db.query(
      `SELECT parent_id AS author_id, publications_id AS pub_id, "order" FROM authors_rels WHERE path = 'publications'`)
    const worksOf = new Map<number, Set<number>>()
    const linkedOn = new Map<number, Set<number>>()
    const linkedPositions = new Map<number, Set<number>>()
    for (const l of linkRows) {
      if (!worksOf.has(l.author_id)) worksOf.set(l.author_id, new Set())
      worksOf.get(l.author_id)!.add(l.pub_id)
      if (!linkedOn.has(l.pub_id)) linkedOn.set(l.pub_id, new Set())
      linkedOn.get(l.pub_id)!.add(l.author_id)
      if (!linkedPositions.has(l.pub_id)) linkedPositions.set(l.pub_id, new Set())
      linkedPositions.get(l.pub_id)!.add(l.order)
    }

    // --- Positions to resolve ---
    const { rows: posRows } = await db.query(`
      SELECT pa._parent_id AS pub_id, pa._order AS ord, coalesce(pa.given, '') AS given, pa.family, nullif(pa.orcid, '') AS orcid,
             (p.rmbl_research = 'yes') AS rmbl, p.title
        FROM publications_authors pa JOIN publications p ON p.id = pa._parent_id
       WHERE coalesce(trim(pa.family), '') <> ''
       ORDER BY pa._parent_id, pa._order`)
    const positions: Position[] = []
    let alreadyLinkedByName = 0
    for (const r of posRows) {
      if (linkedPositions.get(r.pub_id)?.has(r.ord)) continue
      const p: Position = { pubId: r.pub_id, order: r.ord, given: r.given, family: r.family, orcid: r.orcid, rmbl: r.rmbl, title: r.title }
      // A registry author already linked on this paper (at another position) who could be
      // this name: the position is covered, just numbered differently.
      const onPaper = [...(linkedOn.get(r.pub_id) ?? [])]
      if (onPaper.length && candidatesFor(p, poolFor(p).filter((c) => onPaper.includes(c.id))).length) { alreadyLinkedByName++; continue }
      positions.push(p)
    }
    console.log(`${positions.length} unlinked author positions on ${new Set(positions.map((p) => p.pubId)).size} papers (${alreadyLinkedByName} more covered by a link at another position)`)

    // --- Pass 1: strong evidence ---
    const decisions = new Map<Position, Decision>()
    for (const p of positions) {
      const d = decideStrong(p, poolFor(p))
      if (d) decisions.set(p, d)
    }
    const pass1 = (pubId: number) => [...decisions].filter(([p, d]) => p.pubId === pubId && d.action === 'link').map(([, d]) => (d as { authorId: number }).authorId)

    // --- Pass 2: corroboration ---
    const { rows: embedded } = await db.query(`SELECT id FROM publications WHERE embedding IS NOT NULL`)
    const hasEmbedding = new Set(embedded.map((r) => r.id))
    let done = 0
    for (const p of positions) {
      if (decisions.has(p)) continue
      const pool = poolFor(p)
      const cands = candidatesFor(p, pool)
      const linked = new Set([...(linkedOn.get(p.pubId) ?? []), ...pass1(p.pubId)])
      for (const c of cands) {
        const works = worksOf.get(c.id) ?? new Set()
        c.coauthorOverlap = [...linked].some((other) => other !== c.id && [...(worksOf.get(other) ?? [])].some((w) => w !== p.pubId && works.has(w)))
      }
      const withWorks = cands.filter((c) => (worksOf.get(c.id)?.size ?? 0) > 0)
      if (hasEmbedding.has(p.pubId) && withWorks.length) {
        const { rows } = await db.query(
          `SELECT ar.parent_id AS id, max(1 - (w.embedding <=> p.embedding))::float AS sim
             FROM authors_rels ar JOIN publications w ON w.id = ar.publications_id, publications p
            WHERE p.id = $1 AND ar.path = 'publications' AND ar.parent_id = ANY($2) AND w.id <> p.id AND w.embedding IS NOT NULL
            GROUP BY 1`, [p.pubId, withWorks.map((c) => c.id)])
        for (const r of rows) {
          const c = cands.find((x) => x.id === r.id)
          if (c) c.topicSimilarity = r.sim
        }
      }
      decisions.set(p, decide(p, cands, p.rmbl))
      if (++done % 500 === 0) process.stdout.write(`\r  corroboration: ${done}`)
    }
    if (done >= 500) console.log('')

    // One author once per paper: a second claim (or one already linked there) goes to review.
    const claimed = new Map<number, Set<number>>()
    for (const [p, d] of decisions) {
      if (d.action !== 'link') continue
      const s = claimed.get(p.pubId) ?? new Set(linkedOn.get(p.pubId) ?? [])
      if (s.has(d.authorId)) decisions.set(p, { action: 'review', reason: `author #${d.authorId} already claimed on this paper`, candidateIds: [d.authorId] })
      else s.add(d.authorId)
      claimed.set(p.pubId, s)
    }

    // New authors: one per full name across the run (initials-only names are not grouped).
    const newGroups = new Map<string, Position[]>()
    for (const [p, d] of decisions) {
      if (d.action !== 'new') continue
      const k = initialsOnly(p.given) ? `${nameKey(p.family, p.given)}#${p.pubId}` : nameKey(p.family, p.given)
      newGroups.set(k, [...(newGroups.get(k) ?? []), p])
    }

    // --- Report ---
    const count = (a: string, m?: string) => [...decisions.values()].filter((d) => d.action === a && (!m || (d as { method?: string }).method === m)).length
    const summary = [
      `positions: ${positions.length}`,
      `link — orcid: ${count('link', 'orcid')}`,
      `link — stored full name: ${count('link', 'variant')}`,
      `link — corroborated: ${count('link', 'corroborated')}`,
      `review: ${count('review')}`,
      `new authors: ${newGroups.size} (from ${count('new')} positions on RMBL-research papers)`,
      `no link (not RMBL research, no candidate): ${count('none')}`,
      `RMBL-research papers with no registry link today: ${new Set(positions.filter((p) => p.rmbl && !linkedOn.has(p.pubId)).map((p) => p.pubId)).size}`,
    ]
    console.log('\n' + summary.join('\n'))
    mkdirSync(OUT, { recursive: true })
    const rowsFor = (action: string) => [...decisions].filter(([, d]) => d.action === action)
    writeFileSync(join(OUT, 'links.csv'), csv([
      ['publication_id', 'author_order', 'name_on_paper', 'author_id', 'registry_name', 'method', 'confidence', 'evidence', 'rmbl_research', 'title'],
      ...rowsFor('link').map(([p, d]) => {
        const l = d as Extract<Decision, { action: 'link' }>
        return [p.pubId, p.order, `${p.given} ${p.family}`.trim(), l.authorId, displayOf.get(l.authorId), l.method, l.confidence, l.evidence, p.rmbl ? 'yes' : '', p.title]
      }),
    ]))
    writeFileSync(join(OUT, 'review.csv'), csv([
      ['publication_id', 'author_order', 'name_on_paper', 'reason', 'candidates', 'rmbl_research', 'title'],
      ...rowsFor('review').map(([p, d]) => {
        const r = d as Extract<Decision, { action: 'review' }>
        return [p.pubId, p.order, `${p.given} ${p.family}`.trim(), r.reason, r.candidateIds.map((id) => `#${id} ${displayOf.get(id)}`).join('; '), p.rmbl ? 'yes' : '', p.title]
      }),
    ]))
    writeFileSync(join(OUT, 'new-authors.csv'), csv([
      ['name', 'orcid', 'papers', 'publication_ids'],
      ...[...newGroups.values()].map((ps) => [`${ps[0].given} ${ps[0].family}`.trim(), ps.find((p) => p.orcid)?.orcid, ps.length, ps.map((p) => p.pubId).join(' ')]),
    ]))
    writeFileSync(join(OUT, 'summary.txt'), summary.join('\n') + '\n')
    console.log(`\nCSVs in ${OUT}`)

    if (!apply) {
      console.log('\nDry run — nothing written. Re-run with --apply.')
      return
    }

    // --- Apply (one transaction) ---
    const client = await db.connect()
    try {
      await client.query('BEGIN')
      const links: { pubId: number; order: number; authorId: number; method: string; confidence: number; evidence: string; name: Position }[] = []
      for (const [p, d] of decisions) {
        if (d.action === 'link') links.push({ pubId: p.pubId, order: p.order, authorId: d.authorId, method: d.method, confidence: d.confidence, evidence: d.evidence, name: p })
      }
      for (const ps of newGroups.values()) {
        const first = ps[0]
        const given = first.given.trim()
        const { rows: [created] } = await client.query(
          `INSERT INTO authors (display_name, family_name, given_name, orcid, work_count)
           VALUES ($1, $2, nullif($3, ''), $4, 0) RETURNING id, author_key`,
          [`${given} ${first.family}`.trim(), first.family.trim(), given, ps.find((p) => p.orcid)?.orcid ?? null])
        keyOf.set(created.id, created.author_key)
        await client.query(
          `INSERT INTO author_name_variants (author_key, family, given, name_key, source, confirmed)
           VALUES ($1, $2, $3, $4, 'registry', true) ON CONFLICT (author_key, name_key) DO NOTHING`,
          [created.author_key, first.family.trim(), given, nameKey(first.family, given)])
        for (const p of ps) links.push({ pubId: p.pubId, order: p.order, authorId: created.id, method: 'new_author', confidence: 0.8, evidence: 'no candidate in the registry; RMBL-research paper', name: p })
      }
      for (const l of links) {
        await client.query(
          `INSERT INTO authors_rels (parent_id, path, publications_id, "order") VALUES ($1, 'publications', $2, $3)`,
          [l.authorId, l.pubId, l.order])
        await client.query(
          `INSERT INTO author_links (publication_id, author_order, author_key, method, confidence, evidence)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (publication_id, author_order) DO NOTHING`,
          [l.pubId, l.order, keyOf.get(l.authorId), l.method, l.confidence, l.evidence])
        // The name as written becomes a (not yet confirmed) variant of the author.
        if (givenKey(l.name.given)) {
          await client.query(
            `INSERT INTO author_name_variants (author_key, family, given, name_key, source, confirmed)
             VALUES ($1, $2, $3, $4, 'publication', false) ON CONFLICT (author_key, name_key) DO NOTHING`,
            [keyOf.get(l.authorId), l.name.family.trim(), l.name.given.trim(), nameKey(l.name.family, l.name.given)])
        }
      }
      const touched = [...new Set(links.map((l) => l.authorId))]
      await client.query(`
        UPDATE authors a SET work_count = (
          SELECT count(*) FROM authors_rels ar WHERE ar.parent_id = a.id
             AND (ar.publications_id IS NOT NULL OR ar.datasets_id IS NOT NULL OR ar.documents_id IS NOT NULL)
        ), updated_at = now() WHERE a.id = ANY($1)`, [touched])
      await client.query('COMMIT')
      console.log(`\nApplied: ${links.length} links (${newGroups.size} new authors), ${touched.length} authors' work counts updated.`)
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
