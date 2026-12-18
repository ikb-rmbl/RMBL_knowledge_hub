import Link from 'next/link'
import type { Metadata } from 'next'
import { getPayload } from 'payload'
import { notFound, redirect } from 'next/navigation'
import config from '@/payload.config'
import { getBadgeLabel, getBadgeClass } from '../../lib/badges'
import { isValidOrcid } from '../../lib/url-validation'
import { getDb } from '../../lib/db'
import { fetchAuthorNetwork } from '../../lib/graph-data'
import LazyGraph from '../../components/LazyGraph'
import ViewInGlobalGraphLink from '../../components/ViewInGlobalGraphLink'
import FlagButton from '../../components/FlagButton'
import { richTitle } from '../../lib/rich-title'
import { soleHolder } from '../../../../../scripts/lib/author-identity'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const { rows: [a] } = await getDb().query('SELECT display_name, affiliation, work_count FROM authors WHERE id = $1', [id])
  if (!a) return { title: 'Author — RMBL Knowledge Commons' }
  const desc = [a.affiliation, a.work_count ? `${a.work_count} works` : null].filter(Boolean).join(' · ') || 'Author in the RMBL Knowledge Commons'
  return {
    title: `${a.display_name} — RMBL Knowledge Commons`,
    description: desc,
    openGraph: { title: a.display_name, description: desc, url: `https://rmblknowledgecommons.org/authors/${id}` },
  }
}

interface AuthorParams {
  id: string
}

function buildUrl(id: string, current: Record<string, string>, overrides: Record<string, string | undefined>): string {
  const merged = { ...current, ...overrides }
  const p = new URLSearchParams()
  if (merged.workType) p.set('workType', merged.workType)
  if (merged.sort && merged.sort !== 'newest') p.set('sort', merged.sort)
  const qs = p.toString()
  return `/authors/${id}${qs ? '?' + qs : ''}`
}

