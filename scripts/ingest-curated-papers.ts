/**
 * Hand-collected papers ingest — the curated RMBL papers list, or any ingest queue.
 *
 * Input (--input=<file>, default scripts/data/rmbl-curated-papers-2026.json),
 * in either shape (scripts/lib/ingest-queue.ts):
 *   - a bare array: the hand-curated RMBL papers list (from
 *     RMBL_2025_Pubs_Sept2025.xlsx), already CrossRef-enriched. Every row is
 *     ground truth "this IS RMBL research".
 *   - { items: [...] }: an ingest queue (e.g. year-end-ingest-queue-2026.json).
 *     Per item: doi and/or title + year; optional authors, journal,
 *     publicationType, rmblResearch ('yes' | 'no' | absent = unreviewed),
 *     status (anything but 'queued' is on hold and skipped), and a PDF
 *     (pdfLocal, else downloaded from pdfSource; pdfRightsBasis).
 *     A queue may also have a "documents" array for the Documents collection:
 *     title, sourceUrl, optional date, documentType, pdfLink, pdfLocal,
 *     summary, status. Matched by source_url then title (>= 0.9); new ones
 *     are inserted with full text from the PDF (pdfLocal, else downloaded
 *     from pdfLink), which stays linked at its source — nothing is re-hosted.
 *
 * For each paper:
 *   - match by DOI (normalized), then title similarity (pg_trgm >= 0.9)
 *   - matched  → if the item says rmblResearch='yes', assert it AND record it
 *     as an admin curation (curated_fields += 'rmblResearch') so pipelines
 *     never flip it; otherwise the existing row's flag is left alone
 *   - unmatched → tombstone check, then INSERT with data_source='manual',
 *     discovery_method='manual_entry'. What the item does not state (authors,
 *     year, journal, abstract, type) is filled from CrossRef by DOI; a failed
 *     lookup skips the item for a later run rather than inserting it bare.
 *   - PDF: attached only with a pdfRightsBasis that allows public serving —
 *     full text extracted, pdf_link → the serving bucket. --upload copies the
 *     file there (object named from the work, so local and Neon share it);
 *     without it the object must already be served. A PDF with no rights
 *     basis is left out and reported. An existing row gets the PDF only if it
 *     has none, is not withheld (pdf_restricted) and pdfLink is not curated.
 *
 * Idempotent: re-runs match the previously inserted rows by DOI/title.
 *
 * Usage:
 *   npx tsx scripts/ingest-curated-papers.ts [--input=<file>] [--upload] [--dry-run] [--target=neon]
 *
 * Follow local runs with generate-embeddings.ts and build-authors.ts (new
 * papers have no author registry links until the next build).
 */

import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, isAbsolute, join, resolve } from 'path'
import pg from 'pg'
import { OUTPUT_DIR } from './lib/config.js'
import { fetchCrossRefWork } from './lib/crossref-client.js'
import { extractKeys, matchesAnyTombstone, type TombstoneKeys } from './lib/dedup-keys.js'
import {
  fillFromCrossref,
  needsCrossref,
  parseQueueDocuments,
  parseQueueFile,
  pdfServingKey,
  type QueueDocument,
  type QueueItem,
} from './lib/ingest-queue.js'
import { extractText } from './lib/pdf-extract.js'

const args = process.argv.slice(2)
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const dryRun = args.includes('--dry-run')
const upload = args.includes('--upload')
const target = arg('target') ?? 'local'
if (target !== 'local' && target !== 'neon') {
  console.error(`Unknown --target=${target} (expected local or neon)`)
  process.exit(1)
}

const REPO_ROOT = join(import.meta.dirname, '..')
const INPUT = resolve(arg('input') ?? join(import.meta.dirname, 'data', 'rmbl-curated-papers-2026.json'))
const SERVING_BUCKET = 's3://rmbl-hub-pdfs'
const SERVING_BASE = 'https://rmbl-hub-pdfs.s3.amazonaws.com'
const DOWNLOAD_DIR = join(OUTPUT_DIR, 'ingest-queue')

interface Row {
  id: number
  rmbl_research: string | null
  curated: boolean
  pdf_link: string | null
  pdf_restricted: boolean | null
  pdf_curated: boolean
}

