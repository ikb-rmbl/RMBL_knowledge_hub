import Link from 'next/link'
import { getPayload } from 'payload'
import config from '@/payload.config'
import type { Where } from 'payload'
import { getBadgeLabel, getBadgeClass } from '../lib/badges'
import { getDb } from '../lib/db'
import { search as ftsSearch, advancedSearchPublications, type SearchSort } from '@/services/search'
import {
  parsePublicationFilters,
  hasAdvancedFilters,
  ADVANCED_FIELDS,
  PROGRAM_FILTERS,
  PEER_REVIEWED_FILTER,
  AUTHOR_LIST_COLUMNS_SQL,
  formatAuthorList,
  pubTypeValues,
  parseProgram,
  type ProgramKey,
  type PublicationSort,
} from '@/services/publication-query'
import { richTitle } from '../lib/rich-title'
import {
  DOCUMENT_SOURCES, browseDocuments, countDocuments, countDocumentsBySource, documentSort, parseDocumentSource,
  type DocumentFilters, type DocumentSourceKey,
} from '@/services/document-query'
import { SHOW_PROJECT_LINKS } from '../lib/feature-flags'

export const dynamic = 'force-dynamic'

// Tell crawlers not to index search result pages — the URL space is
// combinatoric (filter/sort permutations) and each request hits the DB
// without caching. Detail pages remain indexable via the sitemap.
// follow: true so a crawler that lands here still walks to canonical
// detail pages from the result list.
export const metadata = {
  robots: { index: false, follow: true },
}

const PAGE_SIZE = 20

/** Strip all HTML tags from a string */
function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim()
}

const PUB_TYPE_OPTIONS = [
  // The set the /metrics counts are over: article + chapter + book.
  { value: PEER_REVIEWED_FILTER, label: 'Peer-reviewed (all)' },
  { value: 'article', label: 'Journal Article' },
  { value: 'thesis', label: 'Thesis' },
  { value: 'book', label: 'Book' },
  { value: 'chapter', label: 'Book Chapter' },
  { value: 'student_paper', label: 'Student Paper' },
  { value: 'other', label: 'Other' },
]

// Sorts offered for every collection.
const SORT_OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'newest', label: 'Date (Newest)' },
  { value: 'oldest', label: 'Date (Oldest)' },
  { value: 'title', label: 'Title (A-Z)' },
  { value: 'title-desc', label: 'Title (Z-A)' },
  { value: 'most-cited', label: 'Most Cited' },
  { value: 'most-cited-internal', label: 'Most Cited (in Hub)' },
]

// Orderings carried over from the legacy RMBL Publications DB. They depend on
// first-author lookup, so they're only offered on the publications view.
const PUB_SORT_OPTIONS = [
  { value: 'year-type-author', label: 'Year, Type, Author' },
  { value: 'author', label: 'Author (A-Z)' },
]

// Labels for the advanced panel's fields, in render order.
const ADVANCED_FIELD_LABELS: Record<(typeof ADVANCED_FIELDS)[number], string> = {
  title: 'Title',
  author: 'Author',
  keyword: 'Keyword',
  journal: 'Journal',
  doi: 'DOI',
}

interface SearchParams {
  q?: string
  type?: string
  topic?: string
  pubType?: string
  rmbl?: string
  /** 'yes' = only publications with an undergraduate (RMBL program) author. */
  undergrad?: string
  program?: string
  project?: string
  yearFrom?: string
  yearTo?: string
  sort?: string
  page?: string
  neighborhood?: string
  /** Documents only: where the document came from (DOCUMENT_SOURCES key). */
  source?: string
  // Advanced-search panel fields (publications only)
  title?: string
  author?: string
  keyword?: string
  journal?: string
  doi?: string
  /** '1' keeps the advanced panel unfolded across navigations. */
  adv?: string
}

type ResultItem = {
  collection: 'document' | 'publication' | 'dataset' | 'story'
  subtype: string | null
  id: string
  title: string
  snippet: string
  year: number | null
  meta: string[]
  rank?: number
  externalCitationCount?: number
  internalCitationCount?: number
}

/** Build a URL preserving all current filters, overriding specific params */
function buildUrl(current: SearchParams, overrides: Record<string, string | undefined>): string {
  const merged = { ...current, ...overrides }
  const p = new URLSearchParams()
  if (merged.q) p.set('q', merged.q)
  if (merged.type) p.set('type', merged.type)
  if (merged.topic) p.set('topic', merged.topic)
  if (merged.pubType) p.set('pubType', merged.pubType)
  if (merged.rmbl) p.set('rmbl', merged.rmbl)
  if (merged.undergrad) p.set('undergrad', merged.undergrad)
  if (merged.project) p.set('project', merged.project)
  if (merged.yearFrom) p.set('yearFrom', merged.yearFrom)
  if (merged.yearTo) p.set('yearTo', merged.yearTo)
  if (merged.sort) p.set('sort', merged.sort)
  if (merged.neighborhood) p.set('neighborhood', merged.neighborhood)
  if (merged.source) p.set('source', merged.source)
  for (const f of ADVANCED_FIELDS) if (merged[f]) p.set(f, merged[f] as string)
  if (merged.adv) p.set('adv', merged.adv)
  if (merged.page && merged.page !== '1') p.set('page', merged.page)
  return `/search?${p.toString()}`
}

