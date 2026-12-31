# Roadmap — RMBL Knowledge Commons

Living document. Near-term priorities first (added 2026-08-26, internal-metrics + archival arc), then previously queued work. Each item notes what already exists in the codebase so implementation starts from the right place.

---

## Near-term priorities (2026-08)

### 1. "RMBL Research" flag on publications

**Why:** "RMBL paper" is currently only inferable from provenance (`data_source = 'rmbl_database'`, 3,988 rows vs 864 `discovered`). The legacy Pubs Database shuts down ~2026-09, after which provenance stops being a usable proxy — new RMBL papers will all arrive via discovery.

**Approach:**
- Add `rmbl_research boolean` to `publications` (z- migration + Payload checkbox field).
- One-shot seed: `TRUE` for all `data_source = 'rmbl_database'`; discovered papers default `NULL` (= unreviewed) so the admin queue is visible, with a triage pass over the 864.
- Add to `curatableFields` + sync `curatedFields` so admin decisions stick against pipeline runs.
- Discovery pipeline (`discover-publications.ts`) sets it heuristically where confident (e.g. RMBL affiliation string in OpenAlex authorship) and leaves it unset otherwise.
- Surface as a search facet and on detail pages.

**Effort:** ~1 day + triage time. **Blocks:** item 4 dashboard.

### 2. Publications ↔ Projects in the filtering interface

**Why:** Projects (118) already auto-assign items (`assign-projects.ts`; `projects_rels.publications_id` exists), but the association is invisible in the Publications browse/search flow and can't be hand-tagged from the publication side.

**Approach:**
- Add a `projects` relationship (or join field) on the Publications admin edit view so manual tagging happens where curators already work; keep `assign-projects.ts` as the bulk path with curation-aware writes (assignments an admin made must not be clobbered — extend `curated_fields` semantics or mark manual rows in `projects_rels`).
- Add a Projects facet to `/search` (type filter allowlist + parameterized join) and the publications browse page.
- Show project chips on publication detail pages (author pages already have project cards to crib from).

**Effort:** 1–2 days. Manual-vs-pipeline assignment provenance is the design decision to settle first.

### 3. Student-author tagging

**Why:** Needed for metrics (item 4) and to make RMBL's education mission visible. Student status is per-publication (a 2005 REU student may be a PI by 2015), so this belongs on the author–publication link, not the author record.

**Approach:**
- Add role metadata to `authors_rels` (e.g. `is_student boolean`, `student_program varchar` — REU/RA/thesis/other) via migration.
- **Auto-detection seeds:** `publication_type IN ('student_paper','thesis')` → author(s) are students (1,559 + 354 rows); `publications_mentors` implies mentored (student) work; thesis metadata. 
- **REU specifically:** no signal exists in the DB today — needs an external roster (RMBL admin records of REU cohorts by name + year) matched against the authors registry, or acknowledgment-text detection ("REU", "Research Experience for Undergraduates") where full text exists. Roster is the reliable path; flag which source we can get.
- **Manual curation:** admin UI on the publication edit page (author list with student checkboxes); curation-tracked.

**Effort:** 2–3 days + roster acquisition. **Blocks:** item 4 dashboard (REU metric).

### 4. Internal metrics dashboard

**Why:** RMBL needs longitudinal numbers for reporting: RMBL publications over time, REU-student publications, publications with student authors.