const ROW_COLS = `id, rmbl_research, curated_fields @> '["rmblResearch"]'::jsonb AS curated,
  pdf_link, pdf_restricted, curated_fields @> '["pdfLink"]'::jsonb AS pdf_curated`

const label = (p: QueueItem) => (p.title ?? p.citation ?? p.doi ?? '?').slice(0, 70)

/** The item's PDF on disk, fetching it from pdfSource when the local copy is gone. */
async function localPdf(p: { pdfLocal: string | null; pdfSource: string | null }): Promise<string | null> {
  if (p.pdfLocal) {
    const path = isAbsolute(p.pdfLocal) ? p.pdfLocal : join(REPO_ROOT, p.pdfLocal)
    if (existsSync(path)) return path
  }
  if (!p.pdfSource) return null
  const dest = join(DOWNLOAD_DIR, basename(new URL(p.pdfSource).pathname))
  if (!existsSync(dest)) {
    const res = await fetch(p.pdfSource, { headers: { 'User-Agent': 'Mozilla/5.0' } })
    if (!res.ok) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return null
    mkdirSync(DOWNLOAD_DIR, { recursive: true })
    writeFileSync(dest, bytes)
  }
  return dest
}

async function served(url: string): Promise<boolean> {
  return fetch(url, { method: 'HEAD' }).then((r) => r.status === 200, () => false)
}

interface PdfFields {
  link: string
  text: string | null
  rights: string
}

/**
 * Resolve an item's PDF to the columns to write, publishing it if asked.
 * Returns a string (the reason) when the PDF cannot be attached.
 */
async function preparePdf(p: QueueItem): Promise<PdfFields | string | null> {
  if (!p.pdfLocal && !p.pdfSource) return null
  if (!p.pdfRightsBasis) return 'no pdfRightsBasis — PDF left out'
  const link = `${SERVING_BASE}/${pdfServingKey(p)}`
  const path = await localPdf(p)
  if (!path) return 'PDF not found locally and not downloadable — PDF left out'
  if (dryRun) return { link, text: null, rights: p.pdfRightsBasis }
  if (!(await served(link))) {
    if (!upload) return `not in the serving bucket yet — re-run with --upload (${pdfServingKey(p)})`
    execFileSync('aws', ['s3', 'cp', '--only-show-errors', '--content-type', 'application/pdf', path, `${SERVING_BUCKET}/${pdfServingKey(p)}`])
    if (!(await served(link))) return `uploaded but ${link} is not readable — PDF left out`
  }
  const extracted = await extractText(path)
  // Postgres text cannot hold NUL, which scanned PDFs occasionally yield.
  const text = extracted.text.replace(/\u0000/g, '').trim() || null
  return { link, text, rights: p.pdfRightsBasis }
}

