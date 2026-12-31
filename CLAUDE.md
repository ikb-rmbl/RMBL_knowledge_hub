# CLAUDE.md — RMBL Knowledge Commons

## Project Overview

Unified search platform for environmental knowledge from the Rocky Mountain Biological Laboratory (RMBL) and Gunnison Basin, Colorado:
- **Publications** (4,852) — peer-reviewed articles, theses, student papers (3,988 RMBL + 864 discovered). `rmbl_research` tri-state flag ('yes'/'no'/NULL=unreviewed; text not boolean so Payload checkbox saves can't drain the NULL triage queue) — seeded from provenance before the legacy Pubs DB shutdown; search facet + detail badge; curation-tracked. Publications↔Projects filtering via `projects_rels` (project facet in search; admin-curated project item lists survive assign-projects re-runs).
- **Documents** (2,491) — community/policy documents from the Sustainable Living Library (1,381), **Federal Register notices** (388, 1995–2025) covering Interior/BLM, USFS, USFWS, EPA, NPS rulemaking, and 721 **legacy rmbl.org website documents** (2000–2014, rescued from the Wayback Machine by `ikb-rmbl/RMBL_metadata_rescue`). The legacy pages load from the optional `scripts/output/rmbl-legacy-documents.json` (redacted full text, Wayback `source_url`, a `documents.provenance` jsonb source trail with `discoveryMethod='wayback_rescue'`) and reached Neon via `push-rescued-documents.ts` (2026-11-18). REU students' names are redacted (`redact-reu-students.ts`); three housing rosters were deleted and tombstoned. FR notices carry `document_type ∈ {federal_register_notice, federal_proposed_rule, federal_rule}`.
- **Datasets** (1,473) — research datasets from 8 discovery sources; 173 SDP spatial products synced from the STAC catalog (`sdp_catalog_id`, "Explore in SDP Browser" deep links)
- **Stories** (841) — news articles from CB News, Gunnison Times, LexisNexis (13 LLM-classified types; full text stored for search, not displayed for copyright); plus RMBL's own posts from rmbl.org/stories (`story_type` `rmbl_*`: Director's Letters, Science Stories, Voices of RMBL, Staff Spotlight, Field Notes, Education Stories — `ingest-rmbl-stories.ts`)
- **Authors** (7,512) — deduplicated cross-collection author registry with ORCID enrichment
- **Projects** (1,360) — 1,350 research plans (1,050 legacy 1996–2020 filings keyed `LEGACY-<id>` + 297 Salesforce 2022–2026 filings keyed on RMBL's own `plan_id` e.g. `RS2024-913`) + 10 programs/campaigns, with auto-discovered item assignments. A continuing study re-filed under a new plan ID is a separate row chained to the earliest filing via `renews_project_id` (distinct from `parent_project_id`, which means program membership); the browse page shows the current filing and counts the rest
- **Species** (5,111) — taxonomic entities with ITIS validation and external links; 787 added 2026-11-18 from the rescued checklists (`external_ids.source='rmbl-legacy-checklists'`, GBIF key in `external_ids.gbif`)
- **Checklists** (7 lists, 9 editions, 2,768 entries; local + Neon) — historical species checklists from the legacy rmbl.org site (`checklists` / `checklist_editions` / `checklist_entries`, z-2026-11-18-01). Entries keep the name as written and link to a species; deliberately NOT in `entity_mentions`, so they never reach the co-occurrence graph
- **Places** (8,225) — geographic entities with coordinates and hierarchy
- **Protocols** (1,474) — research methods with embedding-based clustering
- **Concepts** (3,607) — scientific concepts with type/scope classification
- **Stakeholders** (5,823) — agencies, organizations, institutions with type classification
- **Neighborhoods** (146) — Louvain-detected research communities with LLM-generated descriptions and primers
- **Frontiers** (166 total) — 68 **grounded** frontiers (extraction_run_id IS NOT NULL) that cite primary papers verbatim with currency tracking, plus 98 **legacy** frontiers preserved because they anchor the 3,288-item planning corpus. Grounded is the default surface on `/frontiers`; legacy hidden behind `?legacy=show`. See `specification/grounded-frontiers-design.md`.
- **Entity Mentions** (151,728) — cross-links between entities and all collections (publications, documents, datasets, stories)
- **References** (151,746) — citation network with 10K+ internal pub→pub links + 19,827 story→publication links + 6,851 FR-notice→external-work references (mostly unmatched — the tier-3 acquisition worklist, see `specification/policy-corpus-acquisition/fr-references-worklist.md`)
- **Embeddings** (13,034) — Voyage AI voyage-4 vector embeddings for semantic similarity search

## Tech Stack

- **Framework:** Next.js 16 + Payload CMS 3.x (embedded in single Next.js app)
- **Database:** PostgreSQL 17 with pgvector (local via Homebrew; Neon for production)
- **Node.js:** v22 via fnm
- **Language:** TypeScript (strict mode)
- **Frontend:** React server components, plain CSS, RMBL brand styling
- **Search:** PostgreSQL tsvector + pgvector hybrid (keyword + semantic similarity). `publications.search_vector` = title(A) + abstract/author names/keywords(B) + full text(C); author + keyword weights are kept fresh by AFTER triggers on `publications_authors` / `publications_keywords` (see `scripts/sql/z-2026-09-22-01-*`), since the parent BEFORE-trigger can't see child rows at INSERT time
- **Embeddings:** Voyage AI voyage-4 (1024 dimensions) via REST API
- **Scripts:** Run via `npx tsx scripts/<name>.ts`

## Development

```bash
# Prerequisites: fnm, PostgreSQL 17 with pgvector, database 'rmbl_knowledge_hub' created
fnm use 22
npm install
npm run dev          # Start dev server at http://localhost:3000
npm run test         # Run unit tests (Vitest, 429 tests across ~31 files)
npm run lint         # ESLint check
npm run build        # Production build
npm run pipeline     # All 10 phases (authors phase only reloads with --rebuild-authors); real refreshes follow the manual's staged order
```

### Local Setup

```bash
scripts/setup-local.sh   # Automated local dev setup (PostgreSQL, extensions, schema)
```

### Database Sync (Local <-> Neon production)

```bash
npm run sync:pull        # Download admin edits from Neon to local
npm run sync:push        # Send local pipeline data to Neon
npm run sync:both        # Pull then push
npm run sync:verify      # Verify local/Neon record counts match
npm run sync:safe        # Run enrichments directly against Neon (citation counts, embeddings)
npm run sync:schema      # Migration status on Neon (scripts/migrate.ts --target=neon); --apply --yes runs pending files
```

### Database Sharing

```bash
scripts/export-database.sh   # Export database dump for sharing (excludes sensitive tables)
```

## Key Architecture Decisions

- **Frontend pages use Payload Local API** (direct database access in server components)
- **Pipeline scripts use Payload REST API** (requires `npm run dev` running for load/topics/authors phases)
- **Scraping scripts do NOT need the dev server** — they write to JSON files in `scripts/output/`
- **PDF text extraction uses system tools** (`pdftotext` from poppler, `tesseract` for OCR) — NOT npm packages
- **All scraped data is cached** in `scripts/output/` (gitignored). Much of it can NOT be regenerated (paid LLM extraction results, oral-history transcripts, LexisNexis full text, the rescued rmbl.org pages, runbooks); `npm run backup:caches` copies it and `scripts/data/private/` to `s3://rmbl-hub-backups/caches/`
- **`push: false`** in payload.config.ts — preserves custom tsvector columns, work_count, embeddings, and SQL tables
- **Custom SQL tables** (`references_cited`, `publications_mentors`, `content_chunks`, `sync_log`, `duplicate_tombstones`) managed outside Payload schema
- **Provenance tracking** — `dataSource` + `discoveryMethod` fields distinguish RMBL-database publications from discovered ones
- **Cell-level curation** — `curated_fields jsonb` on each curatable table records which cells were last set by a human (auto-tracked by a Payload `beforeChange` hook). Sync and pipeline writes honor it per-row; sidebar widget lets admins release a cell back to the pipeline. See `Curation & Deletion` below.
- **Bidirectional sync** — per-row `curated_fields` takes precedence; otherwise the static fallback is "remote wins" for admin-editable fields, "local wins" for pipeline-enriched fields
- **Duplicate tombstones** — `duplicate_tombstones` table records the identifying keys of admin-deleted rows so pipeline loaders won't recreate them. Pure delete (no merge), one-way, 404 on deleted URLs. See `Curation & Deletion` below.
- **Access control** — public read, authenticated write on all content collections (shared `publicReadAuthWrite`); Flags collection is auth-only (PII redaction)

## Project Structure

```
src/
  payload.config.ts              — Payload CMS configuration (push: false, env validation, S3 conditional)
  collections/                   — 15 Payload collections (Documents, Publications, Datasets, Stories, Topics, Authors, Projects, Species, Places, Protocols, Concepts, Stakeholders, Eras, Flags, Users, Media)
  services/                      — 8 service modules (search, publication-query, graph, neighborhoods, frontiers, entities, items, related)
  admin/components/              — Custom Payload admin React components (FlagsForItem, CuratedFields sidebar widgets)
  collections/shared/access.ts   — Shared access control (publicReadAuthWrite)
  collections/shared/constants.ts — Shared field option constants
  collections/shared/flagsField.ts        — Sidebar UI field showing curation flags for the current item
  collections/shared/curationHook.ts      — beforeChange hook that auto-tracks admin-edited fields into curated_fields[]
  collections/shared/curationWidgetField.ts — Sidebar UI field listing curated cells with release (×) buttons
  collections/shared/curatableFields.ts   — Per-collection allowlists of fields eligible for curation tracking
  collections/shared/tombstoneHook.ts     — beforeDelete hook that snapshots a row's keys into duplicate_tombstones
  app/(frontend)/                — Public-facing Next.js pages
    page.tsx                     — Home page
    layout.tsx                   — Site layout (RMBL header, footer)
    styles.css                   — RMBL brand styling
    search/page.tsx              — Unified search with faceted filtering + entity knowledge cards; documents view: newest-dated first (undated last) + Source facet (Sustainable Living Library / Federal Register / RMBL legacy website); publications Advanced Search panel (folded `<details>` next to "export", URL-param driven — title/author/keyword/journal/doi + type + year range, ANDed; legacy "Year, Type, Author" and "Author (A-Z)" sorts)
    publications/[id]/page.tsx   — Publication detail
    documents/[id]/page.tsx      — Document detail
    datasets/page.tsx            — Datasets browse: long-term-record/companion-pub/download chips, data-coverage year range (data years, not publication), place/method/taxon facets (entity_mentions), keyword facet (EML keywords via backfill-dataset-attributes), format/license/repository facets, citation + coverage sorts
    datasets/[id]/page.tsx       — Dataset detail
    authors/page.tsx             — Author browse
    authors/[id]/page.tsx        — Author detail with project cards, sortable/filterable works
    species/page.tsx             — Species browse with kingdom chips
    species/[id]/page.tsx        — Species detail with external links, co-occurring species
    places/page.tsx              — Places browse with Referenced/All chips
    places/[id]/page.tsx         — Place detail with OpenStreetMap embed, linked works
    protocols/page.tsx           — Protocols browse with Standardized chip
    protocols/[id]/page.tsx      — Protocol detail with co-occurring entities
    concepts/page.tsx            — Concepts browse with type chips
    concepts/[id]/page.tsx       — Concept detail with co-occurring entities
    stories/page.tsx             — Stories browse with type/date/focus filters and sidebar
    stories/[id]/page.tsx        — Story detail with entity chips, related stories/publications
    checklists/page.tsx          — Historical species checklists index (services/checklists.ts)
    checklists/[slug]/page.tsx   — One checklist: editions, entries as written → species, filter, "what changed" between editions
    neighborhoods/page.tsx       — Neighborhoods browse with focus classification (research/policy/news/mixed)
    neighborhoods/[id]/page.tsx  — Neighborhood detail with expandable member lists, primers, local graph
    projects/page.tsx            — Project browse
    projects/[id]/page.tsx       — Project detail with assigned items
    about/page.tsx               — About page with FAQ, AI integration guide, technical deep-dive
    explore/neighborhoods/       — Neighborhood-colored unified graph visualization
    api/search/route.ts          — Search API endpoint (validated, parameterized)
    api/v1/                      — REST API v1 (13 endpoints, format=json|text, rate-limited)
    api/v1/search/               — Full-text search
    api/v1/publications/[id]/    — Publication detail with authors + entities + citations
    api/v1/datasets/[id]/        — Dataset detail with creators
    api/v1/documents/[id]/       — Document detail with entities + stakeholders
    api/v1/authors/[id]/         — Author profile with works + co-authors
    api/v1/entities/[type]/      — Entity browse + detail + mentions
    api/v1/related/              — 4-signal related works
    api/v1/neighborhoods/        — Neighborhood browse + detail with primers
    api/v1/frontiers/            — Frontier browse + detail (questions, actions, data gaps, source statements, linked entities)
    api/v1/export/               — Batch citation export (RIS, BibTeX)
    api/v1/export-search/        — Export all search results
    api/v1/lib/rate-limit.ts     — Per-IP rate limiting (60/min general, 10/min expensive)
    api/v1/lib/text-format.ts    — LLM-friendly plain text formatters
    api/v1/lib/citation-format.ts — RIS and BibTeX formatters
    lib/badges.ts                — Collection type badge labels/classes (publication, dataset, document, story)
    lib/db.ts                    — Shared PostgreSQL pool for frontend (serverless tuning)
    lib/related-works.tsx        — Related works panel (delegates to related service)
    lib/graph-data.ts            — Graph data fetching (delegates to graph service)
    lib/url-validation.ts        — URL/DOI/ORCID format validation for safe rendering
    lib/graph-colors.ts          — GRAPH_COLORS and ENTITY_TYPE_LABELS for graph/badge coloring
    lib/json-ld.tsx              — Schema.org/Bioschemas JSON-LD helpers
    components/ExpandableRelatedWorks.tsx — Client-side expand/collapse for related works
    components/ExpandableTopics.tsx       — Client-side expand/collapse for topic lists
    components/ExploreEntityGraph.tsx     — Sigma.js WebGL graph with dynamic color palettes
    components/ThemeToggle.tsx            — Light/dark mode toggle
  app/(payload)/                 — Payload admin panel routes

scripts/
  pipeline.ts                 — Orchestrator: 10 phases (check → ingest → discover → enrich → load → topics → authors → entities → citations → embeddings). Frontier / planning / story pipelines below are intentionally NOT in this orchestrator — they're expensive periodic workflows, not daily runs.

  # Scraping (source acquisition)
  scrape-library.ts           — Sustainable Library scrape + normalize
  scrape-publications.ts      — RMBL Publications scrape + CrossRef/Unpaywall enrichment
  scrape-catalog.ts           — Data Catalog scrape + EML metadata fetch (legacy — catalog retiring; SDP entries now come from sync-sdp-stac.ts)
  sync-sdp-stac.ts            — SDP STAC catalog → datasets upsert keyed on sdp_catalog_id (direct SQL, no dev server; --dry-run/--force; skips runs when rmbl:catalog_version unchanged)
  scrape-news.ts              — Crested Butte News scraper (search results + article text)
  scrape-gunnison-times.ts    — Gunnison Country Times scraper (current + archive search)
  parse-lexis-pdf.ts          — LexisNexis index PDF parser (metadata + embedded links)
  parse-lexis-fulltext.ts     — LexisNexis full-text PDF parser
  update-sources.ts           — Incremental source change detection (pipeline phase 0)

  # Discovery (find new items)
  ingest-curated-papers.ts    — Hand-collected papers ingest. Default input: the hand-curated RMBL papers list (scripts/data/rmbl-curated-papers-2026.json, CrossRef-enriched; every row asserts rmbl_research='yes' as an admin curation). `--input=<file>` reads an ingest queue instead (`{items: [...]}`, parsed by lib/ingest-queue.ts; current queue: scripts/data/year-end-ingest-queue-2026.json): per-item rmblResearch (absent = unreviewed), publicationType, authors, status (anything but 'queued' is held), and a PDF. Matches by DOI then title trigram; inserts the rest (data_source='manual'), filling missing metadata from CrossRef by DOI at run time (a failed lookup skips the item). A PDF is attached only with a public pdfRightsBasis: full text extracted, pdf_link → rmbl-hub-pdfs/publications/manual/<Author><Year>_<title-words>.pdf (named from the work — ids differ local vs Neon); `--upload` copies it there. A queue's optional `documents` array goes to the Documents collection (direct SQL): matched by source_url then title, inserted with full text from the PDF (pdfLocal, else downloaded from pdfLink) and provenance.discoveryMethod='manual_entry'; the PDF stays linked at its source, nothing is re-hosted. Idempotent; --dry-run/--target=neon. Needs pg_trgm (installed on local + Neon).
  score-rmbl-research.ts      — RMBL-Research scoring (core in lib/rmbl-research-score.ts): known-author overlap (leave-self-out) + RMBL text markers + project-PI match. --apply writes publications.rmbl_research_score for the triage queue (pipeline LOAD phase runs this automatically; --target=neon for prod); --evaluate reports recall vs curated ground truth (92%@0.5); default writes ranked CSV. Admin sidebar shows the score read-only — sort the review queue by it.
  discover-publications.ts    — Publication discovery via OpenAlex + CrossRef
  discover-datasets.ts        — Dataset discovery (7 repository sources)
  discover-datasets-from-vlm.ts — Resolve VLM-extracted DOIs into new datasets via DataCite
  discover-pdfs.ts            — Semantic Scholar OA PDF discovery by DOI
  discover-fr-notices.ts      — Federal Register notice discovery (policy documents)

  # Enrichment
  enrich.ts                   — Unified enrichment: DOI lookup, ORCID matching, mentor extraction
  enrich-abstracts.ts         — Tiered abstract enrichment (API + regex + Semantic Scholar + PDF)
  enrich-dataset-metadata.ts  — DataCite/EML/RMBL-SDP metadata enrichment for datasets
  enrich-document-summaries.ts — Build summaries from extracted document type + agencies + entities
  backfill-pdf-sizes.ts       — Backfill PDF file sizes via HEAD requests
  backfill-dataset-attributes.ts — Datasets browse Tier-2 backfill: formats (SDP→geotiff + download_url extension + EML physical) into datasets_data_format; keywords (EML <keyword> harvest via DataONE object API; attributeLists are rare on ESS-DIVE) into datasets.keywords text[]. (Variables moved to extract-dataset-variables-llm.ts.) Idempotent; --dry-run/--limit/--force/--target=neon.
  extract-dataset-variables-llm.ts — LLM (opus-5) extraction from dataset metadata, one pass per dataset: measured variables (datasets.variables, the /datasets facet) + evidence-gated units (variable_units — only when the metadata states them, verbatim quote required) + GCMD Science Keywords paths (gcmd_variables; validated verbatim against the pruned taxonomy in scripts/data/gcmd-science-keywords.json) + data-collection years (fills temporal_extent_start/end ONLY where NULL; never pub dates) + data_ongoing + temporal_resolution + cited_references jsonb (companion papers w/ DOI + evidence). Incremental: gcmd_variables IS NULL = unprocessed, so new datasets are picked up automatically (runs in pipeline ENTITIES phase). Prompt-cached taxonomy block; ~$0.02/dataset. --dry-run/--limit/--force/--report/--model; --sync-neon copies local results to Neon by DOI/title (don't re-extract there).
  link-dataset-citations.ts   — Match cited_references to publications (DOI exact, then title word_similarity > 0.5) → datasets_rels path='relatedPublications' (the haspub chip + Related Works). Idempotent; runs after extraction in pipeline ENTITIES phase. --dry-run/--target=neon.
  retype-datasets.ts          — One-shot (2026-12-14): hand-reviewed DOI → resource_type for the 34 rows discovery had filed as 'other' (22 software, 7 dataset, 2 collection; 3 reports stay 'other'). Discovery now maps DataCite types itself (lib/dataset-discovery.ts mapDataciteResourceType). Only touches rows still 'other' and not curated; --dry-run/--target=neon.
  merge-duplicate-datasets.ts — Roadmap D1 dedup: --write-plan groups datasets by lowercased DOI (local DB) and picks a keeper (curated > SDP id > creators > most attached > lowest id) into scripts/output/dataset-dedup/plan.csv; --plan=<csv> [--dry-run] [--target=neon] repoints every reference, tombstones and deletes the copies in one transaction, then recomputes re-use rollups. Same pattern as merge-duplicate-publications.ts. Distinct SDP products sharing a source DOI are skipped. After it runs, z-2026-12-30-01 adds a unique index on DOI (SDP rows exempt).
  score-dataset-origin.ts     — Dataset provenance flag (rmbl_origin tri-state 'yes'/'no'/NULL like rmbl_research): SDP/ESS-DIVE priors + basin place markers + creator overlap with RMBL-research authors − global-product markers → rmbl_origin_score; --apply assigns flags (fills NULLs only, curation-aware; --force reassigns). Runs in pipeline ENTITIES phase. Admin sidebar select + read-only score on Datasets.
  assess-companion-reuse.ts   — FAIR R-rate Phase 2 (companion-paper indirection): for RMBL-origin datasets with DOI'd companion pubs, fetch S2 citing works WITH citation contexts, LLM-classify data_used/mention/unclear (mention dropped), independence vs author registry → dataset_reuse_events channel='companion_forward' (scan markers confidence=0 make re-runs incremental). ~$0.002/citing paper.
  # Re-use tracking runs in pipeline CITATIONS phase: Phase 1 --stale-days=30, Phase 2 --stale-days=90; push to Neon with sync-bulk --only=reuse. Official R-rate denominator: rmbl_origin='yes' AND doi IS NOT NULL (see specification/dataset-reuse-design.md).
  assess-dataset-reuse.ts     — FAIR R-rate Phase 1 (see specification/dataset-reuse-design.md): builds dataset_reuse_events from internal datasets_rels links + OpenAlex citing works (cited DOI'd datasets), classifies independence vs the author registry (same_group/collaborators/independent via co-authorship distance), rolls up reuse_internal_count/reuse_external_count/reuse_independent on datasets. Deterministic, no LLM; Phase 2 (companion-paper forward citations + LLM use-classification) not yet built. --dry-run/--limit/--skip-openalex.
  audit-pdf-rights.ts         — Redistribution-rights audit for served PDFs (rmbl.org/S3-hosted only; external links out of scope). Classifies via publication type + Unpaywall license/OA status into pdf_rights_basis ('rmbl_served' rows are an admin decision and never reclassified); writes scripts/output/pdf-rights-worklist.csv for review/unknown rows. --dry-run/--force/--limit/--target=neon.
                              # NOTE: pdf-staging/publications/ files are named pub_<payload id>.pdf — NOT the pdf-manifest's pub:<source id> localPath scheme. Match staged files by publications.id. 1,683/1,693 rmbl.org-served PDFs archived there (2026-08-28); 10 unrecoverable (4 junk links, 6 already 404 on the legacy site).
  migrate-pdf-links.ts        — Relink rights-cleared publications (rmbl_owned/oa_licensed/oa_published/rmbl_served) from the retired rmbl.org file store to the public S3 serving bucket. rmbl.org's 2026-11 site migration 404'd every wp-content/uploads link; RMBL admin then cleared everything rmbl.org had served for public redistribution (2026-11-09) → `--clear-rmbl-served` records that as pdf_rights_basis='rmbl_served' (audit-pdf-rights --force never overrides it); `--upload` copies files from the private archive into the serving bucket (local only — keys are local ids; keeps the legacy extension: one .docx, one .zip). `--target=neon` relinks production only where the title matches the local row with the same id. Curation-aware; --dry-run/--limit. Buckets: s3://rmbl-hub-pdfs/publications/ (public read on that prefix only) serves; s3://rmbl-hub-pdfs-private/pdf-staging/ archives everything.
  fetch-citation-counts.ts    — External citation counts from OpenAlex (publications) + DataCite (datasets)

  # PDF processing
  download-pdfs.ts            — PDF download pipeline with manifest tracking (resumable)
  download-institutional.ts   — Institutional repository PDF downloads (Playwright, experimental)
  extract-text.ts             — PDF text extraction (pdftotext + OCR fallback)
  export-pdf-worklist.ts      — Generate CSV worklist for manual PDF acquisition
  ingest-manual-pdfs.ts       — Ingest technician-acquired PDFs from worklist

  # Loading (data → Payload or custom SQL)
  load-to-payload.ts          — Bulk load all collections into Payload REST API (incremental dedup + tombstone check)
  load-fulltext.ts            — Load extracted text into Payload fullText field
  load-stories.ts             — Load stories from 4 sources (CB News, Gunnison Times, Lexis)
  load-story-extractions.ts   — Load story LLM extractions (story-entity-extraction.json): records EVERY reference in entity_candidates (source_collection='stories') so rebuilds can recover them, resolves by exact name/alias against that DB's own entity tables (primary-name ties → most-mentioned entity; ambiguous aliases/common names left unresolved), writes extraction_method='llm' mentions incl. stakeholders, sets story_type. Replaces its own prior output; --dry-run/--target=neon (run per DB). Restored 2026-09-27 after the Sept rebuild wiped all story LLM mentions.
  load-extraction-results.ts  — Load VLM (publications) extraction JSON into entity_candidates + mentions
  load-document-extractions.ts — Load document + longform extraction JSON into entity_candidates (deferring linking to cluster/link scripts; idempotent)
  load-referenced-works.ts    — Load LLM-extracted external references into references_cited
  load-document-authors.ts    — Load extracted document authors + match to existing authors
  load-neighborhoods.ts       — Load community detection output into neighborhoods table
  load-frontiers.ts           — Load synthesized frontiers + links (TRUNCATE+INSERT, idempotent)

  # Reference + cross-collection matching
  extract-references.ts       — Reference extraction (CrossRef + GROBID + fulltext)
  match-references.ts         — Reference matching + load to references_cited
  match-document-citations.ts — Match document reference strings to publications/documents by DOI/title
  crosslink-datasets.ts       — Publication↔dataset linking from full text
  resolve-candidates-additive.ts — Additive species/place linking: matches unresolved candidates (not stories) to EXISTING entities by exact name/alias (lib/entity-name-match.ts, shared with load-story-extractions), sets resolved_entity_id, inserts mentions extraction_method='cand_resolve'. Never creates/deletes/renumbers entities. --dry-run/--type. Local only; Neon via sync-replace-entities + sync-bulk entity_mentions.
  link-stories-publications.ts — Story↔publication links (title, researcher, entity matching)

  # Topics, authors, projects
  manage-topics.ts            — 40-topic thematic taxonomy organize + assignment (pipeline phase 5)
  build-authors.ts            — Author registry build + dedup (pipeline phase 6)
  assign-author-keys.ts       — Author registry A1 (roadmap "Author registry"): stable `authors.author_key` (uuid; SQL-only, z-2026-12-18-01) + `author_name_variants` (registry name, plus the compatible name forms on linked papers) + `author_distinct`. Local assigns keys; `--target=neon` pairs each Neon author with the local row for the same person (lib/author-identity.ts: same id + non-conflicting name, then ORCID, then same full name with a shared linked work) and copies its key — unpaired rows are left without a key and listed in scripts/output/author-keys/{neon,local}-unpaired.csv; reviewed pairs go in `--decisions=<csv>`. Also writes suspect-links.csv (links where the paper's same-surname author conflicts with the registry name — 263 on 2026-12-18). Never deletes/merges/renumbers; a key is never changed. --dry-run.
  resolve-authors.ts          — Author registry A2: links author-list positions (publications_authors) that have no authors_rels link at that order to registry authors, using lib/author-resolver.ts (ORCID → stored full-name variant with one candidate → corroboration by co-author link or topic similarity ≥0.6 → else review). New authors only for RMBL-research papers. Additive: never deletes/merges/re-points; evidence per link in author_links (z-2026-12-30-02, keyed on publication + order). Dry run by default (CSVs in scripts/output/author-resolve/), --apply writes. Local only until A1 keys are on Neon. Linked names become unconfirmed variants, so a second run can find a few more exact matches.
  classify-student-papers.ts  — Who the students on each RMBL student paper are, their level and program → publications.student_paper_level/program/info (SQL-only, z-2026-11-10-01). Evidence: 2026+ ingest, legacy Pubs DB program field (snapshot in gitignored scripts/data/private/ — pairs titles with REU status), cover page via lib/student-paper-cover.ts (shared prompt + cache with extract-reu-cohort.ts). Per-year seniority keeps mentors/grad co-mentors off student lists (mentored ≤ Y+1; graduate thesis — degree-aware from the legacy snapshot: PhD Y ≥ T-4, MS Y ≥ T-1, undergrad theses ignored; ≥3 RMBL articles by Y). Recomputed in full each run; --sync-neon copies by id+title. Review CSV → scripts/output/student-paper-classification.csv.
  tag-student-authors.ts      — Student-author tags → publication_student_authors (custom SQL table keyed on author_name so it survives author rebuilds). Structural seed (student papers + theses); undergraduate-program PARTICIPANTS (lib/participant-tags.ts, detection_method='participant'): students from classify-student-papers on RMBL article/chapter/book within [Y-1, Y+6], surname+initial, first names/middle initials must not conflict, initial-only needs mentor co-author or (one student + embedding similarity ≥0.6), skip people with ≥3 RMBL pubs by Y; 'reu' for REU/URP papers (NOT_REU exclusions honoured), else 'student_paper'. Participant tags replace thesis-window grad inferences; thesis inference kept but not counted. --dry-run/--target=neon. Feeds /metrics.
  derive-undergrad-authorship.ts — LAST step of the student chain: publications.undergrad_author ('yes'/NULL from UNDERGRAD_TAGS or legacy_student_flag; an admin Yes/No in the "Undergraduate author" sidebar select is curated and never overwritten) + reu_author (admin-only field). /metrics "# Pubs with Student Authors" = RMBL peer-reviewed with undergrad_author='yes' (an admin No also drops its author/REU counts); public search filter ?undergrad=yes. z-2026-11-11-03. --dry-run/--target=neon.
  import-legacy-student-signals.ts — Legacy Pubs DB student signals the original load dropped: 'Student' tag / student flag → publications.legacy_student_flag (counts toward "# Pubs with Student Authors"; z-2026-11-11-01); asterisked authors → detection_method='legacy_asterisk'. Reads gitignored scripts/data/private/legacy-pubs-{library,tags}-<date>.json (old.rmbl.org rmbl-pubs API via cloudflared; tag filter lht.tag_id). Matches by title, so --target=neon works directly. Refresh order: classify-student-papers → tag-student-authors → tag-reu-authors → import-legacy-student-signals → derive-undergrad-authorship.
  tag-reu-authors.ts          — REU tags (student_program='reu') on peer-reviewed pubs from two PII inputs in gitignored scripts/data/private/: the REU program's own pub list (bold = REU author; matched by DOI, else title containment, loosened when first author agrees) + the 1991–2020 cohort roster (surname + initial + mentor co-author, within 4 yrs of cohort). Idempotent re-derive; curated rows untouched; overrides participant/asterisk/inferred rows; review list → scripts/output/reu-pub-list-unmatched.txt. --dry-run/--target=neon.
  extract-reu-pub-list.ts     — Structured dataset from the REU program's publication list (Word doc; REU authors marked by bold, or * / superscript-2 in the 2023+ additions log). Deterministic pre-pass (sections, bold → **name**, trailing notes) → Claude parses each entry → verified (title verbatim in the entry; every REU author must be marked in the source — LLM over-inclusions are dropped) → matched to publications (DOI, then title trigram ≥0.6, preferring rmbl_research='yes' over the ~100 unreviewed OpenAlex duplicates of RMBL-database papers). Output → gitignored scripts/data/private/reu-pub-list-{structured,authors}.csv (student names). Parses cached in scripts/output/; --input=<docx|html> (docx converted with textutil), --dry-run. Finding 2026-11-10: main list ends Jan 2022 (nothing for 2022), log adds 7 papers 2023–24; all 134 REU author×paper pairs already tagged — the list does not close the 2021+ cohort gap.
  extract-reu-cohort.ts       — Derive 2021+ REU cohorts (the official roster ends 2020) from RMBL student papers: Claude reads the cover block + acknowledgments; a student counts on a verified REU quote OR an REU program line ("Full-Time Independent Research/REU"), minus anyone already a mentor/PI by that year unless explicitly verified. Calibrated vs the roster 2015–2019: ~70% recall, 96% precision; cover pages stopped carrying program lines after ~2023, so 2024+ recall is lower. Output → gitignored scripts/data/private/reu-roster-derived.csv (read by tag-reu-authors.ts); per-paper cache in scripts/output/. --calibrate re-scores; ~$2.40 for 2015–2025.
  classify-funding-programs.ts — SFA / SAIL tri-state flags (publications.sfa_program / sail_program) for RMBL-research articles ≥2012. SFA = on the Watershed Function SFA's own publication list (authoritative, Ian 2026-09-24; snapshot scripts/data/sfa-publications-YYYY-MM.json, --refresh-sfa-list re-fetches watershed.lbl.gov); listed → yes, else no. The acknowledgment classifier still runs for SFA but only as evidence (evidence.sfa.ack) → worklist of acknowledged-but-unlisted papers in scripts/output/sfa-list-worklist.csv. SAIL = classifier: Claude reads ±700 chars around cues, 'yes' needs a quote verified against the text (tolerant of two-column PDF interleaving); no cue + acknowledgments present → 'no'; no usable text → project links within the program era. Curation-aware; incremental on funding_programs_checked_at; --sfa-list-only re-applies the list with no LLM. ~$1.60 full corpus. --sync-neon copies local results by DOI/title (don't re-classify there).
  scrape-legacy-research-plans.ts — Snapshot the legacy 1996–2020 plan database from old.rmbl.org (behind Cloudflare Access: run `cloudflared access login https://old.rmbl.org/research-plan/` in your own terminal first — it prints the token). Pages the rmbl-rplan plugin's JSON endpoint via `cloudflared access curl` → committed scripts/data/research-plans-legacy-1996-2020.json (PI career-stage fields dropped).
  ingest-research-plans.ts    — Load the full research plan corpus — Salesforce export (scripts/data/research-plans-2022-2026.csv, 297 plans) + legacy snapshot (research-plans-legacy-1996-2020.json, 1,050 plans; one untitled filing skipped) in ONE run so renewal chains span the 2022 cut-over (the legacy file is required; a CSV-only run would re-root those chains). One project row per plan_id; status derived from the end date (legacy always completed); legacy institution/collaborators/organisms go in a description trailer; renewals chained within a PI (surname + first initial) by title trigram >= 0.45 into renews_project_id. Reconciles against existing rows by plan_id, then PI + title (newest filing first, so the current plan keeps the curated item list). Curation-aware; idempotent; --dry-run/--target=neon/--csv=/--legacy=. Superseded seed-projects.ts + update-projects-2026.ts.
  link-plan-pis.ts            — PI → Authors links (projects.pi_author_id) with evidence beyond the name (lib/pi-author-match.ts): surname+initial candidates minus first-name/middle-initial conflicts, then RMBL-research papers within ±10 yrs of the filing, topic similarity of their papers to the plan text (≥0.6), co-authorship with the plan's collaborators, rare surname, or a linked renewal filing. Auto-links only when exactly one candidate passes; else review CSV in scripts/output/plan-pi-links/. Re-derives non-curated links each run (clears ones that no longer pass); an admin-set PI author (curated 'piAuthor') is never touched. Run after ingest-research-plans; --dry-run/--target=neon.
  seed-projects.ts            — SUPERSEDED. Seeded projects from the 2024 plan list + the 10 programs/campaigns (still the only source for those).
  update-projects-2026.ts     — SUPERSEDED by ingest-research-plans.ts. Reconciled against the 2026 active-plan list with no plan_id concept; do not re-run.
  assign-projects.ts          — Auto-discover and assign items to projects (embeddings + author + text)
  seed-places-gnis.ts         — Seed places from GNIS authoritative data (668 locations)

  # Entity extraction (LLM)
  extract-document-entities.ts — Claude extraction from documents (species/places/protocols/concepts/stakeholders); `--ids-file=` restricts the run to listed document ids (without it every unprocessed document is taken — including the rescued legacy pages, of which only the 235 science-bearing ones were extracted, 2026-12-17)
  extract-longform-entities.ts — Chapter-aware Claude extraction for theses + long reports
  extract-dataset-entities.ts  — Claude extraction from dataset metadata
  extract-story-entities.ts    — Claude extraction from news stories
  extract-document-authors.ts  — Author extraction from documents
  experiment-extraction.ts     — VLM extraction prototype (3 strategies: caption regex / embeddings / Claude vision)

  # Entity clustering + dedup
  cluster-protocols.ts        — Voyage embeddings + greedy centroid clustering for protocols
  cluster-concepts.ts         — Voyage embeddings + greedy centroid clustering for concepts
  cluster-stakeholders.ts     — Voyage embeddings + name-normalization clustering for stakeholders
  merge-plural-species.ts     — Collapse plural/singular species fragmentation (pipeline phase 8a; idempotent)
  backfill-species-mentions.ts — Text-search backfill of species mentions (pipeline phase 8b; reversible via extraction_method='text_match')

  # Embeddings
  generate-embeddings.ts      — Voyage AI voyage-4 embeddings for publications/datasets/documents/stories (pipeline phase 9)

  # Knowledge graph + neighborhoods
  build-explore-graph.ts      — Per-entity co-occurrence graphs (concepts, species, protocols, places)
  build-collection-graph.ts   — Per-collection graphs (authors, publications, datasets)
  build-unified-graph.ts      — Combined graph across all types
  detect-communities.ts       — Louvain community detection on unified graph (~150 neighborhoods)
  describe-communities.ts     — LLM-generated titles + summaries for neighborhoods
  layout-neighborhoods.ts     — Pre-compute ForceAtlas2 subgraph layouts for detail pages
  generate-primers.ts         — LLM research primers for neighborhoods (Opus/Sonnet, ~$4-6 per 75 nbrs)
  build-poster-svg.ts         — Hand-editable large-format SVG poster of unified graph

  # Frontiers pipeline — LEGACY primer-derived flow (kept for the planning corpus)
  extract-frontiers.ts        — LLM extraction of atomic frontier statements from neighborhood primers
  cluster-frontiers.ts        — Embedding-based clustering of frontier statements
  synthesize-frontiers.ts     — LLM synthesis of clusters into named frontiers with narrative fields
  link-frontier-entities.ts   — Structural derivation of linkable_entities for each frontier
  inspect-frontier-clusters.ts — Diagnostic threshold sweep for tuning cluster-frontiers
  load-frontiers.ts           — Load synthesized frontiers + links (TRUNCATE+INSERT, idempotent)

  # Frontiers pipeline — GROUNDED (paper-anchored with verbatim cites + currency tracking; PRs #63–#73)
  extract-frontiers-grounded.ts    — Per-neighborhood LLM extraction with verbatim cite enforcement
  cluster-frontiers-grounded.ts    — Voyage-4 embeddings + recency-weighted greedy clustering
  synthesize-frontiers-grounded.ts — LLM synthesis with cite propagation (verbatim verification)
  load-frontiers-grounded.ts       — DB loader with append-only snapshot history per re-run
  validate-frontier-currency.ts    — Per-question LLM "still open?" check against newer papers
  pilot-grounded-frontiers.ts      — Stage-A pilot script (kept for reference)
  See specification/grounded-frontiers-design.md and specification/grounded-frontiers-runs/

  # Planning pipeline (over the Frontiers corpus, for board/leadership planning)
  extract-frontier-planning-items.ts — Flatten frontier JSONB fields → planning_items table
  extract-frontier-narratives.ts     — LLM atomization of frontier prose (barriers, impacts)
  embed-frontier-planning-items.ts   — Voyage embeddings for planning items (resumable)
  cluster-frontier-planning-items.ts — Louvain clustering per item_type (action/question/data_gap/barrier/impact)
  describe-frontier-planning-clusters.ts — LLM title + summary + key_items per cluster
  cluster-planning-themes.ts          — Second-order Louvain over cluster descriptions → cross-lens themes
  describe-planning-themes.ts         — LLM theme synthesis (invitational opportunity statement + considerations)
  analyze-theme-reach.ts              — Per-theme LLM analysis of state/national/global reach beyond the basin
  synthesize-long-reach-opportunities.ts — Cross-theme synthesis of strategic long-reach opportunities
  generate-planning-report.ts         — Render per-lens planning clusters report (Markdown inventory)
  generate-themes-report.ts           — Render cross-lens themes report (Markdown, planning-conversation audience)

  # Legacy rmbl.org rescue (documents loaded from ~/code/RMBL_metadata_rescue's KC export)
  redact-reu-students.ts      — Remove REU students' names from rescued documents (Claude lists REU students per page, verbatim-checked; names → gitignored scripts/data/private/reu-rescue-students.json; replaced as "[REU student]" in title/summary/full_text in "First [M.] Last" / "Last, First" forms; per-student metadata pages retitled from the project). --dry-run/--target=neon/--refresh. Re-run after any re-load of rescued rows.
  link-rescued-abstracts.ts   — Rescued "Research Abstract: <researcher>" pages (2004) → the research plan they describe (projects_rels 'documents') and that plan's PI author (authors_rels 'documents', only where link-plan-pis set pi_author_id). Candidates: plans by the same researcher (surname+initial, any name in a joint abstract) overlapping the abstract year ±2; picked by abstract↔plan embedding cosine ≥0.6, clear of any other study by 0.05 (renewals of one study don't compete). Skips projects with a curated document list. Per target (ids differ); --dry-run/--target=neon. Decisions CSV in scripts/output/abstract-links/.
  extract-rescued-bibliographies.ts — Citations from the rescued bibliographies (yearly RMBL publication lists 1998–2003, complete "Bibliography of Research at RMBL", taxon bibliographies, Mexican Cut, student papers) → references_cited (extraction_source='rescued_bibliography', replaced on re-run). Claude (Sonnet) extraction per ~10k-char chunk, kept only if the title is verbatim in the source; cached per document in scripts/output/bibliographies/ (Neon runs make no LLM calls). Matching: DOI, then title similarity ≥0.8 to publications (year ±1), then documents. Still-unmatched citations get a CrossRef DOI lookup (bibliographic search, cached in doi-lookup.json; failures not cached); --add-missing turns looked-up works the Commons lacks into publications (manual/manual_entry, rmbl_research NULL for review; Neon rows take the local id by DOI) — 33 added 2026-11-20. Short titles (<6 words) need trigram ≥0.9 + same year; prefix matches need the same year. Unmatched → unmatched-<target>.csv (publication-record gap list). --dry-run/--target=neon/--no-lookup/--add-missing.
  push-rescued-documents.ts   — Copy the rescue to Neon with LOCAL ids: rescued documents (provenance.discoveryMethod='wayback_rescue'), their documents_rels topic links (sync-databases doesn't carry these), the topics they introduced, tombstones of rescued rows deleted locally, and the checklist-created species. Skips ids Neon already has; moves Neon's documents/topics/species sequences to ≥100M. Needs z-2026-11-12-01 on Neon first. Done 2026-11-18 (721 docs, 787 species). --dry-run.
  load-checklists.ts          — Rescued species checklists (and the stonefly identification key: kind='identification_key', entries parsed from the key pages' titles by keyTaxon(), each linked to its key page via details.page_source_id) → checklists/editions/entries. Input scripts/data/rescue/rmbl-legacy-checklists.json (the rescue repo's parsed species_lists + floristic_records); list metadata, legends, edition rules and MANUAL_NAMES in lib/checklists.ts. Resolution via GBIF backbone (lib/gbif-client.ts; ITIS hangs): same accepted species key = same taxon, so historical synonyms link to existing species; new species are created only for new accepted taxa; birds via GBIF vernacular names (existing species' common names/synonyms are LLM-extracted and NOT matched on). Unresolved/created review CSVs in scripts/output/checklists/; GBIF cache gbif-cache.json. --dry-run/--target=neon/--no-create.

  # Story pipeline (scrape → load → dedup → extract → load extractions)
  dedup-stories.ts            — Story dedup (non-relevant filter, exact title, syndication similarity, RMBL relevance)
  ingest-student-papers.ts    — Ingest one cohort's student papers from the education program's S3 drop (--year=YYYY --source="s3://…/"; one folder per student). Picks each student's final paper (duplicate folders collapsed, PDF over Word), converts Word → PDF with LibreOffice (`brew install --cask libreoffice`), pdftotext in reading order, Claude extracts title/students/mentors/abstract/keywords (title + abstract verified against the text). Senior co-authors (research-plan PIs, known mentors) become mentors; anonymous covers take the student from the folder name; REU students with no mentor take them from the REU abstracts doc, which also becomes the private official roster scripts/data/private/reu-roster-YYYY.csv. Inserts student_paper / rmbl_research=yes / rmbl_owned, publishes PDFs to rmbl-hub-pdfs/publications/student-papers/YYYY/<Last>_<First>.pdf (named by student, not id — ids differ local vs Neon). Idempotent; --dry-run; --target=neon. Then tag-student-authors.ts + generate-embeddings.ts (Neon: DATABASE_URL=$NEON_DIRECT_URL). 2026 cohort: 40 papers.
  ingest-rmbl-stories.ts      — RMBL's own stories from rmbl.org/stories → stories (direct SQL; WordPress REST API, cached in scripts/output/rmbl-org-stories/). The post's series category becomes story_type 'rmbl_*' (lib/rmbl-stories.ts: rmbl_directors_letter, rmbl_science_story, rmbl_voices, rmbl_staff_spotlight, rmbl_field_notes, rmbl_education_story, rmbl_news); month-named series titles get the body headline appended; the excerpt is the summary. Full text is indexed, not displayed — the story page links to rmbl.org. Matched by source_url (insert-only unless --refresh); stubs under 300 chars and tombstoned rows skipped; the monthly "newsletter" post type is only an index of these posts and is not ingested. --dry-run/--cached/--target=neon. Run locally and let sync-stories-to-neon carry the rows. 'rmbl_*' rows are protected in dedup-stories like oral histories. First run 2026-12-17: 275 stories (2015–2026).
  ingest-oral-histories.ts    — Oral-history transcripts → stories (story_type='oral_history'; direct SQL, --dry-run/--target=neon). Input: scripts/output/oral-histories/*.md (header block + "Speaker [t]:" turns — format documented in the script). Unlike news, transcripts ARE displayed (RMBL-owned); source gdoc URL is never exposed publicly.

  # Sync (local ↔ Neon)
  sync-to-neon.ts             — Production sync modes: verify / safe (full and schema removed 2026-12-31)
  migrate.ts                  — Schema migrations with a ledger (schema_migrations), local or --target=neon: status by default, --apply (Neon needs --yes), --bootstrap [--also=…] records the baseline on an empty ledger. See sql/ below.
  sync-databases.ts           — Bidirectional incremental sync with curation-aware merge
  sync-bulk-to-neon.ts        — Targeted sync for SQL-only tables (--only=neighborhoods|entity_mentions|frontiers|planning|references_cited|futures|era_primers|reuse). reuse = dataset_reuse_events + rollups + rmbl_origin (dataset ids remapped via DOI/title; rmbl_origin honors Neon-side curation). entity_mentions covers ALL collections; references_cited is the citation graph.
  sync-publication-children.ts — Push the Payload child tables publications_authors, publications_keywords, publications_editors and publications_mentors to Neon (mentors compared without their per-database serial id). No other sync path covers them (sync-databases walks parent columns; sync-bulk covers custom SQL tables), so they drift — which stayed invisible until authors/keywords entered search_vector and Advanced Search started querying them. Matches on publication id AND title hash (mismatches skipped, never overwritten); per-publication replace, local wins; leaves Neon-only parents alone. --dry-run/--target=neon.
  pull-keyed-edits.ts         — Neon → local pull of admin edits on authors and projects, matched by natural key (authors.author_key; projects.plan_id, else name), never by id (those ids differ local/Neon — same id can be a different person). Takes only fields in Neon's curated_fields; remaps piAuthor via author_key and parent/renews via plan_id; replaces curated item lists (item ids aligned, titles checked); both-sides-curated differences are conflicts, left alone; Neon-only rows listed, not inserted. Authors part (and PI links) blocked until A1's Neon half puts author_key on Neon. Dry run default, --apply (one local transaction), --collection=authors|projects; CSVs in scripts/output/pull-keyed-edits/. Use instead of sync-databases for these two collections.
  sync-replace-entities.ts    — Bulk replace for entity tables (species, places, protocols, concepts, stakeholders) — TRUNCATE+INSERT pattern; needed when canonical IDs shift after a re-cluster.

  decode-docs-export.ts        — Decode a Claude Docs connector export (base64 JSON) into the real file; refreshes docs/RMBL-Knowledge-Commons-Manual.docx

  # Diagnostics
  check-staleness.ts          — Compare timestamps across pipeline stages
  check-neon-schema.ts        — Verify Neon schema after SQL migration
  check-frontier-sync.ts      — Row-count pre-flight for frontiers/planning sync

  # Historical one-shots (status header in file; kept for reference, not part of routine ops)
  fix-author-order.ts         — Repair authors_rels ordering from publications_authors ground truth
  fix-author-splits.ts        — Split false author merges using middle-initial signatures
  fix-primer-citations.ts     — Backfill year-only and arrow-only citations in primers
  relink-primers.ts           — Re-link citation tags in primers (text post-processing, no LLM)
  recover-place-coords.ts     — Recover GNIS place coordinates from Neon after places rebuild
  cleanup-discovered.ts       — On-demand re-filter of discovered publications when filter rules change
  select-experiment-papers.ts — Stratified paper sampling for the VLM extraction experiment
  results-to-markdown.ts      — Convert VLM extraction results.json to Markdown report
  backfill-fr-document-types.ts — One-shot SQL backfill for FR documents missing document_type

  # Setup + export (shell)
  setup-local.sh              — Automated local development environment setup
  backup-caches.sh            — Back up scripts/output/ (minus PDFs, local dumps) + scripts/data/private/ to s3://rmbl-hub-backups/caches/ (`npm run backup:caches`; --dryrun)
  export-database.sh          — Database export for sharing (excludes sensitive tables)

  lib/                        — 25+ shared utility modules (config, claude-api, embedding-cluster, payload-client, record-matching, dedup-keys, curation, author-{parsing,dedup}, doi-utils, eml-parser, pdf-{manifest,extract}, crossref-client, dataset-discovery, publication-discovery, sources, topic-rules, itis-client, types, concurrency, extraction-runner, frontier-snapshots, entity-filter)
  sql/                        — SQL migrations, applied by `scripts/migrate.ts` with a per-database `schema_migrations` ledger (each file once, in filename order, one transaction, stops on first error; an applied file that is later edited is reported, never re-run). New files: `z-YYYY-MM-DD-NN-<name>.sql`. `sql/baseline/` = production schema 2026-12-31 (`schema.sql`, Payload tables included) + `reference-data.sql` (eras, reported_metrics) + `included.txt` (migrations the baseline contains); a fresh DB = baseline → `--bootstrap` → `--apply` (setup-local.sh). `sql/data/` = one-shot data changes (backfills, seeds, eras reshape, marmot merge) — run by hand, never by the runner. `sql/queries/` = analysis queries.
  __tests__/                  — ~15 test files (272 tests) covering core libs (author/crossref/topic/sync/discovery) and a few service-layer paths. New pipeline scripts (cluster/describe/extract LLM-driven) are intentionally untested at the call level due to LLM dependency.

public/
  robots.txt                 — Crawler policy (allows GPTBot, ClaudeBot, PerplexityBot)
  llms.txt                   — LLM discovery index with API docs and collection stats
  rmbl-logo.jpg              — RMBL logo for site header

mcp/                         — MCP server for AI assistant access (10 tools, stdio transport)
  src/index.ts               — Server setup with tool registration
  src/client.ts              — HTTP client for REST API v1

specification/               — Project specs (functionality + implementation variants)
  roadmap.md                 — Living near-term roadmap (check before proposing new arcs)
```

## Shared Libraries (`scripts/lib/`)

- `config.ts` — All API endpoints, paths, credentials, rate limits; loads `.env` (via `env.ts`) on import
- `env.ts` — `.env` loader shared by `config.ts` and `db.ts`; the shell wins, and `openDb` says when a connection string came from the shell
- `db.ts` — `openDb({ target, write, yes })`: local must be localhost, Neon must not; prints the host; a Neon write needs `--yes`; `transaction()`; `maskUrl`; `resolveDatabase().libpqUrl` for psql. **New scripts use this, not their own `new pg.Pool`**; old ones convert when touched (see `scripts/lib/README.md`)
- `cli.ts` — `parseCli` on `node:util` parseArgs: `--help`, unknown flags rejected, `db: true` adds `--target/--dry-run/--yes`; `intFlag`, `listFlag`. Replaces hand-rolled `split('=')[1]` parsing (which truncates values containing `=`)
- `types.ts` — `NormalizedPublication`, `NormalizedDocument`, `NormalizedDataset`, etc.
- `payload-client.ts` — Payload REST API auth, CRUD, pagination. `patchRecord(..., { pipeline: true })` opts out of curation tracking.
- `concurrency.ts` — `runConcurrent()`, `runBatch()`, `sleep()`
- `record-matching.ts` — Tiered record matching (DOI, title similarity, ORCID, name) + field merge logic
- `curation.ts` — `curatedSafe(col, expr, fieldName?)` and `curatedSkipClause(cols)` helpers for building SQL UPDATEs that respect per-row `curated_fields`. Pass `fieldName` for relationship columns, where the Payload field is not a plain camelCase of the column (`renews_project_id` → `renewsProject`)
- `csv.ts` — RFC 4180 CSV parser (`parseCsv` / `readCsvFile`). Handles quoted fields containing newlines, which the ad-hoc line-splitters in `seed-places-gnis.ts` and `ingest-manual-pdfs.ts` do not; `readCsvFile(path, 'windows-1252')` for Salesforce exports
- `dedup-keys.ts` — `extractKeys(collection, doc)` + `matchesAnyTombstone(keys, tombstones)` for the duplicate-tombstones flow
- `crossref-client.ts` — CrossRef + Unpaywall API queries (strict/relaxed modes, bibliographic search, work by DOI). All requests go through one pacer (CrossRef allows 1 req/s) with retries; a failed lookup returns `error` — don't record it as "no DOI"
- `topic-rules.ts` — 40 thematic topic categories + matching helpers
- `dataset-discovery.ts` — Dataset dedup, normalization, and license helpers
- `publication-discovery.ts` — Publication dedup, OpenAlex/CrossRef normalization, abstract reconstruction
- `author-parsing.ts` — Author string parsing, creator names, initials expansion
- `author-dedup.ts` — ORCID + name-based author deduplication
- `doi-utils.ts` — DOI extraction and Jaccard title similarity
- `sources.ts` — Fetch logic for all 3 external data sources
- `eml-parser.ts` — EML XML metadata parser (DataONE, ESS-DIVE)
- `pdf-manifest.ts` — PDF pipeline state tracker (resumable)
- `pdf-extract.ts` — Digital + OCR text extraction with quality scoring

## Security

- **Access control**: All collections use `publicReadAuthWrite` (public read, authenticated create/update/delete)
- **SQL injection**: All queries use parameterized values (`$1`, `$2`); dynamic identifiers escaped
- **XSS prevention**: No `dangerouslySetInnerHTML`; search highlights rendered as safe React elements
- **URL validation**: All database-sourced URLs validated (`isHttpUrl`) before rendering in `href` attributes
- **DOI/ORCID validation**: Format-checked before constructing external links
- **Input validation**: Search API enforces query length limit (1000 chars), type filter allowlist, safe parseInt
- **Error handling**: Internal error details suppressed in API responses
- **Secrets**: `.env` gitignored; no hardcoded credentials; admin password required via env var
- **PAYLOAD_SECRET**: 32-char minimum enforced in production, 16 in development
- **S3 storage**: Only enabled when all three credentials (bucket, access key, secret key) are present
- **Rate limiting**: Per-IP sliding window on /api/v1/* (60/min general, 10/min expensive, 15/hr flags)
- **Security headers**: X-Content-Type-Options, X-Frame-Options, Cache-Control on /api/v1/*
- **Content flags**: Anonymous submission with input sanitization, duplicate detection, reporter PII excluded from public API

## Curation & Deletion

The admin curation workflow is three connected pieces:

### Flags collection (`content-flags`)
- Backed by `content_flags` table; managed in the Payload admin under "Curation > Flags".
- Public POST `/api/v1/flags` writes anonymous reports (rate-limited 5/hr/IP, no admin auth).
- Per-item **Flags** sidebar widget on every flaggable collection edit page; lists open flags with status badges + link to the flag record. Component: `src/admin/components/FlagsForItem.tsx`.
- `beforeChange` hook auto-stamps `resolvedAt` / `resolvedBy` when status transitions to `resolved` or `rejected`.

### Cell-level curation tracking
- Every curatable table has a `curated_fields jsonb` column (a JSON array of camelCase Payload field names). Default `'[]'`.
- A shared `beforeChange` hook (`src/collections/shared/curationHook.ts`) diffs incoming `data` against `originalDoc` and adds/removes field names from the array. Clearing a field to null/empty *removes* it from the array — that's the "release back to pipeline" semantic.
- Sidebar widget `src/admin/components/CuratedFields.tsx` lets admins release a cell with a × button; the widget mutates form state, save persists it.
- Per-collection allowlists in `src/collections/shared/curatableFields.ts` mirror the static `curatedFields` config in `scripts/sync-databases.ts`. Keep them in lockstep.
- **Pipeline writes must opt out** of the hook with `?context[pipeline]=true` (or `patchRecord(..., { pipeline: true })`) so they don't falsely mark fields as admin-curated.
- Pipeline SQL UPDATEs respect curation via two helpers in `scripts/lib/curation.ts`:
  - `curatedSafe(col, expr)` — wraps a SET assignment in a CASE that preserves the existing value when curated. Use for multi-column updates.
  - `curatedSkipClause(cols)` — `AND NOT (curated_fields ?| array[...])` for single-column writes.
- Sync (`scripts/sync-databases.ts`) consults per-row `curated_fields` from both sides in `mergeRecord`; a side that has asserted a cell wins for that cell. The `curated_fields` array itself is unioned, so curations propagate both directions.

### Student-author tags
- Per paper × author in `publication_student_authors` (custom SQL; keyed on the author registry display name). Written by `tag-student-authors.ts` / `tag-reu-authors.ts`; feeds /metrics.
- Admins curate them from the publication's author list: each author row has a **virtual** `studentProgram` select (`src/collections/shared/studentAuthors.ts`) filled from the table on read (logged-in users only — per-author REU status derives from the private roster) and written back on save as `curated = true` rows, only for authors whose value changed. Not stored on `publications_authors`, which `sync-publication-children` replaces on every push.
- Options: Not a student (`none`), Student author (non-REU) (`student`), Student author (REU) (`reu`). The structural seeds `student_paper` / `thesis` display as non-REU and are compared by displayed value, so saving a paper doesn't rewrite them.
- `none` ("Not a student") is a stored negative so a wrong auto-tag isn't recreated; metrics exclude it. Clearing the select deletes the row (releases it to the pipeline).
- Curated rows are made where the admin is used (normally Neon); the tagging scripts preserve them on either DB.

### Student-author checking (admin)
- Publications sidebar: **Undergraduate author** (public, curatable tri-state — drives "# Pubs with Student Authors" and the `?undergrad=yes` search filter), **REU author** (read-only, logged-in only), and a **Student evidence** panel (`src/admin/components/StudentEvidence.tsx` ← `GET /api/publications/:id/student-evidence`, `src/collections/shared/studentEvidence.ts`, 401 unless logged in) listing each student tag and why it exists. Nothing public lists students.
- Student papers also get curatable **Student level** / **Student program** selects; marking a listed author "Not a student" on the paper's author list takes them off its student list (classify-student-papers and its `--sync-neon` both apply admin per-author choices).
- Check a year's figure: Publications list → filter year + RMBL research = Yes + Undergraduate author = Yes + type article/chapter/book.

### Duplicate tombstones
- Schema: `duplicate_tombstones(collection, keys jsonb, deleted_by, deleted_at, notes)`. Not a Payload collection — pure SQL.
- A `beforeDelete` hook on Publications, Datasets, Documents, Stories (`src/collections/shared/tombstoneHook.ts`) snapshots the row's identifying keys before Payload removes it.
- Key shapes per collection (mirrored in `scripts/lib/dedup-keys.ts::extractKeys`):
  - publications: doi (lowercased), title, year
  - datasets: doi (lowercased), title
  - documents: source_url, title
  - stories: source_url, title
- Pipeline loaders (`load-to-payload.ts`, `load-stories.ts`) load tombstones at start and skip incoming records matched by `matchesAnyTombstone`. Match rules:
  1. Exact lowercased DOI
  2. Exact source_url
  3. Title similarity > 0.9 (with year within ±1 for publications)
- Deleted items return 404 on their public URLs (no redirect to a canonical record). No "undo merge" path; restore from Neon PITR if a delete was a mistake.
- Inspect / clear:
  ```sql
  SELECT id, collection, keys, deleted_at FROM duplicate_tombstones ORDER BY deleted_at DESC;
  DELETE FROM duplicate_tombstones WHERE id = <n>;  -- lets the pipeline reintroduce
  ```

## Knowledge Commons manual

- The user-facing manual (admin editing + back-end operations) is a living Claude Doc: https://claude.ai/artifact/MsScCBjFAJgUrYkHv3wdtA (doc id `a901be10-2f11-4108-8806-38b2d75291d7`, tab `23737473-2ba2`). The shareable copy is `docs/RMBL-Knowledge-Commons-Manual.docx`.
- **Keep them in step:** a change that alters anything the manual describes — admin fields or workflow, the refresh order, the push sequence, backups, the do-not-run list, store locations — updates the doc (Claude Docs connector) and re-exports the .docx in the same PR: `export` (format docx, paper letter) → `npx tsx scripts/decode-docs-export.ts <saved export> docs/RMBL-Knowledge-Commons-Manual.docx`.
- The repo is public: the manual must stay free of credentials, connection strings and personal data.

## Git Workflow

See `docs/git-workflow.md` for branching, stacking, and merging patterns. Short version: one PR per craft arc (not per spec micro-version), squash earlier commits before opening a dependent PR, retarget descendants before merging the base or they'll auto-close. Always `--force-with-lease`, never `--force`.

## Common Pitfalls

- Scripts that write to Payload (`load-to-payload.ts`, `manage-topics.ts`, `build-authors.ts`, `load-fulltext.ts`, `crosslink-datasets.ts`, `seed-projects.ts`, `assign-projects.ts`) require `npm run dev` running
- The `pdf-parse` npm package is NOT used — text extraction uses system `pdftotext` from poppler
- Topic IDs in Payload are numeric — pass numbers not strings to relationship fields
- The Payload REST API with very large OR queries (>50 clauses) may silently return 0 results
- `scripts/output/` is gitignored — regenerate by running the scraper scripts
- `match-references.ts` writes directly to PostgreSQL (`references_cited` table), not through Payload
- GROBID reference extraction requires Docker: `docker run --rm -d -p 8070:8070 lfoppiano/grobid:0.8.1`
- `generate-embeddings.ts` requires `VOYAGE_API_KEY` environment variable
- `build-authors.ts --load-payload` clears and rebuilds all authors — safe to re-run but destructive
- Projects table created manually via SQL (`scripts/sql/add-projects.sql`), not via Payload push
- **`projects.renews_project_id` is excluded from `sync-databases.ts`** — it holds a `projects.id`, and those diverge between local and Neon. Production gets its renewal chains from `ingest-research-plans.ts --target=neon`, which recomputes them from `plan_id`. (`parent_project_id` has the same hazard and is *not* yet excluded — it syncs raw.)
- **Legacy plans (`LEGACY-*`) have no paper/dataset assignments on purpose** (`auto_discovery_enabled = false`): `assign-projects.ts` attaches a PI's whole career to every plan they filed. Paper linking is being redesigned around research programs (clusters of plans by investigator group); until then, don't turn auto-discovery back on for them
- **`projects.pi_author_id` is excluded from `sync-databases.ts`** (author ids diverge local/Neon) — production gets PI links from `link-plan-pis.ts --target=neon`. Author pages list only projects linked this way (no name matching)
- `ingest-research-plans.ts` leaves alone any existing project with no counterpart in the plan export (pre-2022 filings, non-plan projects) and lists them in its report rather than marking them completed
- `sync-databases.ts` requires `NEON_DIRECT_URL` environment variable
- **`scripts/data/private/` is gitignored and holds student PII** (REU roster, REU pub list). The repo is public — never move those files out of it or commit derived per-student lists. Only aggregate reference data (e.g. `reported_metrics`) belongs in git
- **Schema changes go through `scripts/migrate.ts`** (ledger since 2026-12-31). The old `sync:schema` replayed every file and swallowed errors; replaying `sql/data/reshape-eras.sql` + `split-1970s-1980s.sql` re-creates the 1970s/1980s eras with new ids and no primers. Never run `sql/data/` files as migrations; never edit an applied migration — add a new one.
- **Checklist species ids**: `checklist_entries.species_id` holds a species id, and `load-checklists.ts` creates species — run it per database (`--target=neon` resolves against Neon's own species) rather than copying entries raw, and re-run it after `sync-replace-entities` replaces species. Species browse shows species with mentions OR checklist entries.
- **Refresh hazards (mapped 2026-09-27)**: `build-authors --load-payload` deletes + rebuilds the whole author registry from April JSON, reassigning every id and losing the incident repairs (refuses without `--i-understand-this-deletes-all-authors`; `pipeline.ts` runs it only with `--rebuild-authors`); `load-frontiers.ts` TRUNCATE…CASCADE takes the grounded frontiers + planning items; `cluster-concepts/protocols/stakeholders` delete every mention of their type and reassign ids — all three refuse to write without their `--i-understand-…` force flag; `sync:full` was removed (2026-12-31); re-running `detect-communities` + `load-neighborhoods` repurposes neighborhood ids and cascades away frontier links. `sync-bulk-to-neon` raw-copies entity/item ids (run `sync-replace-entities` first and verify id alignment) and its neighborhoods/frontiers/planning sections must go together. Oral histories (story_type='oral_history') are excluded from story extraction, species backfill and dedup.
- **`documents.provenance` is SQL-only** (`z-2026-11-12-01`), written by `load-to-payload.ts`'s post-load UPDATE for legacy-website docs (fills NULLs only, so re-runs backfill), and synced to Neon via `pipelineFields`. The legacy docs' 7 topics are registered in `topic-rules.ts` (group "RMBL Institutional"). The loader creates registered topics that are missing, but never unregistered ones: `manage-topics.ts --organize-only` re-parents any unregistered parentless topic
- `load-to-payload.ts` has incremental dedup (DOI + title+year for publications, DOI + title for datasets) plus a tombstone check that skips records matching `duplicate_tombstones` — safe to re-run
- **Pipeline writes that go through Payload REST must pass `{ pipeline: true }` to `patchRecord`** — otherwise the curation hook treats the script's writes as admin edits and falsely marks fields as curated. The flag adds `?context[pipeline]=true` which the hook checks.
- **`curated_fields` stores camelCase Payload field names**, not snake_case DB column names. `curatedSafe`/`curatedSkipClause` handle the conversion internally; if you write raw SQL against the column, remember to query for camelCase.
- **Admin delete = tombstone**: any delete on Publications/Datasets/Documents/Stories writes a `duplicate_tombstones` row before removal. If you delete a row for some non-duplicate reason and want the pipeline to reintroduce it, `DELETE FROM duplicate_tombstones WHERE id = <n>` after the fact.
- `/search` has three query paths: FTS (text query, no filters), advanced SQL (any Advanced Search field — publications only, composes text + fields properly), and Payload (browse with filters). The Payload path degrades a text query to `title ILIKE`, so prefer routing new combined text+filter work through `src/services/publication-query.ts` rather than extending it. Documents (count, documents view, documents share of "All") go through `src/services/document-query.ts` instead: Payload sorts `date_original DESC` with NULLs first, which put the ~700 undated documents on top; it also provides the `?source=` filter (sustainable-library / federal-register / rmbl-website), whose SQL predicates mirror `lib/document-source.ts`
- Pipeline scripts auto-load `.env` via `config.ts` import — no need for manual `source .env`
- Stories collection created manually via SQL (`scripts/sql/add-stories.sql`), not via Payload push
- Stories full text is stored for search indexing but NOT displayed on detail pages (copyright)
- `load-stories.ts` loads from 4 JSON sources in `scripts/output/` — run scrapers/parsers first
- `dedup-stories.ts` should be run after every story load to remove syndication duplicates
- LexisNexis articles require institutional auth — links are Lexis API URLs, not publicly accessible
- Story ingestion pipeline: scrape/parse → load → dedup → extract entities
- Run `npx tsx scripts/check-staleness.ts` after data changes to see what needs rebuilding

## MCP Server Architecture

Two MCP server implementations:
- **Remote (Streamable HTTP)**: `POST /api/mcp` — stateless, runs on Vercel serverless, no install needed. Users add URL as a Custom Connector in Claude Desktop.
- **Local (stdio)**: `mcp/` package — for development or when users want to run locally.

Both share the same tool definitions via `src/app/(frontend)/api/mcp/server.ts`, which calls the REST API v1 internally. **The two implementations must stay in lockstep** — when adding a tool to the remote server, mirror it in `mcp/src/index.ts` and add a matching method on `mcp/src/client.ts`. Tool count is currently 10 (search, get/list pairs for publications/datasets/documents/entities/neighborhoods/frontiers, plus find_related and explore_neighborhood).

**OpenAI/ChatGPT compatibility**: Not currently supported. OpenAI requires the old SSE transport (`/sse/` endpoint with long-lived GET connections), which is incompatible with Vercel serverless (function timeout limits). Will add support when OpenAI adopts the Streamable HTTP standard. ChatGPT users can use the REST API directly with `?format=text`.

**Tool naming**: Our tools use descriptive names (`search_rmbl`, `get_publication`, `explore_neighborhood`) optimized for Claude. OpenAI requires generic `search`/`fetch` tool names. If OpenAI support is added, a separate endpoint with adapted tool names would be needed (dual-endpoint approach, not renaming existing tools).

## Rebuild Strategy

When to do a **full rebuild** (graph + communities + primers):
- Adding a new collection type (e.g., stories) — changes graph structure fundamentally
- Major entity extraction run (>1K new entity mentions) — shifts co-occurrence patterns
- Changing edge weights or graph construction logic
- Community re-detection invalidates ALL existing primers (community IDs are non-deterministic)

When **incremental** is sufficient:
- Adding <100 new items to an existing collection
- Fixing metadata (authors, dates, summaries)
- UI/API changes, frontend-only work

Full rebuild order:
```bash
# 1. Entity graphs (species, concepts, protocols, places, authors, publications, datasets)
npx tsx scripts/build-explore-graph.ts
npx tsx scripts/build-collection-graph.ts

# 2. Unified graph + research-only variant
npx tsx scripts/build-unified-graph.ts
npx tsx scripts/build-unified-graph.ts --exclude-docs --output=unified-research.json

# 3. Community detection (invalidates all primers!)
npx tsx scripts/detect-communities.ts

# 4. Community descriptions + neighborhoods + layouts
npx tsx scripts/describe-communities.ts
npx tsx scripts/load-neighborhoods.ts
npx tsx scripts/layout-neighborhoods.ts

# 5. Primers (most expensive step — ~$4 with Opus for 75 neighborhoods)
npx tsx scripts/generate-primers.ts --limit=100 --model=opus
```

**IMPORTANT**: Community detection (step 3) assigns new community IDs each run. All existing primers become invalid because they're attached to neighborhood rows by ID. Always regenerate primers after re-detecting communities.

## Environment Variables

Required in `.env`:
- `DATABASE_URL` — PostgreSQL connection string
- `PAYLOAD_SECRET` — encryption key (32+ chars in production)
- `PAYLOAD_ADMIN_PASSWORD` — admin password for pipeline scripts (no default; required)

Required for sync:
- `NEON_DATABASE_URL` — Neon pooled connection string (for sync-to-neon.ts)
- `NEON_DIRECT_URL` — Neon direct connection string (for sync-databases.ts)

Optional:
- `PAYLOAD_ADMIN_EMAIL` — admin email (default: ikb@rmbl.org)
- `VOYAGE_API_KEY` — Voyage AI API key (for embedding generation)
- `ANTHROPIC_API_KEY` — Anthropic API key (for VLM extraction experiment)
- `CROSSREF_MAILTO`, `UNPAYWALL_EMAIL`, `OPENALEX_MAILTO` — polite API pool emails
- `OPENALEX_API_KEY` — OpenAlex API key (secret; raises the daily quota to 10K credits, a search costs 10). Without it, a full `discover-publications` run hits the anonymous quota
- `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`, `S3_ENDPOINT` — production file storage