export default async function AuthorDetail({ params, searchParams }: { params: Promise<AuthorParams>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params
  const sp = await searchParams
  const workTypeFilter = sp.workType || ''
  const sortParam = sp.sort || 'newest'
  const payload = await getPayload({ config })

  let author: any
  try {
    author = await payload.findByID({ collection: 'authors', id, depth: 2 })
  } catch {
    notFound()
  }

  const publications = Array.isArray(author.publications) ? author.publications : []
  const datasets = Array.isArray(author.datasets) ? author.datasets : []
  const documents = Array.isArray(author.documents) ? author.documents : []
  const totalWorks = publications.length + datasets.length + documents.length

  // Projects this author leads: only explicit links (projects.pi_author_id,
  // set by link-plan-pis.ts with evidence beyond the name, or by an admin).
  // Name matching here linked namesakes' plans to the wrong person.
  const db = getDb()
  const { rows: allProjects } = await db.query(
    `SELECT id, name, project_type, status, pi, field_of_science, description, parent_project_id
     FROM projects
     WHERE pi_author_id = $1
     ORDER BY start_year DESC NULLS LAST, name`,
    [parseInt(id)],
  )
  // An author row with nothing attached is usually an emptied duplicate ("J. D. Thomson"
  // beside "James D. Thomson"). When exactly one other author could be the same person and
  // holds works, send the visitor there; with several namesakes, stay put rather than guess.
  if (totalWorks === 0 && allProjects.length === 0 && author.familyName) {
    const { rows: namesakes } = await db.query(
      `SELECT id, family_name, given_name FROM authors
        WHERE lower(family_name) = lower($1) AND id <> $2 AND coalesce(work_count, 0) > 0`,
      [author.familyName, parseInt(id)],
    )
    const holder = soleHolder({ family_name: author.familyName, given_name: author.givenName ?? null }, namesakes)
    if (holder) redirect(`/authors/${holder.id}`)
  }

  // Hide child projects when their parent is already in the list
  const projectIds = new Set(allProjects.map((p: any) => p.id))
  const projects = allProjects.filter((p: any) => !p.parent_project_id || !projectIds.has(p.parent_project_id))

  return (
    <div className="detail">
      <Link href="/authors" className="detail-back">
        &larr; Back to Authors
      </Link>

      <h1>{author.displayName}</h1>
      <FlagButton collection="authors" itemId={parseInt(id)} />

      <div className="detail-meta">
        {author.affiliation && (
          <div>
            <strong>Affiliation:</strong> {author.affiliation}
          </div>
        )}
        {isValidOrcid(author.orcid as string) && (
          <div>
            <strong>ORCID:</strong>{' '}
            <a href={`https://orcid.org/${author.orcid}`} target="_blank" rel="noopener noreferrer">
              {author.orcid}
            </a>
          </div>
        )}
        <div>
          <strong>Works:</strong> {totalWorks} total
          ({publications.length} publication{publications.length !== 1 ? 's' : ''},
          {' '}{datasets.length} dataset{datasets.length !== 1 ? 's' : ''},
          {' '}{documents.length} document{documents.length !== 1 ? 's' : ''})
        </div>
      </div>

      {projects.length > 0 && (() => {
        const INITIAL_SHOW = 3
        const hasMore = projects.length > INITIAL_SHOW
        const TYPE_LABELS: Record<string, string> = {
          research_plan: 'Research Plan', program: 'Program', campaign: 'Campaign', initiative: 'Initiative',
        }

        function renderProjectCard(proj: any) {
          return (
            <Link key={proj.id} className="result-card" href={`/projects/${proj.id}`}
              style={{ borderLeft: '3px solid var(--color-accent)', flex: '1 1 0', minWidth: '220px' }}>
              <div className="result-card-header">
                <span className="badge" style={{ background: 'var(--color-accent)', color: '#fff' }}>
                  {TYPE_LABELS[proj.project_type] || 'Project'}
                </span>
                <h3 className="result-card-title">{proj.name}</h3>
              </div>
              {proj.description && (
                <p className="result-card-snippet" style={{ fontSize: '13px' }}>
                  {proj.description.slice(0, 120)}{proj.description.length > 120 ? '...' : ''}
                </p>
              )}
              <div className="result-card-meta">
                {proj.status && <span>{proj.status}</span>}
                {proj.field_of_science && <span>{proj.field_of_science}</span>}
              </div>
            </Link>
          )
        }

        return (
          <div className="detail-section">
            <h2>Projects ({projects.length})</h2>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {projects.slice(0, INITIAL_SHOW).map(renderProjectCard)}
            </div>
            {hasMore && (
              <details style={{ marginTop: '8px' }}>
                <summary style={{ cursor: 'pointer', fontSize: '13px', color: 'var(--color-accent)', fontWeight: 500 }}>
                  Show {projects.length - INITIAL_SHOW} more project{projects.length - INITIAL_SHOW !== 1 ? 's' : ''}
                </summary>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' }}>
                  {projects.slice(INITIAL_SHOW).map(renderProjectCard)}
                </div>
              </details>
            )}
          </div>
        )
      })()}

      {await (async () => {
        const network = await fetchAuthorNetwork(parseInt(id), author.displayName as string, 60)
        if (network.nodes.length <= 1) return null
        return (
          <div className="detail-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Local Knowledge Graph (Top {network.nodes.length} entities)</h2>
              <ViewInGlobalGraphLink globalNodeId={`author-${id}`} />
            </div>
            <LazyGraph nodes={network.nodes} edges={network.edges} focalId={network.focalId} />
          </div>
        )
      })()}

      {totalWorks > 0 && await (async () => {
        // Fetch citation counts from SQL for publications and datasets
        const pubIds = publications.filter((p: any) => typeof p === 'object').map((p: any) => p.id)
        const dsIds = datasets.filter((d: any) => typeof d === 'object').map((d: any) => d.id)
        const citationMap = new Map<string, number>()
        if (pubIds.length > 0) {
          const { rows } = await db.query('SELECT id, coalesce(external_citation_count, 0)::int as cnt FROM publications WHERE id = ANY($1::int[])', [pubIds])
          for (const r of rows) citationMap.set(String(r.id), parseInt(r.cnt) || 0)
        }
        if (dsIds.length > 0) {
          const { rows } = await db.query('SELECT id, coalesce(external_citation_count, 0)::int as cnt FROM datasets WHERE id = ANY($1::int[])', [dsIds])
          for (const r of rows) citationMap.set(String(r.id), parseInt(r.cnt) || 0)
        }

        // Build unified work items
        type WorkItem = {
          type: 'publication' | 'dataset' | 'document'
          subtype: string | null
          id: number
          title: string
          year: number | null
          meta: string[]
          citations: number
        }
        const allWorks: WorkItem[] = []

        for (const pub of publications) {
          if (typeof pub !== 'object') continue
          allWorks.push({
            type: 'publication', subtype: pub.publicationType || null,
            id: pub.id, title: pub.title, year: pub.year || null,
            meta: [pub.year ? String(pub.year) : '', pub.journal || '', pub.doi ? `DOI: ${pub.doi}` : ''].filter(Boolean),
            citations: citationMap.get(String(pub.id)) || 0,
          })
        }
        for (const ds of datasets) {
          if (typeof ds !== 'object') continue
          allWorks.push({
            type: 'dataset', subtype: ds.resourceType || null,
            id: ds.id, title: ds.title, year: ds.publicationYear || null,
            meta: [ds.publicationYear ? String(ds.publicationYear) : '', ds.doi ? `DOI: ${ds.doi}` : ''].filter(Boolean),
            citations: citationMap.get(String(ds.id)) || 0,
          })
        }
        for (const doc of documents) {
          if (typeof doc !== 'object') continue
          const yearStr = (doc.dateOriginal as string)?.slice(0, 4)
          allWorks.push({
            type: 'document', subtype: null,
            id: doc.id, title: doc.title, year: yearStr ? parseInt(yearStr) : null,
            meta: [yearStr].filter(Boolean) as string[],
            citations: 0,
          })
        }

        // Filter
        const filtered = workTypeFilter
          ? allWorks.filter((w) => w.type === workTypeFilter)
          : allWorks

        // Sort
        if (sortParam === 'most-cited') {
          filtered.sort((a, b) => {
            // Items with citations come first; zero-citation items sort by year at the end
            if (a.citations > 0 && b.citations === 0) return -1
            if (a.citations === 0 && b.citations > 0) return 1
            if (a.citations > 0 && b.citations > 0) return b.citations - a.citations
            return (b.year || 0) - (a.year || 0)
          })
        } else {
          filtered.sort((a, b) => (b.year || 0) - (a.year || 0))
        }

        const chipStyle = (active: boolean) => ({
          padding: '6px 14px', borderRadius: 'var(--radius-sm)',
          background: active ? 'var(--color-accent)' : 'var(--color-surface)',
          color: active ? '#fff' : 'inherit',
          border: '1px solid var(--color-border)', textDecoration: 'none' as const, fontSize: '13px',
        })

        const sortStyle = (active: boolean) => ({
          fontWeight: active ? 700 as const : 400 as const,
          color: active ? 'var(--color-accent)' : 'inherit',
        })

        return (
          <div className="detail-section">
            <h2>Works ({totalWorks})</h2>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
              <Link prefetch={false} href={buildUrl(id, sp, { workType: undefined })} style={chipStyle(!workTypeFilter)}>All ({totalWorks})</Link>
              {publications.length > 0 && <Link prefetch={false} href={buildUrl(id, sp, { workType: 'publication' })} style={chipStyle(workTypeFilter === 'publication')}>Publications ({publications.length})</Link>}
              {datasets.length > 0 && <Link prefetch={false} href={buildUrl(id, sp, { workType: 'dataset' })} style={chipStyle(workTypeFilter === 'dataset')}>Datasets ({datasets.length})</Link>}
              {documents.length > 0 && <Link prefetch={false} href={buildUrl(id, sp, { workType: 'document' })} style={chipStyle(workTypeFilter === 'document')}>Documents ({documents.length})</Link>}
            </div>

            <div style={{ display: 'flex', gap: '16px', fontSize: '13px', marginBottom: '12px' }}>
              <span style={{ color: 'var(--color-text-muted)' }}>Sort:</span>
              <Link prefetch={false} href={buildUrl(id, sp, { sort: undefined })} style={sortStyle(sortParam === 'newest')}>Date (Newest)</Link>
              <Link prefetch={false} href={buildUrl(id, sp, { sort: 'most-cited' })} style={sortStyle(sortParam === 'most-cited')}>Most Cited</Link>
            </div>

            <div className="result-list">
              {filtered.map((item) => {
                const slug = item.type === 'publication' ? 'publications' : item.type === 'dataset' ? 'datasets' : 'documents'
                return (
                  <Link key={`${item.type}-${item.id}`} className="result-card" href={`/${slug}/${item.id}`}>
                    <div className="result-card-header">
                      <span className={getBadgeClass(item.type)}>
                        {getBadgeLabel(item.type, item.subtype)}
                      </span>
                      <h3 className="result-card-title">{richTitle(item.title)}</h3>
                    </div>
                    <div className="result-card-meta">
                      {item.meta.map((m, i) => <span key={i}>{m}</span>)}
                      {item.citations > 0 && <span>{`Cited ${item.citations} times`}</span>}
                    </div>
                  </Link>
                )
              })}
            </div>
          </div>
        )
      })()}
    </div>
  )
}
