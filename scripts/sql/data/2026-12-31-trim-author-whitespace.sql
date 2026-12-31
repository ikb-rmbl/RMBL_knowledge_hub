-- Trim leading/trailing whitespace from admin-entered author fields (2026-12-31).
-- A leading space on an ORCID breaks its link and slips past the unique constraint
-- (that is how Jeffrey Beck's ORCID ended up on Mitchell Lopez). Run on both databases;
-- refuses if a trimmed ORCID would collide with another author's.
--
--   psql "<url>" -v ON_ERROR_STOP=1 [-v commit=1] -f <this file>
\set ON_ERROR_STOP 1
BEGIN;

SELECT a.id, a.display_name, a.orcid, b.id AS clashes_with, b.display_name AS clash_name
  FROM authors a JOIN authors b ON b.id <> a.id AND trim(b.orcid) = trim(a.orcid)
 WHERE a.orcid <> trim(a.orcid);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM authors a JOIN authors b ON b.id <> a.id AND trim(b.orcid) = trim(a.orcid) WHERE a.orcid <> trim(a.orcid))
  THEN RAISE EXCEPTION 'a trimmed ORCID would duplicate another author''s (listed above) — resolve by hand first'; END IF;
END $$;

SELECT id, '[' || display_name || ']' AS display_name, '[' || given_name || ']' AS given_name,
       '[' || orcid || ']' AS orcid, '[' || affiliation || ']' AS affiliation
  FROM authors
 WHERE display_name <> trim(display_name) OR family_name <> trim(family_name) OR given_name <> trim(given_name)
    OR orcid <> trim(orcid) OR affiliation <> trim(affiliation)
 ORDER BY id;

-- curated_fields is untouched: these stay admin values, just without the padding.
UPDATE authors SET display_name = trim(display_name), family_name = trim(family_name),
       given_name = nullif(trim(given_name), ''), orcid = nullif(trim(orcid), ''), affiliation = nullif(trim(affiliation), '')
 WHERE display_name <> trim(display_name) OR family_name <> trim(family_name) OR given_name <> trim(given_name)
    OR orcid <> trim(orcid) OR affiliation <> trim(affiliation);

\if :{?commit}
COMMIT;
\else
ROLLBACK;
\echo 'Rolled back (dry run). Re-run with -v commit=1 to keep it.'
\endif
