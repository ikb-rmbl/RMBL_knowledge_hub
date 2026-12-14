/**
 * Google Scholar (Highwire Press) `citation_*` meta tags for a publication.
 *
 * Scholar builds its record from these tags, so the venue tags are chosen per
 * publication type: only journal articles get `citation_journal_title`.
 * Student papers are declared as RMBL technical reports so they are not
 * filed alongside the peer-reviewed record.
 */

const RMBL = 'Rocky Mountain Biological Laboratory'

/** Legacy rows carry placeholders like "UNKNOWN" and "???"; never emit them. */
export function cleanValue(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  if (!s || /^unknown$/i.test(s) || /^\?+$/.test(s)) return null
  return s
}

export function scholarMetaTags(pub: any): Record<string, string | string[]> {
  const tags: Record<string, string | string[]> = {}
  const title = cleanValue(pub?.title)
  if (!title) return tags
  tags.citation_title = title

  const authors = (Array.isArray(pub.authors) ? pub.authors : [])
    .map((a: any) => {
      const family = cleanValue(a?.family)
      const given = cleanValue(a?.given)
      return family ? (given ? `${family}, ${given}` : family) : null
    })
    .filter((a: string | null): a is string => a !== null)
  if (authors.length) tags.citation_author = authors

  if (pub.year) tags.citation_publication_date = String(pub.year)

  const venue = cleanValue(pub.journal)
  const publisher = cleanValue(pub.publisher)
  switch (pub.publicationType) {
    case 'article':
      if (venue) tags.citation_journal_title = venue
      break
    case 'student_paper':
      tags.citation_technical_report_institution = RMBL
      break
    case 'thesis':
      if (publisher) tags.citation_dissertation_institution = publisher
      break
    case 'chapter':
      if (venue) tags.citation_inbook_title = venue
      if (publisher) tags.citation_publisher = publisher
      break
    case 'book':
      if (publisher) tags.citation_publisher = publisher
      break
  }

  if (pub.publicationType === 'article' || pub.publicationType === 'chapter') {
    const volume = cleanValue(pub.volume)
    const issue = cleanValue(pub.issue)
    if (pub.publicationType === 'article' && volume) tags.citation_volume = volume
    if (pub.publicationType === 'article' && issue) tags.citation_issue = issue
    const pages = cleanValue(pub.pages)
    const m = pages?.match(/^([A-Za-z]?\d+)\s*[-–—]+\s*([A-Za-z]?\d+)$/)
    if (m) {
      tags.citation_firstpage = m[1]
      if (m[2] !== m[1]) tags.citation_lastpage = m[2]
    } else if (pages && /^[A-Za-z]?\d+$/.test(pages)) {
      tags.citation_firstpage = pages
    }
  }

  const doi = cleanValue(pub.doi)
  if (doi && /^10\.\d{4,9}\/\S+$/.test(doi)) tags.citation_doi = doi

  const pdf = cleanValue(pub.pdfLink)
  if (pdf && !pub.pdfRestricted && /^https?:\/\//i.test(pdf)) tags.citation_pdf_url = pdf

  return tags
}
