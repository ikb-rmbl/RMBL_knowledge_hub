-- Author-key review decisions (scripts/output/author-keys/author-key-decisions.csv,
-- curated by Ian 2026-12-31) — LOCAL half. One-shot data change: run by hand, never by
-- migrate.ts. Publication/dataset ids are aligned between local and Neon; author ids
-- are not, so the Neon half is a separate file.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v commit=1 -f <this file>
--   (without -v commit=1 the transaction rolls back after printing the result)
\set ON_ERROR_STOP 1
BEGIN;

-- Merge one author into another: works, PI links, student tags, A1 name variants and
-- A2 link evidence follow; the merged row is deleted.
CREATE FUNCTION pg_temp.merge_author(src int, dst int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE sk uuid; dk uuid;
BEGIN
  SELECT author_key INTO sk FROM authors WHERE id = src;
  SELECT author_key INTO dk FROM authors WHERE id = dst;
  IF sk IS NULL OR dk IS NULL THEN RAISE EXCEPTION 'merge_author(%, %): missing author', src, dst; END IF;
  DELETE FROM authors_rels r WHERE r.parent_id = src AND EXISTS (
    SELECT 1 FROM authors_rels d WHERE d.parent_id = dst AND d.path = r.path
      AND coalesce(d.publications_id, d.datasets_id, d.documents_id) = coalesce(r.publications_id, r.datasets_id, r.documents_id));
  UPDATE authors_rels SET parent_id = dst WHERE parent_id = src;
  UPDATE projects SET pi_author_id = dst WHERE pi_author_id = src;
  UPDATE publication_student_authors SET author_id = dst WHERE author_id = src;
  DELETE FROM payload_locked_documents_rels WHERE authors_id = src;
  INSERT INTO author_name_variants (author_key, family, given, name_key, source, confirmed)
    SELECT dk, family, given, name_key, source, confirmed FROM author_name_variants WHERE author_key = sk
    ON CONFLICT (author_key, name_key) DO NOTHING;
  DELETE FROM author_name_variants WHERE author_key = sk;
  UPDATE author_links SET author_key = dk WHERE author_key = sk;
  DELETE FROM author_distinct WHERE sk IN (author_key_a, author_key_b);
  DELETE FROM authors WHERE id = src;
END $$;

-- Move named works from one author to another (used for the split records).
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
  -- A2 evidence for moved publication positions follows the work.
  UPDATE author_links SET author_key = (SELECT author_key FROM authors WHERE id = dst)
   WHERE author_key = (SELECT author_key FROM authors WHERE id = src) AND publication_id = ANY(pubs);
END $$;

CREATE FUNCTION pg_temp.new_author(display text, family text, given text, affil text) RETURNS int LANGUAGE sql AS $$
  INSERT INTO authors (display_name, family_name, given_name, affiliation, curated_fields)
  VALUES (display, family, given, affil, '["displayName","givenName"]'::jsonb) RETURNING id
$$;

-- Names, ORCIDs and admin curation copied from production's admin-set rows.
UPDATE authors SET display_name = 'Thomas E. X. Miller', given_name = 'Thomas E. X.', orcid = '0000-0003-3208-6067',
  curated_fields = '["displayName","givenName","orcid"]' WHERE id = 25619;
-- Production's ORCID for Mitchell Lopez (' 0000-0003-0236-7343', leading space) is Jeffrey
-- Beck's (pub.orcid.org; local 26634 holds it), so it is not copied.
UPDATE authors SET display_name = 'Mitchell Lopez', given_name = 'Mitchell',
  affiliation = 'University of California, San Francisco', curated_fields = '["displayName","givenName","affiliation"]' WHERE id = 25684;
UPDATE authors SET display_name = 'Rex D. Cole', given_name = 'Rex D.', curated_fields = '["displayName","givenName"]' WHERE id = 25748;

-- 25684 is two people: Manuel K. Lopez has the fire-history paper and datasets.
SELECT pg_temp.move_works(25684, pg_temp.new_author('Manuel K. Lopez', 'Lopez', 'Manuel K.', 'National Park Service'),
  ARRAY[4764], ARRAY[5075,5473,5475,5476,5477,5478,5479,5480,5481,5482,5483]);
-- 25748 is three: Rebecca B. Cole (science education), Rebecca Cole (foliar N data), Rex D. Cole (geology).
SELECT pg_temp.move_works(25748, pg_temp.new_author('Rebecca B. Cole', 'Cole', 'Rebecca B.', NULL), ARRAY[201,291], '{}');
SELECT pg_temp.move_works(25748, pg_temp.new_author('Rebecca Cole', 'Cole', 'Rebecca', NULL), '{}', ARRAY[5306]);
SELECT pg_temp.merge_author(38532, 25748);   -- the second local Rex D. Cole

-- Zimmerman: one person; keep 25648 (the id production uses) with production's name.
SELECT pg_temp.merge_author(33129, 25648);
UPDATE authors SET display_name = 'Michael A. Zimmerman', given_name = 'Michael A.', affiliation = 'Evergreen State College',
  curated_fields = '["displayName","givenName","affiliation"]' WHERE id = 25648;

-- Paul Wilson: 38393 into 25697, which takes its name, ORCID and affiliation.
UPDATE authors SET orcid = NULL WHERE id = 38393;
SELECT pg_temp.merge_author(38393, 25697);
UPDATE authors SET display_name = 'Paul Wilson', given_name = 'Paul', orcid = '0000-0002-9865-033X',
  affiliation = 'California State University, Northridge', curated_fields = '["displayName","givenName","affiliation"]' WHERE id = 25697;

-- Empty rows. 28286's ORCID is Samantha Clark's (pub.orcid.org); 28285 keeps Alexander's.
DELETE FROM author_name_variants WHERE author_key IN (SELECT author_key FROM authors WHERE id IN (28286,38533,38534,38535));
DELETE FROM author_distinct WHERE author_key_a IN (SELECT author_key FROM authors WHERE id IN (28286,38533,38534,38535))
                               OR author_key_b IN (SELECT author_key FROM authors WHERE id IN (28286,38533,38534,38535));
DELETE FROM payload_locked_documents_rels WHERE authors_id IN (28286,38533,38534,38535);
DELETE FROM authors WHERE id IN (28286,38533,38534,38535)
  AND NOT EXISTS (SELECT 1 FROM authors_rels r WHERE r.parent_id = authors.id);

-- Name variants of the changed authors are stale (e.g. 'cole|rebecca' on Rex D. Cole's key):
-- clear them; `npx tsx scripts/assign-author-keys.ts` re-seeds them from the registry name
-- and the linked papers.
DELETE FROM author_name_variants WHERE author_key IN (SELECT author_key FROM authors
 WHERE id IN (25619,25684,25748,25648,25697) OR display_name IN ('Manuel K. Lopez','Rebecca B. Cole','Rebecca Cole'));

UPDATE authors a SET work_count = (SELECT count(*) FROM authors_rels r WHERE r.parent_id = a.id)
 WHERE a.id IN (25619,25684,25748,25648,25697) OR a.display_name IN ('Manuel K. Lopez','Rebecca B. Cole','Rebecca Cole');

SELECT id, display_name, orcid, affiliation, work_count, curated_fields FROM authors
 WHERE id IN (25619,25684,25748,25648,25697,28285,28286,33129,38393,38532,38533,38534,38535)
    OR display_name IN ('Manuel K. Lopez','Rebecca B. Cole','Rebecca Cole') ORDER BY family_name, id;

\if :{?commit}
COMMIT;
\else
ROLLBACK;
\echo 'Rolled back (dry run). Re-run with -v commit=1 to keep it.'
\endif
