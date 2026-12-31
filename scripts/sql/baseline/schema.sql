-- Baseline: Neon (production) schema, 2026-12-31. Schema only, no data.
-- Built with: pg_dump --schema-only --no-owner --no-acl. Load into an empty database that has the
-- vector and pg_trgm extensions available; then scripts/sql/baseline/reference-data.sql; then
-- npx tsx scripts/migrate.ts --bootstrap && npx tsx scripts/migrate.ts --apply
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12 (82f091e)
-- Dumped by pg_dump version 17.9 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


--
-- Name: enum_datasets_data_format; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_datasets_data_format AS ENUM (
    'csv',
    'geotiff',
    'netcdf',
    'shapefile',
    'geojson',
    'json',
    'excel',
    'hdf5',
    'other'
);


--
-- Name: enum_datasets_license; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_datasets_license AS ENUM (
    'cc_by_4',
    'cc_by_sa_4',
    'cc_by_nc_4',
    'cc0',
    'mit',
    'other'
);


--
-- Name: enum_datasets_repository; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_datasets_repository AS ENUM (
    's3',
    'ess_dive',
    'other'
);


--
-- Name: enum_datasets_resource_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_datasets_resource_type AS ENUM (
    'dataset',
    'software',
    'collection',
    'service',
    'other'
);


--
-- Name: enum_documents_geographic_scope; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_documents_geographic_scope AS ENUM (
    'east_river',
    'gothic',
    'crested_butte',
    'gunnison_basin',
    'upper_gunnison',
    'western_colorado',
    'other'
);


--
-- Name: enum_projects_project_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_projects_project_type AS ENUM (
    'research_plan',
    'program',
    'campaign',
    'initiative'
);


--
-- Name: enum_projects_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_projects_status AS ENUM (
    'active',
    'completed',
    'ongoing'
);


--
-- Name: enum_publications_data_source; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_publications_data_source AS ENUM (
    'rmbl_database',
    'discovered',
    'manual'
);


--
-- Name: enum_publications_discovery_method; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_publications_discovery_method AS ENUM (
    'rmbl_api',
    'openalex_geo',
    'crossref_citation',
    'crossref_affiliation',
    'manual_entry'
);


--
-- Name: enum_publications_geographic_scope; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_publications_geographic_scope AS ENUM (
    'east_river',
    'gothic',
    'crested_butte',
    'gunnison_basin',
    'upper_gunnison',
    'western_colorado',
    'other'
);


--
-- Name: enum_publications_publication_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.enum_publications_publication_type AS ENUM (
    'article',
    'thesis',
    'book',
    'chapter',
    'student_paper',
    'other'
);


--
-- Name: content_flags_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.content_flags_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


--
-- Name: datasets_search_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.datasets_search_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.full_text, '')), 'C');
  RETURN NEW;
END $$;


--
-- Name: documents_search_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.documents_search_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.full_text, '')), 'C');
  RETURN NEW;
END $$;


