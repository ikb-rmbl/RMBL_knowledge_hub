import Link from 'next/link'
import type { Metadata } from 'next'
import { getPayload } from 'payload'
import { notFound } from 'next/navigation'
import config from '@/payload.config'
import { renderRelatedWorks } from '../../lib/related-works'
import { getDb } from '../../lib/db'
import { isHttpUrl, isValidOrcid, isValidDoi } from '../../lib/url-validation'
import { fetchItemNetwork } from '../../lib/graph-data'
import ViewInGlobalGraphLink from '../../components/ViewInGlobalGraphLink'
import { JsonLd, datasetJsonLd } from '../../lib/json-ld'
import LazyGraph from '../../components/LazyGraph'
import FlagButton from '../../components/FlagButton'
import CitationActions from '../../components/CitationActions'
import { datasetToAPA } from '../../api/v1/lib/citation-format'
import { richTitle } from '../../lib/rich-title'
import { displayTags } from '../../lib/tag-label'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const payload = await getPayload({ config })
  try {
    const ds = await payload.findByID({ collection: 'datasets', id, depth: 0 })
    const desc = ds.description ? String(ds.description).slice(0, 200) : 'Research dataset from the RMBL Knowledge Commons'
    return {
      title: `${ds.title} — RMBL Knowledge Commons`,
      description: desc,
      openGraph: { title: String(ds.title), description: desc, url: `https://rmblknowledgecommons.org/datasets/${id}` },
    }
  } catch {
    return { title: 'Dataset — RMBL Knowledge Commons' }
  }
}

