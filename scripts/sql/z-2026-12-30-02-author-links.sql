-- Author registry A2 (specification/roadmap.md): why each paper→author link exists.
-- Keyed on the paper and the author's position in its list (publications_authors._order =
-- authors_rels."order"), not on authors_rels.id: Payload rewrites authors_rels rows when an
-- author is saved in the admin, so evidence stored there would be lost.
--
-- Written by resolve-authors.ts for the links it makes. Links made before 2026-12 have no
-- row here (method unknown). Idempotent; deploy per database:
--   psql "$DATABASE_URL" < scripts/sql/z-2026-12-30-02-author-links.sql
CREATE TABLE IF NOT EXISTS author_links (
  publication_id int NOT NULL,
  author_order   int NOT NULL,
  author_key     uuid NOT NULL,
  method         text NOT NULL,      -- orcid | variant | corroborated | new_author | admin
  confidence     real NOT NULL,
  evidence       text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publication_id, author_order)
);
CREATE INDEX IF NOT EXISTS author_links_author_key_idx ON author_links (author_key);
