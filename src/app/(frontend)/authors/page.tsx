import Link from 'next/link'
import { getPayload } from 'payload'
import config from '@/payload.config'
import { getDb } from '../lib/db'

export const dynamic = 'force-dynamic'

interface AuthorSearchParams {
  q?: string
  page?: string
  letter?: string
  sort?: string
  filter?: string
  neighborhood?: string
}

const PAGE_SIZE = 50

const SORT_OPTIONS = [
  { value: 'works', label: 'Most Works' },
  { value: 'name', label: 'Name (A-Z)' },
  { value: 'name-desc', label: 'Name (Z-A)' },
]

const FILTER_OPTIONS = [
  { value: '', label: 'All Authors' },
  { value: 'orcid', label: 'With ORCID' },
  { value: 'pubs', label: 'With Publications' },
  { value: 'datasets', label: 'With Datasets' },
  { value: 'cross', label: 'Cross-Collection' },
]

function buildUrl(params: AuthorSearchParams, overrides: Record<string, string | undefined>): string {
  const merged = { ...params, ...overrides }
  const p = new URLSearchParams()
  if (merged.q) p.set('q', merged.q)
  if (merged.letter) p.set('letter', merged.letter)
  if (merged.sort && merged.sort !== 'works') p.set('sort', merged.sort)
  if (merged.filter) p.set('filter', merged.filter)
  if (merged.neighborhood) p.set('neighborhood', merged.neighborhood)
  if (merged.page && merged.page !== '1') p.set('page', merged.page)
  return `/authors?${p.toString()}`
}

// Authors with no linked works are registry leftovers (emptied duplicates, unlinked
// extraction rows): their pages are empty, so the browse list leaves them out.
const HAS_WORKS = 'coalesce(work_count, 0) > 0'

