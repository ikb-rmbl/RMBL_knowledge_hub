/**
 * Pipeline Orchestrator
 *
 * Chains the full ingest flow: check sources for changes -> scrape/normalize ->
 * enrich -> load to Payload -> organize topics -> build authors.
 *
 * Long-running steps (PDF pipeline, GROBID, reference matching) are intentionally
 * excluded — they're listed as "next steps" at the end.
 *
 * Usage:
 *   npx tsx scripts/pipeline.ts [--phase=check|ingest|enrich|load|topics|authors|all] [--dry-run]
 *   npx tsx scripts/pipeline.ts --phase=all          # full pipeline
 *   npx tsx scripts/pipeline.ts --phase=check --dry-run  # preview changes only
 */

import { mkdirSync } from 'fs'
import { OUTPUT_DIR } from './lib/config.js'

const args = process.argv.slice(2)
const phaseArg = args.find((a) => a.startsWith('--phase='))?.split('=')[1] || 'all'
const dryRun = args.includes('--dry-run')

const PHASES = ['check', 'ingest', 'discover', 'enrich', 'load', 'topics', 'authors', 'entities', 'citations', 'embeddings'] as const
type Phase = (typeof PHASES)[number]

function shouldRun(phase: Phase): boolean {
  if (phaseArg === 'all') return true
  return phaseArg === phase
}

// ---------------------------------------------------------------------------
// Phase 1: CHECK — detect new/changed/removed records
// ---------------------------------------------------------------------------

async function runCheck(): Promise<{ hasChanges: boolean }> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 1: CHECK — Detecting source changes')
  console.log('='.repeat(60))

  // Dynamically import to avoid loading all modules upfront
  const { execSync } = await import('child_process')

  try {
    const flags = dryRun ? '--dry-run' : ''
    const output = execSync(
      `npx tsx scripts/update-sources.ts ${flags}`,
      { cwd: process.cwd(), encoding: 'utf-8', stdio: ['inherit', 'pipe', 'pipe'] },
    )
    console.log(output)

    // Check if any changes were detected
    const hasChanges = !output.includes('no changes detected')
    return { hasChanges }
  } catch (err: any) {
    console.log(err.stdout || '')
    console.error(err.stderr || '')
    console.error('Check phase failed — continuing with remaining phases')
    return { hasChanges: true } // assume changes if check fails
  }
}

// ---------------------------------------------------------------------------
// Phase 2: INGEST — scrape and normalize sources
// ---------------------------------------------------------------------------

async function runIngest(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 2: INGEST — Scraping and normalizing sources')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  // Run scrapers sequentially (they share API rate limits)
  const scrapers = [
    { name: 'Sustainable Library', cmd: 'npx tsx scripts/scrape-library.ts' },
    { name: 'Publications', cmd: 'npx tsx scripts/scrape-publications.ts --skip-crossref --skip-unpaywall' },
    { name: 'Data Catalog', cmd: 'npx tsx scripts/scrape-catalog.ts' },
  ]

  for (const scraper of scrapers) {
    console.log(`\n--- ${scraper.name} ---`)
    try {
      execSync(scraper.cmd, opts)
    } catch (err) {
      console.error(`  ${scraper.name} failed — continuing with other sources`)
    }
  }
}

// ---------------------------------------------------------------------------
// Phase 3: DISCOVER — find new publications via OpenAlex
// ---------------------------------------------------------------------------

