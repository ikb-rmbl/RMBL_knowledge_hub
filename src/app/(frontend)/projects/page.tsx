import Link from 'next/link'
import { getPayload } from 'payload'
import config from '@/payload.config'

export const dynamic = 'force-dynamic'

const TYPE_LABELS: Record<string, string> = {
  research_plan: 'Research Plan',
  program: 'Program',
  campaign: 'Campaign',
  initiative: 'Initiative',
}

// "Ongoing" removed 2026-11-12: no research plan carries it, so with the
// research-plan view it always returned nothing.
const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
]

const DEFAULT_SORT = 'year'
const SORT_OPTIONS = [
  { value: 'year', label: 'Year (newest), then PI' },
  { value: 'name', label: 'Name (A-Z)' },
  { value: '-name', label: 'Name (Z-A)' },
  { value: 'pi', label: 'PI (A-Z)' },
]

/** Research plans per page: ~1,150 studies once renewals are grouped. */
const PAGE_SIZE = 50

/** First PI's last name, for sorting ("Mary (Cassie) Stoddard, Rick Prum" → "stoddard"). */
function piLastName(pi: unknown): string {
  const first = String(pi ?? '').split(/[,;&]| and /)[0]
  const tokens = first.replace(/\([^)]*\)|"[^"]*"/g, ' ').trim().split(/\s+/).filter((t) => !/^(jr|sr|ii|iii|iv|phd)\.?$/i.test(t))
  return (tokens[tokens.length - 1] ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

interface ProjectsParams {
  type?: string
  status?: string
  field?: string
  sort?: string
  q?: string
  page?: string
}

function buildUrl(current: ProjectsParams, overrides: Record<string, string | undefined>): string {
  const merged = { ...current, ...overrides }
  const p = new URLSearchParams()
  if (merged.type) p.set('type', merged.type)
  if (merged.status) p.set('status', merged.status)
  if (merged.field) p.set('field', merged.field)
  if (merged.sort) p.set('sort', merged.sort)
  if (merged.q) p.set('q', merged.q)
  // Only an explicit page survives: any filter or sort change starts at page 1.
  if (overrides.page) p.set('page', overrides.page)
  const qs = p.toString()
  return `/projects${qs ? '?' + qs : ''}`
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<ProjectsParams> }) {
  const params = await searchParams
  const typeFilter = params.type || ''
  const statusFilter = params.status || ''
  const fieldFilter = params.field || ''
  const sortParam = SORT_OPTIONS.some((o) => o.value === params.sort) ? params.sort! : DEFAULT_SORT
  const query = params.q || ''

  const payload = await getPayload({ config })

  const where: any = {}
  if (typeFilter) where.projectType = { equals: typeFilter }
  if (statusFilter) where.status = { equals: statusFilter }
  if (fieldFilter) where.fieldOfScience = { contains: fieldFilter }
  if (query) where.or = [
    { name: { contains: query } },
    { pi: { contains: query } },
    { description: { contains: query } },
  ]

  // Every matching project — 1,360 once the legacy plans arrived (2026-11-12);
  // a 500 cap silently dropped most of the alphabet. Sorted in code below.
  const projects = await payload.find({
    collection: 'projects',
    where,
    pagination: false,
    sort: 'name',
    depth: 0,
  })

  // Group by type for display — exclude child plans from top-level list
  const programs = projects.docs.filter((p) => p.projectType === 'program' || p.projectType === 'campaign')
  const allPlans = projects.docs.filter((p) => p.projectType === 'research_plan' && !p.parentProject)

  // A continuing study re-filed under new plan IDs has one row per filing,
  // chained by renewsProject to the earliest. Show the current filing once and
  // count the rest, so a long-running project is one entry rather than four.
  const chainRoot = (p: (typeof allPlans)[number]) =>
    (typeof p.renewsProject === 'object' ? p.renewsProject?.id : p.renewsProject) ?? p.id
  const chains = new Map<number, typeof allPlans>()
  for (const p of allPlans) {
    const root = chainRoot(p) as number
    if (!chains.has(root)) chains.set(root, [])
    chains.get(root)!.push(p)
  }
  const earlierFilings = new Map<number, number>()
  const byName = (a: (typeof allPlans)[number], b: (typeof allPlans)[number]) =>
    String(a.name ?? '').localeCompare(String(b.name ?? ''))
  const byPi = (a: (typeof allPlans)[number], b: (typeof allPlans)[number]) =>
    piLastName(a.pi).localeCompare(piLastName(b.pi))
  const byYearDesc = (a: (typeof allPlans)[number], b: (typeof allPlans)[number]) =>
    ((b.startYear as number) ?? 0) - ((a.startYear as number) ?? 0)
  const COMPARE: Record<string, (a: (typeof allPlans)[number], b: (typeof allPlans)[number]) => number> = {
    // A study sorts by its current filing: newest first, then PI last name.
    year: (a, b) => byYearDesc(a, b) || byPi(a, b) || byName(a, b),
    name: byName,
    '-name': (a, b) => byName(b, a),
    pi: (a, b) => byPi(a, b) || byYearDesc(a, b) || byName(a, b),
  }
  const plans = [...chains.values()]
    .map((chain) => {
      const current = chain.reduce((a, b) => ((b.endYear ?? 0) > (a.endYear ?? 0) ? b : a))
      earlierFilings.set(current.id as number, chain.length - 1)
      return current
    })
    .sort(COMPARE[sortParam])
  const pageCount = Math.max(1, Math.ceil(plans.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, parseInt(params.page || '1') || 1))
  const pagePlans = plans.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  // Collect unique fields of science for sidebar
  const allProjects = await payload.find({ collection: 'projects', pagination: false, depth: 0 })
  const fieldCounts = new Map<string, number>()
  for (const p of allProjects.docs) {
    const field = p.fieldOfScience as string
    if (field) fieldCounts.set(field, (fieldCounts.get(field) || 0) + 1)
  }
  const fieldOptions = [...fieldCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)

  // Active filters
  const activeFilters: string[] = []
  if (query) activeFilters.push(`"${query}"`)
  if (typeFilter) activeFilters.push(TYPE_LABELS[typeFilter] || typeFilter)
  if (statusFilter) activeFilters.push(statusFilter)
  if (fieldFilter) activeFilters.push(fieldFilter)

  return (
    <>
      <div className="search-results-header">
        <form className="search-form" action="/projects" method="GET">
          <input className="search-input" type="text" name="q" aria-label="Search projects" defaultValue={query} placeholder="Search projects..." />
          {Object.entries(params).filter(([k, v]) => !['q', 'page'].includes(k) && v).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={String(v)} />
          ))}
          <button className="search-button" type="submit">Search</button>
        </form>

        {/* Type chips */}
        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          <Link prefetch={false} href={buildUrl(params, { type: undefined })} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', background: !typeFilter ? 'var(--color-accent)' : 'var(--color-surface)', color: !typeFilter ? '#fff' : 'inherit', border: '1px solid var(--color-border)', textDecoration: 'none', fontSize: '13px' }}>All ({projects.docs.length})</Link>
          <Link prefetch={false} href={buildUrl(params, { type: typeFilter === 'program' ? undefined : 'program' })} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', background: typeFilter === 'program' ? 'var(--color-accent)' : 'var(--color-surface)', color: typeFilter === 'program' ? '#fff' : 'inherit', border: '1px solid var(--color-border)', textDecoration: 'none', fontSize: '13px' }}>Programs</Link>
          <Link prefetch={false} href={buildUrl(params, { type: typeFilter === 'campaign' ? undefined : 'campaign' })} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', background: typeFilter === 'campaign' ? 'var(--color-accent)' : 'var(--color-surface)', color: typeFilter === 'campaign' ? '#fff' : 'inherit', border: '1px solid var(--color-border)', textDecoration: 'none', fontSize: '13px' }}>Campaigns</Link>
          <Link prefetch={false} href={buildUrl(params, { type: typeFilter === 'research_plan' ? undefined : 'research_plan' })} style={{ padding: '6px 14px', borderRadius: 'var(--radius-sm)', background: typeFilter === 'research_plan' ? 'var(--color-accent)' : 'var(--color-surface)', color: typeFilter === 'research_plan' ? '#fff' : 'inherit', border: '1px solid var(--color-border)', textDecoration: 'none', fontSize: '13px' }}>Research Plans</Link>
        </div>
      </div>

      <div className="search-layout">
        <aside className="filters">
          {/* Sort */}
          <div className="filter-group">
            <h2 className="filter-label">Sort By</h2>
            {SORT_OPTIONS.map((opt) => (
              <label key={opt.value}>
                <Link
                  prefetch={false}
                  href={buildUrl(params, { sort: opt.value === DEFAULT_SORT ? undefined : opt.value })}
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

          {/* Status */}
          <div className="filter-group">
            <h2 className="filter-label">Status</h2>
            {STATUS_OPTIONS.map((opt) => (
              <label key={opt.value}>
                <Link
                  prefetch={false}
                  href={buildUrl(params, { status: statusFilter === opt.value ? undefined : opt.value })}
                  style={{
                    fontWeight: statusFilter === opt.value ? 700 : 400,
                    color: statusFilter === opt.value ? 'var(--color-accent)' : 'inherit',
                  }}
                >
                  {opt.label}
                </Link>
              </label>
            ))}
          </div>

          {/* Field of Science */}
          {fieldOptions.length > 0 && (
            <div className="filter-group">
              <h2 className="filter-label">Field of Science</h2>
              {fieldOptions.map(([field, count]) => (
                <label key={field}>
                  <Link
                    prefetch={false}
                    href={buildUrl(params, { field: fieldFilter === field ? undefined : field })}
                    style={{
                      fontWeight: fieldFilter === field ? 700 : 400,
                      color: fieldFilter === field ? 'var(--color-accent)' : 'inherit',
                    }}
                  >
                    {field} ({count})
                  </Link>
                </label>
              ))}
            </div>
          )}

          {/* Clear filters */}
          {activeFilters.length > 0 && (
            <div className="filter-group">
              <Link href="/projects" style={{ fontSize: '13px' }}>
                Clear all filters
              </Link>
            </div>
          )}
        </aside>

        <div>
          {/* Programs & Campaigns section at the top */}
          {(!typeFilter || typeFilter === 'program' || typeFilter === 'campaign') && programs.length > 0 && (
            <section style={{ marginBottom: '32px' }}>
              <h2 style={{ fontSize: '18px', marginBottom: '12px' }}>Programs & Campaigns</h2>
              <div className="result-list">
                {programs.map((project) => (
                  <Link key={project.id} className="result-card" href={`/projects/${project.id}`}>
                    <div className="result-card-header">
                      <span className="badge" style={{ background: 'var(--color-accent)', color: '#fff' }}>
                        {TYPE_LABELS[project.projectType] || 'Project'}
                      </span>
                      <h3 className="result-card-title">{project.name}</h3>
                    </div>
                    <div className="result-card-meta">
                      {project.pi && <span>PI: {project.pi as string}</span>}
                      {project.status && <span>{project.status as string}</span>}
                      {project.fieldOfScience && <span>{project.fieldOfScience as string}</span>}
                    </div>
                    {project.description && (
                      <p className="result-card-snippet">
                        {(project.description as string).slice(0, 200)}{(project.description as string).length > 200 ? '...' : ''}
                      </p>
                    )}
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Research Plans section */}
          {(!typeFilter || typeFilter === 'research_plan') && plans.length > 0 && (
            <section>
              <h2 style={{ fontSize: '18px', marginBottom: '4px' }}>Research Plans ({plans.length})</h2>
              {pageCount > 1 && (
                <p style={{ color: 'var(--color-text-muted)', fontSize: '13px', margin: '0 0 12px' }}>
                  Showing {(page - 1) * PAGE_SIZE + 1}&ndash;{Math.min(page * PAGE_SIZE, plans.length)} of {plans.length}
                </p>
              )}
              <div className="result-list">
                {pagePlans.map((project) => (
                  <Link key={project.id} className="result-card" href={`/projects/${project.id}`}>
                    <div className="result-card-header">
                      <span className="badge badge-publication">Research Plan</span>
                      <h3 className="result-card-title">{project.name}</h3>
                    </div>
                    <div className="result-card-meta">
                      {project.pi && <span>PI: {project.pi as string}</span>}
                      {(project.startYear || project.endYear) && (
                        <span>{project.startYear || '?'}&ndash;{project.endYear || 'present'}</span>
                      )}
                      {project.status && <span>{project.status as string}</span>}
                      {project.fieldOfScience && <span>{project.fieldOfScience as string}</span>}
                      {(earlierFilings.get(project.id as number) ?? 0) > 0 && (
                        <span>
                          +{earlierFilings.get(project.id as number)} earlier filing
                          {earlierFilings.get(project.id as number) === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
              {pageCount > 1 && (
                <nav aria-label="Research plan pages" style={{ display: 'flex', gap: '16px', alignItems: 'center', margin: '20px 0', fontSize: '14px' }}>
                  {page > 1
                    ? <Link prefetch={false} href={buildUrl(params, { page: String(page - 1) })}>&larr; Previous</Link>
                    : <span style={{ color: 'var(--color-text-muted)' }}>&larr; Previous</span>}
                  <span>Page {page} of {pageCount}</span>
                  {page < pageCount
                    ? <Link prefetch={false} href={buildUrl(params, { page: String(page + 1) })}>Next &rarr;</Link>
                    : <span style={{ color: 'var(--color-text-muted)' }}>Next &rarr;</span>}
                </nav>
              )}
            </section>
          )}

          {projects.docs.length === 0 && (
            <p style={{ color: 'var(--color-text-muted)', padding: '20px 0' }}>
              No projects found. Try broadening your filters.
            </p>
          )}
        </div>
      </div>
    </>
  )
}
