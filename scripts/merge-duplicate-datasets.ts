/**
 * Merge duplicate dataset rows (same DOI) — roadmap D1.
 *
 * Discovery runs in Apr–Sep 2026 created 207 extra copies of 118 dataset DOIs
 * (up to 17 copies of one ESS-DIVE package). The copies split entity mentions,
 * companion-paper links, re-use events and author links between them, show up
 * repeatedly in related works, and inflate counts.
 *
 * Two steps, so local and Neon merge the SAME pairs (dataset ids align on both
 * sides; titles of a few rows do not, so pairs are checked by id + DOI):
 *
 *   1. --write-plan   reads the LOCAL database, groups datasets by lowercased
 *                     DOI, picks one keeper per group and writes
 *                     scripts/output/dataset-dedup/plan.csv (doi, keep_id,
 *                     drop_id, titles, why). Groups whose rows are distinct SDP
 *                     products (different sdp_catalog_id sharing a source DOI,
 *                     e.g. ASO snow depth 2018 vs 2019) are not duplicates and
 *                     are listed in skipped.csv instead.
 *   2. --plan=<csv>   merges every pair in the CSV, in ONE transaction per
 *                     database (all or nothing). --dry-run rolls back.
 *
 * Keeper: the copy with admin curation, then an SDP catalog id, then the most
 * creator links, then the most attached rows (mentions, companion papers,
 * re-use events, project and frontier links), then the lowest id.
 *
 * Per pair (keep ← drop), like merge-duplicate-publications.ts:
 *   - columns NULL on keep take drop's value; external_citation_count takes
 *     the larger. keep's curated_fields stand; drop's are not carried over
 *   - every table referencing the dataset is repointed, skipping rows that
 *     would duplicate one the keeper already has (those are deleted)
 *   - creators and data formats move only if the keeper has none; topic tags
 *     and companion-paper links are unioned
 *   - neighborhood membership is dropped (graph node ids are rebuilt)
 *   - a duplicate_tombstones row is written as tombstoneHook does; the
 *     dropped URL 404s
 * After all pairs: re-use rollups (reuse_internal_count, reuse_external_count,
 * reuse_independent) are recomputed for the keepers, as assess-dataset-reuse.ts
 * computes them.
 *
 * Usage:
 *   npx tsx scripts/merge-duplicate-datasets.ts --write-plan
 *   npx tsx scripts/merge-duplicate-datasets.ts --plan=scripts/output/dataset-dedup/plan.csv --dry-run [--target=neon]
 *
 * Writes directly to PostgreSQL — no dev server needed.
 */

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import pg from 'pg'
import './lib/config.js' // .env auto-load
import { readCsvFile } from './lib/csv.js'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const writePlan = args.includes('--write-plan')
const target = args.find((a) => a.startsWith('--target='))?.split('=')[1] ?? 'local'
const planArg = args.find((a) => a.startsWith('--plan='))?.split('=')[1]
if (target !== 'local' && target !== 'neon') throw new Error(`Unknown --target=${target}`)
if (writePlan === !!planArg) throw new Error('Give exactly one of --write-plan or --plan=<csv>')
if (writePlan && target !== 'local') throw new Error('--write-plan reads the local database only')

const OUT_DIR = join(process.cwd(), 'scripts/output/dataset-dedup')

// Scalar columns filled from drop only where keep is NULL.
const FILL_COLUMNS = [
  'description', 'date_published', 'publication_year', 'spatial_extent', 'temporal_extent_start',
  'temporal_extent_end', 'download_url', 'external_catalog_url', 'spatial_description', 'license',
  'file_size', 'data_publisher', 'methods', 'full_text', 'embedding', 'sdp_catalog_id', 'gsd',
  'keywords', 'variables', 'gcmd_variables', 'variable_units', 'data_ongoing', 'temporal_resolution',
  'cited_references', 'rmbl_origin', 'rmbl_origin_score', 'citation_count_updated_at', 'reuse_checked_at',
]

// Payload child arrays: moved wholesale only when the keeper has none.
const CHILD_TABLES = [
  { table: 'datasets_creators', fk: '_parent_id' },
  { table: 'datasets_data_format', fk: 'parent_id' },
]

/**
 * Repoint `col` from drop to keep where the keeper has no equivalent row
 * (same values in `same`), then delete drop's leftovers. `where` scopes
 * polymorphic tables (collection / entity_type).
 */
