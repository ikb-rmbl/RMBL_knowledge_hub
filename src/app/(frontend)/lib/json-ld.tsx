/**
 * JSON-LD structured data helpers for Schema.org and Bioschemas markup.
 */

export function JsonLd({ data }: { data: Record<string, any> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  )
}

// Only journal articles are ScholarlyArticle; a student paper declared as one
// reads to indexers as part of the peer-reviewed record.
const PUBLICATION_LD_TYPES: Record<string, string> = {
  article: 'ScholarlyArticle',
  thesis: 'Thesis',
  book: 'Book',
  chapter: 'Chapter',
  student_paper: 'Report',
}

export function publicationJsonLd(pub: any, authors?: any[]): Record<string, any> {
  const type = PUBLICATION_LD_TYPES[pub.publicationType] || 'CreativeWork'
  const ld: Record<string, any> = {
    '@context': 'https://schema.org',
    '@type': type,
    name: pub.title,
    url: `https://rmblknowledgecommons.org/publications/${pub.id}`,
  }
  if (pub.year) ld.datePublished = String(pub.year)
  if (pub.abstract) ld.abstract = pub.abstract.slice(0, 500)
  if (pub.publicationType === 'student_paper') {
    ld.genre = 'Student paper (not peer reviewed)'
    ld.publisher = { '@type': 'Organization', name: 'Rocky Mountain Biological Laboratory' }
  } else if (pub.journal && type === 'ScholarlyArticle') {
    ld.isPartOf = { '@type': 'Periodical', name: pub.journal }
  } else if (pub.journal && type === 'Chapter') {
    ld.isPartOf = { '@type': 'Book', name: pub.journal }
  }
  if (pub.doi) ld.identifier = { '@type': 'PropertyValue', propertyID: 'DOI', value: pub.doi }
  if (authors?.length) {
    ld.author = authors.map((a: any) => {
      const person: Record<string, any> = { '@type': 'Person', name: a.display_name || `${a.given_name || ''} ${a.family_name}`.trim() }
      if (a.orcid) person.identifier = `https://orcid.org/${a.orcid}`
      return person
    })
  }
  return ld
}

// The datasets collection also holds DOI'd software releases and a few other
// records (DataCite resourceType); only real datasets are declared as Dataset.
const DATASET_LD_TYPES: Record<string, string> = {
  dataset: 'Dataset',
  collection: 'Dataset',
  software: 'SoftwareSourceCode',
  service: 'WebAPI',
}

/** Takes the Payload dataset document (camelCase fields). */
export function datasetJsonLd(ds: any): Record<string, any> {
  const type = DATASET_LD_TYPES[ds.resourceType] || 'CreativeWork'
  const ld: Record<string, any> = {
    '@context': 'https://schema.org',
    '@type': type,
    name: ds.title,
    url: `https://rmblknowledgecommons.org/datasets/${ds.id}`,
  }
  if (ds.description) ld.description = String(ds.description).slice(0, 500)
  if (ds.doi) {
    ld.identifier = { '@type': 'PropertyValue', propertyID: 'DOI', value: ds.doi }
    ld.sameAs = `https://doi.org/${ds.doi}`
  }
  if (ds.publicationYear) ld.datePublished = String(ds.publicationYear)
  const creators = (Array.isArray(ds.creators) ? ds.creators : [])
    .filter((c: any) => c?.name && c.name !== 'Unknown')
    .map((c: any) => {
      const person: Record<string, any> = { '@type': 'Person', name: c.name }
      if (c.orcid) person.identifier = `https://orcid.org/${c.orcid}`
      return person
    })
  if (creators.length) ld.creator = creators
  if (ds.dataPublisher) ld.publisher = { '@type': 'Organization', name: ds.dataPublisher }
  if (type === 'Dataset') {
    const start = ds.temporalExtent?.start ? new Date(ds.temporalExtent.start).getUTCFullYear() : null
    const end = ds.temporalExtent?.end ? new Date(ds.temporalExtent.end).getUTCFullYear() : null
    if (start && end) ld.temporalCoverage = `${start}/${end}`
    if (ds.spatialDescription) ld.spatialCoverage = { '@type': 'Place', name: ds.spatialDescription }
  }
  return ld
}

export function speciesJsonLd(species: any): Record<string, any> {
  const ld: Record<string, any> = {
    '@context': 'https://schema.org',
    '@type': 'Taxon',
    name: species.canonical_name,
    taxonRank: species.rank || 'species',
    url: `https://rmblknowledgecommons.org/species/${species.id}`,
  }
  if (species.common_names?.length) ld.alternateName = species.common_names
  if (species.family) {
    ld.parentTaxon = { '@type': 'Taxon', name: species.family, taxonRank: 'family' }
  }
  if (species.external_ids?.itis) {
    ld.identifier = { '@type': 'PropertyValue', propertyID: 'ITIS TSN', value: String(species.external_ids.itis) }
  }
  return ld
}

export function neighborhoodJsonLd(nbr: any): Record<string, any> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Collection',
    name: nbr.title,
    description: nbr.summary || undefined,
    url: `https://rmblknowledgecommons.org/neighborhoods/${nbr.id}`,
    numberOfItems: nbr.size,
    provider: { '@type': 'Organization', name: 'Rocky Mountain Biological Laboratory' },
  }
}