async function ingestDocuments(db: pg.Pool, docs: QueueDocument[]) {
  const tombstones: TombstoneKeys[] = (
    await db.query(`SELECT keys FROM duplicate_tombstones WHERE collection = 'documents'`)
  ).rows.map((r) => r.keys)
  let inserted = 0
  let present = 0
  let skipped = 0
  let held = 0
  for (const d of docs) {
    if (!d.ready) {
      console.log(`  · on hold: ${d.title.slice(0, 70)}`)
      held++
      continue
    }
    const { rows } = await db.query(
      `SELECT id FROM documents
       WHERE source_url = $1 OR similarity(lower(title), lower($2)) >= 0.9
       ORDER BY (source_url = $1) DESC LIMIT 1`,
      [d.sourceUrl, d.title],
    )
    if (rows[0]) {
      present++
      continue
    }
    if (matchesAnyTombstone(extractKeys('documents', { sourceUrl: d.sourceUrl, title: d.title }), tombstones)) {
      console.log(`  ~ tombstoned, skipped: ${d.title.slice(0, 60)}`)
      skipped++
      continue
    }
    if (dryRun) {
      console.log(
        `  [dry-run] INSERT document [${d.date?.slice(0, 4) ?? 'undated'}] ${d.documentType ?? 'untyped'}` +
          `${d.pdfLocal || d.pdfLink ? ' +text from PDF' : ''}: ${d.title.slice(0, 70)}`,
      )
      inserted++
      continue
    }
    let text: string | null = null
    if (d.pdfLocal || d.pdfLink) {
      const path = await localPdf({ pdfLocal: d.pdfLocal, pdfSource: d.pdfLink })
      if (!path) {
        // A document is mostly its text; without it, wait for a run that can reach the file.
        console.log(`  ! PDF not found locally and not downloadable — skipped, re-run later: ${d.title.slice(0, 60)}`)
        skipped++
        continue
      }
      text = (await extractText(path)).text.replace(/\u0000/g, '').trim() || null
    }
    const res = await db.query(
      `INSERT INTO documents
         (title, summary, full_text, date_original, source_url, pdf_link, document_type,
          provenance, ingestion_date, created_at, updated_at)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8::jsonb, NOW(), NOW(), NOW())
       RETURNING id`,
      [
        d.title, d.summary, text, d.date, d.sourceUrl, d.pdfLink, d.documentType,
        JSON.stringify({ discoveryMethod: 'manual_entry', source: d.source ?? basename(INPUT) }),
      ],
    )
    console.log(`  + document #${res.rows[0].id}${text ? ` (${text.length.toLocaleString()} chars)` : ''} ${d.title.slice(0, 70)}`)
    inserted++
  }
  console.log(
    `${dryRun ? '[dry-run] ' : ''}Documents: ${inserted} inserted, ${present} already present, ` +
      `${skipped} skipped, ${held} on hold.`,
  )
}