/** Map our sort param to a Payload sort string per collection */
function payloadSort(sortParam: string, collection: 'documents' | 'publications' | 'datasets'): string {
  const dateField =
    collection === 'publications' ? 'year' : collection === 'datasets' ? 'publicationYear' : 'dateOriginal'
  switch (sortParam) {
    case 'oldest':
      return dateField
    case 'title':
      return 'title'
    case 'title-desc':
      return '-title'
    case 'newest':
    default:
      return `-${dateField}`
  }
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams
  const query = params.q || ''
  // Program membership exists only on publications: it implies that type, and
  // is ignored under any other type.
  const programParam = parseProgram(params.program)
  // A document source implies the documents view, as a program implies publications.
  const typeFilter = params.type || (programParam ? 'publications' : parseDocumentSource(params.source) ? 'documents' : '')
  const sourceFilter = typeFilter === 'documents' ? parseDocumentSource(params.source) : undefined
  const programFilter = typeFilter === 'publications' ? programParam : undefined
  const topicFilter = params.topic || ''
  const pubTypeFilter = params.pubType || ''
  const rmblFilter = params.rmbl === 'yes'
  const undergradFilter = params.undergrad === 'yes'
  const projectFilter = params.project && /^\d+$/.test(params.project) ? parseInt(params.project) : null
  const yearFrom = params.yearFrom ? parseInt(params.yearFrom) : null
  const yearTo = params.yearTo ? parseInt(params.yearTo) : null

  // Advanced (field-scoped) publication search. Any filled panel field routes
  // the whole page through the publications-only SQL path, which — unlike the
  // Payload path below — composes text and field filters without degrading to
  // `title ILIKE`.
  const advFilters = parsePublicationFilters(params as Record<string, string | undefined>)
  const advFieldsInPlay = hasAdvancedFilters(advFilters)
  // Publications browse defaults to the legacy database's ordering — year, then
  // type, then first author — so the newest peer-reviewed articles lead
  // ('article' sorts first within a year). Was most-cited until 2026-11-09.
  const defaultSort = query ? 'relevance'
    : (advFieldsInPlay || typeFilter === 'publications') ? 'year-type-author'
    : 'newest'
  const sortParam = params.sort || defaultSort

  // The first-author sorts exist only in the SQL publication query; the Payload
  // browse path and the FTS path silently fell back to date order, so on the
  // publications view they route through it too (2026-10-28). Checked against
  // the effective sort, not the URL, since year-type-author is now the default.
  const firstAuthorSort = typeFilter === 'publications' && !params.neighborhood &&
    (sortParam === 'author' || sortParam === 'year-type-author')
  const useAdvanced = advFieldsInPlay || firstAuthorSort
  // Panel stays unfolded while its fields are in play, or when explicitly opened.
  const advOpen = advFieldsInPlay || params.adv === '1'
  const page = Math.min(400, Math.max(1, parseInt(params.page || '1') || 1))

  const payload = await getPayload({ config })
  const neighborhoodParam = params.neighborhood || ''

  // Use tsvector full-text search when there's a query text
  // This provides ranked results with stemming and snippet highlighting
  const useFts = Boolean(query) && !useAdvanced && !topicFilter && !pubTypeFilter && !rmblFilter && !undergradFilter && !programFilter && !projectFilter && !yearFrom && !yearTo && !neighborhoodParam && !sourceFilter
  let results: ResultItem[] = []
  let totalResults = 0

  // Neighborhood-filtered browse: raw SQL path
  if (neighborhoodParam && !useAdvanced) {
    const db = getDb()
    const offset = (page - 1) * PAGE_SIZE
    const searchPubs = !typeFilter || typeFilter === 'publications'
    const searchData = !typeFilter || typeFilter === 'datasets'
    const searchDocs = !typeFilter || typeFilter === 'documents'

    if (searchPubs) {
      const { rows } = await db.query(`
        SELECT p.id, p.title, p.year, p.journal, p.doi, p.publication_type,
          coalesce(p.external_citation_count, 0) as external_citation_count
        FROM publications p
        JOIN neighborhood_members nm ON nm.entity_id = p.id AND nm.entity_type = 'publication'
        WHERE nm.neighborhood_id = $1
        ORDER BY p.year DESC NULLS LAST
        LIMIT $2 OFFSET $3
      `, [neighborhoodParam, PAGE_SIZE, offset])
      for (const row of rows) {
        results.push({ collection: 'publication', subtype: row.publication_type || null, id: String(row.id), title: row.title, snippet: '', year: row.year || null, meta: [row.journal, row.year ? String(row.year) : ''].filter(Boolean), rank: 0, externalCitationCount: row.external_citation_count })
      }
      const { rows: [{ count }] } = await db.query(`SELECT count(*)::int FROM neighborhood_members WHERE neighborhood_id = $1 AND entity_type = 'publication'`, [neighborhoodParam])
      totalResults += count
    }
    if (searchData) {
      const { rows } = await db.query(`
        SELECT d.id, d.title, d.publication_year, d.resource_type
        FROM datasets d
        JOIN neighborhood_members nm ON nm.entity_id = d.id AND nm.entity_type = 'dataset'
        WHERE nm.neighborhood_id = $1
        ORDER BY d.publication_year DESC NULLS LAST
        LIMIT $2 OFFSET $3
      `, [neighborhoodParam, PAGE_SIZE, offset])
      for (const row of rows) {
        results.push({ collection: 'dataset', subtype: row.resource_type || null, id: String(row.id), title: row.title, snippet: '', year: row.publication_year || null, meta: [row.publication_year ? String(row.publication_year) : ''].filter(Boolean), rank: 0 })
      }
      const { rows: [{ count }] } = await db.query(`SELECT count(*)::int FROM neighborhood_members WHERE neighborhood_id = $1 AND entity_type = 'dataset'`, [neighborhoodParam])
      totalResults += count
    }
  }

  if (useFts) {
    const ftsOffset = (page - 1) * PAGE_SIZE
    const fts = await ftsSearch(getDb(), {
      query,
      type: (typeFilter || '') as '' | 'documents' | 'publications' | 'datasets' | 'stories',
      sortBy: sortParam as SearchSort,
      limit: PAGE_SIZE,
      offset: ftsOffset,
    })
    // Map service's SearchResult shape (id:number, type:'document'|...) into
    // the ResultItem shape this page's renderer expects (id:string, collection).
    results = fts.results.map((r) => ({
      collection: r.type,
      subtype: r.subtype,
      id: String(r.id),
      title: r.title,
      snippet: r.snippet,
      year: r.year,
      meta: r.meta,
      rank: r.rank,
      externalCitationCount: r.externalCitationCount,
      internalCitationCount: r.internalCitationCount,
    }))
    totalResults = fts.total
  }

  // Resolve topic ID — if it's a parent topic, also include all children
  let topicIds: string[] = []
  if (topicFilter) {
    const topicResult = await payload.find({
      collection: 'topics',
      where: { name: { equals: topicFilter } },
      limit: 1,
    })
    if (topicResult.docs.length > 0) {
      const parentId = String(topicResult.docs[0].id)
      topicIds = [parentId]
      // Check for children
      const children = await payload.find({
        collection: 'topics',
        where: { parent: { equals: parentId } },
        limit: 500,
      })
      topicIds.push(...children.docs.map((c) => String(c.id)))
    }
  }

  if (useAdvanced) {
    // Project assignments live on the Projects side, so resolve them to ids
    // the same way the Payload path does.
    let projectPubIds: number[] | null = null
    if (projectFilter) {
      const { rows } = await getDb().query(
        `SELECT publications_id FROM projects_rels WHERE parent_id = $1 AND path = 'publications' AND publications_id IS NOT NULL`,
        [projectFilter],
      )
      projectPubIds = rows.map((r: any) => r.publications_id)
    }
    const adv = await advancedSearchPublications(
      getDb(),
      { ...advFilters, projectPubIds, topicIds },
      { sortBy: sortParam as PublicationSort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    )
    results = adv.results.map((r) => ({
      collection: r.type,
      subtype: r.subtype,
      id: String(r.id),
      title: r.title,
      snippet: r.snippet,
      year: r.year,
      meta: r.meta,
      rank: r.rank,
      externalCitationCount: r.externalCitationCount,
      internalCitationCount: r.internalCitationCount,
    }))
    totalResults = adv.total
  }

  if (!useFts && !neighborhoodParam && !useAdvanced) {
  // Payload-based search (used when browsing with filters but no text query,
  // or when combining text query with topic/date/pubType filters)

  const searchDocs = !typeFilter || typeFilter === 'documents'
  const searchPubs = !typeFilter || typeFilter === 'publications'
  const searchData = !typeFilter || typeFilter === 'datasets'

  // Topic filter: match any of the IDs (parent + children)
  const topicWhere = (field: string): Where =>
    topicIds.length === 1
      ? { [field]: { equals: topicIds[0] } }
      : topicIds.length > 1
        ? { or: topicIds.map((id) => ({ [field]: { equals: id } })) }
        : {}

  // --- Build where clauses ---
  const pubWhere: Where = {}
  if (query) pubWhere.title = { contains: query }
  if (topicIds.length > 0) Object.assign(pubWhere, topicWhere('researchTopics'))
  if (pubTypeFilter) pubWhere.publicationType = { in: pubTypeValues(pubTypeFilter) }
  if (rmblFilter) pubWhere.rmblResearch = { equals: 'yes' }
  if (undergradFilter) pubWhere.undergradAuthor = { equals: 'yes' }
  if (programFilter) pubWhere[PROGRAM_FILTERS[programFilter].payloadField] = { equals: 'yes' }
  // Project filter: assignments live on the Projects side (projects_rels),
  // so resolve the project's publication ids once and filter by id.
  let projectPubIds: number[] | null = null
  if (projectFilter) {
    const { rows } = await getDb().query(
      `SELECT publications_id FROM projects_rels WHERE parent_id = $1 AND path = 'publications' AND publications_id IS NOT NULL`,
      [projectFilter],
    )
    projectPubIds = rows.map((r: any) => r.publications_id)
    pubWhere.id = { in: projectPubIds.length > 0 ? projectPubIds : [-1] }
  }
  if (yearFrom) pubWhere.year = { ...(pubWhere.year as any), greater_than_equal: yearFrom }
  if (yearTo) pubWhere.year = { ...(pubWhere.year as any), less_than_equal: yearTo }

  const dataWhere: Where = {}
  if (query) dataWhere.title = { contains: query }
  if (topicIds.length > 0) Object.assign(dataWhere, topicWhere('tags'))
  if (yearFrom) dataWhere.publicationYear = { ...(dataWhere.publicationYear as any), greater_than_equal: yearFrom }
  if (yearTo) dataWhere.publicationYear = { ...(dataWhere.publicationYear as any), less_than_equal: yearTo }

  // Documents go through services/document-query.ts (undated last, source filter).
  const docFilters: DocumentFilters = {
    title: query || undefined,
    topicIds: topicIds.map(Number),
    yearFrom, yearTo, source: sourceFilter,
  }
  const docSortKey = documentSort(sortParam)
  const toDocResult = (d: { id: number; title: string; summary: string | null; date_original: string | null; geographic_scope: string[] }): ResultItem => {
    const yearStr = d.date_original?.slice(0, 4)
    return { collection: 'document', subtype: null, id: String(d.id), title: d.title, snippet: d.summary ? stripTags(d.summary) : '', year: yearStr ? parseInt(yearStr) : null, meta: [yearStr, ...d.geographic_scope].filter(Boolean) as string[] }
  }

  // --- Fetch counts for all searched collections ---
  const [docTotal, pubTotal, dataTotal] = await Promise.all([
    searchDocs ? countDocuments(getDb(), docFilters).then((n) => ({ totalDocs: n })) : { totalDocs: 0 },
    searchPubs ? payload.count({ collection: 'publications', where: pubWhere }) : { totalDocs: 0 },
    searchData ? payload.count({ collection: 'datasets', where: dataWhere }) : { totalDocs: 0 },
  ])
  totalResults = docTotal.totalDocs + pubTotal.totalDocs + dataTotal.totalDocs

  // --- For single-collection view, paginate directly ---
  // --- For "All" view, compute per-collection offsets to interleave results ---
  const isCitationSort = sortParam === 'most-cited' || sortParam === 'most-cited-internal'

  if (typeFilter) {
    // Single collection: straightforward pagination
    if (searchDocs) {
      const docs = await browseDocuments(getDb(), docFilters, { sort: docSortKey, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
      for (const doc of docs) results.push(toDocResult(doc))
    }
    if (searchPubs) {
      if (isCitationSort) {
        // Use direct SQL for citation sorts (Payload can't sort by custom columns)
        const db = getDb()
        const citationOrderCol = sortParam === 'most-cited' ? 'external_citation_count' : `(SELECT count(*) FROM references_cited r WHERE r.target_publication_id = p.id)`
        const offset = (page - 1) * PAGE_SIZE
        const whereClauses: string[] = []
        const params: any[] = []
        let paramIdx = 1
        if (query) { whereClauses.push(`title ILIKE $${paramIdx}`); params.push(`%${query}%`); paramIdx++ }
        if (pubTypeFilter) { whereClauses.push(`publication_type = ANY($${paramIdx})`); params.push(pubTypeValues(pubTypeFilter)); paramIdx++ }
        if (rmblFilter) { whereClauses.push(`rmbl_research = 'yes'`) }
        if (undergradFilter) { whereClauses.push(`undergrad_author = 'yes'`) }
        if (programFilter) { whereClauses.push(`${PROGRAM_FILTERS[programFilter].column} = 'yes'`) }
        if (projectPubIds) { whereClauses.push(`p.id = ANY($${paramIdx})`); params.push(projectPubIds.length > 0 ? projectPubIds : [-1]); paramIdx++ }
        if (yearFrom) { whereClauses.push(`year >= $${paramIdx}`); params.push(yearFrom); paramIdx++ }
        if (yearTo) { whereClauses.push(`year <= $${paramIdx}`); params.push(yearTo); paramIdx++ }
        const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
        const { rows } = await db.query(
          `SELECT p.id, p.title, p.year, p.journal, p.doi, p.publication_type, p.abstract,
                  coalesce(p.external_citation_count, 0) as external_citation_count,
                  (SELECT count(*)::int FROM references_cited r WHERE r.target_publication_id = p.id) as internal_citation_count,
                  ${AUTHOR_LIST_COLUMNS_SQL}
           FROM publications p ${whereStr}
           ORDER BY ${citationOrderCol} DESC NULLS LAST
           LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
          [...params, PAGE_SIZE, offset],
        )
        for (const row of rows) {
          results.push({ collection: 'publication', subtype: row.publication_type || null, id: String(row.id), title: row.title, snippet: row.abstract ? stripTags(row.abstract) : '', year: row.year || null, meta: [formatAuthorList(row), row.year ? String(row.year) : '', row.journal || '', row.doi ? `DOI: ${row.doi}` : ''].filter(Boolean), externalCitationCount: row.external_citation_count, internalCitationCount: row.internal_citation_count })
        }
      } else {
        const pubs = await payload.find({ collection: 'publications', where: pubWhere, limit: PAGE_SIZE, page, sort: payloadSort(sortParam, 'publications') })
        for (const pub of pubs.docs) {
          const authors = Array.isArray(pub.authors) ? pub.authors.slice(0, 3).map((a: any) => `${a.family}${a.given ? ' ' + a.given : ''}`).join(', ') : ''
          results.push({ collection: 'publication', subtype: pub.publicationType || null, id: String(pub.id), title: pub.title, snippet: pub.abstract ? stripTags(pub.abstract) : '', year: pub.year || null, meta: [authors, pub.year ? String(pub.year) : '', pub.journal || '', pub.doi ? `DOI: ${pub.doi}` : ''].filter(Boolean) })
        }
      }
    }
    if (searchData) {
      if (isCitationSort) {
        const db = getDb()
        const citationOrderCol = sortParam === 'most-cited' ? 'external_citation_count' : `(SELECT count(*) FROM references_cited r WHERE r.target_dataset_id = d.id)`
        const offset = (page - 1) * PAGE_SIZE
        const whereClauses: string[] = []
        const params: any[] = []
        let paramIdx = 1
        if (query) { whereClauses.push(`title ILIKE $${paramIdx}`); params.push(`%${query}%`); paramIdx++ }
        if (yearFrom) { whereClauses.push(`publication_year >= $${paramIdx}`); params.push(yearFrom); paramIdx++ }
        if (yearTo) { whereClauses.push(`publication_year <= $${paramIdx}`); params.push(yearTo); paramIdx++ }
        const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
        const { rows } = await db.query(
          `SELECT d.id, d.title, d.publication_year, d.resource_type, d.description, d.doi,
                  coalesce(d.external_citation_count, 0) as external_citation_count,
                  (SELECT count(*)::int FROM references_cited r WHERE r.target_dataset_id = d.id) as internal_citation_count
           FROM datasets d ${whereStr}
           ORDER BY ${citationOrderCol} DESC NULLS LAST
           LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
          [...params, PAGE_SIZE, offset],
        )
        for (const row of rows) {
          results.push({ collection: 'dataset', subtype: row.resource_type || null, id: String(row.id), title: row.title, snippet: row.description && typeof row.description === 'string' ? stripTags(row.description) : '', year: row.publication_year || null, meta: [row.publication_year ? String(row.publication_year) : '', row.doi ? `DOI: ${row.doi}` : ''].filter(Boolean), externalCitationCount: row.external_citation_count, internalCitationCount: row.internal_citation_count })
        }
      } else {
        const datasets = await payload.find({ collection: 'datasets', where: dataWhere, limit: PAGE_SIZE, page, sort: payloadSort(sortParam, 'datasets') })
        for (const ds of datasets.docs) {
          const creators = Array.isArray(ds.creators) ? ds.creators.slice(0, 3).map((c: any) => c.name).join(', ') : ''
          results.push({ collection: 'dataset', subtype: ds.resourceType || null, id: String(ds.id), title: ds.title, snippet: ds.description && typeof ds.description === 'string' ? stripTags(ds.description) : '', year: ds.publicationYear || null, meta: [creators, ds.publicationYear ? String(ds.publicationYear) : '', ds.doi ? `DOI: ${ds.doi}` : ''].filter(Boolean) })
        }
      }
    }
  } else {
    // "All" view: proportional pagination across collections
    // Allocate PAGE_SIZE slots proportionally to each collection's result count
    const total = totalResults || 1
    const docSlots = Math.round((docTotal.totalDocs / total) * PAGE_SIZE) || (docTotal.totalDocs > 0 ? 1 : 0)
    const dataSlots = Math.round((dataTotal.totalDocs / total) * PAGE_SIZE) || (dataTotal.totalDocs > 0 ? 1 : 0)
    const pubSlots = PAGE_SIZE - docSlots - dataSlots

    // Calculate per-collection page from the global page
    const docPage = Math.ceil((page * docSlots) / (docSlots || 1))
    const pubPage = Math.ceil((page * pubSlots) / (pubSlots || 1))
    const dataPage = Math.ceil((page * dataSlots) / (dataSlots || 1))

    const [docs, pubs, datasets] = await Promise.all([
      docSlots > 0 ? browseDocuments(getDb(), docFilters, { sort: docSortKey, limit: docSlots, offset: (docPage - 1) * docSlots }) : [],
      pubSlots > 0 ? payload.find({ collection: 'publications', where: pubWhere, limit: pubSlots, page: pubPage, sort: payloadSort(sortParam, 'publications') }) : { docs: [] },
      dataSlots > 0 ? payload.find({ collection: 'datasets', where: dataWhere, limit: dataSlots, page: dataPage, sort: payloadSort(sortParam, 'datasets') }) : { docs: [] },
    ])

    for (const doc of docs) results.push(toDocResult(doc))
    for (const pub of pubs.docs) {
      const authors = Array.isArray(pub.authors) ? pub.authors.slice(0, 3).map((a: any) => `${a.family}${a.given ? ' ' + a.given : ''}`).join(', ') : ''
      results.push({ collection: 'publication', subtype: pub.publicationType || null, id: String(pub.id), title: pub.title, snippet: pub.abstract ? stripTags(pub.abstract) : '', year: pub.year || null, meta: [authors, pub.year ? String(pub.year) : '', pub.journal || '', pub.doi ? `DOI: ${pub.doi}` : ''].filter(Boolean) })
    }
    for (const ds of datasets.docs) {
      const creators = Array.isArray(ds.creators) ? ds.creators.slice(0, 3).map((c: any) => c.name).join(', ') : ''
      results.push({ collection: 'dataset', subtype: ds.resourceType || null, id: String(ds.id), title: ds.title, snippet: ds.description && typeof ds.description === 'string' ? stripTags(ds.description) : '', year: ds.publicationYear || null, meta: [creators, ds.publicationYear ? String(ds.publicationYear) : '', ds.doi ? `DOI: ${ds.doi}` : ''].filter(Boolean) })
    }

    // Sort merged results
    if (sortParam === 'newest') results.sort((a, b) => (b.year || 0) - (a.year || 0))
    else if (sortParam === 'oldest') results.sort((a, b) => (a.year || 0) - (b.year || 0))
    else if (sortParam === 'title') results.sort((a, b) => a.title.localeCompare(b.title))
    else if (sortParam === 'title-desc') results.sort((a, b) => b.title.localeCompare(a.title))
    else if (sortParam === 'most-cited') results.sort((a, b) => (b.externalCitationCount || 0) - (a.externalCitationCount || 0))
    else if (sortParam === 'most-cited-internal') results.sort((a, b) => (b.internalCitationCount || 0) - (a.internalCitationCount || 0))
  }

  // Enrich results with citation counts from SQL (for display in result cards)
  // Runs for both FTS and Payload paths — skips items that already have counts
  {
    const db = getDb()
    const pubIds = results.filter((r) => r.collection === 'publication' && r.externalCitationCount == null).map((r) => parseInt(r.id))
    const dsIds = results.filter((r) => r.collection === 'dataset' && r.externalCitationCount == null).map((r) => parseInt(r.id))

    if (pubIds.length > 0) {
      const { rows: pubCounts } = await db.query(
        `SELECT id, coalesce(external_citation_count, 0) as ext
         FROM publications WHERE id = ANY($1)`,
        [pubIds],
      )
      const countMap = new Map(pubCounts.map((r: any) => [String(r.id), r.ext]))
      for (const r of results) {
        if (r.collection === 'publication' && r.externalCitationCount == null) {
          r.externalCitationCount = countMap.get(r.id) || 0
        }
      }
    }
    if (dsIds.length > 0) {
      const { rows: dsCounts } = await db.query(
        `SELECT id, coalesce(external_citation_count, 0) as ext
         FROM datasets WHERE id = ANY($1)`,
        [dsIds],
      )
      const countMap = new Map(dsCounts.map((r: any) => [String(r.id), r.ext]))
      for (const r of results) {
        if (r.collection === 'dataset' && r.externalCitationCount == null) {
          r.externalCitationCount = countMap.get(r.id) || 0
        }
      }
    }
  }

  } // end if (!useFts)

  const totalPages = Math.ceil(totalResults / PAGE_SIZE)

  // --- Entity search: surface matching entities above the content results ---
  type EntityMatch = {
    type: 'species' | 'place' | 'protocol' | 'concept' | 'author' | 'neighborhood' | 'project' | 'frontier'
    id: number
    name: string
    detail: string
    snippet: string
    count: number
    // For non-publication-count entities, label the count differently
    countLabel?: string
  }
  const entityMatches: EntityMatch[] = []

  if (query && query.length >= 2 && page === 1) {
    const db2 = getDb()
    const likeQ = `%${query}%`

    // Search each entity table — up to 5 per type, show 3 initially with expand
    const [spRows, plRows, prRows, coRows, auRows, nbRows, pjRows, frRows] = await Promise.all([
      db2.query(
        `SELECT id, canonical_name as name,
                coalesce(family, '') as detail,
                coalesce(common_names[1], '') || CASE WHEN kingdom IS NOT NULL THEN ' · ' || kingdom ELSE '' END as snippet,
                publication_count as count
         FROM species WHERE publication_count > 0
         AND (canonical_name ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(common_names) cn WHERE cn ILIKE $1) OR EXISTS (SELECT 1 FROM unnest(synonyms) syn WHERE syn ILIKE $1))
         ORDER BY publication_count DESC LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, name,
                coalesce(place_type, '') as detail,
                coalesce(habitat_types[1], '') || CASE WHEN elevation_m IS NOT NULL THEN ' · ' || elevation_m || 'm' ELSE '' END as snippet,
                publication_count as count
         FROM places WHERE publication_count > 0
         AND (name ILIKE $1 OR $1 = ANY(aliases))
         ORDER BY publication_count DESC LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, name,
                coalesce(category, '') as detail,
                coalesce(LEFT(description, 120), '') as snippet,
                publication_count as count
         FROM protocols WHERE name ILIKE $1 OR description ILIKE $1
         ORDER BY publication_count DESC LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, name,
                coalesce(concept_type, '') as detail,
                coalesce(LEFT(definition, 120), '') as snippet,
                publication_count as count
         FROM concepts WHERE publication_count > 0
         AND (name ILIKE $1 OR $1 = ANY(aliases))
         ORDER BY publication_count DESC LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, display_name as name,
                coalesce(affiliation, '') as detail,
                coalesce(orcid, '') as snippet,
                coalesce(work_count, 0) as count
         FROM authors WHERE coalesce(work_count, 0) > 0
         AND (display_name ILIKE $1 OR family_name ILIKE $1 OR given_name ILIKE $1)
         ORDER BY work_count DESC NULLS LAST LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, title as name,
                coalesce(themes[1], '') as detail,
                coalesce(LEFT(summary, 120), '') as snippet,
                size as count
         FROM neighborhoods
         WHERE title ILIKE $1 OR summary ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(themes) t WHERE t ILIKE $1)
         ORDER BY size DESC LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT p.id, p.name,
                coalesce(p.project_type::text, '') as detail,
                coalesce(LEFT(p.description, 120), '') as snippet,
                (SELECT count(*)::int FROM projects_rels r WHERE r.parent_id = p.id) as count
         FROM projects p
         WHERE p.name ILIKE $1 OR p.description ILIKE $1 OR p.research_areas ILIKE $1 OR p.pi ILIKE $1
         ORDER BY p.name LIMIT 5`, [likeQ]),
      db2.query(
        `SELECT id, title as name,
                coalesce(tractability, '') as detail,
                coalesce(LEFT(cross_cutting_summary, 120), '') as snippet,
                source_cluster_size as count
         FROM frontiers
         WHERE title ILIKE $1 OR cross_cutting_summary ILIKE $1 OR frontier_description ILIKE $1
         ORDER BY source_neighborhoods DESC NULLS LAST, source_cluster_size DESC NULLS LAST LIMIT 5`, [likeQ]),
    ])

    for (const r of spRows.rows) entityMatches.push({ type: 'species', ...r })
    for (const r of plRows.rows) entityMatches.push({ type: 'place', ...r })
    for (const r of prRows.rows) entityMatches.push({ type: 'protocol', ...r })
    for (const r of coRows.rows) entityMatches.push({ type: 'concept', ...r })
    for (const r of auRows.rows) entityMatches.push({ type: 'author', countLabel: 'work', ...r })
    for (const r of nbRows.rows) entityMatches.push({ type: 'neighborhood', countLabel: 'member', ...r })
    for (const r of pjRows.rows) entityMatches.push({ type: 'project', countLabel: 'item', ...r })
    for (const r of frRows.rows) entityMatches.push({ type: 'frontier', countLabel: 'statement', ...r })

    // Sort by count descending (mixes papers/works/members/items — same intent: bigger first)
    entityMatches.sort((a, b) => b.count - a.count)
  }

  // Topics for sidebar — organized by group
  const SIDEBAR_TOPIC_GROUPS = [
    { group: 'Life Sciences', topics: ['Flowering & Pollination', 'Wildlife Behavior', 'Alpine & Subalpine Ecology', 'Forest Ecology', 'Freshwater Ecology', 'Plant Biology', 'Insect Ecology', 'Vertebrate Biology', 'Microbial Ecology', 'Genetics & Evolution', 'Biodiversity & Conservation', 'Invasive Species & Disturbance'] },
    { group: 'Earth & Water', topics: ['Hydrology & Watersheds', 'Snow & Ice', 'Groundwater', 'Water Quality', 'Geology & Tectonics', 'Soil Science', 'Geochemistry & Isotopes', 'Paleontology & Paleoecology'] },
    { group: 'Climate', topics: ['Climate Change Impacts', 'Weather & Atmospheric Science', 'Biogeochemical Cycling', 'Environmental Contamination'] },
    { group: 'Human Dimensions', topics: ['Mining & Mineral Resources', 'Land & Water Management', 'Archaeology & Cultural History', 'Community Planning', 'Energy Development', 'Recreation & Tourism'] },
    { group: 'Technology', topics: ['Remote Sensing & Imagery', 'Geospatial Analysis', 'Field Methods & Monitoring', 'Data Science & Modeling'] },
    { group: 'Places', topics: ['RMBL & Gothic', 'Gunnison Basin', 'Western Colorado Landscapes', 'Research Programs'] },
    { group: 'Education', topics: ['Science Education & Pedagogy', 'Mentoring & Research Training'] },
  ]

  // Active filter description
  const activeFilters: string[] = []
  if (query) activeFilters.push(`"${query}"`)
  if (topicFilter) activeFilters.push(`topic: ${topicFilter}`)
  if (pubTypeFilter) activeFilters.push(`type: ${PUB_TYPE_OPTIONS.find((o) => o.value === pubTypeFilter)?.label}`)
  if (rmblFilter) activeFilters.push('RMBL research only')
  if (undergradFilter) activeFilters.push('Undergraduate author')
  if (programFilter) activeFilters.push(PROGRAM_FILTERS[programFilter].label)
  if (sourceFilter) activeFilters.push(`source: ${DOCUMENT_SOURCES[sourceFilter].label}`)
  const sourceCounts = typeFilter === 'documents' && !useFts && !neighborhoodParam
    ? await countDocumentsBySource(getDb(), { title: query || undefined, topicIds: topicIds.map(Number), yearFrom, yearTo }) : null
  let projectName: string | null = null
  if (projectFilter) {
    const { rows: [proj] } = await getDb().query('SELECT name FROM projects WHERE id = $1', [projectFilter])
    projectName = proj?.name ?? null
    if (projectName) activeFilters.push(`project: ${projectName}`)
  }
  // Program / campaign facet counts (curated flags only)
  const programCounts: Partial<Record<ProgramKey, number>> = {}
  if (!typeFilter || typeFilter === 'publications') {
    const { rows: [pc] } = await getDb().query(
      `SELECT ${(Object.keys(PROGRAM_FILTERS) as ProgramKey[])
        .map((k) => `count(*) FILTER (WHERE ${PROGRAM_FILTERS[k].column} = 'yes')::int AS ${k}`)
        .join(', ')} FROM publications`,
    )
    for (const k of Object.keys(PROGRAM_FILTERS) as ProgramKey[]) programCounts[k] = pc[k]
  }
  // Top projects by publication count for the sidebar facet
  const { rows: projectFacet } = (SHOW_PROJECT_LINKS && (!typeFilter || typeFilter === 'publications'))
    ? await getDb().query(
        `SELECT p.id, p.name, count(r.publications_id)::int AS pubs
         FROM projects p JOIN projects_rels r ON r.parent_id = p.id AND r.path = 'publications'
         GROUP BY p.id, p.name ORDER BY pubs DESC, p.name LIMIT 12`,
      )
    : { rows: [] }
  if (yearFrom || yearTo) activeFilters.push(`years: ${yearFrom || '...'}-${yearTo || '...'}`)
  for (const f of ADVANCED_FIELDS) {
    if (params[f]) activeFilters.push(`${ADVANCED_FIELD_LABELS[f].toLowerCase()}: ${params[f]}`)
  }

  return (
    <>
      <div className="search-results-header">
        {neighborhoodParam && await (async () => {
          const db = getDb()
          const { rows: [nbr] } = await db.query('SELECT title FROM neighborhoods WHERE id = $1', [neighborhoodParam])
          if (!nbr) return null
          return (
            <div style={{ fontSize: '13px', marginBottom: '12px', padding: '8px 12px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Filtered by neighborhood:</span>
              <Link href={`/neighborhoods/${neighborhoodParam}`} style={{ fontWeight: 600, color: 'var(--color-accent)' }}>{nbr.title}</Link>
              <Link prefetch={false} href={`/search${typeFilter ? '?type=' + typeFilter : ''}`} style={{ marginLeft: 'auto', fontSize: '12px', color: 'var(--color-text-muted)' }}>Clear filter</Link>
            </div>
          )
        })()}
        <form className="search-form" action="/search" method="GET">
          <label htmlFor="search-q" className="sr-only">Search publications, datasets, and documents</label>
          <input id="search-q" className="search-input" type="text" name="q" defaultValue={query} placeholder="Search..." />
          {Object.entries(params).filter(([k, v]) => !['q', 'page'].includes(k) && v).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={String(v)} />
          ))}
          <button className="search-button" type="submit">Search</button>
        </form>

        <div className="type-chips" style={{ justifyContent: 'flex-start', marginBottom: 8 }}>
          <Link prefetch={false} className={`type-chip ${!typeFilter ? 'active' : ''}`} href={buildUrl(params, { type: undefined, pubType: undefined, page: undefined })}>All</Link>
          <Link prefetch={false} className={`type-chip ${typeFilter === 'documents' ? 'active' : ''}`} href={buildUrl(params, { type: 'documents', pubType: undefined, page: undefined })}>Documents</Link>
          <Link prefetch={false} className={`type-chip ${typeFilter === 'publications' ? 'active' : ''}`} href={buildUrl(params, { type: 'publications', page: undefined })}>Publications</Link>
          <Link prefetch={false} className={`type-chip ${typeFilter === 'datasets' ? 'active' : ''}`} href={buildUrl(params, { type: 'datasets', pubType: undefined, page: undefined })}>Datasets</Link>
          <Link prefetch={false} className={`type-chip ${typeFilter === 'stories' ? 'active' : ''}`} href={buildUrl(params, { type: 'stories', pubType: undefined, page: undefined })}>Stories</Link>
          {typeFilter === 'publications' && (
            <Link href="/explore/publications" style={{ marginLeft: 'auto', padding: '6px 14px', fontSize: '12px', borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: '#fff', textDecoration: 'none' }}>Explore Publication Graph</Link>
          )}
          {typeFilter === 'datasets' && (
            <Link href="/explore/datasets" style={{ marginLeft: 'auto', padding: '6px 14px', fontSize: '12px', borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: '#fff', textDecoration: 'none' }}>Explore Dataset Graph</Link>
          )}
        </div>

        <div className="results-bar">
        <p className="results-count" aria-live="polite">
          {totalResults.toLocaleString()} result{totalResults !== 1 ? 's' : ''}
          {activeFilters.length > 0 ? ` — ${activeFilters.join(', ')}` : ''}
          {totalResults > 0 && (() => {
            // Carry the publication filters into the export so the file
            // matches the result set on screen, not just `q`.
            const exportParams = new URLSearchParams({
              format: 'csl',
              ...(query ? { q: query } : {}),
              ...(typeFilter ? { type: typeFilter } : {}),
              ...(useAdvanced ? { type: 'publications' } : {}),
              ...Object.fromEntries(
                (['pubType', 'yearFrom', 'yearTo', 'rmbl', 'undergrad', 'program', ...ADVANCED_FIELDS] as const)
                  .filter((k) => params[k])
                  .map((k) => [k, String(params[k])]),
              ),
            })
            const cslUrl = `/api/v1/export-search?${exportParams.toString()}`
            exportParams.set('format', 'ris')
            const risUrl = `/api/v1/export-search?${exportParams.toString()}`
            exportParams.set('format', 'bibtex')
            const bibUrl = `/api/v1/export-search?${exportParams.toString()}`
            return (
              <span className="export-dropdown">
                {' · '}<button className="export-dropdown-trigger">export &#8595;</button>
                <span className="export-dropdown-menu">
                  <a href={cslUrl} download="rmbl-export.json">CSL JSON (.json)<small>Zotero, Pandoc, Mendeley</small></a>
                  <a href={risUrl} download="rmbl-export.ris">RIS (.ris)<small>EndNote, RefWorks</small></a>
                  <a href={bibUrl} download="rmbl-export.bib">BibTeX (.bib)<small>LaTeX, Overleaf</small></a>
                </span>
              </span>
            )
          })()}
        </p>

        {/* Advanced publication search — folded by default, opens in place.
            Every field is a plain GET param, so a built query is shareable
            and bookmarkable like the rest of the search surface. */}
        <details className="advanced-search" open={advOpen}>
          <summary>advanced search</summary>
          <form className="advanced-panel" action="/search" method="GET">
            {/* Advanced search is publications-only; carry the rest forward. */}
            <input type="hidden" name="type" value="publications" />
            <input type="hidden" name="adv" value="1" />
            {Object.entries(params)
              .filter(([k, v]) => v && !['type', 'adv', 'page', 'pubType', 'yearFrom', 'yearTo', ...ADVANCED_FIELDS].includes(k))
              .map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={String(v)} />
              ))}

            {ADVANCED_FIELDS.map((f) => (
              <div className="advanced-field" key={f}>
                <label htmlFor={`adv-${f}`}>{ADVANCED_FIELD_LABELS[f]}</label>
                <input id={`adv-${f}`} type="text" name={f} defaultValue={params[f] || ''} />
              </div>
            ))}

            <div className="advanced-field">
              <label htmlFor="adv-type">Publication Type</label>
              <select id="adv-type" name="pubType" defaultValue={pubTypeFilter}>
                <option value="">All types</option>
                {PUB_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="advanced-field">
              <label htmlFor="adv-yearFrom">Year Range</label>
              <div className="advanced-years">
                <input id="adv-yearFrom" type="number" name="yearFrom" placeholder="From"
                  defaultValue={yearFrom || ''} min={1900} max={2030} aria-label="Year start" />
                <span aria-hidden="true">-</span>
                <input id="adv-yearTo" type="number" name="yearTo" placeholder="To"
                  defaultValue={yearTo || ''} min={1900} max={2030} aria-label="Year end" />
              </div>
            </div>

            <div className="advanced-actions">
              <button type="submit">Search publications</button>
              {advFieldsInPlay && (
                <Link prefetch={false} href={buildUrl(params, {
                  ...Object.fromEntries(ADVANCED_FIELDS.map((f) => [f, undefined])),
                  adv: '1', page: undefined,
                })}>Clear fields</Link>
              )}
            </div>
          </form>
        </details>
        </div>
      </div>

      <div className="search-layout">
        <aside className="filters">
          {/* Sort */}
          <div className="filter-group">
            <h2 className="filter-label">Sort By</h2>
            {[...SORT_OPTIONS, ...((typeFilter === 'publications' || useAdvanced) ? PUB_SORT_OPTIONS : [])].map((opt) => (
              <label key={opt.value}>
                <Link
                  prefetch={false}
                  href={buildUrl(params, { sort: opt.value === defaultSort ? undefined : opt.value, page: undefined })}
                  style={{
                    fontWeight: sortParam === opt.value ? 700 : 400,
                    color: sortParam === opt.value ? 'var(--color-accent)' : 'inherit',
                  }}
                >
                  {opt.label}
                </Link>
              </label>
            ))}
          </div>

          {/* Document source (documents view) */}
          {sourceCounts && (
            <div className="filter-group">
              <h2 className="filter-label">Source</h2>
              <label>
                <Link prefetch={false} href={buildUrl(params, { source: undefined, page: undefined })}
                  style={{ fontWeight: !sourceFilter ? 700 : 400, color: !sourceFilter ? 'var(--color-accent)' : 'inherit' }}>
                  All sources
                </Link>
              </label>
              {(Object.keys(DOCUMENT_SOURCES) as DocumentSourceKey[]).map((key) => (
                <label key={key}>
                  <Link prefetch={false} href={buildUrl(params, { source: sourceFilter === key ? undefined : key, type: 'documents', page: undefined })}
                    style={{ fontWeight: sourceFilter === key ? 700 : 400, color: sourceFilter === key ? 'var(--color-accent)' : 'inherit' }}>
                    {DOCUMENT_SOURCES[key].label} ({sourceCounts[key].toLocaleString()})
                  </Link>
                </label>
              ))}
            </div>
          )}

          {/* RMBL research flag (only when viewing publications or all) */}
          {(!typeFilter || typeFilter === 'publications') && (
            <div className="filter-group">
              <h2 className="filter-label">RMBL Research</h2>
              <label>
                <Link
                  prefetch={false}
                  href={buildUrl(params, {
                    rmbl: rmblFilter ? undefined : 'yes',
                    type: typeFilter || 'publications',
                    page: undefined,
                  })}
                  style={{
                    fontWeight: rmblFilter ? 700 : 400,
                    color: rmblFilter ? 'var(--color-accent)' : 'inherit',
                  }}
                >
                  RMBL research only
                </Link>
              </label>
              <label>
                <Link
                  prefetch={false}
                  href={buildUrl(params, {
                    undergrad: undergradFilter ? undefined : 'yes',
                    type: typeFilter || 'publications',
                    page: undefined,
                  })}
                  style={{
                    fontWeight: undergradFilter ? 700 : 400,
                    color: undergradFilter ? 'var(--color-accent)' : 'inherit',
                  }}
                  title="Publications with an author who was in RMBL's undergraduate program"
                >
                  Undergraduate author
                </Link>
              </label>
              {/* Programs & campaigns: only those with curated membership
                  (PROGRAM_FILTERS); counts are over RMBL research. */}
              <h3 className="filter-sublabel">Programs &amp; campaigns</h3>
              {(Object.keys(PROGRAM_FILTERS) as ProgramKey[]).map((key) => (
                <label key={key}>
                  <Link
                    prefetch={false}
                    href={buildUrl(params, {
                      program: programFilter === key ? undefined : key,
                      type: typeFilter || 'publications',
                      page: undefined,
                    })}
                    style={{
                      fontWeight: programFilter === key ? 700 : 400,
                      color: programFilter === key ? 'var(--color-accent)' : 'inherit',
                    }}
                  >
                    {PROGRAM_FILTERS[key].label} ({programCounts[key] ?? 0})
                  </Link>
                </label>
              ))}
            </div>
          )}

          {/* Project (only when viewing publications or all) */}
          {SHOW_PROJECT_LINKS && (!typeFilter || typeFilter === 'publications') && projectFacet.length > 0 && (
            <div className="filter-group">
              <h2 className="filter-label">Project</h2>
              {projectFacet.map((proj: any) => (
                <label key={proj.id}>
                  <Link
                    prefetch={false}
                    href={buildUrl(params, {
                      project: projectFilter === proj.id ? undefined : String(proj.id),
                      type: typeFilter || 'publications',
                      page: undefined,
                    })}
                    style={{
                      fontWeight: projectFilter === proj.id ? 700 : 400,
                      color: projectFilter === proj.id ? 'var(--color-accent)' : 'inherit',
                    }}
                  >
                    {proj.name} ({proj.pubs})
                  </Link>
                </label>
              ))}
              {projectFilter && (
                <Link prefetch={false} href={buildUrl(params, { project: undefined, page: undefined })} style={{ fontSize: '13px', marginTop: '8px', display: 'block' }}>
                  Clear project filter
                </Link>
              )}
              <Link href="/projects" style={{ fontSize: '13px', marginTop: '8px', display: 'block', color: 'var(--color-text-muted)' }}>
                All projects &rarr;
              </Link>
            </div>
          )}

          {/* Publication type (only when viewing publications or all) */}
          {(!typeFilter || typeFilter === 'publications') && (
            <div className="filter-group">
              <h2 className="filter-label">Publication Type</h2>
              {PUB_TYPE_OPTIONS.map((opt) => (
                <label key={opt.value}>
                  <Link
                    prefetch={false}
                    href={buildUrl(params, {
                      pubType: pubTypeFilter === opt.value ? undefined : opt.value,
                      type: typeFilter || 'publications',
                      page: undefined,
                    })}
                    style={{
                      fontWeight: pubTypeFilter === opt.value ? 700 : 400,
                      color: pubTypeFilter === opt.value ? 'var(--color-accent)' : 'inherit',
                    }}
                  >
                    {opt.label}
                  </Link>
                </label>
              ))}
              {pubTypeFilter && (
                <Link prefetch={false} href={buildUrl(params, { pubType: undefined, page: undefined })} style={{ fontSize: '13px', marginTop: '8px', display: 'block' }}>
                  Clear type filter
                </Link>
              )}
            </div>
          )}

          {/* Date range */}
          <div className="filter-group">
            <h2 className="filter-label">Date Range</h2>
            <form action="/search" method="GET" className="date-filter-form">
              {/* Carry forward all current params except the form's own year inputs */}
              {Object.entries(params).filter(([k, v]) => !['yearFrom', 'yearTo', 'page'].includes(k) && v).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={String(v)} />
              ))}
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <label htmlFor="yearFrom" className="sr-only">From year</label>
                <input
                  id="yearFrom"
                  type="number"
                  name="yearFrom"
                  placeholder="From"
                  defaultValue={yearFrom || ''}
                  min={1900}
                  max={2030}
                  aria-label="From year"
                  style={{ width: '70px', padding: '4px 6px', fontSize: '13px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }}
                />
                <span style={{ color: 'var(--color-text-muted)' }} aria-hidden="true">-</span>
                <label htmlFor="yearTo" className="sr-only">To year</label>
                <input
                  id="yearTo"
                  type="number"
                  name="yearTo"
                  placeholder="To"
                  defaultValue={yearTo || ''}
                  min={1900}
                  max={2030}
                  aria-label="To year"
                  style={{ width: '70px', padding: '4px 6px', fontSize: '13px', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }}
                />
                <button
                  type="submit"
                  style={{
                    padding: '4px 10px',
                    fontSize: '12px',
                    background: 'var(--color-accent)',
                    color: 'white',
                    border: 'none',
                    borderRadius: 'var(--radius)',
                    cursor: 'pointer',
                  }}
                >
                  Go
                </button>
              </div>
            </form>
            {(yearFrom || yearTo) && (
              <Link prefetch={false} href={buildUrl(params, { yearFrom: undefined, yearTo: undefined, page: undefined })} style={{ fontSize: '13px', marginTop: '8px', display: 'block' }}>
                Clear date filter
              </Link>
            )}
          </div>

          {/* Topics */}
          {SIDEBAR_TOPIC_GROUPS.map((g) => (
            <div className="filter-group" key={g.group}>
              <h3>{g.group}</h3>
              {g.topics.map((name) => (
                <label key={name}>
                  <Link
                    prefetch={false}
                    href={buildUrl(params, {
                      topic: topicFilter === name ? undefined : name,
                      page: undefined,
                    })}
                    style={{
                      fontWeight: topicFilter === name ? 700 : 400,
                      color: topicFilter === name ? 'var(--color-accent)' : 'inherit',
                    }}
                  >
                    {name}
                  </Link>
                </label>
              ))}
            </div>
          ))}
          {topicFilter && (
            <div className="filter-group">
              <Link prefetch={false} href={buildUrl(params, { topic: undefined, page: undefined })} style={{ fontSize: '13px' }}>
                Clear topic filter
              </Link>
            </div>
          )}
        </aside>

        <div>
          {entityMatches.length > 0 && (() => {
            const INITIAL_SHOW = 3
            const hasMore = entityMatches.length > INITIAL_SHOW

            const ENTITY_SLUG: Record<EntityMatch['type'], string> = {
              species: 'species', place: 'places', protocol: 'protocols', concept: 'concepts',
              author: 'authors', neighborhood: 'neighborhoods', project: 'projects',
              frontier: 'frontiers',
            }

            function renderEntityCard(em: EntityMatch) {
              const href = `/${ENTITY_SLUG[em.type]}/${em.id}`
              const badgeClass = `badge-${em.type}`
              const countWord = em.countLabel || 'paper'
              return (
                <Link key={`${em.type}-${em.id}`} className="result-card" href={href}
                  style={{ borderLeft: '3px solid var(--color-accent)', flex: '1 1 0', minWidth: '220px' }}>
                  <div className="result-card-header" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '6px' }}>
                    <span className={`badge ${badgeClass}`}>{em.type}</span>
                    <h3 className="result-card-title" style={em.type === 'species' ? { fontStyle: 'italic' } : undefined}>
                      {em.name}
                    </h3>
                  </div>
                  {em.snippet && (
                    <p className="result-card-snippet" style={{ fontSize: '13px' }}>
                      {em.snippet.slice(0, 120)}{em.snippet.length > 120 ? '...' : ''}
                    </p>
                  )}
                  <div className="result-card-meta">
                    {em.detail && <span>{em.detail.replace(/_/g, ' ')}</span>}
                    <span>{em.count} {countWord}{em.count !== 1 ? 's' : ''}</span>
                  </div>
                </Link>
              )
            }

            return (
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  {entityMatches.slice(0, INITIAL_SHOW).map(renderEntityCard)}
                </div>
                {hasMore && (
                  <details style={{ marginTop: '8px' }}>
                    <summary style={{ cursor: 'pointer', fontSize: '13px', color: 'var(--color-accent)', fontWeight: 500 }}>
                      Show {entityMatches.length - INITIAL_SHOW} more matching entities
                    </summary>
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' }}>
                      {entityMatches.slice(INITIAL_SHOW).map(renderEntityCard)}
                    </div>
                  </details>
                )}
              </div>
            )
          })()}

          <div className="result-list">
            {results.length === 0 && entityMatches.length === 0 && (
              <p style={{ color: 'var(--color-text-muted)', padding: '20px 0' }}>
                No results found. Try a different search term or broaden your filters.
              </p>
            )}
            {results.map((item) => {
              const slug =
                item.collection === 'document' ? 'documents'
                : item.collection === 'publication' ? 'publications'
                : item.collection === 'story' ? 'stories'
                : 'datasets'
              return (
              <Link
                key={`${item.collection}-${item.id}`}
                className="result-card"
                href={`/${slug}/${item.id}`}
              >
                <div className="result-card-header">
                  <span className={getBadgeClass(item.collection)}>
                    {getBadgeLabel(item.collection, item.subtype)}
                  </span>
                  <h3 className="result-card-title">{richTitle(item.title)}</h3>
                </div>
                {item.snippet && (() => {
                  // FTS snippets have <mark> highlights from ts_headline; non-FTS are plain text.
                  // Split on <mark>/<\/mark> tags and render safely without dangerouslySetInnerHTML.
                  const text = item.snippet.replace(/<(?!\/?mark\b)[^>]*>/gi, '').replace(/&[a-z]+;/gi, ' ').slice(0, 300)
                  const parts = text.split(/(<mark>|<\/mark>)/gi)
                  let inMark = false
                  const elements: React.ReactNode[] = []
                  for (let i = 0; i < parts.length; i++) {
                    if (parts[i].toLowerCase() === '<mark>') { inMark = true; continue }
                    if (parts[i].toLowerCase() === '</mark>') { inMark = false; continue }
                    if (parts[i]) {
                      elements.push(inMark ? <mark key={i}>{parts[i]}</mark> : parts[i])
                    }
                  }
                  return <p className="result-card-snippet">{elements}</p>
                })()}
                <div className="result-card-meta">
                  {item.meta.map((m, i) => (
                    <span key={i}>{m}</span>
                  ))}
                  {item.externalCitationCount != null && item.externalCitationCount > 0 && (
                    <span>Cited {item.externalCitationCount} times</span>
                  )}
                </div>
              </Link>
              )
            })}
          </div>

          {totalPages > 1 && (
            <div className="pagination">
              {page > 1 && (
                <Link prefetch={false} href={buildUrl(params, { page: String(page - 1) })}>Prev</Link>
              )}
              {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
                // Show pages around current page
                let p: number
                if (totalPages <= 7) {
                  p = i + 1
                } else if (page <= 4) {
                  p = i + 1
                } else if (page >= totalPages - 3) {
                  p = totalPages - 6 + i
                } else {
                  p = page - 3 + i
                }
                return (
                  <Link
                    key={p}
                    className={p === page ? 'active' : ''}
                    prefetch={false}
                    href={buildUrl(params, { page: String(p) })}
                  >
                    {p}
                  </Link>
                )
              })}
              {page < totalPages && (
                <Link prefetch={false} href={buildUrl(params, { page: String(page + 1) })}>Next</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