--
-- Name: publications_build_search_vector(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publications_build_search_vector(p_id integer) RETURNS tsvector
    LANGUAGE sql STABLE
    AS $$
  SELECT
    setweight(to_tsvector('english', coalesce(p.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(p.abstract, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(
      (SELECT string_agg(a.given || ' ' || a.family, ' ')
       FROM publications_authors a WHERE a._parent_id = p.id), '')), 'B') ||
    setweight(to_tsvector('english', coalesce(
      (SELECT string_agg(k.keyword, ' ')
       FROM publications_keywords k WHERE k._parent_id = p.id), '')), 'B') ||
    setweight(to_tsvector('english', coalesce(p.full_text, '')), 'C')
  FROM publications p WHERE p.id = p_id;
$$;


--
-- Name: publications_child_search_refresh(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publications_child_search_refresh() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  pub_id integer := coalesce(NEW._parent_id, OLD._parent_id);
BEGIN
  UPDATE publications
  SET search_vector = publications_build_search_vector(pub_id)
  WHERE id = pub_id;
  RETURN NULL;
END
$$;


--
-- Name: publications_search_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publications_search_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.abstract, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(
      (SELECT string_agg(a.given || ' ' || a.family, ' ')
       FROM publications_authors a WHERE a._parent_id = NEW.id), '')), 'B') ||
    setweight(to_tsvector('english', coalesce(
      (SELECT string_agg(k.keyword, ' ')
       FROM publications_keywords k WHERE k._parent_id = NEW.id), '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.full_text, '')), 'C');
  RETURN NEW;
END
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: authors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.authors (
    id integer NOT NULL,
    display_name character varying NOT NULL,
    family_name character varying NOT NULL,
    given_name character varying,
    orcid character varying,
    affiliation character varying,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    work_count integer DEFAULT 0,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: authors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.authors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: authors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.authors_id_seq OWNED BY public.authors.id;


--
-- Name: authors_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.authors_rels (
    id integer NOT NULL,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    publications_id integer,
    datasets_id integer,
    documents_id integer,
    "order" integer
);


--
-- Name: authors_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.authors_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: authors_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.authors_rels_id_seq OWNED BY public.authors_rels.id;


--
-- Name: checklist_editions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_editions (
    id integer NOT NULL,
    checklist_id integer NOT NULL,
    label text NOT NULL,
    year integer,
    taxonomy text,
    source_ids text[] DEFAULT '{}'::text[] NOT NULL,
    entries_source_id text,
    notes text
);


--
-- Name: checklist_editions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.checklist_editions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: checklist_editions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.checklist_editions_id_seq OWNED BY public.checklist_editions.id;


--
-- Name: checklist_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklist_entries (
    id integer NOT NULL,
    edition_id integer NOT NULL,
    "position" integer NOT NULL,
    line_no integer NOT NULL,
    higher_group text,
    family text,
    group_heading text,
    verbatim_name text NOT NULL,
    authority text,
    common_name text,
    status_codes text,
    remarks text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    species_id integer,
    match_method text,
    match_detail jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: checklist_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.checklist_entries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: checklist_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.checklist_entries_id_seq OWNED BY public.checklist_entries.id;


--
-- Name: checklists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.checklists (
    id integer NOT NULL,
    list_key text NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    taxon_group text NOT NULL,
    compiler text,
    area text,
    description text,
    legend jsonb DEFAULT '{}'::jsonb NOT NULL,
    kind text DEFAULT 'checklist'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: checklists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.checklists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: checklists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.checklists_id_seq OWNED BY public.checklists.id;


--
-- Name: code_repositories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.code_repositories (
    id integer NOT NULL,
    publication_id integer NOT NULL,
    url text NOT NULL,
    platform character varying(30),
    description text,
    language character varying(20),
    license character varying(30),
    extraction_method character varying(20),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: code_repositories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.code_repositories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: code_repositories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.code_repositories_id_seq OWNED BY public.code_repositories.id;


--
-- Name: concepts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.concepts (
    id integer NOT NULL,
    name text NOT NULL,
    concept_type text,
    definition text,
    scope text,
    aliases text[] DEFAULT '{}'::text[],
    parent_concept_id integer,
    related_concepts jsonb,
    canonical_reference text,
    external_ids jsonb,
    mention_count integer DEFAULT 0,
    publication_count integer DEFAULT 0,
    embedding public.vector(1024),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    disciplines text[] DEFAULT '{}'::text[],
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: concepts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.concepts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: concepts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.concepts_id_seq OWNED BY public.concepts.id;


--
-- Name: content_chunks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_chunks (
    id integer NOT NULL,
    collection character varying(20) NOT NULL,
    item_id integer NOT NULL,
    chunk_index integer DEFAULT 0 NOT NULL,
    chunk_text text NOT NULL,
    embedding public.vector(1024),
    embedding_model character varying(50),
    chunk_method character varying(30),
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: content_chunks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.content_chunks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: content_chunks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.content_chunks_id_seq OWNED BY public.content_chunks.id;


--
-- Name: content_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_flags (
    id integer NOT NULL,
    collection character varying(20) NOT NULL,
    item_id integer NOT NULL,
    item_title text,
    reason character varying(30) NOT NULL,
    description text,
    suggestion text,
    reporter_email character varying(255),
    reporter_ip character varying(45),
    status character varying(15) DEFAULT 'open'::character varying NOT NULL,
    resolution_notes text,
    resolved_by_id integer,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: content_flags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.content_flags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: content_flags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.content_flags_id_seq OWNED BY public.content_flags.id;


--
-- Name: data_repositories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.data_repositories (
    id integer NOT NULL,
    publication_id integer NOT NULL,
    url text NOT NULL,
    platform character varying(30),
    description text,
    external_doi text,
    linked_dataset_id integer,
    extraction_method character varying(20),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: data_repositories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.data_repositories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: data_repositories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.data_repositories_id_seq OWNED BY public.data_repositories.id;


--
-- Name: dataset_reuse_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dataset_reuse_events (
    id integer NOT NULL,
    dataset_id integer NOT NULL,
    channel text NOT NULL,
    citing_publication_id integer,
    citing_doi text,
    citing_title text,
    citing_year integer,
    use_class text,
    independence text,
    evidence text,
    confidence real,
    extracted_at timestamp with time zone DEFAULT now()
);


--
-- Name: dataset_reuse_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dataset_reuse_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dataset_reuse_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.dataset_reuse_events_id_seq OWNED BY public.dataset_reuse_events.id;


--
-- Name: datasets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.datasets (
    id integer NOT NULL,
    title character varying NOT NULL,
    description text,
    date_published timestamp(3) with time zone,
    publication_year numeric NOT NULL,
    spatial_extent jsonb,
    temporal_extent_start timestamp(3) with time zone,
    temporal_extent_end timestamp(3) with time zone,
    download_url character varying,
    doi character varying,
    repository public.enum_datasets_repository,
    external_catalog_url character varying,
    spatial_description character varying,
    license public.enum_datasets_license,
    file_size character varying,
    resource_type public.enum_datasets_resource_type NOT NULL,
    data_publisher character varying DEFAULT 'RMBL'::character varying NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    methods character varying,
    full_text character varying,
    search_vector tsvector,
    external_citation_count integer DEFAULT 0,
    citation_count_updated_at timestamp with time zone,
    embedding public.vector(1024),
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    sdp_catalog_id character varying,
    gsd real,
    keywords text[],
    variables text[],
    gcmd_variables text[],
    variable_units text[],
    data_ongoing boolean,
    temporal_resolution text,
    cited_references jsonb,
    reuse_internal_count integer,
    reuse_external_count integer,
    reuse_independent boolean,
    rmbl_origin text,
    rmbl_origin_score real,
    reuse_checked_at timestamp with time zone
);


--
-- Name: datasets_creators; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.datasets_creators (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    name character varying NOT NULL,
    orcid character varying,
    affiliation character varying
);


--
-- Name: datasets_data_format; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.datasets_data_format (
    "order" integer NOT NULL,
    parent_id integer NOT NULL,
    value public.enum_datasets_data_format,
    id integer NOT NULL
);


--
-- Name: datasets_data_format_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.datasets_data_format_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: datasets_data_format_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.datasets_data_format_id_seq OWNED BY public.datasets_data_format.id;


--
-- Name: datasets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.datasets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: datasets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.datasets_id_seq OWNED BY public.datasets.id;


--
-- Name: datasets_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.datasets_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    topics_id integer,
    publications_id integer
);


--
-- Name: datasets_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.datasets_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: datasets_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.datasets_rels_id_seq OWNED BY public.datasets_rels.id;


--
-- Name: documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents (
    id integer NOT NULL,
    title character varying NOT NULL,
    summary text,
    full_text character varying,
    date_original timestamp(3) with time zone,
    date_range_start timestamp(3) with time zone,
    date_range_end timestamp(3) with time zone,
    source_file_id integer,
    source_url character varying,
    ingestion_date timestamp(3) with time zone,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    pdf_link character varying,
    search_vector tsvector,
    embedding public.vector(1024),
    pdf_restricted boolean DEFAULT false,
    pdf_source_description text,
    pdf_acquired_at date,
    document_type text,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    provenance jsonb
);


--
-- Name: documents_geographic_scope; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_geographic_scope (
    "order" integer NOT NULL,
    parent_id integer NOT NULL,
    value public.enum_documents_geographic_scope,
    id integer NOT NULL
);


--
-- Name: documents_geographic_scope_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.documents_geographic_scope_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_geographic_scope_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.documents_geographic_scope_id_seq OWNED BY public.documents_geographic_scope.id;


--
-- Name: documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.documents_id_seq OWNED BY public.documents.id;


--
-- Name: documents_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    topics_id integer
);


--
-- Name: documents_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.documents_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.documents_rels_id_seq OWNED BY public.documents_rels.id;


--
-- Name: duplicate_tombstones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.duplicate_tombstones (
    id integer NOT NULL,
    collection text NOT NULL,
    keys jsonb NOT NULL,
    deleted_by integer,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL,
    notes text
);


--
-- Name: duplicate_tombstones_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.duplicate_tombstones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: duplicate_tombstones_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.duplicate_tombstones_id_seq OWNED BY public.duplicate_tombstones.id;


--
-- Name: entity_candidates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_candidates (
    id integer NOT NULL,
    entity_type text NOT NULL,
    raw_name text NOT NULL,
    raw_attributes jsonb NOT NULL,
    source_collection character varying(15) NOT NULL,
    source_item_id integer NOT NULL,
    resolved_entity_id integer,
    confidence real DEFAULT 1.0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: entity_candidates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.entity_candidates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: entity_candidates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.entity_candidates_id_seq OWNED BY public.entity_candidates.id;


--
-- Name: entity_mentions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_mentions (
    id integer NOT NULL,
    entity_type text NOT NULL,
    entity_id integer NOT NULL,
    collection character varying(15) NOT NULL,
    item_id integer NOT NULL,
    role character varying(30),
    confidence real DEFAULT 1.0 NOT NULL,
    extraction_method character varying(20) NOT NULL,
    context text,
    page_number integer,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: entity_mentions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.entity_mentions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: entity_mentions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.entity_mentions_id_seq OWNED BY public.entity_mentions.id;


--
-- Name: era_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.era_members (
    id integer NOT NULL,
    era_id integer NOT NULL,
    collection text NOT NULL,
    item_id integer NOT NULL,
    added_by integer,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT era_members_collection_chk CHECK ((collection = ANY (ARRAY['publications'::text, 'documents'::text, 'datasets'::text, 'stories'::text])))
);


--
-- Name: era_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.era_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: era_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.era_members_id_seq OWNED BY public.era_members.id;


--
-- Name: eras; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.eras (
    id integer NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    start_year integer NOT NULL,
    end_year integer NOT NULL,
    kind text DEFAULT 'calendar'::text NOT NULL,
    description text,
    parent_era_id integer,
    sort_order integer DEFAULT 0 NOT NULL,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    primer text,
    primer_generated_at timestamp with time zone,
    primer_model text,
    primer_key_themes jsonb DEFAULT '[]'::jsonb NOT NULL,
    primer_open_questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT eras_kind_chk CHECK ((kind = ANY (ARRAY['calendar'::text, 'curated'::text, 'theme'::text]))),
    CONSTRAINT eras_year_range_chk CHECK ((end_year >= start_year))
);


--
-- Name: eras_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.eras_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: eras_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.eras_id_seq OWNED BY public.eras.id;


--
-- Name: frontier_entities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_entities (
    frontier_id integer NOT NULL,
    entity_type text NOT NULL,
    entity_id integer NOT NULL,
    weight numeric DEFAULT 0 NOT NULL
);


--
-- Name: frontier_extraction_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_extraction_runs (
    id integer NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    pipeline_version text,
    model text,
    neighborhoods_processed integer,
    statements_emitted integer,
    statements_grounded integer,
    notes text
);


--
-- Name: TABLE frontier_extraction_runs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.frontier_extraction_runs IS 'Log of frontier-pipeline runs. One row per extract → cluster → synthesize sweep, plus one per validation pass. Provides traceability for every grounded statement, snapshot, and frontier state.';


--
-- Name: COLUMN frontier_extraction_runs.pipeline_version; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontier_extraction_runs.pipeline_version IS 'Free-form version tag for the pipeline as a whole, bumped when the prompt or schema changes meaningfully.';


--
-- Name: frontier_extraction_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_extraction_runs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_extraction_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_extraction_runs_id_seq OWNED BY public.frontier_extraction_runs.id;


--
-- Name: frontier_long_reach_opportunities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_long_reach_opportunities (
    id integer NOT NULL,
    rank integer NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    reach_scope text,
    contributing_themes jsonb DEFAULT '[]'::jsonb,
    generated_at timestamp with time zone DEFAULT now(),
    synthesis_model text
);


--
-- Name: frontier_long_reach_opportunities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_long_reach_opportunities_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_long_reach_opportunities_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_long_reach_opportunities_id_seq OWNED BY public.frontier_long_reach_opportunities.id;


--
-- Name: frontier_neighborhoods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_neighborhoods (
    frontier_id integer NOT NULL,
    neighborhood_id integer NOT NULL,
    statement_count integer DEFAULT 1 NOT NULL
);


--
-- Name: frontier_planning_clusters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_planning_clusters (
    id integer NOT NULL,
    item_type text NOT NULL,
    title text,
    summary text,
    key_items jsonb DEFAULT '[]'::jsonb,
    item_count integer NOT NULL,
    frontier_count integer NOT NULL,
    type_distribution jsonb DEFAULT '{}'::jsonb,
    category_distribution jsonb DEFAULT '{}'::jsonb,
    effort_distribution jsonb DEFAULT '{}'::jsonb,
    institutional_score numeric,
    partnership_score numeric,
    generated_at timestamp with time zone DEFAULT now(),
    theme_id integer,
    description_model text
);


--
-- Name: frontier_planning_clusters_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_planning_clusters_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_planning_clusters_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_planning_clusters_id_seq OWNED BY public.frontier_planning_clusters.id;


--
-- Name: frontier_planning_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_planning_items (
    id integer NOT NULL,
    frontier_id integer NOT NULL,
    item_type text NOT NULL,
    category text,
    effort text,
    text text NOT NULL,
    embedding public.vector(1024),
    cluster_id integer,
    generated_at timestamp with time zone DEFAULT now()
);


--
-- Name: frontier_planning_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_planning_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_planning_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_planning_items_id_seq OWNED BY public.frontier_planning_items.id;


--
-- Name: frontier_planning_themes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_planning_themes (
    id integer NOT NULL,
    title text,
    opportunity text,
    summary text,
    planning_anchors jsonb DEFAULT '[]'::jsonb,
    considerations text,
    cluster_count integer NOT NULL,
    item_count integer NOT NULL,
    frontier_count integer NOT NULL,
    type_distribution jsonb DEFAULT '{}'::jsonb,
    leverage_score numeric,
    generated_at timestamp with time zone DEFAULT now(),
    reach_summary text,
    long_reach_anchors jsonb DEFAULT '[]'::jsonb,
    description_model text
);


--
-- Name: frontier_planning_themes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_planning_themes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_planning_themes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_planning_themes_id_seq OWNED BY public.frontier_planning_themes.id;


--
-- Name: frontier_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_snapshots (
    id integer NOT NULL,
    frontier_id integer NOT NULL,
    snapshot_at timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    title text NOT NULL,
    cross_cutting_summary text,
    context text,
    frontier_description text,
    barriers text,
    research_opportunities text,
    impacts text,
    tractability text,
    framing_notes text,
    key_questions jsonb NOT NULL,
    pushing_the_frontier jsonb,
    data_gaps jsonb,
    source_paper_count integer,
    source_year_median integer,
    question_currency_summary jsonb,
    snapshot_reason text NOT NULL,
    extraction_run_id integer,
    validation_run_id integer,
    CONSTRAINT frontier_snapshots_snapshot_reason_check CHECK ((snapshot_reason = ANY (ARRAY['pipeline_rerun'::text, 'validation_currency_shift'::text, 'manual_admin'::text])))
);


--
-- Name: TABLE frontier_snapshots; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.frontier_snapshots IS 'Append-only history of synthesized frontier state. Inserted before regeneration / validation overwrites the live row. Lets the UI show how each frontier evolved over time — supports the progress-tracking narrative.';


--
-- Name: COLUMN frontier_snapshots.snapshot_reason; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontier_snapshots.snapshot_reason IS '''pipeline_rerun'' = extract→cluster→synthesize re-ran; ''validation_currency_shift'' = ≥1 question''s currency changed at validation; ''manual_admin'' = explicit save from admin UI.';


--
-- Name: COLUMN frontier_snapshots.validation_run_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontier_snapshots.validation_run_id IS 'Validation pass that triggered this snapshot, if any. Mutually exclusive with extraction_run_id in practice — a snapshot is taken because of one or the other, not both.';


--
-- Name: frontier_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_snapshots_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_snapshots_id_seq OWNED BY public.frontier_snapshots.id;


--
-- Name: frontier_source_statements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_source_statements (
    id integer NOT NULL,
    frontier_id integer,
    neighborhood_id integer NOT NULL,
    statement_text text NOT NULL,
    management_relevance integer,
    source_section text,
    concepts jsonb DEFAULT '[]'::jsonb,
    protocols jsonb DEFAULT '[]'::jsonb,
    datasets_needed jsonb DEFAULT '[]'::jsonb,
    kind text,
    confidence text,
    extraction_run_id integer,
    CONSTRAINT frontier_source_statements_confidence_check CHECK (((confidence IS NULL) OR (confidence = ANY (ARRAY['low'::text, 'moderate'::text, 'high'::text])))),
    CONSTRAINT frontier_source_statements_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['open_question'::text, 'data_gap'::text, 'methodological_blocker'::text, 'coordination_gap'::text]))))
);


--
-- Name: frontier_source_statements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_source_statements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_source_statements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_source_statements_id_seq OWNED BY public.frontier_source_statements.id;


--
-- Name: frontier_statement_papers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_statement_papers (
    id integer NOT NULL,
    statement_id integer NOT NULL,
    pub_id integer NOT NULL,
    snippet text NOT NULL,
    role text NOT NULL,
    position_in_paper text,
    match_confidence real,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT frontier_statement_papers_match_confidence_check CHECK (((match_confidence IS NULL) OR ((match_confidence >= (0)::double precision) AND (match_confidence <= (1)::double precision)))),
    CONSTRAINT frontier_statement_papers_role_check CHECK ((role = ANY (ARRAY['articulates'::text, 'reinforces'::text, 'addresses'::text, 'contradicts'::text])))
);


--
-- Name: TABLE frontier_statement_papers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.frontier_statement_papers IS 'Per-statement citations. Each row grounds a frontier source statement in a specific paper with a verbatim quote — the architectural break from primer-as-evidence to paper-as-evidence.';


--
-- Name: COLUMN frontier_statement_papers.position_in_paper; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontier_statement_papers.position_in_paper IS '''abstract'' | ''key_finding'' | ''supporting_evidence'' — where in the input the snippet was found.';


--
-- Name: COLUMN frontier_statement_papers.match_confidence; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontier_statement_papers.match_confidence IS '1.0 = exact-substring match; <1.0 = fuzzy-match fallback (longest-verbatim-prefix). NULL pre-backfill.';


--
-- Name: frontier_statement_papers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_statement_papers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_statement_papers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_statement_papers_id_seq OWNED BY public.frontier_statement_papers.id;


--
-- Name: frontier_validation_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontier_validation_runs (
    id integer NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    frontiers_checked integer DEFAULT 0 NOT NULL,
    questions_checked integer DEFAULT 0 NOT NULL,
    currency_changes integer DEFAULT 0 NOT NULL,
    model_name text,
    cost_usd numeric(10,4),
    notes text
);


--
-- Name: TABLE frontier_validation_runs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.frontier_validation_runs IS 'Audit log of currency-validation passes (validate-frontier-currency.ts). One row per pass; frontiers.last_validation_run_id points at the most recent pass that touched a given frontier.';


--
-- Name: frontier_validation_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontier_validation_runs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontier_validation_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontier_validation_runs_id_seq OWNED BY public.frontier_validation_runs.id;


--
-- Name: frontiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.frontiers (
    id integer NOT NULL,
    cluster_id integer NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    context text,
    frontier_description text,
    barriers text,
    research_opportunities text,
    impacts text,
    cross_cutting_summary text,
    tractability text,
    framing_notes text,
    key_questions jsonb DEFAULT '[]'::jsonb,
    pushing_the_frontier jsonb DEFAULT '[]'::jsonb,
    data_gaps jsonb DEFAULT '[]'::jsonb,
    avg_management_relevance numeric,
    source_cluster_size integer,
    source_neighborhoods integer,
    generated_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    synthesis_model text,
    source_paper_count integer,
    source_year_median integer,
    source_year_p10 integer,
    source_year_p90 integer,
    last_validation_run_id integer,
    extraction_run_id integer,
    question_currency_summary jsonb,
    last_validated_at timestamp with time zone,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: COLUMN frontiers.source_paper_count; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontiers.source_paper_count IS 'Distinct cited pub_ids across all key_questions + data_gaps. Updated by synthesize step.';


--
-- Name: COLUMN frontiers.source_year_median; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontiers.source_year_median IS 'Median publication year across cited papers. The recency signal for index-page currency display.';


--
-- Name: COLUMN frontiers.extraction_run_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontiers.extraction_run_id IS 'Pipeline run that produced this frontier. NULL = legacy frontier from the primer-derived pipeline (pre-grounded). Non-NULL = grounded-pipeline frontier with verbatim cites on key_questions / data_gaps.';


--
-- Name: COLUMN frontiers.question_currency_summary; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontiers.question_currency_summary IS 'Rollup of currency states across key_questions + data_gaps, e.g. {"open": 6, "partially_addressed": 0, "addressed": 0}. Updated by validate-frontier-currency.ts after each pass.';


--
-- Name: COLUMN frontiers.last_validated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.frontiers.last_validated_at IS 'Timestamp of the most recent currency-validation pass. Drives the "Currency last checked YYYY-MM-DD" affordance on the frontier detail page.';


--
-- Name: frontiers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.frontiers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: frontiers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.frontiers_id_seq OWNED BY public.frontiers.id;


--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id integer NOT NULL,
    alt character varying NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    url character varying,
    thumbnail_u_r_l character varying,
    filename character varying,
    mime_type character varying,
    filesize numeric,
    width numeric,
    height numeric,
    focal_x numeric,
    focal_y numeric
);


--
-- Name: media_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.media_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: media_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.media_id_seq OWNED BY public.media.id;


--
-- Name: neighborhood_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.neighborhood_members (
    id integer NOT NULL,
    neighborhood_id integer NOT NULL,
    entity_type text NOT NULL,
    entity_id integer NOT NULL,
    node_id text NOT NULL,
    label text,
    degree integer DEFAULT 0
);


--
-- Name: neighborhood_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.neighborhood_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: neighborhood_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.neighborhood_members_id_seq OWNED BY public.neighborhood_members.id;


--
-- Name: neighborhoods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.neighborhoods (
    id integer NOT NULL,
    community_id integer NOT NULL,
    title text NOT NULL,
    summary text,
    label text,
    themes text[] DEFAULT '{}'::text[],
    size integer DEFAULT 0 NOT NULL,
    type_counts jsonb DEFAULT '{}'::jsonb,
    top_members jsonb DEFAULT '[]'::jsonb,
    top_by_type jsonb DEFAULT '{}'::jsonb,
    resolution double precision DEFAULT 1.0,
    generated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    primer text,
    primer_type text,
    primer_generated_at timestamp with time zone,
    primer_citations jsonb DEFAULT '[]'::jsonb,
    primer_model text,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: neighborhoods_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.neighborhoods_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: neighborhoods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.neighborhoods_id_seq OWNED BY public.neighborhoods.id;


--
-- Name: payload_kv; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_kv (
    id integer NOT NULL,
    key character varying NOT NULL,
    data jsonb NOT NULL
);


--
-- Name: payload_kv_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_kv_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_kv_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_kv_id_seq OWNED BY public.payload_kv.id;


--
-- Name: payload_locked_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_locked_documents (
    id integer NOT NULL,
    global_slug character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);


--
-- Name: payload_locked_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_locked_documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_locked_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_locked_documents_id_seq OWNED BY public.payload_locked_documents.id;


--
-- Name: payload_locked_documents_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_locked_documents_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    users_id integer,
    media_id integer,
    documents_id integer,
    publications_id integer,
    datasets_id integer,
    topics_id integer,
    authors_id integer,
    projects_id integer,
    species_id integer,
    places_id integer,
    protocols_id integer,
    concepts_id integer,
    stories_id integer,
    content_flags_id integer,
    eras_id integer
);


--
-- Name: payload_locked_documents_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_locked_documents_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_locked_documents_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_locked_documents_rels_id_seq OWNED BY public.payload_locked_documents_rels.id;


--
-- Name: payload_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_migrations (
    id integer NOT NULL,
    name character varying,
    batch numeric,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);


--
-- Name: payload_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_migrations_id_seq OWNED BY public.payload_migrations.id;


--
-- Name: payload_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_preferences (
    id integer NOT NULL,
    key character varying,
    value jsonb,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL
);


--
-- Name: payload_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_preferences_id_seq OWNED BY public.payload_preferences.id;


--
-- Name: payload_preferences_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payload_preferences_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    users_id integer
);


--
-- Name: payload_preferences_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payload_preferences_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payload_preferences_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payload_preferences_rels_id_seq OWNED BY public.payload_preferences_rels.id;


--
-- Name: places; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.places (
    id integer NOT NULL,
    name text NOT NULL,
    place_type text,
    scale text,
    parent_place_id integer,
    ancestor_ids integer[] DEFAULT '{}'::integer[],
    lat double precision,
    lon double precision,
    bounding_box jsonb,
    elevation_m integer,
    elevation_min_m integer,
    elevation_max_m integer,
    area_km2 numeric,
    habitat_types text[] DEFAULT '{}'::text[],
    description text,
    aliases text[] DEFAULT '{}'::text[],
    external_ids jsonb,
    mention_count integer DEFAULT 0,
    publication_count integer DEFAULT 0,
    embedding public.vector(1024),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: places_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.places_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: places_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.places_id_seq OWNED BY public.places.id;


--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects (
    id integer NOT NULL,
    name character varying NOT NULL,
    description text,
    project_type public.enum_projects_project_type DEFAULT 'research_plan'::public.enum_projects_project_type,
    status public.enum_projects_status DEFAULT 'active'::public.enum_projects_status,
    pi character varying,
    pi_author_id integer,
    field_of_science character varying,
    research_areas text,
    start_year integer,
    end_year integer,
    discovery_keywords text,
    auto_discovery_enabled boolean DEFAULT true,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    embedding public.vector(1024),
    parent_project_id integer,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    plan_id character varying,
    renews_project_id integer
);


--
-- Name: projects_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.projects_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.projects_id_seq OWNED BY public.projects.id;


--
-- Name: projects_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.projects_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    publications_id integer,
    datasets_id integer,
    documents_id integer,
    topics_id integer
);


--
-- Name: projects_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.projects_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: projects_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.projects_rels_id_seq OWNED BY public.projects_rels.id;


--
-- Name: protocols; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.protocols (
    id integer NOT NULL,
    name text NOT NULL,
    slug text,
    category text,
    subcategory text,
    description text,
    typical_equipment text[] DEFAULT '{}'::text[],
    typical_duration text,
    typical_frequency text,
    prerequisites text[] DEFAULT '{}'::text[],
    output_measurements text[] DEFAULT '{}'::text[],
    standardized boolean DEFAULT false,
    standard_reference text,
    origin_paper_id integer,
    parent_protocol_id integer,
    related_protocol_ids integer[] DEFAULT '{}'::integer[],
    approved boolean DEFAULT false,
    mention_count integer DEFAULT 0,
    publication_count integer DEFAULT 0,
    embedding public.vector(1024),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    disciplines text[] DEFAULT '{}'::text[],
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: protocols_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.protocols_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: protocols_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.protocols_id_seq OWNED BY public.protocols.id;


--
-- Name: publication_protocol_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publication_protocol_steps (
    id integer NOT NULL,
    publication_id integer NOT NULL,
    step_index integer NOT NULL,
    action text,
    details text,
    quantities text,
    duration text,
    conditions text,
    equipment text[] DEFAULT '{}'::text[]
);


--
-- Name: publication_protocol_steps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publication_protocol_steps_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publication_protocol_steps_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publication_protocol_steps_id_seq OWNED BY public.publication_protocol_steps.id;


--
-- Name: publication_student_authors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publication_student_authors (
    id integer NOT NULL,
    publication_id integer NOT NULL,
    author_id integer,
    author_name character varying NOT NULL,
    student_program character varying,
    detection_method character varying NOT NULL,
    curated boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    evidence jsonb
);


--
-- Name: publication_student_authors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publication_student_authors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publication_student_authors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publication_student_authors_id_seq OWNED BY public.publication_student_authors.id;


--
-- Name: publications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications (
    id integer NOT NULL,
    title character varying NOT NULL,
    year numeric NOT NULL,
    publication_type public.enum_publications_publication_type NOT NULL,
    journal character varying,
    volume character varying,
    issue character varying,
    pages character varying,
    doi character varying,
    publisher character varying,
    abstract character varying,
    full_text character varying,
    source_file_id integer,
    pdf_available boolean DEFAULT false,
    pdf_link character varying,
    external_url character varying,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    search_vector tsvector,
    data_source public.enum_publications_data_source DEFAULT 'rmbl_database'::public.enum_publications_data_source NOT NULL,
    discovery_method public.enum_publications_discovery_method DEFAULT 'rmbl_api'::public.enum_publications_discovery_method NOT NULL,
    external_citation_count integer DEFAULT 0,
    citation_count_updated_at timestamp with time zone,
    embedding public.vector(1024),
    pdf_restricted boolean DEFAULT false,
    pdf_source_description text,
    pdf_acquired_at date,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    rmbl_research text,
    pdf_rights_basis text,
    pdf_rights_checked_at timestamp with time zone,
    rmbl_research_score real,
    sfa_program character varying,
    sail_program character varying,
    funding_program_evidence jsonb,
    funding_programs_checked_at timestamp with time zone,
    student_paper_level text,
    student_paper_program text,
    student_paper_info jsonb,
    student_paper_classified_at timestamp with time zone,
    legacy_student_flag boolean,
    undergrad_author text,
    reu_author boolean
);


--
-- Name: publications_authors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_authors (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    given character varying NOT NULL,
    family character varying NOT NULL,
    orcid character varying
);


--
-- Name: publications_editors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_editors (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    given character varying NOT NULL,
    family character varying NOT NULL
);


--
-- Name: publications_geographic_scope; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_geographic_scope (
    "order" integer NOT NULL,
    parent_id integer NOT NULL,
    value public.enum_publications_geographic_scope,
    id integer NOT NULL
);


--
-- Name: publications_geographic_scope_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publications_geographic_scope_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publications_geographic_scope_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publications_geographic_scope_id_seq OWNED BY public.publications_geographic_scope.id;


--
-- Name: publications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publications_id_seq OWNED BY public.publications.id;


--
-- Name: publications_keywords; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_keywords (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    keyword character varying NOT NULL
);


--
-- Name: publications_mentors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_mentors (
    id integer NOT NULL,
    _parent_id integer NOT NULL,
    _order integer DEFAULT 0 NOT NULL,
    name character varying NOT NULL
);


--
-- Name: publications_mentors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publications_mentors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publications_mentors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publications_mentors_id_seq OWNED BY public.publications_mentors.id;


--
-- Name: publications_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.publications_rels (
    id integer NOT NULL,
    "order" integer,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    topics_id integer
);


--
-- Name: publications_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.publications_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: publications_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.publications_rels_id_seq OWNED BY public.publications_rels.id;


--
-- Name: references_cited; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.references_cited (
    id integer NOT NULL,
    source_publication_id integer,
    source_document_id integer,
    cited_title character varying,
    cited_authors character varying,
    cited_year integer,
    cited_doi character varying,
    cited_journal character varying,
    raw_citation text,
    target_publication_id integer,
    target_dataset_id integer,
    link_type character varying DEFAULT 'external'::character varying,
    match_method character varying,
    match_confidence real,
    extraction_source character varying,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reference_category text,
    target_document_id integer,
    source_story_id integer
);


--
-- Name: references_cited_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.references_cited_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: references_cited_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.references_cited_id_seq OWNED BY public.references_cited.id;


--
-- Name: reported_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reported_metrics (
    year integer NOT NULL,
    metric character varying NOT NULL,
    value integer NOT NULL,
    source character varying NOT NULL,
    notes text
);


--
-- Name: scenario_stories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scenario_stories (
    id integer NOT NULL,
    slug text NOT NULL,
    scenario_slug text NOT NULL,
    set_id text NOT NULL,
    set_tail text NOT NULL,
    mode text NOT NULL,
    year integer NOT NULL,
    stress_overlay text,
    inflection_point text,
    pov text NOT NULL,
    protagonist_type text,
    primary_character_role text NOT NULL,
    scene_anchor text NOT NULL,
    frontier_slug text,
    title text,
    body text,
    word_count integer,
    word_count_target integer,
    published boolean DEFAULT false,
    full_markdown text NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scenario_stories_mode_check CHECK ((mode = ANY (ARRAY['inhabitation'::text, 'inflection-point'::text, 'stress-overlay'::text]))),
    CONSTRAINT scenario_stories_set_tail_check CHECK ((set_tail = ANY (ARRAY['central'::text, 'upside'::text, 'downside'::text])))
);


--
-- Name: scenario_stories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.scenario_stories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: scenario_stories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.scenario_stories_id_seq OWNED BY public.scenario_stories.id;


--
-- Name: scenarios; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scenarios (
    id integer NOT NULL,
    slug text NOT NULL,
    set_id text NOT NULL,
    name text NOT NULL,
    version text NOT NULL,
    set_tail text NOT NULL,
    distinguishing_thesis text,
    mattering_in_2040 text,
    campaign_target_m_dollars numeric,
    campaign_range_min_m numeric,
    campaign_range_max_m numeric,
    bracket_position text,
    continuity_pct integer,
    innovation_pct integer,
    frontier_portfolio jsonb DEFAULT '[]'::jsonb,
    upside_conditions text,
    downside_conditions text,
    synopsis text,
    setting text,
    phase_1 text,
    phase_2 text,
    phase_3 text,
    lines_of_inquiry text,
    moments_of_choice text,
    audience_lens_research text,
    audience_lens_institution text,
    audience_lens_donor text,
    overlay_robustness text,
    plausibility_caveats text,
    coda text,
    full_markdown text NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scenarios_set_tail_check CHECK ((set_tail = ANY (ARRAY['central'::text, 'upside'::text, 'downside'::text])))
);


--
-- Name: scenarios_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.scenarios_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: scenarios_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.scenarios_id_seq OWNED BY public.scenarios.id;


--
-- Name: species; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.species (
    id integer NOT NULL,
    canonical_name text NOT NULL,
    rank text NOT NULL,
    scientific_name text,
    authority text,
    common_names text[] DEFAULT '{}'::text[],
    synonyms text[] DEFAULT '{}'::text[],
    parent_taxon_id integer,
    kingdom text,
    phylum text,
    class_name text,
    order_name text,
    family text,
    conservation_status text,
    native_to_rmbl text,
    ecological_roles text[] DEFAULT '{}'::text[],
    description text,
    external_ids jsonb,
    image_url text,
    mention_count integer DEFAULT 0,
    publication_count integer DEFAULT 0,
    embedding public.vector(1024),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: species_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.species_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: species_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.species_id_seq OWNED BY public.species.id;


--
-- Name: stakeholders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stakeholders (
    id integer NOT NULL,
    name text NOT NULL,
    stakeholder_type text,
    aliases text[] DEFAULT '{}'::text[],
    parent_id integer,
    description text,
    mention_count integer DEFAULT 0,
    publication_count integer DEFAULT 0,
    document_count integer DEFAULT 0,
    embedding public.vector(1024),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: stakeholders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stakeholders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stakeholders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stakeholders_id_seq OWNED BY public.stakeholders.id;


--
-- Name: stories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stories (
    id integer NOT NULL,
    title character varying NOT NULL,
    story_type character varying DEFAULT 'other'::character varying,
    author character varying,
    date timestamp(3) with time zone,
    summary text,
    full_text text,
    media_url character varying,
    media_type character varying,
    source_url character varying,
    duration character varying,
    location character varying,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    search_vector tsvector,
    embedding public.vector(1024)
);


--
-- Name: stories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stories_id_seq OWNED BY public.stories.id;


--
-- Name: stories_participants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stories_participants (
    id integer NOT NULL,
    _parent_id integer NOT NULL,
    _order integer DEFAULT 1 NOT NULL,
    name character varying NOT NULL,
    role character varying
);


--
-- Name: stories_participants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stories_participants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stories_participants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stories_participants_id_seq OWNED BY public.stories_participants.id;


--
-- Name: stories_rels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stories_rels (
    id integer NOT NULL,
    parent_id integer NOT NULL,
    path character varying NOT NULL,
    topics_id integer,
    "order" integer
);


--
-- Name: stories_rels_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stories_rels_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stories_rels_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stories_rels_id_seq OWNED BY public.stories_rels.id;


--
-- Name: sync_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_log (
    id integer NOT NULL,
    sync_direction character varying(10) NOT NULL,
    collection character varying(30) NOT NULL,
    records_pulled integer DEFAULT 0,
    records_pushed integer DEFAULT 0,
    records_skipped integer DEFAULT 0,
    conflicts integer DEFAULT 0,
    started_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    last_sync_timestamp timestamp with time zone
);


--
-- Name: sync_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_log_id_seq OWNED BY public.sync_log.id;


--
-- Name: topics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.topics (
    id integer NOT NULL,
    name character varying NOT NULL,
    parent_id integer,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    curated_fields jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: topics_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.topics_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: topics_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.topics_id_seq OWNED BY public.topics.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    email character varying NOT NULL,
    reset_password_token character varying,
    reset_password_expiration timestamp(3) with time zone,
    salt character varying,
    hash character varying,
    login_attempts numeric DEFAULT 0,
    lock_until timestamp(3) with time zone
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: users_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users_sessions (
    _order integer NOT NULL,
    _parent_id integer NOT NULL,
    id character varying NOT NULL,
    created_at timestamp(3) with time zone,
    expires_at timestamp(3) with time zone NOT NULL
);


--
-- Name: authors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors ALTER COLUMN id SET DEFAULT nextval('public.authors_id_seq'::regclass);


--
-- Name: authors_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels ALTER COLUMN id SET DEFAULT nextval('public.authors_rels_id_seq'::regclass);


--
-- Name: checklist_editions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_editions ALTER COLUMN id SET DEFAULT nextval('public.checklist_editions_id_seq'::regclass);


--
-- Name: checklist_entries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_entries ALTER COLUMN id SET DEFAULT nextval('public.checklist_entries_id_seq'::regclass);


--
-- Name: checklists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklists ALTER COLUMN id SET DEFAULT nextval('public.checklists_id_seq'::regclass);


--
-- Name: code_repositories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.code_repositories ALTER COLUMN id SET DEFAULT nextval('public.code_repositories_id_seq'::regclass);


--
-- Name: concepts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.concepts ALTER COLUMN id SET DEFAULT nextval('public.concepts_id_seq'::regclass);


--
-- Name: content_chunks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_chunks ALTER COLUMN id SET DEFAULT nextval('public.content_chunks_id_seq'::regclass);


--
-- Name: content_flags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_flags ALTER COLUMN id SET DEFAULT nextval('public.content_flags_id_seq'::regclass);


--
-- Name: data_repositories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_repositories ALTER COLUMN id SET DEFAULT nextval('public.data_repositories_id_seq'::regclass);


--
-- Name: dataset_reuse_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dataset_reuse_events ALTER COLUMN id SET DEFAULT nextval('public.dataset_reuse_events_id_seq'::regclass);


--
-- Name: datasets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets ALTER COLUMN id SET DEFAULT nextval('public.datasets_id_seq'::regclass);


--
-- Name: datasets_data_format id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_data_format ALTER COLUMN id SET DEFAULT nextval('public.datasets_data_format_id_seq'::regclass);


--
-- Name: datasets_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_rels ALTER COLUMN id SET DEFAULT nextval('public.datasets_rels_id_seq'::regclass);


--
-- Name: documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents ALTER COLUMN id SET DEFAULT nextval('public.documents_id_seq'::regclass);


--
-- Name: documents_geographic_scope id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_geographic_scope ALTER COLUMN id SET DEFAULT nextval('public.documents_geographic_scope_id_seq'::regclass);


--
-- Name: documents_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_rels ALTER COLUMN id SET DEFAULT nextval('public.documents_rels_id_seq'::regclass);


--
-- Name: duplicate_tombstones id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.duplicate_tombstones ALTER COLUMN id SET DEFAULT nextval('public.duplicate_tombstones_id_seq'::regclass);


--
-- Name: entity_candidates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_candidates ALTER COLUMN id SET DEFAULT nextval('public.entity_candidates_id_seq'::regclass);


--
-- Name: entity_mentions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_mentions ALTER COLUMN id SET DEFAULT nextval('public.entity_mentions_id_seq'::regclass);


--
-- Name: era_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.era_members ALTER COLUMN id SET DEFAULT nextval('public.era_members_id_seq'::regclass);


--
-- Name: eras id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eras ALTER COLUMN id SET DEFAULT nextval('public.eras_id_seq'::regclass);


--
-- Name: frontier_extraction_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_extraction_runs ALTER COLUMN id SET DEFAULT nextval('public.frontier_extraction_runs_id_seq'::regclass);


--
-- Name: frontier_long_reach_opportunities id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_long_reach_opportunities ALTER COLUMN id SET DEFAULT nextval('public.frontier_long_reach_opportunities_id_seq'::regclass);


--
-- Name: frontier_planning_clusters id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_clusters ALTER COLUMN id SET DEFAULT nextval('public.frontier_planning_clusters_id_seq'::regclass);


--
-- Name: frontier_planning_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_items ALTER COLUMN id SET DEFAULT nextval('public.frontier_planning_items_id_seq'::regclass);


--
-- Name: frontier_planning_themes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_themes ALTER COLUMN id SET DEFAULT nextval('public.frontier_planning_themes_id_seq'::regclass);


--
-- Name: frontier_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_snapshots ALTER COLUMN id SET DEFAULT nextval('public.frontier_snapshots_id_seq'::regclass);


--
-- Name: frontier_source_statements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_source_statements ALTER COLUMN id SET DEFAULT nextval('public.frontier_source_statements_id_seq'::regclass);


--
-- Name: frontier_statement_papers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_statement_papers ALTER COLUMN id SET DEFAULT nextval('public.frontier_statement_papers_id_seq'::regclass);


--
-- Name: frontier_validation_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_validation_runs ALTER COLUMN id SET DEFAULT nextval('public.frontier_validation_runs_id_seq'::regclass);


--
-- Name: frontiers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers ALTER COLUMN id SET DEFAULT nextval('public.frontiers_id_seq'::regclass);


--
-- Name: media id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media ALTER COLUMN id SET DEFAULT nextval('public.media_id_seq'::regclass);


--
-- Name: neighborhood_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhood_members ALTER COLUMN id SET DEFAULT nextval('public.neighborhood_members_id_seq'::regclass);


--
-- Name: neighborhoods id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhoods ALTER COLUMN id SET DEFAULT nextval('public.neighborhoods_id_seq'::regclass);


--
-- Name: payload_kv id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_kv ALTER COLUMN id SET DEFAULT nextval('public.payload_kv_id_seq'::regclass);


--
-- Name: payload_locked_documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents ALTER COLUMN id SET DEFAULT nextval('public.payload_locked_documents_id_seq'::regclass);


--
-- Name: payload_locked_documents_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels ALTER COLUMN id SET DEFAULT nextval('public.payload_locked_documents_rels_id_seq'::regclass);


--
-- Name: payload_migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_migrations ALTER COLUMN id SET DEFAULT nextval('public.payload_migrations_id_seq'::regclass);


--
-- Name: payload_preferences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences ALTER COLUMN id SET DEFAULT nextval('public.payload_preferences_id_seq'::regclass);


--
-- Name: payload_preferences_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences_rels ALTER COLUMN id SET DEFAULT nextval('public.payload_preferences_rels_id_seq'::regclass);


--
-- Name: places id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places ALTER COLUMN id SET DEFAULT nextval('public.places_id_seq'::regclass);


--
-- Name: projects id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects ALTER COLUMN id SET DEFAULT nextval('public.projects_id_seq'::regclass);


--
-- Name: projects_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels ALTER COLUMN id SET DEFAULT nextval('public.projects_rels_id_seq'::regclass);


--
-- Name: protocols id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.protocols ALTER COLUMN id SET DEFAULT nextval('public.protocols_id_seq'::regclass);


--
-- Name: publication_protocol_steps id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_protocol_steps ALTER COLUMN id SET DEFAULT nextval('public.publication_protocol_steps_id_seq'::regclass);


--
-- Name: publication_student_authors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_student_authors ALTER COLUMN id SET DEFAULT nextval('public.publication_student_authors_id_seq'::regclass);


--
-- Name: publications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications ALTER COLUMN id SET DEFAULT nextval('public.publications_id_seq'::regclass);


--
-- Name: publications_geographic_scope id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_geographic_scope ALTER COLUMN id SET DEFAULT nextval('public.publications_geographic_scope_id_seq'::regclass);


--
-- Name: publications_mentors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_mentors ALTER COLUMN id SET DEFAULT nextval('public.publications_mentors_id_seq'::regclass);


--
-- Name: publications_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_rels ALTER COLUMN id SET DEFAULT nextval('public.publications_rels_id_seq'::regclass);


--
-- Name: references_cited id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited ALTER COLUMN id SET DEFAULT nextval('public.references_cited_id_seq'::regclass);


--
-- Name: scenario_stories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenario_stories ALTER COLUMN id SET DEFAULT nextval('public.scenario_stories_id_seq'::regclass);


--
-- Name: scenarios id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenarios ALTER COLUMN id SET DEFAULT nextval('public.scenarios_id_seq'::regclass);


--
-- Name: species id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.species ALTER COLUMN id SET DEFAULT nextval('public.species_id_seq'::regclass);


--
-- Name: stakeholders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholders ALTER COLUMN id SET DEFAULT nextval('public.stakeholders_id_seq'::regclass);


--
-- Name: stories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories ALTER COLUMN id SET DEFAULT nextval('public.stories_id_seq'::regclass);


--
-- Name: stories_participants id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_participants ALTER COLUMN id SET DEFAULT nextval('public.stories_participants_id_seq'::regclass);


--
-- Name: stories_rels id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_rels ALTER COLUMN id SET DEFAULT nextval('public.stories_rels_id_seq'::regclass);


--
-- Name: sync_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_log ALTER COLUMN id SET DEFAULT nextval('public.sync_log_id_seq'::regclass);


--
-- Name: topics id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.topics ALTER COLUMN id SET DEFAULT nextval('public.topics_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: authors authors_orcid_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors
    ADD CONSTRAINT authors_orcid_key UNIQUE (orcid);


--
-- Name: authors authors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors
    ADD CONSTRAINT authors_pkey PRIMARY KEY (id);


--
-- Name: authors_rels authors_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels
    ADD CONSTRAINT authors_rels_pkey PRIMARY KEY (id);


--
-- Name: checklist_editions checklist_editions_checklist_id_label_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_editions
    ADD CONSTRAINT checklist_editions_checklist_id_label_key UNIQUE (checklist_id, label);


--
-- Name: checklist_editions checklist_editions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_editions
    ADD CONSTRAINT checklist_editions_pkey PRIMARY KEY (id);


--
-- Name: checklist_entries checklist_entries_edition_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_entries
    ADD CONSTRAINT checklist_entries_edition_id_position_key UNIQUE (edition_id, "position");


--
-- Name: checklist_entries checklist_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_entries
    ADD CONSTRAINT checklist_entries_pkey PRIMARY KEY (id);


--
-- Name: checklists checklists_list_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklists
    ADD CONSTRAINT checklists_list_key_key UNIQUE (list_key);


--
-- Name: checklists checklists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklists
    ADD CONSTRAINT checklists_pkey PRIMARY KEY (id);


--
-- Name: checklists checklists_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklists
    ADD CONSTRAINT checklists_slug_key UNIQUE (slug);


--
-- Name: code_repositories code_repositories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.code_repositories
    ADD CONSTRAINT code_repositories_pkey PRIMARY KEY (id);


--
-- Name: code_repositories code_repositories_publication_id_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.code_repositories
    ADD CONSTRAINT code_repositories_publication_id_url_key UNIQUE (publication_id, url);


--
-- Name: concepts concepts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.concepts
    ADD CONSTRAINT concepts_pkey PRIMARY KEY (id);


--
-- Name: content_chunks content_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_chunks
    ADD CONSTRAINT content_chunks_pkey PRIMARY KEY (id);


--
-- Name: content_flags content_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_flags
    ADD CONSTRAINT content_flags_pkey PRIMARY KEY (id);


--
-- Name: data_repositories data_repositories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_repositories
    ADD CONSTRAINT data_repositories_pkey PRIMARY KEY (id);


--
-- Name: data_repositories data_repositories_publication_id_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_repositories
    ADD CONSTRAINT data_repositories_publication_id_url_key UNIQUE (publication_id, url);


--
-- Name: dataset_reuse_events dataset_reuse_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dataset_reuse_events
    ADD CONSTRAINT dataset_reuse_events_pkey PRIMARY KEY (id);


--
-- Name: datasets_creators datasets_creators_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_creators
    ADD CONSTRAINT datasets_creators_pkey PRIMARY KEY (id);


--
-- Name: datasets_data_format datasets_data_format_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_data_format
    ADD CONSTRAINT datasets_data_format_pkey PRIMARY KEY (id);


--
-- Name: datasets datasets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets
    ADD CONSTRAINT datasets_pkey PRIMARY KEY (id);


--
-- Name: datasets_rels datasets_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_rels
    ADD CONSTRAINT datasets_rels_pkey PRIMARY KEY (id);


--
-- Name: documents_geographic_scope documents_geographic_scope_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_geographic_scope
    ADD CONSTRAINT documents_geographic_scope_pkey PRIMARY KEY (id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: documents_rels documents_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_rels
    ADD CONSTRAINT documents_rels_pkey PRIMARY KEY (id);


--
-- Name: duplicate_tombstones duplicate_tombstones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.duplicate_tombstones
    ADD CONSTRAINT duplicate_tombstones_pkey PRIMARY KEY (id);


--
-- Name: entity_candidates entity_candidates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_candidates
    ADD CONSTRAINT entity_candidates_pkey PRIMARY KEY (id);


--
-- Name: entity_mentions entity_mentions_entity_type_entity_id_collection_item_id_ro_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_mentions
    ADD CONSTRAINT entity_mentions_entity_type_entity_id_collection_item_id_ro_key UNIQUE (entity_type, entity_id, collection, item_id, role);


--
-- Name: entity_mentions entity_mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_mentions
    ADD CONSTRAINT entity_mentions_pkey PRIMARY KEY (id);


--
-- Name: era_members era_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.era_members
    ADD CONSTRAINT era_members_pkey PRIMARY KEY (id);


--
-- Name: era_members era_members_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.era_members
    ADD CONSTRAINT era_members_unique UNIQUE (era_id, collection, item_id);


--
-- Name: eras eras_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eras
    ADD CONSTRAINT eras_pkey PRIMARY KEY (id);


--
-- Name: eras eras_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eras
    ADD CONSTRAINT eras_slug_key UNIQUE (slug);


--
-- Name: frontier_entities frontier_entities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_entities
    ADD CONSTRAINT frontier_entities_pkey PRIMARY KEY (frontier_id, entity_type, entity_id);


--
-- Name: frontier_extraction_runs frontier_extraction_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_extraction_runs
    ADD CONSTRAINT frontier_extraction_runs_pkey PRIMARY KEY (id);


--
-- Name: frontier_long_reach_opportunities frontier_long_reach_opportunities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_long_reach_opportunities
    ADD CONSTRAINT frontier_long_reach_opportunities_pkey PRIMARY KEY (id);


--
-- Name: frontier_neighborhoods frontier_neighborhoods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_neighborhoods
    ADD CONSTRAINT frontier_neighborhoods_pkey PRIMARY KEY (frontier_id, neighborhood_id);


--
-- Name: frontier_planning_clusters frontier_planning_clusters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_clusters
    ADD CONSTRAINT frontier_planning_clusters_pkey PRIMARY KEY (id);


--
-- Name: frontier_planning_items frontier_planning_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_items
    ADD CONSTRAINT frontier_planning_items_pkey PRIMARY KEY (id);


--
-- Name: frontier_planning_themes frontier_planning_themes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_themes
    ADD CONSTRAINT frontier_planning_themes_pkey PRIMARY KEY (id);


--
-- Name: frontier_snapshots frontier_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_snapshots
    ADD CONSTRAINT frontier_snapshots_pkey PRIMARY KEY (id);


--
-- Name: frontier_source_statements frontier_source_statements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_source_statements
    ADD CONSTRAINT frontier_source_statements_pkey PRIMARY KEY (id);


--
-- Name: frontier_statement_papers frontier_statement_papers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_statement_papers
    ADD CONSTRAINT frontier_statement_papers_pkey PRIMARY KEY (id);


--
-- Name: frontier_validation_runs frontier_validation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_validation_runs
    ADD CONSTRAINT frontier_validation_runs_pkey PRIMARY KEY (id);


--
-- Name: frontiers frontiers_extraction_run_cluster_uniq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers
    ADD CONSTRAINT frontiers_extraction_run_cluster_uniq UNIQUE (extraction_run_id, cluster_id);


--
-- Name: frontiers frontiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers
    ADD CONSTRAINT frontiers_pkey PRIMARY KEY (id);


--
-- Name: frontiers frontiers_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers
    ADD CONSTRAINT frontiers_slug_key UNIQUE (slug);


--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);


--
-- Name: neighborhood_members neighborhood_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhood_members
    ADD CONSTRAINT neighborhood_members_pkey PRIMARY KEY (id);


--
-- Name: neighborhoods neighborhoods_community_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhoods
    ADD CONSTRAINT neighborhoods_community_id_key UNIQUE (community_id);


--
-- Name: neighborhoods neighborhoods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhoods
    ADD CONSTRAINT neighborhoods_pkey PRIMARY KEY (id);


--
-- Name: payload_kv payload_kv_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_kv
    ADD CONSTRAINT payload_kv_pkey PRIMARY KEY (id);


--
-- Name: payload_locked_documents payload_locked_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents
    ADD CONSTRAINT payload_locked_documents_pkey PRIMARY KEY (id);


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_pkey PRIMARY KEY (id);


--
-- Name: payload_migrations payload_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_migrations
    ADD CONSTRAINT payload_migrations_pkey PRIMARY KEY (id);


--
-- Name: payload_preferences payload_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences
    ADD CONSTRAINT payload_preferences_pkey PRIMARY KEY (id);


--
-- Name: payload_preferences_rels payload_preferences_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_pkey PRIMARY KEY (id);


--
-- Name: places places_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places
    ADD CONSTRAINT places_pkey PRIMARY KEY (id);


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: projects_rels projects_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_pkey PRIMARY KEY (id);


--
-- Name: protocols protocols_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.protocols
    ADD CONSTRAINT protocols_pkey PRIMARY KEY (id);


--
-- Name: protocols protocols_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.protocols
    ADD CONSTRAINT protocols_slug_key UNIQUE (slug);


--
-- Name: publication_protocol_steps publication_protocol_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_protocol_steps
    ADD CONSTRAINT publication_protocol_steps_pkey PRIMARY KEY (id);


--
-- Name: publication_protocol_steps publication_protocol_steps_publication_id_step_index_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_protocol_steps
    ADD CONSTRAINT publication_protocol_steps_publication_id_step_index_key UNIQUE (publication_id, step_index);


--
-- Name: publication_student_authors publication_student_authors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_student_authors
    ADD CONSTRAINT publication_student_authors_pkey PRIMARY KEY (id);


--
-- Name: publication_student_authors publication_student_authors_publication_id_author_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_student_authors
    ADD CONSTRAINT publication_student_authors_publication_id_author_name_key UNIQUE (publication_id, author_name);


--
-- Name: publications_authors publications_authors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_authors
    ADD CONSTRAINT publications_authors_pkey PRIMARY KEY (id);


--
-- Name: publications_editors publications_editors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_editors
    ADD CONSTRAINT publications_editors_pkey PRIMARY KEY (id);


--
-- Name: publications_geographic_scope publications_geographic_scope_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_geographic_scope
    ADD CONSTRAINT publications_geographic_scope_pkey PRIMARY KEY (id);


--
-- Name: publications_keywords publications_keywords_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_keywords
    ADD CONSTRAINT publications_keywords_pkey PRIMARY KEY (id);


--
-- Name: publications_mentors publications_mentors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_mentors
    ADD CONSTRAINT publications_mentors_pkey PRIMARY KEY (id);


--
-- Name: publications publications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications
    ADD CONSTRAINT publications_pkey PRIMARY KEY (id);


--
-- Name: publications_rels publications_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_rels
    ADD CONSTRAINT publications_rels_pkey PRIMARY KEY (id);


--
-- Name: references_cited references_cited_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_pkey PRIMARY KEY (id);


--
-- Name: reported_metrics reported_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reported_metrics
    ADD CONSTRAINT reported_metrics_pkey PRIMARY KEY (year, metric, source);


--
-- Name: scenario_stories scenario_stories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenario_stories
    ADD CONSTRAINT scenario_stories_pkey PRIMARY KEY (id);


--
-- Name: scenario_stories scenario_stories_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenario_stories
    ADD CONSTRAINT scenario_stories_slug_key UNIQUE (slug);


--
-- Name: scenarios scenarios_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenarios
    ADD CONSTRAINT scenarios_pkey PRIMARY KEY (id);


--
-- Name: scenarios scenarios_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenarios
    ADD CONSTRAINT scenarios_slug_key UNIQUE (slug);


--
-- Name: species species_canonical_name_rank_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.species
    ADD CONSTRAINT species_canonical_name_rank_key UNIQUE (canonical_name, rank);


--
-- Name: species species_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.species
    ADD CONSTRAINT species_pkey PRIMARY KEY (id);


--
-- Name: stakeholders stakeholders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholders
    ADD CONSTRAINT stakeholders_pkey PRIMARY KEY (id);


--
-- Name: stories_participants stories_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_participants
    ADD CONSTRAINT stories_participants_pkey PRIMARY KEY (id);


--
-- Name: stories stories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories
    ADD CONSTRAINT stories_pkey PRIMARY KEY (id);


--
-- Name: stories_rels stories_rels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_rels
    ADD CONSTRAINT stories_rels_pkey PRIMARY KEY (id);


--
-- Name: sync_log sync_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_log
    ADD CONSTRAINT sync_log_pkey PRIMARY KEY (id);


--
-- Name: topics topics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.topics
    ADD CONSTRAINT topics_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users_sessions users_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_sessions
    ADD CONSTRAINT users_sessions_pkey PRIMARY KEY (id);


--
-- Name: authors_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_created_at_idx ON public.authors USING btree (created_at);


--
-- Name: authors_family_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_family_name_idx ON public.authors USING btree (family_name);


--
-- Name: authors_orcid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_orcid_idx ON public.authors USING btree (orcid);


--
-- Name: authors_rels_datasets_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_datasets_id_idx ON public.authors_rels USING btree (datasets_id);


--
-- Name: authors_rels_documents_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_documents_id_idx ON public.authors_rels USING btree (documents_id);


--
-- Name: authors_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_order_idx ON public.authors_rels USING btree ("order");


--
-- Name: authors_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_parent_idx ON public.authors_rels USING btree (parent_id);


--
-- Name: authors_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_path_idx ON public.authors_rels USING btree (path);


--
-- Name: authors_rels_publications_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_rels_publications_id_idx ON public.authors_rels USING btree (publications_id);


--
-- Name: authors_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_updated_at_idx ON public.authors USING btree (updated_at);


--
-- Name: authors_work_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX authors_work_count_idx ON public.authors USING btree (work_count DESC);


--
-- Name: checklist_entries_edition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX checklist_entries_edition_idx ON public.checklist_entries USING btree (edition_id);


--
-- Name: checklist_entries_species_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX checklist_entries_species_idx ON public.checklist_entries USING btree (species_id);


--
-- Name: code_repositories_language_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX code_repositories_language_idx ON public.code_repositories USING btree (language);


--
-- Name: code_repositories_platform_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX code_repositories_platform_idx ON public.code_repositories USING btree (platform);


--
-- Name: code_repositories_publication_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX code_repositories_publication_idx ON public.code_repositories USING btree (publication_id);


--
-- Name: concepts_aliases_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX concepts_aliases_gin ON public.concepts USING gin (aliases);


--
-- Name: concepts_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX concepts_embedding_idx ON public.concepts USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: concepts_publication_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX concepts_publication_count_idx ON public.concepts USING btree (publication_count DESC);


--
-- Name: concepts_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX concepts_scope_idx ON public.concepts USING btree (scope);


--
-- Name: concepts_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX concepts_type_idx ON public.concepts USING btree (concept_type);


--
-- Name: content_chunks_collection_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_chunks_collection_item_idx ON public.content_chunks USING btree (collection, item_id);


--
-- Name: content_chunks_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_chunks_embedding_idx ON public.content_chunks USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: data_repositories_doi_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX data_repositories_doi_idx ON public.data_repositories USING btree (external_doi);


--
-- Name: data_repositories_linked_dataset_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX data_repositories_linked_dataset_idx ON public.data_repositories USING btree (linked_dataset_id);


--
-- Name: data_repositories_platform_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX data_repositories_platform_idx ON public.data_repositories USING btree (platform);


--
-- Name: data_repositories_publication_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX data_repositories_publication_idx ON public.data_repositories USING btree (publication_id);


--
-- Name: dataset_reuse_events_dataset_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dataset_reuse_events_dataset_idx ON public.dataset_reuse_events USING btree (dataset_id);


--
-- Name: dataset_reuse_events_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dataset_reuse_events_uniq ON public.dataset_reuse_events USING btree (dataset_id, channel, COALESCE(citing_publication_id, '-1'::integer), COALESCE(citing_doi, ''::text));


--
-- Name: datasets_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_created_at_idx ON public.datasets USING btree (created_at);


--
-- Name: datasets_creators_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_creators_order_idx ON public.datasets_creators USING btree (_order);


--
-- Name: datasets_creators_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_creators_parent_id_idx ON public.datasets_creators USING btree (_parent_id);


--
-- Name: datasets_data_format_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_data_format_order_idx ON public.datasets_data_format USING btree ("order");


--
-- Name: datasets_data_format_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_data_format_parent_idx ON public.datasets_data_format USING btree (parent_id);


--
-- Name: datasets_doi_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX datasets_doi_unique_idx ON public.datasets USING btree (lower(TRIM(BOTH FROM doi))) WHERE ((doi IS NOT NULL) AND (TRIM(BOTH FROM doi) <> ''::text) AND (sdp_catalog_id IS NULL));


--
-- Name: datasets_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_embedding_idx ON public.datasets USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: datasets_gcmd_variables_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_gcmd_variables_idx ON public.datasets USING gin (gcmd_variables);


--
-- Name: datasets_keywords_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_keywords_idx ON public.datasets USING gin (keywords);


--
-- Name: datasets_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_rels_order_idx ON public.datasets_rels USING btree ("order");


--
-- Name: datasets_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_rels_parent_idx ON public.datasets_rels USING btree (parent_id);


--
-- Name: datasets_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_rels_path_idx ON public.datasets_rels USING btree (path);


--
-- Name: datasets_rels_publications_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_rels_publications_id_idx ON public.datasets_rels USING btree (publications_id);


--
-- Name: datasets_rels_topics_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_rels_topics_id_idx ON public.datasets_rels USING btree (topics_id);


--
-- Name: datasets_sdp_catalog_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX datasets_sdp_catalog_id_idx ON public.datasets USING btree (sdp_catalog_id) WHERE (sdp_catalog_id IS NOT NULL);


--
-- Name: datasets_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_search_idx ON public.datasets USING gin (search_vector);


--
-- Name: datasets_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_updated_at_idx ON public.datasets USING btree (updated_at);


--
-- Name: datasets_variables_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX datasets_variables_idx ON public.datasets USING gin (variables);


--
-- Name: documents_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_created_at_idx ON public.documents USING btree (created_at);


--
-- Name: documents_document_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_document_type_idx ON public.documents USING btree (document_type);


--
-- Name: documents_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_embedding_idx ON public.documents USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: documents_geographic_scope_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_geographic_scope_order_idx ON public.documents_geographic_scope USING btree ("order");


--
-- Name: documents_geographic_scope_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_geographic_scope_parent_idx ON public.documents_geographic_scope USING btree (parent_id);


--
-- Name: documents_provenance_discovery_method_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_provenance_discovery_method_idx ON public.documents USING btree (((provenance ->> 'discoveryMethod'::text)));


--
-- Name: documents_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_rels_order_idx ON public.documents_rels USING btree ("order");


--
-- Name: documents_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_rels_parent_idx ON public.documents_rels USING btree (parent_id);


--
-- Name: documents_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_rels_path_idx ON public.documents_rels USING btree (path);


--
-- Name: documents_rels_topics_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_rels_topics_id_idx ON public.documents_rels USING btree (topics_id);


--
-- Name: documents_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_search_idx ON public.documents USING gin (search_vector);


--
-- Name: documents_source_file_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_source_file_idx ON public.documents USING btree (source_file_id);


--
-- Name: documents_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX documents_updated_at_idx ON public.documents USING btree (updated_at);


--
-- Name: entity_candidates_dedup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_candidates_dedup_idx ON public.entity_candidates USING btree (entity_type, source_collection, source_item_id, lower(raw_name));


--
-- Name: entity_candidates_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_candidates_source_idx ON public.entity_candidates USING btree (source_collection, source_item_id);


--
-- Name: entity_candidates_unresolved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_candidates_unresolved_idx ON public.entity_candidates USING btree (entity_type) WHERE (resolved_entity_id IS NULL);


--
-- Name: entity_mentions_entity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_mentions_entity_idx ON public.entity_mentions USING btree (entity_type, entity_id);


--
-- Name: entity_mentions_item_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_mentions_item_idx ON public.entity_mentions USING btree (collection, item_id);


--
-- Name: entity_mentions_type_confidence_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX entity_mentions_type_confidence_idx ON public.entity_mentions USING btree (entity_type, confidence DESC);


--
-- Name: flo_rank_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX flo_rank_idx ON public.frontier_long_reach_opportunities USING btree (rank);


--
-- Name: fpc_institutional_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpc_institutional_idx ON public.frontier_planning_clusters USING btree (institutional_score DESC NULLS LAST);


--
-- Name: fpc_item_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpc_item_type_idx ON public.frontier_planning_clusters USING btree (item_type);


--
-- Name: fpc_partnership_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpc_partnership_idx ON public.frontier_planning_clusters USING btree (partnership_score DESC NULLS LAST);


--
-- Name: fpc_theme_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpc_theme_idx ON public.frontier_planning_clusters USING btree (theme_id);


--
-- Name: fpi_cluster_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpi_cluster_idx ON public.frontier_planning_items USING btree (cluster_id);


--
-- Name: fpi_effort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpi_effort_idx ON public.frontier_planning_items USING btree (effort) WHERE (effort IS NOT NULL);


--
-- Name: fpi_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpi_embedding_idx ON public.frontier_planning_items USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: fpi_frontier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpi_frontier_idx ON public.frontier_planning_items USING btree (frontier_id);


--
-- Name: fpi_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpi_type_idx ON public.frontier_planning_items USING btree (item_type);


--
-- Name: fpt_leverage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fpt_leverage_idx ON public.frontier_planning_themes USING btree (leverage_score DESC NULLS LAST);


--
-- Name: frontier_entities_type_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_entities_type_id_idx ON public.frontier_entities USING btree (entity_type, entity_id);


--
-- Name: frontier_nbrs_nid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_nbrs_nid_idx ON public.frontier_neighborhoods USING btree (neighborhood_id);


--
-- Name: frontier_snapshots_frontier_id_snapshot_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_snapshots_frontier_id_snapshot_at_idx ON public.frontier_snapshots USING btree (frontier_id, snapshot_at DESC);


--
-- Name: frontier_snapshots_snapshot_reason_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_snapshots_snapshot_reason_idx ON public.frontier_snapshots USING btree (snapshot_reason);


--
-- Name: frontier_source_statements_extraction_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_source_statements_extraction_run_id_idx ON public.frontier_source_statements USING btree (extraction_run_id);


--
-- Name: frontier_src_stmts_fid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_src_stmts_fid_idx ON public.frontier_source_statements USING btree (frontier_id);


--
-- Name: frontier_src_stmts_nbrid_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_src_stmts_nbrid_idx ON public.frontier_source_statements USING btree (neighborhood_id);


--
-- Name: frontier_statement_papers_pub_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_statement_papers_pub_id_idx ON public.frontier_statement_papers USING btree (pub_id);


--
-- Name: frontier_statement_papers_statement_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontier_statement_papers_statement_id_idx ON public.frontier_statement_papers USING btree (statement_id);


--
-- Name: frontiers_extraction_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_extraction_run_id_idx ON public.frontiers USING btree (extraction_run_id);


--
-- Name: frontiers_last_validated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_last_validated_at_idx ON public.frontiers USING btree (last_validated_at) WHERE (extraction_run_id IS NOT NULL);


--
-- Name: frontiers_last_validation_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_last_validation_run_id_idx ON public.frontiers USING btree (last_validation_run_id);


--
-- Name: frontiers_mgmt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_mgmt_idx ON public.frontiers USING btree (avg_management_relevance DESC);


--
-- Name: frontiers_nbrs_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_nbrs_idx ON public.frontiers USING btree (source_neighborhoods DESC);


--
-- Name: frontiers_size_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX frontiers_size_idx ON public.frontiers USING btree (source_cluster_size DESC);


--
-- Name: idx_content_flags_collection; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_flags_collection ON public.content_flags USING btree (collection, item_id);


--
-- Name: idx_content_flags_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_flags_created ON public.content_flags USING btree (created_at DESC);


--
-- Name: idx_content_flags_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_flags_status ON public.content_flags USING btree (status);


--
-- Name: idx_duplicate_tombstones_collection; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_duplicate_tombstones_collection ON public.duplicate_tombstones USING btree (collection);


--
-- Name: idx_duplicate_tombstones_keys; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_duplicate_tombstones_keys ON public.duplicate_tombstones USING gin (keys);


--
-- Name: idx_era_members_era; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_era_members_era ON public.era_members USING btree (era_id);


--
-- Name: idx_era_members_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_era_members_target ON public.era_members USING btree (collection, item_id);


--
-- Name: idx_eras_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eras_kind ON public.eras USING btree (kind);


--
-- Name: idx_eras_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eras_parent ON public.eras USING btree (parent_era_id);


--
-- Name: idx_eras_primer_generated_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eras_primer_generated_at ON public.eras USING btree (primer_generated_at DESC);


--
-- Name: idx_eras_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eras_sort ON public.eras USING btree (sort_order);


--
-- Name: idx_eras_year_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eras_year_range ON public.eras USING btree (start_year, end_year);


--
-- Name: idx_neighborhood_members_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_neighborhood_members_entity ON public.neighborhood_members USING btree (entity_type, entity_id);


--
-- Name: idx_neighborhood_members_nbr; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_neighborhood_members_nbr ON public.neighborhood_members USING btree (neighborhood_id);


--
-- Name: idx_neighborhood_members_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_neighborhood_members_type ON public.neighborhood_members USING btree (neighborhood_id, entity_type);


--
-- Name: idx_neighborhoods_size; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_neighborhoods_size ON public.neighborhoods USING btree (size DESC);


--
-- Name: idx_neighborhoods_themes; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_neighborhoods_themes ON public.neighborhoods USING gin (themes);


--
-- Name: idx_references_cited_story; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_references_cited_story ON public.references_cited USING btree (source_story_id) WHERE (source_story_id IS NOT NULL);


--
-- Name: idx_stories_embedding; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stories_embedding ON public.stories USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: idx_stories_participants_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stories_participants_parent ON public.stories_participants USING btree (_parent_id);


--
-- Name: idx_stories_rels_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stories_rels_parent ON public.stories_rels USING btree (parent_id);


--
-- Name: idx_stories_rels_topics; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stories_rels_topics ON public.stories_rels USING btree (topics_id);


--
-- Name: idx_stories_search; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stories_search ON public.stories USING gin (search_vector);


--
-- Name: media_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_created_at_idx ON public.media USING btree (created_at);


--
-- Name: media_filename_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX media_filename_idx ON public.media USING btree (filename);


--
-- Name: media_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_updated_at_idx ON public.media USING btree (updated_at);


--
-- Name: payload_kv_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payload_kv_key_idx ON public.payload_kv USING btree (key);


--
-- Name: payload_locked_documents_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_created_at_idx ON public.payload_locked_documents USING btree (created_at);


--
-- Name: payload_locked_documents_global_slug_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_global_slug_idx ON public.payload_locked_documents USING btree (global_slug);


--
-- Name: payload_locked_documents_rels_authors_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_authors_id_idx ON public.payload_locked_documents_rels USING btree (authors_id);


--
-- Name: payload_locked_documents_rels_concepts_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_concepts_id_idx ON public.payload_locked_documents_rels USING btree (concepts_id);


--
-- Name: payload_locked_documents_rels_content_flags_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_content_flags_id_idx ON public.payload_locked_documents_rels USING btree (content_flags_id);


--
-- Name: payload_locked_documents_rels_datasets_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_datasets_id_idx ON public.payload_locked_documents_rels USING btree (datasets_id);


--
-- Name: payload_locked_documents_rels_documents_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_documents_id_idx ON public.payload_locked_documents_rels USING btree (documents_id);


--
-- Name: payload_locked_documents_rels_eras_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_eras_id_idx ON public.payload_locked_documents_rels USING btree (eras_id);


--
-- Name: payload_locked_documents_rels_media_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_media_id_idx ON public.payload_locked_documents_rels USING btree (media_id);


--
-- Name: payload_locked_documents_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_order_idx ON public.payload_locked_documents_rels USING btree ("order");


--
-- Name: payload_locked_documents_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_parent_idx ON public.payload_locked_documents_rels USING btree (parent_id);


--
-- Name: payload_locked_documents_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_path_idx ON public.payload_locked_documents_rels USING btree (path);


--
-- Name: payload_locked_documents_rels_places_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_places_id_idx ON public.payload_locked_documents_rels USING btree (places_id);


--
-- Name: payload_locked_documents_rels_projects_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_projects_id_idx ON public.payload_locked_documents_rels USING btree (projects_id);


--
-- Name: payload_locked_documents_rels_protocols_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_protocols_id_idx ON public.payload_locked_documents_rels USING btree (protocols_id);


--
-- Name: payload_locked_documents_rels_publications_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_publications_id_idx ON public.payload_locked_documents_rels USING btree (publications_id);


--
-- Name: payload_locked_documents_rels_species_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_species_id_idx ON public.payload_locked_documents_rels USING btree (species_id);


--
-- Name: payload_locked_documents_rels_stories_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_stories_id_idx ON public.payload_locked_documents_rels USING btree (stories_id);


--
-- Name: payload_locked_documents_rels_topics_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_topics_id_idx ON public.payload_locked_documents_rels USING btree (topics_id);


--
-- Name: payload_locked_documents_rels_users_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_rels_users_id_idx ON public.payload_locked_documents_rels USING btree (users_id);


--
-- Name: payload_locked_documents_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_locked_documents_updated_at_idx ON public.payload_locked_documents USING btree (updated_at);


--
-- Name: payload_migrations_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_migrations_created_at_idx ON public.payload_migrations USING btree (created_at);


--
-- Name: payload_migrations_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_migrations_updated_at_idx ON public.payload_migrations USING btree (updated_at);


--
-- Name: payload_preferences_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_created_at_idx ON public.payload_preferences USING btree (created_at);


--
-- Name: payload_preferences_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_key_idx ON public.payload_preferences USING btree (key);


--
-- Name: payload_preferences_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_rels_order_idx ON public.payload_preferences_rels USING btree ("order");


--
-- Name: payload_preferences_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_rels_parent_idx ON public.payload_preferences_rels USING btree (parent_id);


--
-- Name: payload_preferences_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_rels_path_idx ON public.payload_preferences_rels USING btree (path);


--
-- Name: payload_preferences_rels_users_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_rels_users_id_idx ON public.payload_preferences_rels USING btree (users_id);


--
-- Name: payload_preferences_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payload_preferences_updated_at_idx ON public.payload_preferences USING btree (updated_at);


--
-- Name: places_aliases_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_aliases_gin ON public.places USING gin (aliases);


--
-- Name: places_ancestors_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_ancestors_gin ON public.places USING gin (ancestor_ids);


--
-- Name: places_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_embedding_idx ON public.places USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: places_habitat_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_habitat_gin ON public.places USING gin (habitat_types);


--
-- Name: places_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_parent_idx ON public.places USING btree (parent_place_id);


--
-- Name: places_publication_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_publication_count_idx ON public.places USING btree (publication_count DESC);


--
-- Name: places_scale_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_scale_idx ON public.places USING btree (scale);


--
-- Name: places_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX places_type_idx ON public.places USING btree (place_type);


--
-- Name: pps_pub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pps_pub_idx ON public.publication_protocol_steps USING btree (publication_id);


--
-- Name: projects_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_embedding_idx ON public.projects USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: projects_parent_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_parent_project_idx ON public.projects USING btree (parent_project_id);


--
-- Name: projects_plan_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX projects_plan_id_key ON public.projects USING btree (plan_id) WHERE (plan_id IS NOT NULL);


--
-- Name: projects_rels_datasets_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_datasets_id_idx ON public.projects_rels USING btree (datasets_id);


--
-- Name: projects_rels_documents_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_documents_id_idx ON public.projects_rels USING btree (documents_id);


--
-- Name: projects_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_order_idx ON public.projects_rels USING btree ("order");


--
-- Name: projects_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_parent_idx ON public.projects_rels USING btree (parent_id);


--
-- Name: projects_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_path_idx ON public.projects_rels USING btree (path);


--
-- Name: projects_rels_publications_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_publications_id_idx ON public.projects_rels USING btree (publications_id);


--
-- Name: projects_rels_topics_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_rels_topics_id_idx ON public.projects_rels USING btree (topics_id);


--
-- Name: projects_renews_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX projects_renews_project_idx ON public.projects USING btree (renews_project_id);


--
-- Name: protocols_approved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_approved_idx ON public.protocols USING btree (approved);


--
-- Name: protocols_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_category_idx ON public.protocols USING btree (category);


--
-- Name: protocols_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_embedding_idx ON public.protocols USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: protocols_equipment_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_equipment_gin ON public.protocols USING gin (typical_equipment);


--
-- Name: protocols_outputs_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_outputs_gin ON public.protocols USING gin (output_measurements);


--
-- Name: protocols_publication_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX protocols_publication_count_idx ON public.protocols USING btree (publication_count DESC);


--
-- Name: publication_student_authors_author_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publication_student_authors_author_idx ON public.publication_student_authors USING btree (author_id);


--
-- Name: publication_student_authors_pub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publication_student_authors_pub_idx ON public.publication_student_authors USING btree (publication_id);


--
-- Name: publications_authors_family_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_authors_family_trgm ON public.publications_authors USING gin (family public.gin_trgm_ops);


--
-- Name: publications_authors_given_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_authors_given_trgm ON public.publications_authors USING gin (given public.gin_trgm_ops);


--
-- Name: publications_authors_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_authors_order_idx ON public.publications_authors USING btree (_order);


--
-- Name: publications_authors_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_authors_parent_id_idx ON public.publications_authors USING btree (_parent_id);


--
-- Name: publications_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_created_at_idx ON public.publications USING btree (created_at);


--
-- Name: publications_editors_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_editors_order_idx ON public.publications_editors USING btree (_order);


--
-- Name: publications_editors_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_editors_parent_id_idx ON public.publications_editors USING btree (_parent_id);


--
-- Name: publications_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_embedding_idx ON public.publications USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: publications_geographic_scope_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_geographic_scope_order_idx ON public.publications_geographic_scope USING btree ("order");


--
-- Name: publications_geographic_scope_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_geographic_scope_parent_idx ON public.publications_geographic_scope USING btree (parent_id);


--
-- Name: publications_journal_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_journal_trgm ON public.publications USING gin (journal public.gin_trgm_ops);


--
-- Name: publications_keywords_keyword_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_keywords_keyword_trgm ON public.publications_keywords USING gin (keyword public.gin_trgm_ops);


--
-- Name: publications_keywords_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_keywords_order_idx ON public.publications_keywords USING btree (_order);


--
-- Name: publications_keywords_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_keywords_parent_id_idx ON public.publications_keywords USING btree (_parent_id);


--
-- Name: publications_mentors_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_mentors_order_idx ON public.publications_mentors USING btree (_order);


--
-- Name: publications_mentors_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_mentors_parent_idx ON public.publications_mentors USING btree (_parent_id);


--
-- Name: publications_pdf_rights_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_pdf_rights_idx ON public.publications USING btree (pdf_rights_basis);


--
-- Name: publications_rels_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rels_order_idx ON public.publications_rels USING btree ("order");


--
-- Name: publications_rels_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rels_parent_idx ON public.publications_rels USING btree (parent_id);


--
-- Name: publications_rels_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rels_path_idx ON public.publications_rels USING btree (path);


--
-- Name: publications_rels_topics_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rels_topics_id_idx ON public.publications_rels USING btree (topics_id);


--
-- Name: publications_rmbl_research_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rmbl_research_idx ON public.publications USING btree (rmbl_research);


--
-- Name: publications_rmbl_score_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_rmbl_score_idx ON public.publications USING btree (rmbl_research_score);


--
-- Name: publications_search_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_search_idx ON public.publications USING gin (search_vector);


--
-- Name: publications_source_file_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_source_file_idx ON public.publications USING btree (source_file_id);


--
-- Name: publications_student_paper_level_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_student_paper_level_idx ON public.publications USING btree (student_paper_level) WHERE (publication_type = 'student_paper'::public.enum_publications_publication_type);


--
-- Name: publications_title_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_title_trgm ON public.publications USING gin (title public.gin_trgm_ops);


--
-- Name: publications_undergrad_author_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_undergrad_author_idx ON public.publications USING btree (undergrad_author) WHERE (undergrad_author IS NOT NULL);


--
-- Name: publications_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX publications_updated_at_idx ON public.publications USING btree (updated_at);


--
-- Name: references_cited_dedup_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX references_cited_dedup_uidx ON public.references_cited USING btree (source_publication_id, COALESCE(target_publication_id, 0), COALESCE(target_dataset_id, 0), COALESCE(lower((cited_doi)::text), ''::text), COALESCE(lower((cited_title)::text), ''::text));


--
-- Name: refs_cited_doi_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_cited_doi_idx ON public.references_cited USING btree (cited_doi);


--
-- Name: refs_link_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_link_type_idx ON public.references_cited USING btree (link_type);


--
-- Name: refs_source_doc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_source_doc_idx ON public.references_cited USING btree (source_document_id);


--
-- Name: refs_source_pub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_source_pub_idx ON public.references_cited USING btree (source_publication_id);


--
-- Name: refs_target_doc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_target_doc_idx ON public.references_cited USING btree (target_document_id);


--
-- Name: refs_target_ds_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_target_ds_idx ON public.references_cited USING btree (target_dataset_id);


--
-- Name: refs_target_pub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX refs_target_pub_idx ON public.references_cited USING btree (target_publication_id);


--
-- Name: scenario_stories_frontier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenario_stories_frontier_idx ON public.scenario_stories USING btree (frontier_slug);


--
-- Name: scenario_stories_scenario_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenario_stories_scenario_idx ON public.scenario_stories USING btree (scenario_slug);


--
-- Name: scenario_stories_set_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenario_stories_set_idx ON public.scenario_stories USING btree (set_id);


--
-- Name: scenario_stories_tail_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenario_stories_tail_idx ON public.scenario_stories USING btree (set_tail);


--
-- Name: scenarios_bracket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenarios_bracket_idx ON public.scenarios USING btree (bracket_position);


--
-- Name: scenarios_set_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenarios_set_idx ON public.scenarios USING btree (set_id);


--
-- Name: scenarios_tail_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX scenarios_tail_idx ON public.scenarios USING btree (set_tail);


--
-- Name: species_class_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_class_idx ON public.species USING btree (class_name);


--
-- Name: species_common_names_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_common_names_gin ON public.species USING gin (common_names);


--
-- Name: species_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_embedding_idx ON public.species USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: species_family_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_family_idx ON public.species USING btree (family);


--
-- Name: species_kingdom_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_kingdom_idx ON public.species USING btree (kingdom);


--
-- Name: species_mention_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_mention_count_idx ON public.species USING btree (mention_count DESC);


--
-- Name: species_publication_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_publication_count_idx ON public.species USING btree (publication_count DESC);


--
-- Name: species_synonyms_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX species_synonyms_gin ON public.species USING gin (synonyms);


--
-- Name: stakeholders_aliases_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_aliases_idx ON public.stakeholders USING gin (aliases);


--
-- Name: stakeholders_document_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_document_count_idx ON public.stakeholders USING btree (document_count DESC);


--
-- Name: stakeholders_embedding_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_embedding_idx ON public.stakeholders USING hnsw (embedding public.vector_cosine_ops);


--
-- Name: stakeholders_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_name_idx ON public.stakeholders USING gin (to_tsvector('english'::regconfig, name));


--
-- Name: stakeholders_publication_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_publication_count_idx ON public.stakeholders USING btree (publication_count DESC);


--
-- Name: stakeholders_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stakeholders_type_idx ON public.stakeholders USING btree (stakeholder_type);


--
-- Name: sync_log_collection_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sync_log_collection_idx ON public.sync_log USING btree (collection);


--
-- Name: sync_log_direction_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sync_log_direction_idx ON public.sync_log USING btree (sync_direction);


--
-- Name: topics_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX topics_created_at_idx ON public.topics USING btree (created_at);


--
-- Name: topics_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX topics_name_idx ON public.topics USING btree (name);


--
-- Name: topics_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX topics_parent_idx ON public.topics USING btree (parent_id);


--
-- Name: topics_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX topics_updated_at_idx ON public.topics USING btree (updated_at);


--
-- Name: users_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_created_at_idx ON public.users USING btree (created_at);


--
-- Name: users_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_idx ON public.users USING btree (email);


--
-- Name: users_sessions_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_sessions_order_idx ON public.users_sessions USING btree (_order);


--
-- Name: users_sessions_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_sessions_parent_id_idx ON public.users_sessions USING btree (_parent_id);


--
-- Name: users_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_updated_at_idx ON public.users USING btree (updated_at);


--
-- Name: content_flags content_flags_updated_at_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_flags_updated_at_trigger BEFORE UPDATE ON public.content_flags FOR EACH ROW EXECUTE FUNCTION public.content_flags_set_updated_at();


--
-- Name: datasets datasets_search_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER datasets_search_trigger BEFORE INSERT OR UPDATE OF title, full_text ON public.datasets FOR EACH ROW EXECUTE FUNCTION public.datasets_search_update();


--
-- Name: documents documents_search_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER documents_search_trigger BEFORE INSERT OR UPDATE OF title, full_text ON public.documents FOR EACH ROW EXECUTE FUNCTION public.documents_search_update();


--
-- Name: publications_authors publications_authors_search_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER publications_authors_search_trigger AFTER INSERT OR DELETE OR UPDATE ON public.publications_authors FOR EACH ROW EXECUTE FUNCTION public.publications_child_search_refresh();


--
-- Name: publications_keywords publications_keywords_search_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER publications_keywords_search_trigger AFTER INSERT OR DELETE OR UPDATE ON public.publications_keywords FOR EACH ROW EXECUTE FUNCTION public.publications_child_search_refresh();


--
-- Name: publications publications_search_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER publications_search_trigger BEFORE INSERT OR UPDATE OF title, abstract, full_text ON public.publications FOR EACH ROW EXECUTE FUNCTION public.publications_search_update();


--
-- Name: authors_rels authors_rels_datasets_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels
    ADD CONSTRAINT authors_rels_datasets_id_fkey FOREIGN KEY (datasets_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: authors_rels authors_rels_documents_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels
    ADD CONSTRAINT authors_rels_documents_id_fkey FOREIGN KEY (documents_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: authors_rels authors_rels_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels
    ADD CONSTRAINT authors_rels_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.authors(id) ON DELETE CASCADE;


--
-- Name: authors_rels authors_rels_publications_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.authors_rels
    ADD CONSTRAINT authors_rels_publications_id_fkey FOREIGN KEY (publications_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: checklist_editions checklist_editions_checklist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_editions
    ADD CONSTRAINT checklist_editions_checklist_id_fkey FOREIGN KEY (checklist_id) REFERENCES public.checklists(id) ON DELETE CASCADE;


--
-- Name: checklist_entries checklist_entries_edition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_entries
    ADD CONSTRAINT checklist_entries_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.checklist_editions(id) ON DELETE CASCADE;


--
-- Name: checklist_entries checklist_entries_species_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.checklist_entries
    ADD CONSTRAINT checklist_entries_species_id_fkey FOREIGN KEY (species_id) REFERENCES public.species(id) ON DELETE SET NULL;


--
-- Name: code_repositories code_repositories_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.code_repositories
    ADD CONSTRAINT code_repositories_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: concepts concepts_parent_concept_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.concepts
    ADD CONSTRAINT concepts_parent_concept_id_fkey FOREIGN KEY (parent_concept_id) REFERENCES public.concepts(id) ON DELETE SET NULL;


--
-- Name: data_repositories data_repositories_linked_dataset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_repositories
    ADD CONSTRAINT data_repositories_linked_dataset_id_fkey FOREIGN KEY (linked_dataset_id) REFERENCES public.datasets(id) ON DELETE SET NULL;


--
-- Name: data_repositories data_repositories_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_repositories
    ADD CONSTRAINT data_repositories_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: datasets_creators datasets_creators_parent_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_creators
    ADD CONSTRAINT datasets_creators_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: datasets_data_format datasets_data_format_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_data_format
    ADD CONSTRAINT datasets_data_format_parent_fk FOREIGN KEY (parent_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: datasets_rels datasets_rels_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_rels
    ADD CONSTRAINT datasets_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: datasets_rels datasets_rels_publications_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_rels
    ADD CONSTRAINT datasets_rels_publications_fk FOREIGN KEY (publications_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: datasets_rels datasets_rels_topics_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.datasets_rels
    ADD CONSTRAINT datasets_rels_topics_fk FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: documents_geographic_scope documents_geographic_scope_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_geographic_scope
    ADD CONSTRAINT documents_geographic_scope_parent_fk FOREIGN KEY (parent_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: documents_rels documents_rels_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_rels
    ADD CONSTRAINT documents_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: documents_rels documents_rels_topics_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents_rels
    ADD CONSTRAINT documents_rels_topics_fk FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: documents documents_source_file_id_media_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_source_file_id_media_id_fk FOREIGN KEY (source_file_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: era_members era_members_era_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.era_members
    ADD CONSTRAINT era_members_era_id_fkey FOREIGN KEY (era_id) REFERENCES public.eras(id) ON DELETE CASCADE;


--
-- Name: eras eras_parent_era_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eras
    ADD CONSTRAINT eras_parent_era_id_fkey FOREIGN KEY (parent_era_id) REFERENCES public.eras(id) ON DELETE SET NULL;


--
-- Name: frontier_entities frontier_entities_frontier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_entities
    ADD CONSTRAINT frontier_entities_frontier_id_fkey FOREIGN KEY (frontier_id) REFERENCES public.frontiers(id) ON DELETE CASCADE;


--
-- Name: frontier_neighborhoods frontier_neighborhoods_frontier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_neighborhoods
    ADD CONSTRAINT frontier_neighborhoods_frontier_id_fkey FOREIGN KEY (frontier_id) REFERENCES public.frontiers(id) ON DELETE CASCADE;


--
-- Name: frontier_neighborhoods frontier_neighborhoods_neighborhood_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_neighborhoods
    ADD CONSTRAINT frontier_neighborhoods_neighborhood_id_fkey FOREIGN KEY (neighborhood_id) REFERENCES public.neighborhoods(id) ON DELETE CASCADE;


--
-- Name: frontier_planning_items frontier_planning_items_frontier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_planning_items
    ADD CONSTRAINT frontier_planning_items_frontier_id_fkey FOREIGN KEY (frontier_id) REFERENCES public.frontiers(id) ON DELETE CASCADE;


--
-- Name: frontier_snapshots frontier_snapshots_extraction_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_snapshots
    ADD CONSTRAINT frontier_snapshots_extraction_run_id_fkey FOREIGN KEY (extraction_run_id) REFERENCES public.frontier_extraction_runs(id) ON DELETE SET NULL;


--
-- Name: frontier_snapshots frontier_snapshots_frontier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_snapshots
    ADD CONSTRAINT frontier_snapshots_frontier_id_fkey FOREIGN KEY (frontier_id) REFERENCES public.frontiers(id) ON DELETE SET NULL;


--
-- Name: frontier_snapshots frontier_snapshots_validation_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_snapshots
    ADD CONSTRAINT frontier_snapshots_validation_run_id_fkey FOREIGN KEY (validation_run_id) REFERENCES public.frontier_validation_runs(id) ON DELETE SET NULL;


--
-- Name: frontier_source_statements frontier_source_statements_extraction_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_source_statements
    ADD CONSTRAINT frontier_source_statements_extraction_run_id_fkey FOREIGN KEY (extraction_run_id) REFERENCES public.frontier_extraction_runs(id) ON DELETE SET NULL;


--
-- Name: frontier_source_statements frontier_source_statements_frontier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_source_statements
    ADD CONSTRAINT frontier_source_statements_frontier_id_fkey FOREIGN KEY (frontier_id) REFERENCES public.frontiers(id) ON DELETE CASCADE;


--
-- Name: frontier_source_statements frontier_source_statements_neighborhood_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_source_statements
    ADD CONSTRAINT frontier_source_statements_neighborhood_id_fkey FOREIGN KEY (neighborhood_id) REFERENCES public.neighborhoods(id) ON DELETE CASCADE;


--
-- Name: frontier_statement_papers frontier_statement_papers_pub_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_statement_papers
    ADD CONSTRAINT frontier_statement_papers_pub_id_fkey FOREIGN KEY (pub_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: frontier_statement_papers frontier_statement_papers_statement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontier_statement_papers
    ADD CONSTRAINT frontier_statement_papers_statement_id_fkey FOREIGN KEY (statement_id) REFERENCES public.frontier_source_statements(id) ON DELETE CASCADE;


--
-- Name: frontiers frontiers_extraction_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers
    ADD CONSTRAINT frontiers_extraction_run_id_fkey FOREIGN KEY (extraction_run_id) REFERENCES public.frontier_extraction_runs(id) ON DELETE SET NULL;


--
-- Name: frontiers frontiers_last_validation_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.frontiers
    ADD CONSTRAINT frontiers_last_validation_run_id_fkey FOREIGN KEY (last_validation_run_id) REFERENCES public.frontier_validation_runs(id) ON DELETE SET NULL;


--
-- Name: neighborhood_members neighborhood_members_neighborhood_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.neighborhood_members
    ADD CONSTRAINT neighborhood_members_neighborhood_id_fkey FOREIGN KEY (neighborhood_id) REFERENCES public.neighborhoods(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_concepts_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_concepts_fk FOREIGN KEY (concepts_id) REFERENCES public.concepts(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_content_flags_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_content_flags_fk FOREIGN KEY (content_flags_id) REFERENCES public.content_flags(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_datasets_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_datasets_fk FOREIGN KEY (datasets_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_documents_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_documents_fk FOREIGN KEY (documents_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_media_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_media_fk FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.payload_locked_documents(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_places_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_places_fk FOREIGN KEY (places_id) REFERENCES public.places(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_protocols_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_protocols_fk FOREIGN KEY (protocols_id) REFERENCES public.protocols(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_publications_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_publications_fk FOREIGN KEY (publications_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_species_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_species_fk FOREIGN KEY (species_id) REFERENCES public.species(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_stories_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_stories_fk FOREIGN KEY (stories_id) REFERENCES public.stories(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_topics_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_topics_fk FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: payload_locked_documents_rels payload_locked_documents_rels_users_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_locked_documents_rels
    ADD CONSTRAINT payload_locked_documents_rels_users_fk FOREIGN KEY (users_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payload_preferences_rels payload_preferences_rels_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.payload_preferences(id) ON DELETE CASCADE;


--
-- Name: payload_preferences_rels payload_preferences_rels_users_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payload_preferences_rels
    ADD CONSTRAINT payload_preferences_rels_users_fk FOREIGN KEY (users_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: places places_parent_place_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places
    ADD CONSTRAINT places_parent_place_id_fkey FOREIGN KEY (parent_place_id) REFERENCES public.places(id) ON DELETE SET NULL;


--
-- Name: projects projects_parent_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_parent_project_id_fkey FOREIGN KEY (parent_project_id) REFERENCES public.projects(id) ON DELETE SET NULL;


--
-- Name: projects projects_pi_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_pi_author_id_fkey FOREIGN KEY (pi_author_id) REFERENCES public.authors(id) ON DELETE SET NULL;


--
-- Name: projects_rels projects_rels_datasets_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_datasets_id_fkey FOREIGN KEY (datasets_id) REFERENCES public.datasets(id) ON DELETE CASCADE;


--
-- Name: projects_rels projects_rels_documents_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_documents_id_fkey FOREIGN KEY (documents_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: projects_rels projects_rels_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.projects(id) ON DELETE CASCADE;


--
-- Name: projects_rels projects_rels_publications_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_publications_id_fkey FOREIGN KEY (publications_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: projects_rels projects_rels_topics_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects_rels
    ADD CONSTRAINT projects_rels_topics_id_fkey FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: projects projects_renews_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.projects
    ADD CONSTRAINT projects_renews_project_id_fkey FOREIGN KEY (renews_project_id) REFERENCES public.projects(id) ON DELETE SET NULL;


--
-- Name: protocols protocols_origin_paper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.protocols
    ADD CONSTRAINT protocols_origin_paper_id_fkey FOREIGN KEY (origin_paper_id) REFERENCES public.publications(id) ON DELETE SET NULL;


--
-- Name: protocols protocols_parent_protocol_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.protocols
    ADD CONSTRAINT protocols_parent_protocol_id_fkey FOREIGN KEY (parent_protocol_id) REFERENCES public.protocols(id) ON DELETE SET NULL;


--
-- Name: publication_protocol_steps publication_protocol_steps_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_protocol_steps
    ADD CONSTRAINT publication_protocol_steps_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publication_student_authors publication_student_authors_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_student_authors
    ADD CONSTRAINT publication_student_authors_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.authors(id) ON DELETE SET NULL;


--
-- Name: publication_student_authors publication_student_authors_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publication_student_authors
    ADD CONSTRAINT publication_student_authors_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_authors publications_authors_parent_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_authors
    ADD CONSTRAINT publications_authors_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_editors publications_editors_parent_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_editors
    ADD CONSTRAINT publications_editors_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_geographic_scope publications_geographic_scope_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_geographic_scope
    ADD CONSTRAINT publications_geographic_scope_parent_fk FOREIGN KEY (parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_keywords publications_keywords_parent_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_keywords
    ADD CONSTRAINT publications_keywords_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_mentors publications_mentors__parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_mentors
    ADD CONSTRAINT publications_mentors__parent_id_fkey FOREIGN KEY (_parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_rels publications_rels_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_rels
    ADD CONSTRAINT publications_rels_parent_fk FOREIGN KEY (parent_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: publications_rels publications_rels_topics_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications_rels
    ADD CONSTRAINT publications_rels_topics_fk FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: publications publications_source_file_id_media_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.publications
    ADD CONSTRAINT publications_source_file_id_media_id_fk FOREIGN KEY (source_file_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: references_cited references_cited_source_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_source_document_id_fkey FOREIGN KEY (source_document_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: references_cited references_cited_source_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_source_publication_id_fkey FOREIGN KEY (source_publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;


--
-- Name: references_cited references_cited_source_story_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_source_story_id_fkey FOREIGN KEY (source_story_id) REFERENCES public.stories(id);


--
-- Name: references_cited references_cited_target_dataset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_target_dataset_id_fkey FOREIGN KEY (target_dataset_id) REFERENCES public.datasets(id) ON DELETE SET NULL;


--
-- Name: references_cited references_cited_target_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_target_document_id_fkey FOREIGN KEY (target_document_id) REFERENCES public.documents(id) ON DELETE SET NULL;


--
-- Name: references_cited references_cited_target_publication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.references_cited
    ADD CONSTRAINT references_cited_target_publication_id_fkey FOREIGN KEY (target_publication_id) REFERENCES public.publications(id) ON DELETE SET NULL;


--
-- Name: scenario_stories scenario_stories_scenario_slug_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scenario_stories
    ADD CONSTRAINT scenario_stories_scenario_slug_fkey FOREIGN KEY (scenario_slug) REFERENCES public.scenarios(slug) ON DELETE CASCADE;


--
-- Name: species species_parent_taxon_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.species
    ADD CONSTRAINT species_parent_taxon_id_fkey FOREIGN KEY (parent_taxon_id) REFERENCES public.species(id) ON DELETE SET NULL;


--
-- Name: stakeholders stakeholders_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholders
    ADD CONSTRAINT stakeholders_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.stakeholders(id) ON DELETE SET NULL;


--
-- Name: stories_participants stories_participants__parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_participants
    ADD CONSTRAINT stories_participants__parent_id_fkey FOREIGN KEY (_parent_id) REFERENCES public.stories(id) ON DELETE CASCADE;


--
-- Name: stories_rels stories_rels_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_rels
    ADD CONSTRAINT stories_rels_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.stories(id) ON DELETE CASCADE;


--
-- Name: stories_rels stories_rels_topics_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stories_rels
    ADD CONSTRAINT stories_rels_topics_id_fkey FOREIGN KEY (topics_id) REFERENCES public.topics(id) ON DELETE CASCADE;


--
-- Name: topics topics_parent_id_topics_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.topics
    ADD CONSTRAINT topics_parent_id_topics_id_fk FOREIGN KEY (parent_id) REFERENCES public.topics(id) ON DELETE SET NULL;


--
-- Name: users_sessions users_sessions_parent_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_sessions
    ADD CONSTRAINT users_sessions_parent_id_fk FOREIGN KEY (_parent_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