async function runDiscover(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 3: DISCOVER — Finding new publications via OpenAlex')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const flags = dryRun ? '--dry-run' : ''
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync(`npx tsx scripts/discover-publications.ts ${flags}`, opts)
  } catch (err) {
    console.error('Discover phase failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 4: ENRICH — DOIs, ORCIDs, mentors
// ---------------------------------------------------------------------------

async function runEnrich(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 4: ENRICH — DOIs, ORCIDs, mentors')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const flags = dryRun ? '--dry-run' : ''
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync(`npx tsx scripts/enrich.ts --step=all ${flags}`, opts)
  } catch (err) {
    console.error('Enrich phase failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 5: LOAD — upsert records into Payload
// ---------------------------------------------------------------------------

async function runLoad(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 5: LOAD — Loading records into Payload')
  console.log('='.repeat(60))

  if (dryRun) {
    console.log('  (Skipped in dry run — Payload writes required)')
    return
  }

  const { execSync } = await import('child_process')
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync('npx tsx scripts/load-to-payload.ts', opts)
  } catch (err) {
    console.error('Load phase failed — is the Payload server running?')
  }

  // Newly discovered papers land with rmbl_research NULL — score them so the
  // admin triage queue arrives pre-ranked (direct SQL, no server needed).
  try {
    execSync('npx tsx scripts/score-rmbl-research.ts --apply', opts)
  } catch (err) {
    console.error('RMBL-research scoring failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 6: TOPICS — organize taxonomy + assign to publications
// ---------------------------------------------------------------------------

async function runTopics(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 6: TOPICS — Organizing taxonomy and assigning topics')
  console.log('='.repeat(60))

  if (dryRun) {
    console.log('  (Skipped in dry run — Payload writes required)')
    return
  }

  const { execSync } = await import('child_process')
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync('npx tsx scripts/manage-topics.ts', opts)
  } catch (err) {
    console.error('Topics phase failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 7: AUTHORS — build and deduplicate author registry
// ---------------------------------------------------------------------------

async function runAuthors(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 7: AUTHORS — Building author registry')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  // build-authors --load-payload DELETEs authors + authors_rels and rebuilds
  // from the JSON caches (not the DB): every author id/URL changes and the
  // Sept 2026 duplicate-author repairs are lost. Opt-in only; otherwise the
  // registry JSON is rebuilt for inspection but nothing is loaded.
  const rebuild = args.includes('--rebuild-authors')
  if (!dryRun && !rebuild) {
    console.log('  Skipping author registry reload (destructive). Pass --rebuild-authors to run build-authors --load-payload,')
    console.log('  then merge-duplicate-authors.ts --dry-run before any sync.')
  }
  const flags = [
    dryRun || !rebuild ? '--dry-run' : '',
    dryRun || !rebuild ? '' : '--load-payload --i-understand-this-deletes-all-authors',
  ].filter(Boolean).join(' ')
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync(`npx tsx scripts/build-authors.ts ${flags}`, opts)
  } catch (err) {
    console.error('Authors phase failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 8: ENTITIES — consolidate fragmented species + backfill text-match
//                     mentions across all content collections.
// ---------------------------------------------------------------------------

async function runEntities(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 8: ENTITIES — Consolidating species + backfilling mentions')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const flags = dryRun ? '--dry-run' : ''
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    // Collapse any plural/singular species fragmentation created by recent
    // VLM/LLM extractions. Idempotent — a no-op once pairs collapse.
    execSync(`npx tsx scripts/merge-plural-species.ts ${flags}`, opts)
  } catch (err) {
    console.error('Plural-species merge failed — continuing')
  }

  try {
    // Backfill text-search mentions of every species across publications,
    // documents, datasets, and stories. Conservative term selection — see
    // scripts/backfill-species-mentions.ts. Idempotent: ON CONFLICT skips
    // existing (species, collection, item) tuples, so re-runs only add
    // mentions for newly-added content.
    execSync(`npx tsx scripts/backfill-species-mentions.ts ${flags}`, opts)
  } catch (err) {
    console.error('Species backfill failed — continuing')
  }

  try {
    // LLM variable/metadata extraction for datasets that haven't been
    // processed yet (gcmd_variables IS NULL — new discoveries and SDP-sync
    // inserts). Incremental, so routine runs cost cents. Requires
    // ANTHROPIC_API_KEY; skipped with a warning when unset.
    if (process.env.ANTHROPIC_API_KEY) {
      execSync(`npx tsx scripts/extract-dataset-variables-llm.ts ${flags}`, opts)
      // Match newly-extracted companion citations into datasets_rels
      execSync(`npx tsx scripts/link-dataset-citations.ts ${flags}`, opts)
      // Provenance flag for new datasets (fills NULLs only; curation-aware)
      execSync(`npx tsx scripts/score-dataset-origin.ts ${dryRun ? '' : '--apply'}`, opts)
    } else {
      console.warn('ANTHROPIC_API_KEY not set — skipping dataset variable extraction')
    }
  } catch (err) {
    console.error('Dataset variable extraction failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 9: CITATIONS — refresh external citation counts
// ---------------------------------------------------------------------------

async function runCitations(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 9: CITATIONS — Refreshing external citation counts')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const flags = dryRun ? '--dry-run' : ''
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync(`npx tsx scripts/fetch-citation-counts.ts --step=all --stale-days=30 ${flags}`, opts)
  } catch (err) {
    console.error('Citations phase failed — continuing')
  }

  try {
    // Re-use assessment Phase 1: internal links always recomputed; OpenAlex
    // citing works only for datasets unchecked in 30 days.
    execSync(`npx tsx scripts/assess-dataset-reuse.ts --stale-days=30 ${flags}`, opts)
  } catch (err) {
    console.error('Re-use Phase 1 failed — continuing')
  }

  try {
    // Phase 2 (companion-forward, LLM): new companion pairs each run;
    // full re-scan of existing pairs quarterly (~$7). Needs ANTHROPIC_API_KEY.
    if (process.env.ANTHROPIC_API_KEY) {
      execSync(`npx tsx scripts/assess-companion-reuse.ts --stale-days=90 ${flags}`, opts)
    } else {
      console.warn('ANTHROPIC_API_KEY not set — skipping companion re-use scan')
    }
  } catch (err) {
    console.error('Re-use Phase 2 failed — continuing')
  }
}

// ---------------------------------------------------------------------------
// Phase 10: EMBEDDINGS — generate vector embeddings for concept graph
// ---------------------------------------------------------------------------

async function runEmbeddings(): Promise<void> {
  console.log('\n' + '='.repeat(60))
  console.log('Phase 10: EMBEDDINGS — Generating vector embeddings')
  console.log('='.repeat(60))

  const { execSync } = await import('child_process')
  const opts = { cwd: process.cwd(), encoding: 'utf-8' as const, stdio: 'inherit' as const }

  try {
    execSync('npx tsx scripts/generate-embeddings.ts --collection=all --level=summary', opts)
  } catch (err) {
    console.error('Embeddings phase failed — is VOYAGE_API_KEY set?')
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true })

  const start = Date.now()
  console.log('RMBL Knowledge Commons — Pipeline Orchestrator')
  console.log('==========================================')
  console.log(`Phase: ${phaseArg}`)
  if (dryRun) console.log('(DRY RUN — no destructive changes)')
  console.log(`Started: ${new Date().toISOString()}`)

  let hasChanges = true

  if (shouldRun('check')) {
    const result = await runCheck()
    hasChanges = result.hasChanges

    if (!hasChanges && phaseArg === 'all') {
      console.log('\nNo changes detected across all sources. Pipeline complete.')
      return
    }
  }

  if (shouldRun('ingest')) await runIngest()
  if (shouldRun('discover')) await runDiscover()
  if (shouldRun('enrich')) await runEnrich()
  if (shouldRun('load')) await runLoad()
  if (shouldRun('topics')) await runTopics()
  if (shouldRun('authors')) await runAuthors()
  if (shouldRun('entities')) await runEntities()
  if (shouldRun('citations')) await runCitations()
  if (shouldRun('embeddings')) await runEmbeddings()

  // Summary
  const elapsed = ((Date.now() - start) / 1000).toFixed(0)
  console.log('\n' + '='.repeat(60))
  console.log(`Pipeline complete in ${elapsed}s`)
  console.log('='.repeat(60))

  if (!dryRun) {
    console.log('\nNext steps (run manually as needed):')
    console.log('  1. npx tsx scripts/download-pdfs.ts           # download new PDFs')
    console.log('  2. npx tsx scripts/extract-text.ts            # extract text (digital + OCR)')
    console.log('  3. npx tsx scripts/load-fulltext.ts           # load text to Payload')
    console.log('  4. npx tsx scripts/extract-references.ts --method=all  # extract references')
    console.log('  5. npx tsx scripts/match-references.ts        # match & load to DB')
    console.log('  6. npx tsx scripts/crosslink-datasets.ts      # link pubs ↔ datasets')
    console.log('  7. npx tsx scripts/discover-datasets.ts --source=all   # find new datasets')
  }
}

main().catch((err) => {
  console.error('Pipeline error:', err)
  process.exit(1)
})