export default async function DatasetDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const payload = await getPayload({ config })

  let dataset
  try {
    dataset = await payload.findByID({ collection: 'datasets', id })
  } catch {
    notFound()
  }

  const creatorList = Array.isArray(dataset.creators) ? dataset.creators : []

  // Look up linked author records for each creator
  const creatorLinks: { name: string; id: string | null; orcid?: string }[] = []
  for (const c of creatorList as any[]) {
    if (!c.name || c.name === 'Unknown' || c.name === 'RMBL' || c.name === 'NOAA') {
      creatorLinks.push({ name: c.name, id: null })
      continue
    }
    // Parse name to get family name for lookup
    const parts = c.name.includes(',') ? c.name.split(',') : c.name.trim().split(/\s+/)
    const familyName = c.name.includes(',') ? parts[0].trim() : parts[parts.length - 1]
    if (familyName.length < 2) { creatorLinks.push({ name: c.name, id: null }); continue }

    const match = await payload.find({
      collection: 'authors',
      where: { familyName: { equals: familyName } },
      limit: 3,
      depth: 0,
    })
    const linked = match.docs.length === 1 ? match.docs[0] : null
    creatorLinks.push({
      name: c.name,
      id: linked ? String(linked.id) : null,
      orcid: c.orcid || (linked as any)?.orcid,
    })
  }

  const tags = displayTags(Array.isArray(dataset.tags)
    ? dataset.tags.map((t: any) => (typeof t === 'object' ? t.name : t)).filter(Boolean)
    : [])

  const dataFormats = Array.isArray(dataset.dataFormat) ? dataset.dataFormat : []

  const licenseLabels: Record<string, string> = {
    cc_by_4: 'CC-BY 4.0',
    cc_by_sa_4: 'CC-BY-SA 4.0',
    cc_by_nc_4: 'CC-BY-NC 4.0',
    cc0: 'CC0 (Public Domain)',
    mit: 'MIT License',
    other: 'See source for details',
  }

  const temporalExtent = dataset.temporalExtent as { start?: string; end?: string } | undefined
  const spatialExtent = dataset.spatialExtent as {
    southBoundLatitude?: number
    northBoundLatitude?: number
    westBoundLongitude?: number
    eastBoundLongitude?: number
  } | null

  return (
    <div className="detail">
      <Link href="/search?type=datasets" className="detail-back">
        &larr; Back to Datasets
      </Link>

      <JsonLd data={datasetJsonLd(dataset)} />
      <span className="badge badge-dataset">
        {({ software: 'Software', collection: 'Data Collection', service: 'Data Service', other: 'Research Output' } as Record<string, string>)[dataset.resourceType] || 'Dataset'}
      </span>
      <h1>{richTitle(dataset.title)}</h1>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', margin: '4px 0 14px' }}>
        <FlagButton collection="datasets" itemId={parseInt(id)} />
        <CitationActions
          source="dataset"
          itemId={parseInt(id)}
          citationText={datasetToAPA({
            id: dataset.id,
            title: dataset.title,
            // DataCite creators arrive as a single `name` field; pass through
            // as display_name so the APA formatter doesn't try to split.
            creators: (Array.isArray(dataset.creators) ? dataset.creators : []).map((c: any) => ({
              display_name: c?.name || c?.display_name,
            })),
            publication_year: dataset.publicationYear,
            repository: dataset.repository,
            doi: dataset.doi,
          })}
        />
      </div>

      <div className="detail-meta">
        {creatorLinks.length > 0 && (
          <div>
            <strong>Creators:</strong>{' '}
            {creatorLinks.map((c, i) => (
              <span key={i}>
                {i > 0 && ', '}
                {c.id ? <Link href={`/authors/${c.id}`}>{c.name}</Link> : c.name}
                {isValidOrcid(c.orcid) && (
                  <a href={`https://orcid.org/${c.orcid}`} target="_blank" rel="noopener noreferrer"
                     style={{ fontSize: '11px', marginLeft: '3px', color: 'var(--color-text-muted)' }}>
                    ORCID
                  </a>
                )}
              </span>
            ))}
          </div>
        )}
        <div>
          <strong>Year:</strong> {dataset.publicationYear}
        </div>
        {isValidDoi(dataset.doi) && (
          <div>
            <strong>DOI:</strong>{' '}
            <a href={`https://doi.org/${dataset.doi}`} target="_blank" rel="noopener noreferrer">
              {dataset.doi}
            </a>
          </div>
        )}
        {dataset.license && (
          <div>
            <strong>License:</strong> {licenseLabels[dataset.license] || dataset.license}
          </div>
        )}
        {dataFormats.length > 0 && (
          <div>
            <strong>Format:</strong> {dataFormats.join(', ').toUpperCase()}
          </div>
        )}
        {dataset.fileSize && (
          <div>
            <strong>Size:</strong> {dataset.fileSize}
          </div>
        )}
        {dataset.spatialDescription && (
          <div>
            <strong>Location:</strong> {dataset.spatialDescription}
          </div>
        )}
        {temporalExtent?.start && (
          <div>
            <strong>Temporal extent:</strong> {temporalExtent.start.slice(0, 10)}
            {temporalExtent.end ? ` to ${temporalExtent.end.slice(0, 10)}` : ''}
          </div>
        )}
        {spatialExtent && (
          <div>
            <strong>Bounding box:</strong>{' '}
            {spatialExtent.southBoundLatitude?.toFixed(3)}&deg;N to{' '}
            {spatialExtent.northBoundLatitude?.toFixed(3)}&deg;N,{' '}
            {spatialExtent.westBoundLongitude?.toFixed(3)}&deg;W to{' '}
            {spatialExtent.eastBoundLongitude?.toFixed(3)}&deg;W
          </div>
        )}
        {dataset.dataPublisher && (
          <div>
            <strong>Publisher:</strong> {dataset.dataPublisher}
          </div>
        )}
        {tags.length > 0 && (
          <div>
            <strong>Tags:</strong>{' '}
            {tags.map((tag, i) => (
              <span key={tag.name}>
                {i > 0 && ', '}
                <Link prefetch={false} href={`/search?topic=${encodeURIComponent(tag.name)}`}>{tag.label}</Link>
              </span>
            ))}
          </div>
        )}
      </div>

      {dataset.description && (
        <div className="detail-section">
          <h2>Description</h2>
          <p>
            {typeof dataset.description === 'string'
              ? dataset.description
              : 'See source for full description.'}
          </p>
        </div>
      )}

      <div className="detail-actions">
        {typeof dataset.sdpCatalogId === 'string' && /^[A-Z0-9]{2,10}$/.test(dataset.sdpCatalogId) && (
          <a
            className="detail-action-primary"
            href={`https://sdpbrowser.org/#add=${dataset.sdpCatalogId}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Explore in SDP Browser
          </a>
        )}
        {isHttpUrl(dataset.downloadUrl) && (
          <a
            className="detail-action-primary"
            href={dataset.downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Download Data
          </a>
        )}
        {isHttpUrl(dataset.externalCatalogUrl) && (
          <a
            className="detail-action-secondary"
            href={dataset.externalCatalogUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View in Catalog
          </a>
        )}
        {isValidDoi(dataset.doi) && (
          <a
            className="detail-action-secondary"
            href={`https://doi.org/${dataset.doi}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View DOI Record
          </a>
        )}
      </div>

      {await (async () => {
        const network = await fetchItemNetwork('datasets', parseInt(id), dataset.title, 60)
        if (network.nodes.length <= 1) return null
        return (
          <div className="detail-section">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Local Knowledge Graph (Top {network.nodes.length - 1} entities)</h2>
              <ViewInGlobalGraphLink globalNodeId={`dataset-${id}`} />
            </div>
            <LazyGraph nodes={network.nodes} edges={network.edges} focalId={network.focalId} />
          </div>
        )
      })()}
      {/* Entity cards removed — superseded by Local Knowledge Graph visualization above */}
      {await renderRelatedWorks('datasets', parseInt(id))}
      {await renderDatasetCitations(parseInt(id))}
    </div>
  )
}