export default async function AuthorsPage({ searchParams }: { searchParams: Promise<AuthorSearchParams> }) {
  const params = await searchParams
  const query = params.q || ''
  const letter = params.letter || ''
  const sortParam = params.sort || 'works'
  const filterParam = params.filter || ''
  const neighborhoodParam = params.neighborhood || ''
  const page = Math.min(400, Math.max(1, parseInt(params.page || '1') || 1))

  const payload = await getPayload({ config })
  const db = getDb()

  // Use raw SQL for "most works" sort (workCount column not in Payload schema)
  // Use Payload API for name-based sorts (simpler)
  // Neighborhood filter always uses raw SQL path
  let authors: { docs: any[]; totalDocs: number; totalPages: number }

  if (neighborhoodParam) {
    const offset = (page - 1) * PAGE_SIZE
    const nbrFilter = 'id IN (SELECT entity_id FROM neighborhood_members WHERE neighborhood_id = $1 AND entity_type = \'author\')'
    const where: string[] = [nbrFilter, HAS_WORKS]
    const values: any[] = [neighborhoodParam]
    let paramIdx = 2
    if (query) {
      where.push(`(display_name ILIKE $${paramIdx} OR family_name ILIKE $${paramIdx} OR affiliation ILIKE $${paramIdx})`)
      values.push(`%${query}%`)
      paramIdx++
    }
    if (letter) {
      where.push(`family_name ILIKE $${paramIdx}`)
      values.push(`${letter}%`)
      paramIdx++
    }
    const orderBy = sortParam === 'name' ? 'family_name ASC' : sortParam === 'name-desc' ? 'family_name DESC' : 'work_count DESC, family_name ASC'
    const whereStr = `WHERE ${where.join(' AND ')}`
    const { rows } = await db.query(
      `SELECT id, display_name as "displayName", family_name as "familyName", given_name as "givenName", orcid, affiliation, work_count as "workCount" FROM authors ${whereStr} ORDER BY ${orderBy} LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
      [...values, PAGE_SIZE, offset],
    )
    const countRes = await db.query(`SELECT count(*)::int FROM authors ${whereStr}`, values)
    const totalDocs = countRes.rows[0].count
    authors = { docs: rows, totalDocs, totalPages: Math.ceil(totalDocs / PAGE_SIZE) }
  } else if (sortParam === 'works' && !query && !letter && !filterParam) {
    // Fast path: raw SQL sort by work_count
    const offset = (page - 1) * PAGE_SIZE
    const { rows } = await db.query(
      `SELECT id, display_name as "displayName", family_name as "familyName", given_name as "givenName", orcid, affiliation, work_count as "workCount" FROM authors WHERE ${HAS_WORKS} ORDER BY work_count DESC, family_name ASC LIMIT $1 OFFSET $2`,
      [PAGE_SIZE, offset],
    )
    const countRes = await db.query(`SELECT count(*)::int FROM authors WHERE ${HAS_WORKS}`)
    const totalDocs = countRes.rows[0].count
    authors = { docs: rows, totalDocs, totalPages: Math.ceil(totalDocs / PAGE_SIZE) }
  } else {
    // Payload path: name sorts, search, letter filter
    const where: any = { workCount: { greater_than: 0 } }
    if (query) {
      where.or = [
        { displayName: { contains: query } },
        { familyName: { contains: query } },
        { orcid: { contains: query } },
        { affiliation: { contains: query } },
      ]
    } else if (letter) {
      where.familyName = { like: `${letter}%` }
    }
    if (filterParam === 'orcid') {
      where.orcid = { exists: true }
    }

    let sort: string
    switch (sortParam) {
      case 'name': sort = 'familyName'; break
      case 'name-desc': sort = '-familyName'; break
      default: sort = 'familyName'; break
    }

    const result = await payload.find({ collection: 'authors', where, limit: PAGE_SIZE, page, sort, depth: 0 })
    authors = result
  }

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

  return (
    <>
      <div className="search-results-header">
        {neighborhoodParam && await (async () => {
          const { rows: [nbr] } = await db.query('SELECT title FROM neighborhoods WHERE id = $1', [neighborhoodParam])
          if (!nbr) return null
          return (
            <div style={{ fontSize: '13px', marginBottom: '12px', padding: '8px 12px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Filtered by neighborhood:</span>
              <Link href={`/neighborhoods/${neighborhoodParam}`} style={{ fontWeight: 600, color: 'var(--color-accent)' }}>{nbr.title}</Link>
              <Link href="/authors" style={{ marginLeft: 'auto', fontSize: '12px', color: 'var(--color-text-muted)' }}>Clear filter</Link>
            </div>
          )
        })()}
        <h1 style={{ fontSize: '22px', fontWeight: 600, margin: '0 0 16px' }}>Browse Authors</h1>

        <form className="search-form" action="/authors" method="GET" role="search">
          <label htmlFor="authors-q" className="sr-only">Search authors by name, affiliation, or ORCID</label>
          <input
            id="authors-q"
            className="search-input"
            type="text"
            name="q"
            defaultValue={query}
            placeholder="Search by name, affiliation, or ORCID..."
          />
          {/* letter is intentionally dropped: a text search replaces alphabet browsing */}
          {Object.entries(params).filter(([k, v]) => !['q', 'page', 'letter'].includes(k) && v).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={String(v)} />
          ))}
          <button className="search-button" type="submit">Search</button>
        </form>

        <div className="type-chips" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', marginBottom: 8 }}>
          <Link prefetch={false} className={`type-chip ${!letter && !query ? 'active' : ''}`} href={buildUrl(params, { letter: undefined, q: undefined, page: undefined })}>All</Link>
          {alphabet.map((l) => (
            <Link
              key={l}
              className={`type-chip ${letter === l ? 'active' : ''}`}
              prefetch={false}
              href={buildUrl(params, { letter: l, q: undefined, page: undefined })}
              style={{ minWidth: '32px', textAlign: 'center', padding: '4px 6px' }}
            >
              {l}
            </Link>
          ))}
          <Link href="/explore/authors" style={{ marginLeft: 'auto', padding: '6px 14px', borderRadius: 'var(--radius-sm)', background: 'var(--color-accent)', color: '#fff', border: '1px solid var(--color-border)', textDecoration: 'none', fontSize: '13px' }}>Explore Author Graph</Link>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <p className="results-count">
            {authors.totalDocs.toLocaleString()} author{authors.totalDocs !== 1 ? 's' : ''}
            {query ? ` matching "${query}"` : ''}
            {letter ? ` starting with ${letter}` : ''}
          </p>
        </div>
      </div>

      <div className="search-layout">
        <aside className="filters">
          <div className="filter-group">
            <h2 className="filter-label">Sort By</h2>
            {SORT_OPTIONS.map((opt) => (
              <label key={opt.value}>
                <Link
                  prefetch={false}
                  href={buildUrl(params, { sort: opt.value === 'works' ? undefined : opt.value, page: undefined })}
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

          <div className="filter-group">
            <h2 className="filter-label">Filter</h2>
            {FILTER_OPTIONS.map((opt) => (
              <label key={opt.value}>
                <Link
                  prefetch={false}
                  href={buildUrl(params, { filter: opt.value || undefined, page: undefined })}
                  style={{
                    fontWeight: filterParam === opt.value ? 700 : 400,
                    color: filterParam === opt.value ? 'var(--color-accent)' : 'inherit',
                  }}
                >
                  {opt.label}
                </Link>
              </label>
            ))}
          </div>
        </aside>

        <div>
          <div className="result-list">
            {authors.docs.length === 0 && (
              <p style={{ color: 'var(--color-text-muted)', padding: '20px 0' }}>
                No authors found.
              </p>
            )}
            {authors.docs.map((author) => {
              const workCount = (author.workCount as number) || 0

              return (
                <Link
                  key={author.id}
                  className="result-card"
                  href={`/authors/${author.id}`}
                >
                  <div className="result-card-header">
                    <h3 className="result-card-title">{author.displayName}</h3>
                  </div>
                  <div className="result-card-meta">
                    {author.affiliation && <span>{author.affiliation}</span>}
                    {author.orcid && <span>ORCID: {author.orcid}</span>}
                    <span>{workCount} work{workCount !== 1 ? 's' : ''}</span>
                  </div>
                </Link>
              )
            })}
          </div>

          {authors.totalPages > 1 && (
            <div className="pagination">
              {page > 1 && (
                <Link prefetch={false} href={buildUrl(params, { page: String(page - 1) })}>Prev</Link>
              )}
              {Array.from({ length: Math.min(authors.totalPages, 7) }, (_, i) => {
                let p: number
                if (authors.totalPages <= 7) p = i + 1
                else if (page <= 4) p = i + 1
                else if (page >= authors.totalPages - 3) p = authors.totalPages - 6 + i
                else p = page - 3 + i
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
              {page < authors.totalPages && (
                <Link prefetch={false} href={buildUrl(params, { page: String(page + 1) })}>Next</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