**Approach:**
- New page (e.g. `/metrics` or `/about/metrics`) — server component + simple SQL aggregates by year; no new infrastructure. Charts client-side (lightweight; no heavy charting dep — SVG bars or small lib).
- Metrics: count by year × {`rmbl_research`, has-student-author, REU-student-author}, plus type breakdown; CSV export for board decks.
- Decide public vs auth-gated (public seems fine — it's aggregate counts; flattering numbers are outreach).

**Effort:** 1–2 days once items 1 + 3 land. **Depends on:** 1, 3.

### 5. PDF redistribution rights audit

**Why:** We host/serve PDFs acquired through several pipelines (Unpaywall OA links, Semantic Scholar OA, institutional-repository downloads, technician-acquired worklist PDFs, legacy Pubs DB uploads). We need confidence that everything served is something we may redistribute.

**Approach:**
- Inventory pass: for every publication/document with a served file (vs external link), record rights basis — OA license from Unpaywall/OpenAlex (`license` field), publisher policy, RMBL-owned (theses/student papers), author-deposited, or **unknown**.
- Script: `audit-pdf-rights.ts` producing a CSV worklist of unknowns, mirroring the existing `export-pdf-worklist.ts` pattern; store outcome in a `pdf_rights_basis` column.
- Remediation: unknowns flip to metadata-only (external link, no served blob) — the `pdfRestricted` flow (indexed-but-not-served) already exists on documents for exactly this and can extend to publications.
- Note: stories full text is already stored-not-displayed for copyright; this closes the same loop for PDFs.

**Effort:** ~1 day scripting + review passes. High priority — do before the legacy DB shutdown removes upstream provenance answers.

### 6. Multimedia in Stories (oral histories + archival material)

**Why:** RMBL oral history recordings (audio/video) and potentially scanned archival photos need a durable public home; Stories is the natural surface.

**Approach (phased):**
- **Storage:** Payload Media collection + S3 upload adapter already exist (S3 currently conditional on env creds — enable in production). Video/audio via S3 + native HTML5 players first; only reach for a streaming service if file sizes demand it (keep costs small-org appropriate).
- **Schema:** extend Stories with a media relationship + new `story_type` (e.g. `oral_history`, `archival`); scanned photos may fit Stories or warrant a light "Archive items" collection — decide when we see the material.
- **Search:** transcripts are the searchable text — transcription pass (Whisper or similar) into `full_text`, displayed alongside the player (unlike news-story text, we own these, so transcripts are displayable).
- **Rights/consent:** oral histories need release forms tracked (ties into item 5's rights-basis pattern).

**Effort:** 3–5 days for audio-first MVP (storage + player + transcript search); photos/video after.

### 7. Automated discovery of RMBL-scientist media (YouTube pilot)

**Why:** RMBL scientists' talks, seminars, and interviews are scattered across YouTube (TEDx, department seminars, podcasts, lab chats) with no collation. A volunteer hand-compiled links for 7 prominent RMBL scientists — that set is the training/eval ground truth for building automated search-and-collate.

**Ground truth:** `specification/media-discovery/youtube-ground-truth.json` — 91 unique videos across Blumstein (44), Harte (24), Inouye (15), Irwin (5), Armitage / Breckheimer / Campbell (1 each), each mapped to their `authors` registry id (2026-08-27).

**Approach (phased):**
- **Pilot — evaluate discovery:** script queries the YouTube Data API per author (name + disambiguating terms: "RMBL", affiliation, topic keywords from their publication record), scores candidates (channel authority, title/description match against the author's known topics/embeddings), and measures precision/recall against the ground truth. The hard problem is disambiguation (common names, homonyms) — the per-author publication embeddings we already generate are the natural relevance signal.
- **Tune** on the two deep sets (Blumstein 44, Harte 24); hold out Inouye/Irwin for testing.
- **Productize:** a `discover-author-media.ts` pipeline script over the full 7,512-author registry (rate-limited, likely restricted to authors above a work-count threshold), landing candidates in a review queue rather than auto-publishing — same candidate → curation pattern as entity extraction.
- **Surface:** media list on author detail pages; ties into item 6's Stories/multimedia schema (external embeds first — no storage/rights burden for YouTube-hosted content; only archival material we own gets ingested).
- **Beyond YouTube** (later): same pattern over podcast indexes, institutional video platforms, Internet Archive.

**Effort:** 2–3 days for the pilot evaluation; productizing depends on pilot precision. **Synergy:** shares schema with item 6; author-page surfacing is independent of it.

### Suggested sequencing

1 → 3 → 4 (metrics arc, in dependency order), with 5 early and independent (do before Pubs DB shutdown). 2 is independent, any time. 6 is its own arc — start with an audio pilot when content is in hand. 7's pilot is cheap and self-contained — good volunteer-momentum project; its productization should follow 6's schema decisions.

---

## Datasets (added 2026-12-17)

Datasets are the least-developed collection relative to what is already extracted for them. State at the year-end 2026 refresh (local): 1,578 datasets; 1,510 with measured variables (2,826 distinct), 1,166 with a DOI, 1,042 with a download link, 1,008 with data-collection years, 767 marked RMBL origin (315 unreviewed), 669 with a spatial extent, 460 with a linked companion paper. Of the 572 RMBL-origin datasets with a DOI (the R-rate denominator), 244 show external re-use and 82 independent re-use. The browse page has place / method / taxon / keyword / format / license / repository facets, a data-years range, and citation + coverage sorts.

### D1. Clean the base

**Why:** Everything below is undermined by duplicate rows and unreviewed provenance. 118 dataset DOIs have more than one row (207 extra copies, created Apr–Sep 2026), which shows as repeated entries in related works and inflates counts. 315 datasets have no `rmbl_origin` decision and there is no review queue for them. GCMD keywords render with escaped characters (`&#x3E;`) and junk values (`CATEGORICAL:NONE`) on detail pages.

**Approach:**
- Dedup script for datasets keyed on lowercased DOI: keep the row with curation, links and mentions (lowest id as tie-break), re-point `datasets_rels`, `projects_rels`, `entity_mentions`, `dataset_reuse_events` to the survivor, then delete the rest through the tombstone path. Dry-run report first; run per database, after checking that the duplicate rows carry the same ids on Neon.
- Find out why discovery re-created them: `discover-datasets.ts` dedups against its JSON caches, not the database (same trap as publications — the loader's DOI check should have caught these; check `load-to-payload.ts --collection=datasets`).
- Triage queue for `rmbl_origin IS NULL`, sorted by `rmbl_origin_score`, in the admin list view (the field and score already exist on the Datasets sidebar).
- Fix GCMD rendering: decode entities and drop placeholder paths at display time (or at extraction, then `--sync-neon`).

**Effort:** 1–2 days + triage time. **Blocks:** D2 counts, D4 gap reports.

**Status (2026-12-30):** dedup done locally — `scripts/merge-duplicate-datasets.ts` (plan from local by DOI → `scripts/output/dataset-dedup/plan.csv`, applied per database in one transaction): 206 copies merged into 117 keepers, 1,578 → 1,372 datasets; one group kept apart (SDP R2D011/R2D012 share a source DOI). Neon dry run clean; the Neon merge + `z-2026-12-30-01-datasets-unique-doi.sql` wait on the runbook in `scripts/output/dataset-dedup/`. Root cause: every copy was created 2026-04-03 to 2026-04-08, before the loader's DOI/title dedup landed (8d6b15d) — not ongoing; the unique index now makes a regression fail loudly. GCMD/keyword tags render decoded with the `CATEGORICAL:*` marker stripped (`lib/tag-label.ts`). Origin queue: Datasets list shows RMBL origin + score; filter "RMBL origin — does not exist", sort by score. 307 left to review (scores are all 1–2, so the score barely orders them).

### D2. Show re-use on dataset pages

**Why:** `dataset_reuse_events` holds 3,795 events (OpenAlex citing works, companion-paper forward citations classified by an LLM, internal links), but the only public surface is the aggregate on `/metrics`. A dataset's own page says nothing about who used it, and browse cannot sort or filter by re-use. This is phase 3 of `specification/dataset-reuse-design.md`.

**Approach:**
- Detail page: a "Used by" list (citing work, year, channel, independence class — same group / collaborators / independent), linking to the publication when it is in the Commons. Keep the caveat from the design note visible: counts are a lower bound.
- Browse: a re-use sort and a "re-used independently" chip, from the existing rollup columns (`reuse_external_count`, `reuse_independent`).
- API v1 + MCP: include re-use in `datasets/[id]` (keep the two MCP servers in lockstep).
- Remaining phase-3 items: time-to-first-reuse on `/metrics`; a full-text sweep for named long-term series cited without a DOI ("the Gothic phenology record").

**Effort:** 1–2 days for the surfaces; the named-series sweep is its own ~1 day with a small LLM spend. **Depends on:** D1 (duplicates split re-use across copies).

### D3. Map-based discovery

**Why:** 669 datasets have a spatial extent and 173 SDP products deep-link to the SDP Browser, but the Commons has no way to ask "what data exist for this place". Place facets (from entity mentions) are a text proxy, not a spatial query.

**Approach:**
- `/datasets/map`: MapLibre GL (the pattern from `SDP_browser` / `bloom_forecast_vis`) drawing dataset extents; click or draw a box to filter; results list shares the browse page's facets.
- Spatial filter in SQL on the stored extents (bounding boxes; no PostGIS needed at this size — add it only if polygon extents arrive). Carry CRS explicitly: extents are WGS84 lon/lat, SDP rasters are EPSG:32613.
- Backfill extents for the 909 datasets without one: EML / DataCite geoLocation where present, else the centroid or bounding box of the dataset's linked places (label these as derived, lower confidence).
- Dataset detail: small extent map next to the existing "Explore in SDP Browser" link.

**Effort:** 3–4 days. Static tiles + client-side filtering first; no new always-on infrastructure.

### D4. Close the gap list

**Why:** Two measurable gaps. (a) 149 dataset DOIs are cited in the full text of papers in the Commons but are not in the Datasets collection (`crosslink-datasets.ts` reports them; top prefixes are EDI `10.6073/pasta`, figshare, Dryad, `10.21952/wtr`, Zenodo). (b) Of 668 RMBL-research articles published since 2015, 205 have a linked dataset; for the rest we cannot tell "no data published" from "data not linked".

**Approach:**
- Extend `discover-datasets-from-vlm.ts` (DataCite lookup by DOI) to take the crosslink report's unmatched DOIs as input; load through the normal path (tombstones, `rmbl_origin` scoring, variable extraction), then re-run `crosslink-datasets.ts`.
- Clean the DOI extraction in `crosslink-datasets.ts` first: the unmatched list contains truncated prefixes (`10.6084/m9`) and DOIs with stray zero-width characters.
- A "papers without data" worklist (CSV, by year and PI) for RMBL-research articles with full text and no dataset link — an input for data-management outreach, and a candidate figure for `/metrics`.
- 2026 student-paper datasets remain deferred: each needs the student's consent (EDI metadata docs).

**Effort:** 1–2 days. **Depends on:** D1 (so new loads do not add to the duplicates).

### D5. Variable-level search

**Why:** `extract-dataset-variables-llm.ts` already gives each dataset its measured variables, evidence-gated units, GCMD Science Keyword paths, data-collection years, ongoing flag and temporal resolution (1,136 with a resolution). Today that is one facet on the browse page. The question scientists actually ask — who measured soil moisture, where, over which years, at what resolution — needs the variables as the entry point.

**Approach:**
- `/datasets/variables`: browse by GCMD hierarchy (topic → term → variable) with dataset counts; a variable page lists datasets with years covered, resolution, units, place and repository, sortable by record length.
- Normalise variable names: 2,826 distinct strings need clustering to a controlled list (GCMD path as the key where one exists; embedding clustering for the rest — additive, same pattern as `backfill-candidate-mentions.ts`, never the destructive re-cluster).
- Coverage view per variable: a years-by-dataset strip chart, which also exposes gaps in long-term records.
- API v1 + MCP: `variable=` filter on dataset search, so assistants can answer the same question.

**Effort:** 3–5 days; the normalisation is the uncertain part. **Synergy:** with D3, a variable + place + years query covers most data-discovery questions.

### Suggested sequencing

D1 first (it blocks honest counts everywhere). D2 next — the data exist and only need a surface. D4 is cheap once D1 is done. D3 and D5 are the larger builds and are independent of each other; D5 has the more distinctive payoff, D3 the more familiar one.

---

## Author registry (added 2026-12-18)

The registry cannot be updated incrementally. Its only build path is `build-authors.ts --load-payload`, which deletes and rebuilds every author and reassigns every id (on the do-not-run list since the September 2026 incident). New papers therefore get an author list (`publications_authors`) but no registry links (`authors_rels`): they show their authors on their own page and are found by author-name search, but appear on no author page and in no work count. State at the year-end 2026 refresh (local): 8,366 authors, 1,196 with an ORCID; 1,132 publications with author lists and no registry links (927 added September, 32 November, 173 December), 83 of them marked RMBL research.

Four gaps make the registry fragile:

- **No durable identity.** Without an ORCID, an author is identified only by a database id (which differs between local and Neon for some rows — a by-id push would insert duplicates) or a display name (which changes).
- **Merge and split decisions are not stored.** Nothing records that two name forms are one person, or that two people share a name, so a rebuild or a new matcher can undo curation.
- **Links carry no evidence.** `authors_rels` does not say why a link exists or whether a person confirmed it.
- **Name matching is implemented four times** with different rules (`author-dedup`, `pi-author-match`, `participant-tags`, `build-authors`).

Decided 2026-12-18 (Ian): authors of RMBL-research papers get registry rows; papers that are unreviewed or not RMBL research link to existing authors but do not create new ones. Existing rows (including dataset creators and document authors) stay.

### A1. Stable author key and key-based sync

**Why:** Nothing else can reach production safely until local and Neon agree on who is who.

**Approach:**
- `authors.author_key uuid` — immutable, unique, assigned once. Local assigns; Neon rows take the key of their local counterpart.
- Pair the two sides: same id and compatible name; then ORCID; then name plus shared linked works. The unpaired remainder (about 42 local-only and 41 Neon-only ids on 2026-12-17) goes to a review CSV before any key is written to Neon.
- `author_name_variants(author_key, given, family, source, confirmed)` seeded from current display names and from the `publications_authors` rows already linked. `author_distinct(author_key_a, author_key_b)` records "not the same person".
- Author sync (rows, variants, links) matches on `author_key`. `projects.pi_author_id` and `publication_student_authors.author_id` are resolved through the key rather than recomputed per database.
- Retire `build-authors.ts --load-payload` (refuse to run without a force flag, as `link-species-places.ts` does).

**Effort:** ~1 day plus review of the unpaired rows.

### A2. One resolver, with evidence

**Why:** A missing link is cheap to add later; a wrong merge is expensive to find and undo. Every link should come from one set of rules and say what it rests on.

**Approach:** `resolve-authors.ts` (additive; never deletes, merges or renumbers), with the matching in one library that the PI and student-tag matchers then share.

| Evidence | Action |
|---|---|
| ORCID match | Link |
| Name matches a stored variant, no conflicting first name or middle initial, one candidate | Link |
| Initials only or common surname, plus corroboration (co-author overlap, topic similarity, RMBL plan PI) | Link |
| Several candidates, or weak evidence | Review queue; no link |
| No candidate, paper is RMBL research | New author |
| No candidate, paper is not RMBL research | No link |

- Each link records method and confidence (custom SQL table keyed on publication + author order, since Payload replaces `authors_rels` rows on save). Curated links are never touched.
- Re-runnable: papers that pass triage later get their new authors on the next run.
- First run covers the backlog of 1,132 papers. `work_count` recomputed after each run.

**Effort:** 1–2 days including a spot-check of each tier.

**Status (2026-12-30):** built and applied locally — `scripts/resolve-authors.ts` + `scripts/lib/author-resolver.ts`, evidence in `author_links`. First run: 1,264 links (8 ORCID, 635 stored full name, 532 corroborated, 89 positions → 85 new authors), 278 positions to review (`scripts/output/author-resolve/review.csv`). RMBL-research papers with no author link: 83 → 3. A second run would add 65 links that rest on variants the first run created (unconfirmed) — not applied. Neon waits on A1's Neon half (unpaired-row decisions in `scripts/output/author-keys/author-key-decisions.csv`).

### A3. Review queue in the admin

**Approach:** Curation view listing ambiguous matches and probable duplicates, with merge and split actions. Merge moves variants and links to the survivor and leaves a redirect so the old author URL resolves; split writes `author_distinct`. Both feed the next resolver run.

**Effort:** 1–2 days.

### A4. ORCID enrichment and audit in the routine refresh

**Approach:** Each refresh pulls ORCIDs for new papers' authors from OpenAlex and CrossRef and backfills them onto matched authors. An audit lists suspect rows (two ORCIDs on one author, linked works more than 60 years apart, variants with conflicting first names) for the review queue.

**Effort:** ~half a day.

### Suggested sequencing

A1 → A2 → A3 → A4. A1 and A2 together put the 83 confirmed papers on their authors' pages; A3 is what stops curation from being repeated.

---

## Expanded institutional metrics (added 2026-12-30; not started)

**Status:** landscape survey only. Nothing is scheduled; start when leadership decides to proceed. The full options report, with sources, is a Claude Doc: https://claude.ai/artifact/KiNaHYQrGHc6k7K3RNHczG ("Expanding RMBL research metrics: options report").

Three priorities came from leadership:

1. Outputs of large-scale projects (SAIL, SPLASH, SnowEx, SFA, SDP): publications, datasets, software, other outputs.
2. Dataset availability, use and re-use over time and across research plans, including who shares and who does not, and social reward for sharing.
3. Visibility and societal impact beyond citation counts.

**Baseline (local DB, 2026-12-30):**

| Signal | Value |
|---|---|
| Programs and campaigns | 10; SPLASH 20 items, SnowEx 20, SAIL 13 (auto-assigned, no evidence tier) |
| Official trackers | ARM's SAIL page lists 1 publication; NOAA's SPLASH page lists 3 |
| Independent re-use | 82 of 572 RMBL-origin DOI'd datasets (14%) |
| Paper→data linkage | 205 of 668 RMBL-research articles since 2015 |
| Story→paper links | 22,294, but 97% are `shared_entities` / `researcher_name` matches (178 title matches), too loose to report as impact |
| FR-notice references | 6,851 extracted, 0 matched to Commons publications |
| Dataset views/downloads | none stored |

### M1. Project tracking (priority 1)

- Evidence-tiered program membership: own list > acknowledges program/award > uses its data DOI > team authorship > embedding only. Generalize the `classify-funding-programs.ts` SFA/SAIL pattern to SPLASH, SnowEx, the long-term programs, and SDP as a program. The NEON used/acknowledged/authored tags are the model.
- Award and funder harvest: OpenAlex `funders`/`awards`, Crossref (funders matched to ROR since 2026-09), OSTI.GOV API for DOE/ARM.
- Seed from campaign sources: SPLASH NCEI dataset DOIs, the AMS SAIL/SPLASH/SOS collection.
- Count software (DataCite `Software`, CITATION.cff, DOE CODE), theses, talks and posters (DataCite 4.7).
- Program pages with outputs by type and year, the "second ring" of outside work citing or re-using them, and CSV export.
- Decision needed: a RAiD (ISO 23527, via ARDC; there is no US agency) or a DataCite `Project` DOI per program.

### M2. Data-sharing views (priority 2)

- Per-article data-availability detection (DAS present / names repository / dataset linked / none), rolled up by plan, PI and year. Builds on the D4 "papers without data" worklist.
- Usage feeds: EDI audit API (needs an API key since 2026-07; filter robots), ESS-DIVE views and downloads, DataCite usage reports (COUNTER).
- External re-use: Make Data Count Data Citation Corpus + MDC/Digital Science article↔dataset collection (2026-10, CC0, separates primary from re-used data).
- Data latency (collection end → release), F-UJI FAIR scores, re-use on dataset pages (D2).
- Recognition: data and re-use counts on author pages, "most re-used" list in the Director's Letter, open-data badges.
- Decisions needed: whether per-PI sharing rates stay internal, go to each PI privately, or become public (start internal); whether to mint DOIs for the ~195 DOI-less RMBL-origin datasets (mostly SDP).

### M3. Visibility and societal impact (priority 3)

- OpenAlex `fwci` / `citation_normalized_percentile` / `counts_by_year` instead of raw counts; Semantic Scholar influential citations.
- Altmetric free API (counts only) and a Wikipedia sweep (mwcites on a current dump). Crossref Event Data was retired 2026-04, so don't plan on it.
- Local and regional uptake: a precision tier on story→paper links, then verified mentions in valley news and Sustainable Living Library documents, by stakeholder type.
- Policy: match the FR-notice references, extend to BLM/USFS/USFWS/county plans (the tier-3 acquisition below). Overton is the paid alternative (pricing unverified).
- Commons reach: views plus API and MCP retrievals per item, program and author.
- Two to three narrative impact case studies a year (ASIRPA impact-pathway template).
- Decision needed: whether to buy Altmetric Explorer or Overton.

### M4. Commons-only metrics

Plan yield (plans → ≥1 paper and ≥1 public dataset within 3/5 yrs), cross-community reach (neighborhoods that cite or re-use a dataset or program), data lineage (dataset → re-using paper → new dataset), long-term record leverage (named series cited without a DOI), frontier anchoring, aggregate student trajectory (no individual lists).

### Suggested sequencing

Prerequisites: D1, A1–A2 and the story-link precision tier, otherwise per-person, per-plan and local-uptake numbers are wrong. Then the free external feeds (~1 wk), M1 (~1 wk), M2 (~1 wk), and M4 + case studies ongoing. Follow responsible-metrics practice (DORA, Leiden, SCOPE): lower bounds with coverage stated, normalize for age and field, keep the evidence inspectable.

---

## Maintainability and reproducibility (added 2026-12-31)

Codebase review 2026-12-31 (157 scripts / ~49K lines, 43 lib modules, 73 SQL files). Main findings: destructive paths guarded only by documentation; no way to build a fresh database from the repo; irreplaceable inputs with no backup; the same plumbing (database connections, flags, Claude calls, name keys) re-implemented across 100+ scripts.

### S1. Safety and backups — DONE 2026-12-31 (branch chore/maintainability-stage1)
- `sync:full` removed (it truncated Neon and restored local over it, wiping admin edits). `sync:schema` refuses without `--i-know-this-replays-data-migrations` (replaying `reshape-eras.sql` + `split-1970s-1980s.sql` re-creates the 1970s/1980s eras with new ids and no primers).
- Force flags on `build-authors --load-payload`, `load-frontiers`, `cluster-concepts/protocols/stakeholders`. `link-species-places.ts` deleted (superseded by `resolve-candidates-additive.ts`).
- `scripts/backup-caches.sh` (`npm run backup:caches`): `scripts/output/` (minus PDFs and local dumps) and `scripts/data/private/` → `s3://rmbl-hub-backups/caches/`. First run 702 files, 674 MB. Not yet scheduled.
- Docs that disagreed with the code fixed (README build steps, restore runbook, CLAUDE.md, the manual's pipeline warning).

### S2. Schema from the repo — DONE locally 2026-12-31 (Neon ledger bootstrap pending)
- `scripts/sql/baseline/`: `schema.sql` (Neon `pg_dump --schema-only`, 70 tables incl. Payload's), `reference-data.sql` (eras with primers, reported_metrics), `included.txt` (the 61 migrations the baseline contains). Verified: an empty database built from it, bootstrapped and migrated matches local's schema apart from the known Neon/local drift (Neon's extra `idx_references_cited_story`, `item_type NOT NULL`, column order).
- `scripts/migrate.ts`: `schema_migrations(filename, sha256, applied_at, applied_by, note)` ledger; status by default (read-only), `--apply` runs pending files through psql in one transaction each and stops on the first error, edited applied files are reported and never re-run, `--bootstrap` records the baseline on an empty ledger, Neon writes need `--yes`. `sync:schema` now runs its status on Neon; sync-to-neon's schema mode is gone. `setup-local.sh` loads the baseline into an empty database instead of replaying SQL before the Payload tables exist.
- Moved the 9 standalone data files (eras reshape/split, marmot merge, provenance backfills, seeds, reindex) to `scripts/sql/data/`, the analysis query to `sql/queries/`. Files that mix DDL with a seed (`add-eras`, `add-stories`, …) stay as migrations: they are in the baseline and never run again.
- Local ledger bootstrapped (63 applied). **Neon still to do** (Ian): `npx tsx scripts/migrate.ts --target=neon --bootstrap --yes`, then `--apply --yes` runs the two pending author-registry files (`z-2026-12-18-01-author-keys`, `z-2026-12-30-02-author-links`) — only once the A1 key decisions are made, since that's what they're for.

### S3. `lib/db.ts` and `lib/cli.ts` — modules DONE 2026-12-31; scripts convert as touched
- `scripts/lib/db.ts` `openDb({target, write, yes})`: local must be localhost and Neon must not, prints the host, a Neon write needs `--yes`, `transaction()`, `sslmode=require` passed as `verify-full` (silences pg 8's warning on every Neon run). `scripts/lib/cli.ts` `parseCli` on `node:util` parseArgs with `--help`, unknown-flag errors and standard `--target/--dry-run/--yes`. `scripts/lib/env.ts` is the one `.env` loader (quotes stripped; shell still wins but `openDb` reports it), so `config.ts`'s `PAYLOAD_ADMIN_PASSWORD` requirement no longer comes with the database.
- Converted as the pattern: `migrate.ts`, `pull-keyed-edits.ts`, `link-plan-pis.ts`, `assign-author-keys.ts`. `pg` and `@types/pg` now declared in package.json.
- Remaining: ~125 scripts with their own pool, ~44 with their own Neon switch, ~260 `split('=')[1]` reads. Convert when a script is next edited, or in one mechanical pass later; a converted script that writes to Neon then needs `--yes` (runbooks in the manual name it as they're converted).

### S4. Claude calls and provenance (2 days)
- Route the 6 extraction scripts that call the API directly through `lib/claude-api.ts`; model ids in `config.ts` (7 model strings in 31 files; `claude-sonnet-5`/`-5-5` missing from the pricing table, so their costs use fallback rates).
- Store model, prompt hash and run date with every extraction result.
- Generalize `lib/extraction-runner.ts` (exists, 0 importers) for the four extract-*-entities scripts (~1,650 lines). Supersedes the 2026-05 queue's llm-batch-runner and batch-insert ideas.

### S5. Pruning and shared helpers (1–2 days)
- Archive ~25 one-shot / superseded / experiment scripts to `scripts/archive/` (fix-author-*, relink-primers, fix-primer-citations, restore-curated-from-pitr, backfill-fr-document-types, update-projects-2026, pilot-grounded-frontiers, select-experiment-papers, results-to-markdown, old diagnostics; seed-projects once the 10 programs move to a data file). Keep the active refresh steps (experiment-extraction, load-extraction-results, backfill-candidate-mentions, news/Lexis scrapers).
- Delete unused `ExportButton.tsx`, `ExpandableTopics.tsx`, the `voyageai` dependency; archive the WordPress and v1.0 specs and the frontier pilot output.
- One `names.ts` (8 surname+initial key variants, inconsistent accent folding), one DOI normalizer, a CSV writer in `lib/csv.ts`, `lib/neon-copy.ts` for the 7 push scripts.
- Audit the 26 scripts that UPDATE curatable tables without checking `curated_fields`.

### S6. Encode the refresh and harden CI (3–5 days)
- Commit the runbooks (`docs/runbooks/`); keep a markdown source for the refresh and push order.
- `refresh.ts --stage=` / `push.ts --stage=` that run the manual's order with its flags.
- CI: lint + `tsc`, and a job that applies baseline + migrations to Postgres with pgvector and dry-runs the sync/merge scripts. Pin Node (`.nvmrc`), declare `pg` + `@types/pg`, complete `.env.example`.

## Previously queued

- **FR-notice tier-3 acquisition** — BLM ePlanning scrape → USFS R02/GMUG → USFWS ECOS (`specification/policy-corpus-acquisition/`).
- **Year-end discovery + ingest run (~end of 2026)** — alongside the routine discovery pass, ingest the hand-collected queue with `npx tsx scripts/ingest-curated-papers.ts --input=scripts/data/year-end-ingest-queue-2026.json [--upload]` (two out-of-print pollination/bumble bee PDFs + papers from the 2019 RMBL pollination list missing from the Commons; `hold` items need a decision first). Before the run: decide the two remaining `hold` items and `rmblResearch` for the two out-of-print PDFs (hosting cleared 2026-12-16; needs `--upload`). Run it locally only, between the discover and triage stages of the refresh, and let the ordered push carry the rows to Neon by id (running `--target=neon` before the push would create second copies under Neon ids).
- **Colorado River Science Wiki (surveyed 2026-12-16)** — coloradoriverscience.org lists 1,117 publications (its Zotero library, group 4274378); 52 were already in the Commons. The 12 about the Gunnison Basin / East River that we lacked are in the year-end queue (unreviewed, so they pass through RMBL-research triage). Decided 2026-12-16: of the 185 Colorado-mountain-headwaters papers (context for RMBL work, not about the basin) the 30 sharing two or more authors with established RMBL researchers are queued too, also unreviewed; the 2012 Aspinall Unit Record of Decision + FEIS are queued in the queue's `documents` section (linked at the wiki, full text indexed). Left out: the other 155 headwaters papers, the 867 basin-wide or Lower Basin papers, the 75 data/tool links (basin-scale agency portals), and the wiki prose (no licence stated). Tiered list: `scripts/output/colorado-river-science-wiki/publication-candidates.csv`.
- **Entity extraction for SDP datasets** — done for 168 of 173 SDP products as of 2026-12-17; 5 remain (`extract-dataset-entities.ts`).
- **Scripts cleanup queue** (2026-05-18 audit) — superseded by "Maintainability and reproducibility" above.
- **Templatization for peer institutions** — Layer 1 (config extraction) when ready.
- **Neon password rotation** (the `sync-to-neon.ts` log line was masked in #158; the rotation itself is still to confirm).
- **404 routes return 200** (#12) — defer to next Next.js bump.