function repoint(table: string, col: string, same: string[], where = 'TRUE') {
  const eq = same.map((c) => `t2.${c} IS NOT DISTINCT FROM t.${c}`).join(' AND ') || 'TRUE'
  return [
    `UPDATE ${table} t SET ${col} = $1 WHERE t.${col} = $2 AND ${where.replaceAll('@', 't.')}
       AND NOT EXISTS (SELECT 1 FROM ${table} t2 WHERE t2.${col} = $1 AND ${where.replaceAll('@', 't2.')} AND ${eq})`,
    `DELETE FROM ${table} t WHERE t.${col} = $2 AND ${where.replaceAll('@', 't.')}`,
  ]
}

const REFERENCES: { label: string; sql: string[] }[] = [
  { label: 'topic tags + companion papers', sql: repoint('datasets_rels', 'parent_id', ['path', 'topics_id', 'publications_id']) },
  { label: 'authors_rels (creators)', sql: repoint('authors_rels', 'datasets_id', ['parent_id', 'path']) },
  { label: 'projects_rels', sql: repoint('projects_rels', 'datasets_id', ['parent_id', 'path']) },
  {
    label: 'cited by (references_cited)',
    sql: repoint('references_cited', 'target_dataset_id',
      ['source_publication_id', 'source_document_id', 'source_story_id', 'target_publication_id', 'cited_doi', 'cited_title']),
  },
  { label: 'data repositories', sql: [`UPDATE data_repositories SET linked_dataset_id = $1 WHERE linked_dataset_id = $2`] },
  { label: 'reuse events', sql: repoint('dataset_reuse_events', 'dataset_id', ['channel', 'citing_publication_id', 'citing_doi']) },
  { label: 'entity mentions', sql: repoint('entity_mentions', 'item_id', ['entity_type', 'entity_id', 'role'], `@collection = 'datasets'`) },
  {
    // Raw extractions — the rebuild-safe source entity mentions are recovered from.
    label: 'entity candidates',
    sql: repoint('entity_candidates', 'source_item_id', ['entity_type', 'raw_name'], `@source_collection = 'datasets'`),
  },
  { label: 'era members', sql: repoint('era_members', 'item_id', ['era_id'], `@collection IN ('datasets', 'dataset')`) },
  { label: 'frontier entities', sql: repoint('frontier_entities', 'entity_id', ['frontier_id'], `@entity_type IN ('dataset', 'datasets')`) },
  // Every flag is its own report: move them all, never dedup against the keeper's.
  { label: 'content flags', sql: [`UPDATE content_flags SET item_id = $1 WHERE item_id = $2 AND collection IN ('datasets', 'dataset')`] },
  {
    label: 'content chunks',
    // Chunks are per-text; keep the keeper's own when it has any.
    sql: [
      `UPDATE content_chunks SET item_id = $1 WHERE collection = 'datasets' AND item_id = $2
         AND NOT EXISTS (SELECT 1 FROM content_chunks WHERE collection = 'datasets' AND item_id = $1)`,
      `DELETE FROM content_chunks WHERE collection = 'datasets' AND item_id = $2`,
    ],
  },
  { label: 'neighborhood membership (dropped)', sql: [`DELETE FROM neighborhood_members WHERE entity_type = 'dataset' AND entity_id = $2`] },
  { label: 'admin locks', sql: [`DELETE FROM payload_locked_documents_rels WHERE datasets_id = $2`] },
]

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

