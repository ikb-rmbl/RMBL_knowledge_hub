-- Author-key review decisions (scripts/output/author-keys/author-key-decisions.csv,
-- curated by Ian 2026-12-31) — NEON half. Author ids here are Neon's. One-shot: run by
-- hand, after a Neon backup, never by migrate.ts. Runs before the A1 migration, so it
-- touches no author_key / name-variant tables.
--
--   psql "$NEON_DIRECT_URL" -v ON_ERROR_STOP=1 -v commit=1 -f <this file>
--   (without -v commit=1 the transaction rolls back after printing the result)
\set ON_ERROR_STOP 1
BEGIN;

CREATE FUNCTION pg_temp.merge_author(src int, dst int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM authors WHERE id = src) OR NOT EXISTS (SELECT 1 FROM authors WHERE id = dst) THEN
    RAISE EXCEPTION 'merge_author(%, %): missing author', src, dst;
  END IF;
  DELETE FROM authors_rels r WHERE r.parent_id = src AND EXISTS (
    SELECT 1 FROM authors_rels d WHERE d.parent_id = dst AND d.path = r.path
      AND coalesce(d.publications_id, d.datasets_id, d.documents_id) = coalesce(r.publications_id, r.datasets_id, r.documents_id));
  UPDATE authors_rels SET parent_id = dst WHERE parent_id = src;
  UPDATE projects SET pi_author_id = dst WHERE pi_author_id = src;
  UPDATE publication_student_authors SET author_id = dst WHERE author_id = src;
  DELETE FROM payload_locked_documents_rels WHERE authors_id = src;
  DELETE FROM authors WHERE id = src;
END $$;

CREATE FUNCTION pg_temp.move_works(src int, dst int, pubs int[], dsets int[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  UPDATE authors_rels SET parent_id = dst
   WHERE parent_id = src AND (publications_id = ANY(pubs) OR datasets_id = ANY(dsets));
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> coalesce(array_length(pubs, 1), 0) + coalesce(array_length(dsets, 1), 0) THEN
    RAISE EXCEPTION 'move_works(% -> %): moved % rows, expected %', src, dst, n,
      coalesce(array_length(pubs, 1), 0) + coalesce(array_length(dsets, 1), 0);
  END IF;
END $$;

CREATE FUNCTION pg_temp.new_author(display text, family text, given text, affil text) RETURNS int LANGUAGE sql AS $$
  INSERT INTO authors (display_name, family_name, given_name, affiliation, curated_fields)
  VALUES (display, family, given, affil, '["displayName","givenName"]'::jsonb) RETURNING id
$$;

-- Mitchell Lopez's admin-set ORCID (' 0000-0003-0236-7343') is Jeffrey Beck's
-- (pub.orcid.org: Jeffrey Beck, University of Wyoming; Neon 26634 Jeffrey L. Beck has it too).
UPDATE authors SET orcid = NULL, curated_fields = curated_fields - 'orcid' WHERE id = 25684;

-- 25684 is two people: Manuel K. Lopez has the fire-history paper and datasets.
SELECT pg_temp.move_works(25684, pg_temp.new_author('Manuel K. Lopez', 'Lopez', 'Manuel K.', 'National Park Service'),
  ARRAY[4764], ARRAY[5075,5473,5475,5476,5477,5478,5479,5480,5481,5482,5483]);
-- 25748 is three: Rebecca B. Cole (science education), Rebecca Cole (foliar N data), Rex D. Cole (geology).
SELECT pg_temp.move_works(25748, pg_temp.new_author('Rebecca B. Cole', 'Cole', 'Rebecca B.', NULL), ARRAY[201,291], '{}');
SELECT pg_temp.move_works(25748, pg_temp.new_author('Rebecca Cole', 'Cole', 'Rebecca', NULL), '{}', ARRAY[5306]);

-- Duplicates of one person: keep the row with the right ORCID.
SELECT pg_temp.merge_author(25646, 25629);   -- Jessica R. K. Forrest; 25629's ORCID is the right one
SELECT pg_temp.merge_author(32817, 33340);   -- "Joseph T. Anderson" was Jill Theresa Anderson; its ORCID is invalid

-- Empty initials-only rows whose papers sit on the full-name row.
DELETE FROM payload_locked_documents_rels WHERE authors_id IN (25940,25969,25986,31917);
DELETE FROM authors a WHERE a.id IN (25940,25969,25986,31917)
  AND NOT EXISTS (SELECT 1 FROM authors_rels r WHERE r.parent_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.pi_author_id = a.id);

UPDATE authors a SET work_count = (SELECT count(*) FROM authors_rels r WHERE r.parent_id = a.id)
 WHERE a.id IN (25684,25748,25629,33340) OR a.display_name IN ('Manuel K. Lopez','Rebecca B. Cole','Rebecca Cole');

SELECT id, display_name, orcid, affiliation, work_count, curated_fields FROM authors
 WHERE id IN (25684,25748,25629,25646,32817,33340,25940,25969,25986,31917)
    OR display_name IN ('Manuel K. Lopez','Rebecca B. Cole','Rebecca Cole') ORDER BY family_name, id;
SELECT count(*) AS authors_total FROM authors;

\if :{?commit}
COMMIT;
\else
ROLLBACK;
\echo 'Rolled back (dry run). Re-run with -v commit=1 to keep it.'
\endif