async function renderDatasetCitations(datasetId: number) {
  const db = getDb()

  // External citation count
  const { rows: countRows } = await db.query(
    'SELECT external_citation_count FROM datasets WHERE id = $1',
    [datasetId],
  )
  const externalCount = parseInt(countRows[0]?.external_citation_count || '0')

  // Internal: publications that cite this dataset
  const { rows: citedByRows } = await db.query(
    `SELECT DISTINCT r.source_publication_id, p.title, p.year, p.publication_type, p.doi
     FROM references_cited r
     JOIN publications p ON p.id = r.source_publication_id
     WHERE r.target_dataset_id = $1
     ORDER BY p.year DESC
     LIMIT 50`,
    [datasetId],
  )

  if (externalCount === 0 && citedByRows.length === 0) return null

  return (
    <div className="detail-section">
      <h2>
        {externalCount > 0 && citedByRows.length > 0
          ? `Cited By (${externalCount} times, ${citedByRows.length} in Knowledge Commons)`
          : externalCount > 0
            ? `Cited ${externalCount} times`
            : `Cited By (${citedByRows.length})`}
      </h2>
      {citedByRows.length > 0 && (
        <div className="result-list">
          {citedByRows.map((row: any) => (
            <Link
              key={row.source_publication_id}
              className="result-card"
              href={`/publications/${row.source_publication_id}`}
            >
              <div className="result-card-header">
                <span className="badge badge-publication">
                  {row.publication_type === 'article' ? 'Article' :
                   row.publication_type === 'student_paper' ? 'Student Paper' :
                   row.publication_type === 'thesis' ? 'Thesis' : 'Publication'}
                </span>
                <h3 className="result-card-title">{richTitle(row.title)}</h3>
              </div>
              <div className="result-card-meta">
                {row.year && <span>{row.year}</span>}
                {row.doi && <span>DOI: {row.doi}</span>}
              </div>
            </Link>
          ))}
        </div>
      )}


    </div>
  )
}
