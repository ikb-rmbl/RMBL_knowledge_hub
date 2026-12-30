-- One dataset row per DOI (roadmap D1). Apply AFTER merge-duplicate-datasets.ts
-- has run on the target database, or the index build fails on the duplicates.
--
-- SDP products are exempt: separate products can share a source DOI (the ASO
-- snow-depth rasters R2D011 / R2D012 both cite 10.5067/KIE9QNVG7HP0).
-- Discovery dedups on DOI already (load-to-payload.ts, since 2026-04-08); this
-- turns a regression into an insert error instead of a silent copy.
CREATE UNIQUE INDEX IF NOT EXISTS datasets_doi_unique_idx
  ON datasets (lower(trim(doi)))
  WHERE doi IS NOT NULL AND trim(doi) <> '' AND sdp_catalog_id IS NULL;
