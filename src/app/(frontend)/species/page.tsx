import Link from 'next/link'
import { getDb } from '../lib/db'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 50

const SORT_OPTIONS = [
  { value: 'publications', label: 'Most Publications' },
  { value: 'name', label: 'Name (A-Z)' },
  { value: 'family', label: 'By Family' },
]

const KINGDOM_OPTIONS = ['Animalia', 'Plantae', 'Fungi', 'Chromista', 'Bacteria']

export default async function SpeciesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams
  const query = params.q || ''
  const sortParam = params.sort || 'publications'
  const kingdomFilter = params.kingdom || ''
  const familyFilter = params.family || ''
  const neighborhoodParam = params.neighborhood || ''
  const checklistFilter = params.checklist === 'yes'
  const page = Math.min(400, Math.max(1, parseInt(params.page || '1') || 1))
  const offset = (page - 1) * PAGE_SIZE

  const db = getDb()

  // Build WHERE clauses. Filter to species with ≥1 mention anywhere
  // (publications, documents, datasets, stories) — see concepts/page.tsx
  // for the load-bearing rationale (FR-notice extraction added many
  // document-only entities with publication_count=0).
  // Species named on an RMBL checklist (checklist_entries) count too: many
  // have no mentions in the literature yet.
  const ON_CHECKLIST = 'EXISTS (SELECT 1 FROM checklist_entries ce WHERE ce.species_id = species.id)'
  const where: string[] = [checklistFilter ? ON_CHECKLIST : `(mention_count > 0 OR ${ON_CHECKLIST})`]
  const values: any[] = []
  let paramIdx = 1

  if (neighborhoodParam) {
    where.push(`id IN (SELECT entity_id FROM neighborhood_members WHERE neighborhood_id = $${paramIdx} AND entity_type = 'species')`)
    values.push(neighborhoodParam)
    paramIdx++
  }
  if (query) {
    where.push(`(canonical_name ILIKE $${paramIdx} OR $${paramIdx} = ANY(common_names) OR $${paramIdx} = ANY(synonyms))`)
    values.push(`%${query}%`)
    paramIdx++
  }
  if (kingdomFilter) {
    where.push(`kingdom = $${paramIdx}`)
    values.push(kingdomFilter)
    paramIdx++
  }
  if (familyFilter) {
    where.push(`family = $${paramIdx}`)
    values.push(familyFilter)
    paramIdx++
  }

  const orderBy = sortParam === 'name' ? 'canonical_name ASC' :
    sortParam === 'family' ? 'family ASC NULLS LAST, canonical_name ASC' :
    'mention_count DESC, canonical_name ASC'

  const whereStr = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

  const { rows } = await db.query(
    `SELECT id, canonical_name, rank, family, order_name, class_name, kingdom,
            common_names, ecological_roles, conservation_status, native_to_rmbl,
            publication_count, mention_count, external_ids
     FROM species ${whereStr}
     ORDER BY ${orderBy}
     LIMIT ${PAGE_SIZE} OFFSET $${paramIdx}`,
    [...values, offset],
  )

  const { rows: [{ count: totalStr }] } = await db.query(
    `SELECT COUNT(*)::int as count FROM species ${whereStr}`,
    values,
  )
  const total = parseInt(totalStr)
  const totalPages = Math.ceil(total / PAGE_SIZE)

  // Get top families for sidebar filter
  const { rows: families } = await db.query(`
    SELECT family, COUNT(*) as cnt FROM species
    WHERE family IS NOT NULL AND publication_count > 0
    GROUP BY family ORDER BY cnt DESC LIMIT 15
  `)

  function buildUrl(overrides: Record<string, string | undefined>): string {
    const merged = { ...params, ...overrides }
    const p = new URLSearchParams()
    if (merged.q) p.set('q', merged.q)
    if (merged.sort && merged.sort !== 'publications') p.set('sort', merged.sort)
    if (merged.kingdom) p.set('kingdom', merged.kingdom)
    if (merged.family) p.set('family', merged.family)
    if (merged.neighborhood) p.set('neighborhood', merged.neighborhood)
    if (merged.checklist) p.set('checklist', merged.checklist)
    if (merged.page && merged.page !== '1') p.set('page', merged.page)
    const qs = p.toString()
    return `/species${qs ? '?' + qs : ''}`
  }

  const activeStyle = { fontWeight: 700 as const, color: 'var(--color-accent)' }
  const inactiveStyle = { fontWeight: 400 as const, color: 'inherit' }

  // Kingdom counts for chips
  const { rows: kingdomCounts } = await db.query(`
    SELECT kingdom, COUNT(*)::int as cnt FROM species
    WHERE publication_count > 0 AND kingdom IS NOT NULL
    GROUP BY kingdom ORDER BY cnt DESC
  `)

  const { rows: [{ n: checklistCount }] } = await db.query(
    `SELECT count(DISTINCT species_id)::int AS n FROM checklist_entries WHERE species_id IS NOT NULL`)

  // Neighborhood context
  let neighborhoodTitle = ''
  if (neighborhoodParam) {
    const { rows: [nbr] } = await db.query('SELECT title FROM neighborhoods WHERE id = $1', [neighborhoodParam])
    neighborhoodTitle = nbr?.title || ''
  }

  const chipStyle = (active: boolean) => ({
    padding: '5px 10px', borderRadius: 'var(--radius-sm)',
    background: active ? 'var(--color-accent)' : 'var(--color-surface)',
    color: active ? '#fff' : 'inherit',
    border: '1px solid var(--color-border)', textDecoration: 'none' as const, fontSize: '12px',
  })

  return (
    <>
      <div className="search-results-header">
        {neighborhoodTitle && (
          <div style={{ fontSize: '13px', marginBottom: '12px', padding: '8px 12px', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>Filtered by neighborhood:</span>
            <Link href={`/neighborhoods/${neighborhoodParam}`} style={{ fontWeight: 600, color: 'var(--color-accent)' }}>{neighborhoodTitle}</Link>
            <Link href="/species" style={{ marginLeft: 'auto', fontSize: '12px', color: 'var(--color-text-muted)' }}>Clear filter</Link>
          </div>
        )}
        <h1 style={{ fontSize: '22px', fontWeight: 600, margin: '0 0 16px' }}>Species &amp; Taxa</h1>
        <form className="search-form" action="/species" method="GET">
          <input className="search-input" type="text" name="q" aria-label="Search species" defaultValue={query} placeholder="Search species by name..." />
          {Object.entries(params).filter(([k, v]) => !['q', 'page'].includes(k) && v).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={String(v)} />
          ))}
          <button className="search-button" type="submit">Search</button>
        </form>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <Link prefetch={false} href={buildUrl({ kingdom: undefined, page: '1' })} style={chipStyle(!kingdomFilter)}>All ({total.toLocaleString()})</Link>
          {kingdomCounts.filter((k: any) => k.cnt >= 10).map((k: any) => (
            <Link prefetch={false} key={k.kingdom} href={buildUrl({ kingdom: k.kingdom, page: '1' })} style={chipStyle(kingdomFilter === k.kingdom)}>{k.kingdom} ({k.cnt})</Link>
          ))}
          <Link prefetch={false} href={buildUrl({ checklist: checklistFilter ? undefined : 'yes', page: '1' })} style={chipStyle(checklistFilter)}
                title="Species named on a historical RMBL checklist or identification key (birds, plants, mammals, butterflies, mushrooms, amphibians and reptiles, stoneflies)">
            On RMBL checklists &amp; keys{checklistCount ? ` (${checklistCount.toLocaleString()})` : ''}
          </Link>
          <Link href="/checklists" style={{ fontSize: '12px' }}>About the checklists &amp; keys</Link>
          <Link href="/explore/species" style={{ ...chipStyle(false), marginLeft: 'auto', background: 'var(--color-accent)', color: '#fff' }}>Explore Species Graph</Link>
        </div>

        <p className="results-count">{total.toLocaleString()} species{query ? ` matching "${query}"` : ''}{kingdomFilter ? ` in ${kingdomFilter}` : ''}</p>
      </div>

      <div className="search-layout">
        <aside className="filters">
          <div className="filter-group">
            <h2 className="filter-label">Sort By</h2>
            {SORT_OPTIONS.map((opt) => (
              <label key={opt.value}>
                <Link prefetch={false} href={buildUrl({ sort: opt.value, page: '1' })}
                  style={sortParam === opt.value ? activeStyle : inactiveStyle}>
                  {opt.label}
                </Link>
              </label>
            ))}
          </div>

          <div className="filter-group">
            <h2 className="filter-label">Kingdom</h2>
            <label><Link prefetch={false} href={buildUrl({ kingdom: undefined, page: '1' })} style={!kingdomFilter ? activeStyle : inactiveStyle}>All</Link></label>
            {KINGDOM_OPTIONS.map((k) => (
              <label key={k}><Link prefetch={false} href={buildUrl({ kingdom: k, page: '1' })} style={kingdomFilter === k ? activeStyle : inactiveStyle}>{k}</Link></label>
            ))}
          </div>

          <div className="filter-group">
            <h2 className="filter-label">Family</h2>
            <label><Link prefetch={false} href={buildUrl({ family: undefined, page: '1' })} style={!familyFilter ? activeStyle : inactiveStyle}>All</Link></label>
            {families.map((f: any) => (
              <label key={f.family}><Link prefetch={false} href={buildUrl({ family: f.family, page: '1' })} style={familyFilter === f.family ? activeStyle : inactiveStyle}>{f.family} ({f.cnt})</Link></label>
            ))}
          </div>
        </aside>

        <div className="result-cards">
          {rows.map((sp: any) => (
            <Link key={sp.id} href={`/species/${sp.id}`} className="result-card">
              <div className="result-card-header">
                <span className="badge badge-species">
                  {sp.rank === 'genus' ? 'Genus' : 'Species'}
                </span>
                <h3 className="result-card-title" style={{ fontStyle: 'italic' }}>
                  {sp.canonical_name}
                </h3>
              </div>
              <p className="result-card-snippet">
                {sp.common_names?.[0] && <strong>{sp.common_names[0]}</strong>}
                {sp.common_names?.[0] && ' — '}
                {[sp.family, sp.order_name, sp.class_name].filter(Boolean).join(' > ')}
              </p>
              <div className="result-card-meta">
                {sp.kingdom && <span>{sp.kingdom}</span>}
                {sp.conservation_status && <span>IUCN: {sp.conservation_status}</span>}
                {sp.native_to_rmbl && <span>{sp.native_to_rmbl}</span>}
                <span>{sp.mention_count} mention{sp.mention_count !== 1 ? 's' : ''}</span>
                {sp.ecological_roles?.length > 0 && (
                  <span>{sp.ecological_roles.slice(0, 2).join(', ')}</span>
                )}
              </div>
            </Link>
          ))}
        </div>

        {totalPages > 1 && (
          <div className="pagination">
            {page > 1 && <Link prefetch={false} href={buildUrl({ page: String(page - 1) })}>Previous</Link>}
            <span>Page {page} of {totalPages}</span>
            {page < totalPages && <Link prefetch={false} href={buildUrl({ page: String(page + 1) })}>Next</Link>}
          </div>
        )}
      </div>
    </>
  )
}