async function buildPlan(db: pg.Pool) {
  const { rows } = await db.query(`
    SELECT d.id, d.title, lower(trim(d.doi)) AS doi, d.sdp_catalog_id,
           jsonb_array_length(coalesce(d.curated_fields, '[]'::jsonb)) AS curated,
           (SELECT count(*) FROM authors_rels a WHERE a.datasets_id = d.id)::int AS creators,
           ((SELECT count(*) FROM entity_mentions m WHERE m.collection = 'datasets' AND m.item_id = d.id)
            + (SELECT count(*) FROM datasets_rels r WHERE r.parent_id = d.id AND r.path = 'relatedPublications')
            + (SELECT count(*) FROM dataset_reuse_events e WHERE e.dataset_id = d.id)
            + (SELECT count(*) FROM projects_rels p WHERE p.datasets_id = d.id)
            + (SELECT count(*) FROM frontier_entities f WHERE f.entity_type = 'dataset' AND f.entity_id = d.id))::int AS attached
      FROM datasets d
     WHERE d.doi IS NOT NULL AND trim(d.doi) <> ''
       AND lower(trim(d.doi)) IN (SELECT lower(trim(doi)) FROM datasets WHERE doi IS NOT NULL GROUP BY 1 HAVING count(*) > 1)
     ORDER BY 3, 1`)
  const groups = new Map<string, typeof rows>()
  for (const r of rows) groups.set(r.doi, [...(groups.get(r.doi) ?? []), r])

  const plan: string[] = ['doi,keep_id,drop_id,keep_title,drop_title,why']
  const skipped: string[] = ['doi,ids,sdp_catalog_ids,titles']
  let pairs = 0
  for (const [doi, members] of groups) {
    const sdpIds = new Set(members.map((m) => m.sdp_catalog_id).filter(Boolean))
    if (sdpIds.size > 1) {
      skipped.push([doi, members.map((m) => m.id).join(' '), [...sdpIds].join(' '), members.map((m) => m.title).join(' | ')].map(csvCell).join(','))
      continue
    }
    const ranked = [...members].sort((a, b) =>
      (b.curated > 0 ? 1 : 0) - (a.curated > 0 ? 1 : 0) ||
      (b.sdp_catalog_id ? 1 : 0) - (a.sdp_catalog_id ? 1 : 0) ||
      b.creators - a.creators || b.attached - a.attached || a.id - b.id)
    const keep = ranked[0]
    const why = keep.curated > 0 ? 'curated' : keep.sdp_catalog_id ? 'sdp' : keep.creators > 0 ? 'creators'
      : keep.attached > Math.max(...ranked.slice(1).map((m) => m.attached)) ? 'most attached' : 'lowest id'
    for (const drop of ranked.slice(1)) {
      plan.push([doi, keep.id, drop.id, keep.title, drop.title, why].map(csvCell).join(','))
      pairs++
    }
  }
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'plan.csv'), plan.join('\n') + '\n')
  writeFileSync(join(OUT_DIR, 'skipped.csv'), skipped.join('\n') + '\n')
  console.log(`${groups.size} duplicate DOIs: ${pairs} copies to merge into ${groups.size - (skipped.length - 1)} keepers; ${skipped.length - 1} group(s) skipped (distinct SDP products).`)
  console.log(`Wrote ${join(OUT_DIR, 'plan.csv')} and skipped.csv`)
}