async function main() {
  const queue = JSON.parse(readFileSync(INPUT, 'utf-8'))
  const papers = parseQueueFile(queue)
  const documents = parseQueueDocuments(queue)
  const connectionString = target === 'neon' ? process.env.NEON_DIRECT_URL : process.env.DATABASE_URL
  if (!connectionString) throw new Error(`${target === 'neon' ? 'NEON_DIRECT_URL' : 'DATABASE_URL'} is not set`)
  console.log(`Target: ${target}${dryRun ? ' (dry-run)' : ''} — ${papers.length} papers from ${basename(INPUT)}`)
  const db = new pg.Pool({ connectionString })
  try {
    const tombstones: TombstoneKeys[] = (
      await db.query(`SELECT keys FROM duplicate_tombstones WHERE collection = 'publications'`)
    ).rows.map((r) => r.keys)

    let asserted = 0
    let alreadySet = 0
    let present = 0
    let inserted = 0
    let skipped = 0
    let held = 0
    let pdfs = 0
    for (let p of papers) {
      if (!p.ready) {
        console.log(`  · on hold: ${label(p)}`)
        held++
        continue
      }

      // --- match ---
      let match: Row | null = null
      if (p.doi) {
        const { rows } = await db.query(
          `SELECT ${ROW_COLS}
           FROM publications WHERE lower(regexp_replace(doi, '^https?://doi\\.org/', '')) = $1 LIMIT 1`,
          [p.doi],
        )
        match = rows[0] ?? null
      }
      if (!match && needsCrossref(p)) {
        const { work, error } = await fetchCrossRefWork(p.doi!)
        if (error) {
          console.log(`  ! CrossRef lookup failed (${error}) — skipped, re-run later: ${label(p)}`)
          skipped++
          continue
        }
        if (work) p = fillFromCrossref(p, work)
      }
      if (!match && p.title) {
        const { rows } = await db.query(
          `SELECT ${ROW_COLS}
           FROM publications WHERE similarity(lower(title), lower($1)) >= 0.9
           ORDER BY similarity(lower(title), lower($1)) DESC LIMIT 1`,
          [p.title],
        )
        match = rows[0] ?? null
      }

      if (match) {
        if (p.rmblResearch !== 'yes') present++
        else if (match.rmbl_research === 'yes' && match.curated) alreadySet++
        else {
          if (!dryRun) {
            await db.query(
              `UPDATE publications SET rmbl_research = 'yes',
                 curated_fields = CASE WHEN curated_fields @> '["rmblResearch"]'::jsonb
                   THEN curated_fields ELSE curated_fields || '["rmblResearch"]'::jsonb END,
                 updated_at = NOW()
               WHERE id = $1`,
              [match.id],
            )
          }
          asserted++
        }
        if ((p.pdfLocal || p.pdfSource) && !match.pdf_link && !match.pdf_restricted && !match.pdf_curated) {
          const pdf = await preparePdf(p)
          if (typeof pdf === 'string') console.log(`  ! ${pdf}: ${label(p)}`)
          else if (pdf) {
            if (!dryRun) {
              await db.query(
                `UPDATE publications SET pdf_available = true, pdf_link = $2, pdf_rights_basis = $3,
                   pdf_rights_checked_at = NOW(), full_text = coalesce(full_text, $4), updated_at = NOW()
                 WHERE id = $1`,
                [match.id, pdf.link, pdf.rights, pdf.text],
              )
            }
            console.log(`  ${dryRun ? '[dry-run] ' : ''}+ PDF → existing #${match.id}: ${label(p)}`)
            pdfs++
          }
        }
        continue
      }

      // --- insert ---
      if (!p.title || p.year === null) {
        console.log(`  ! no match and no ${p.title ? 'year' : 'title'} — skipped: ${label(p)}`)
        skipped++
        continue
      }
      const keys = extractKeys('publications', { doi: p.doi, title: p.title, year: p.year })
      if (matchesAnyTombstone(keys, tombstones)) {
        console.log(`  ~ tombstoned, skipped: ${p.title.slice(0, 60)}`)
        skipped++
        continue
      }
      const authors = p.authors ?? []
      if (!authors.length) console.log(`  ! no authors (none given, none on CrossRef): ${label(p)}`)
      const pdf = await preparePdf(p)
      if (typeof pdf === 'string') console.log(`  ! ${pdf}: ${label(p)}`)
      const attach = pdf && typeof pdf !== 'string' ? pdf : null
      if (attach) pdfs++
      if (dryRun) {
        console.log(
          `  [dry-run] INSERT [${p.year}] ${p.publicationType ?? 'article'} rmbl=${p.rmblResearch ?? 'unreviewed'} ` +
            `${authors.length} author(s)${attach ? ' +PDF' : ''}: ${p.title.slice(0, 70)}`,
        )
        inserted++
        continue
      }
      const client = await db.connect()
      try {
        await client.query('BEGIN')
        const res = await client.query(
          `INSERT INTO publications
             (title, year, journal, doi, abstract, publication_type, data_source,
              discovery_method, rmbl_research, curated_fields,
              pdf_available, pdf_link, pdf_rights_basis, pdf_rights_checked_at, full_text,
              created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'manual', 'manual_entry', $7,
                   CASE WHEN $7::text IS NULL THEN '[]'::jsonb ELSE '["rmblResearch"]'::jsonb END,
                   $8, $9, $10, CASE WHEN $8 THEN NOW() END, $11, NOW(), NOW())
           RETURNING id`,
          [
            p.title, p.year, p.journal, p.doi, p.abstract, p.publicationType ?? 'article', p.rmblResearch,
            !!attach, attach?.link ?? null, attach?.rights ?? null, attach?.text ?? null,
          ],
        )
        const newId = res.rows[0].id
        for (let i = 0; i < authors.length; i++) {
          await client.query(
            `INSERT INTO publications_authors (_order, _parent_id, id, given, family)
             VALUES ($1, $2, gen_random_uuid()::text, $3, $4)`,
            [i + 1, newId, authors[i].given ?? '', authors[i].family],
          )
        }
        await client.query('COMMIT')
        console.log(`  + #${newId} [${p.year}]${attach ? ' +PDF' : ''} ${p.title.slice(0, 70)}`)
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      } finally {
        client.release()
      }
      inserted++
    }
    console.log(
      `${dryRun ? '[dry-run] ' : ''}Done: ${inserted} inserted, ${asserted} rmbl_research asserted, ` +
        `${alreadySet} already curated, ${present} already present, ${pdfs} PDF(s) attached, ` +
        `${skipped} skipped, ${held} on hold.`,
    )
    if (documents.length) await ingestDocuments(db, documents)
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
