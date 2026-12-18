-- Author registry A1 (specification/roadmap.md, "Author registry"): a stable identity for
-- authors that does not depend on the row id (ids differ between local and Neon for some
-- rows) or on the display name (which changes).
--
-- Idempotent. Deploy one database at a time:
--   psql "$DATABASE_URL" < scripts/sql/z-2026-12-18-01-author-keys.sql
-- then `npx tsx scripts/assign-author-keys.ts` (local assigns keys; --target=neon copies the
-- key of each row's local counterpart). Do not rely on `npm run sync:schema`.

-- The column is added WITHOUT a default so existing rows stay NULL until
-- assign-author-keys.ts gives each one its key: a volatile default here would hand the same
-- person a different key on each database. The default set afterwards applies to new rows
-- only (authors created in the admin, or by the resolver).
ALTER TABLE authors ADD COLUMN IF NOT EXISTS author_key uuid;
ALTER TABLE authors ALTER COLUMN author_key SET DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS authors_author_key_key ON authors (author_key);

-- Every name form seen for a person. `name_key` is the normalised "family|given" used for
-- lookups (see scripts/lib/author-identity.ts); `confirmed` marks a form a person has
-- checked (a merge decision, an admin edit), which a matcher may rely on without further
-- evidence.
CREATE TABLE IF NOT EXISTS author_name_variants (
  id          bigserial PRIMARY KEY,
  author_key  uuid NOT NULL,
  family      text NOT NULL,
  given       text NOT NULL DEFAULT '',
  name_key    text NOT NULL,
  source      text NOT NULL,            -- 'registry' | 'publication' | 'dataset' | 'document' | 'merge' | 'admin'
  confirmed   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (author_key, name_key)
);
CREATE INDEX IF NOT EXISTS author_name_variants_name_key_idx ON author_name_variants (name_key);
CREATE INDEX IF NOT EXISTS author_name_variants_family_idx ON author_name_variants (lower(family));

-- "Not the same person": two authors a matcher must never merge or cross-link, however
-- alike their names. Stored once per pair, smaller key first.
CREATE TABLE IF NOT EXISTS author_distinct (
  author_key_a uuid NOT NULL,
  author_key_b uuid NOT NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (author_key_a, author_key_b),
  CHECK (author_key_a < author_key_b)
);