async function applyPlan(db: pg.Pool, planPath: string) {
  const pairs = readCsvFile(planPath).map((r) => ({ doi: r.doi.trim().toLowerCase(), keep: Number(r.keep_id), drop: Number(r.drop_id) }))
  for (const p of pairs) if (!Number.isInteger(p.keep) || !Number.isInteger(p.drop) || p.keep === p.drop) throw new Error(`Bad pair ${p.keep}:${p.drop}`)
  const dropIds = new Set(pairs.map((p) => p.drop))
  for (const p of pairs) if (dropIds.has(p.keep)) throw new Error(`#${p.keep} is both a keeper and a drop`)

  const client = await db.connect()
  console.log(`Target: ${target}${dryRun ? ' (dry-run — rolled back)' : ''}; ${pairs.length} pair(s)`)
  try {
    await client.query('BEGIN')
    const totals: Record<string, number> = {}
    let skippedMissing = 0
    for (const { doi, keep, drop } of pairs) {
      const { rows } = await client.query(`SELECT id, title, lower(trim(doi)) AS doi FROM datasets WHERE id = ANY($1)`, [[keep, drop]])
      const k = rows.find((r) => r.id === keep)
      const d = rows.find((r) => r.id === drop)
      if (k && !d) { skippedMissing++; continue } // already merged on this database
      if (!k || !d) throw new Error(`Pair ${keep}:${drop} — missing keeper #${keep}`)
      // Identity guard: ids align local/Neon, but check they still name this DOI.
      if (k.doi !== doi || d.doi !== doi) throw new Error(`Pair ${keep}:${drop} — DOI mismatch (${k.doi} / ${d.doi}, plan ${doi})`)

      const { rows: [before] } = await client.query(
        `SELECT ${FILL_COLUMNS.map((c) => `(${c} IS NOT NULL) AS ${c}`).join(', ')} FROM datasets WHERE id = $1`, [keep])
      const fill = await client.query(
        `UPDATE datasets k SET ${FILL_COLUMNS.map((c) => `${c} = coalesce(k.${c}, d.${c})`).join(', ')},
                external_citation_count = greatest(k.external_citation_count, d.external_citation_count),
                updated_at = now()
           FROM datasets d WHERE k.id = $1 AND d.id = $2
         RETURNING ${FILL_COLUMNS.map((c) => `(k.${c} IS NOT NULL) AS ${c}`).join(', ')}`,
        [keep, drop])
      for (const [col, had] of Object.entries(before)) if (!had && fill.rows[0]?.[col]) totals[`filled ${col}`] = (totals[`filled ${col}`] ?? 0) + 1
      for (const { table, fk } of CHILD_TABLES) {
        const r = await client.query(
          `UPDATE ${table} SET ${fk} = $1 WHERE ${fk} = $2 AND NOT EXISTS (SELECT 1 FROM ${table} WHERE ${fk} = $1)`, [keep, drop])
        if (r.rowCount) totals[table] = (totals[table] ?? 0) + r.rowCount
      }
      for (const ref of REFERENCES) {
        for (const sql of ref.sql) {
          // Postgres can't type a parameter a statement never mentions, so a
          // drop-only statement gets drop as its sole ($1) parameter.
          const r = /\$1\b/.test(sql)
            ? await client.query(sql, [keep, drop])
            : await client.query(sql.replace(/\$2\b/g, '$$1'), [drop])
          const key = /^\s*UPDATE/i.test(sql) ? ref.label : `${ref.label} — dropped as duplicate`
          if (r.rowCount) totals[key] = (totals[key] ?? 0) + r.rowCount
        }
      }
      // Same row shape tombstoneHook writes (dedup-keys.ts extractKeys).
      await client.query(
        `INSERT INTO duplicate_tombstones (collection, keys, deleted_by, notes) VALUES ('datasets', $1::jsonb, NULL, $2)`,
        [JSON.stringify({ doi, title: d.title || null }), `duplicate of #${keep}; merged by merge-duplicate-datasets.ts`])
      await client.query(`DELETE FROM datasets WHERE id = $1`, [drop])
    }

    const keepers = [...new Set(pairs.map((p) => p.keep))]
    await client.query(`
      UPDATE datasets d SET
        reuse_internal_count = s.internal, reuse_external_count = s.external,
        reuse_independent = s.independent
      FROM (
        SELECT ds.id,
          count(e.*) FILTER (WHERE e.citing_publication_id IS NOT NULL)::int AS internal,
          count(e.*) FILTER (WHERE e.citing_publication_id IS NULL)::int AS external,
          bool_or(e.independence = 'independent') AS independent
        FROM datasets ds LEFT JOIN dataset_reuse_events e ON e.dataset_id = ds.id
        WHERE ds.id = ANY($1)
        GROUP BY ds.id
      ) s WHERE s.id = d.id`, [keepers])

    console.log(`\n== ${pairs.length - skippedMissing} copies merged into ${keepers.length} keepers${skippedMissing ? ` (${skippedMissing} already gone)` : ''}; rows moved:`)
    for (const [k, v] of Object.entries(totals).sort()) console.log(`  ${k.padEnd(44)} ${v}`)
    const { rows: [left] } = await client.query(
      `SELECT count(*)::int AS n FROM (SELECT 1 FROM datasets WHERE doi IS NOT NULL GROUP BY lower(trim(doi)) HAVING count(*) > 1) x`)
    console.log(`\nDOIs still on more than one row: ${left.n} (expected: the skipped SDP groups)`)
    if (dryRun) {
      await client.query('ROLLBACK')
      console.log('[dry-run] rolled back — nothing changed.')
    } else {
      await client.query('COMMIT')
      console.log('Committed.')
    }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

async function main() {
  const url = target === 'neon' ? process.env.NEON_DIRECT_URL : process.env.DATABASE_URL
  if (!url) throw new Error(`${target === 'neon' ? 'NEON_DIRECT_URL' : 'DATABASE_URL'} is not set`)
  const db = new pg.Pool({ connectionString: url })
  try {
    if (writePlan) await buildPlan(db)
    else await applyPlan(db, planArg!)
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
