/**
 * Hand-collected publication lists for ingest-curated-papers.ts.
 *
 * Two file shapes are read:
 *   - a bare array (the 2026 curated RMBL papers list) — every row is RMBL
 *     research and is already CrossRef-enriched;
 *   - `{ items: [...] }` (an ingest queue) — each item says for itself whether
 *     it is RMBL research, may be on hold, and may carry a PDF. A queue may
 *     also carry `documents` (policy and community documents, not papers).
 */

export type RmblResearch = 'yes' | 'no' | null
export type PublicationType = 'article' | 'thesis' | 'book' | 'chapter' | 'student_paper' | 'other'

const PUBLICATION_TYPES: PublicationType[] = ['article', 'thesis', 'book', 'chapter', 'student_paper', 'other']
/** pdf_rights_basis values that allow public serving (audit-pdf-rights vocabulary). */
const PUBLIC_RIGHTS = /^(rmbl_owned|rmbl_served|oa_published|oa_licensed:[a-z0-9-]+)$/

export interface QueueAuthor {
  family: string
  given: string | null
}

export interface QueueItem {
  doi: string | null
  title: string | null
  year: number | null
  journal: string | null
  abstract: string | null
  authors: QueueAuthor[] | null
  /** null = not stated; the type then comes from CrossRef, else 'article'. */
  publicationType: PublicationType | null
  rmblResearch: RmblResearch
  citation: string | null
  /** false = on hold (status other than 'queued'); never ingested. */
  ready: boolean
  pdfLocal: string | null
  pdfSource: string | null
  pdfRightsBasis: string | null
  pdfKey: string | null
}

export function normalizeDoi(doi: unknown): string | null {
  if (typeof doi !== 'string') return null
  const d = doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '')
  return d || null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** Throws on a malformed file, naming the item — a typo must not become a silent default. */
export function parseQueueFile(json: unknown): QueueItem[] {
  const legacy = Array.isArray(json)
  const raw: any[] | undefined = legacy ? (json as any[]) : (json as any)?.items
  if (!Array.isArray(raw)) throw new Error('Expected an array of papers or an object with an "items" array')
  return raw.map((r, i) => {
    const where = `item ${i + 1} (${String(r?.title ?? r?.citation ?? r?.doi ?? '?').slice(0, 50)})`
    let rmblResearch: RmblResearch
    if (legacy) rmblResearch = 'yes'
    else if (r.rmblResearch === undefined || r.rmblResearch === null) rmblResearch = null
    else if (r.rmblResearch === 'yes' || r.rmblResearch === 'no') rmblResearch = r.rmblResearch
    else throw new Error(`${where}: rmblResearch must be "yes", "no" or null`)

    const type = r.publicationType ?? null
    if (type !== null && !PUBLICATION_TYPES.includes(type)) {
      throw new Error(`${where}: publicationType must be one of ${PUBLICATION_TYPES.join(', ')}`)
    }
    const rights = str(r.pdfRightsBasis)
    if (rights && !PUBLIC_RIGHTS.test(rights)) {
      throw new Error(`${where}: pdfRightsBasis "${rights}" does not allow public serving`)
    }
    const authors = Array.isArray(r.authors)
      ? r.authors
          .filter((a: any) => str(a?.family))
          .map((a: any) => ({ family: a.family.trim(), given: str(a.given) }))
      : null
    const year = Number(r.crossrefYear ?? r.year)
    return {
      doi: normalizeDoi(r.doi),
      title: str(r.title),
      year: Number.isInteger(year) ? year : null,
      journal: str(r.crossrefJournal) ?? str(r.journal),
      abstract: str(r.abstract),
      authors: authors && authors.length ? authors : null,
      publicationType: type,
      rmblResearch,
      citation: str(r.citation),
      ready: r.status === undefined || r.status === 'queued',
      pdfLocal: str(r.pdfLocal),
      pdfSource: str(r.pdfSource),
      pdfRightsBasis: rights,
      pdfKey: str(r.pdfKey),
    }
  })
}

function crossrefType(type: unknown): PublicationType {
  switch (type) {
    case 'journal-article':
      return 'article'
    case 'book-chapter':
    case 'book-section':
    case 'book-part':
      return 'chapter'
    case 'book':
    case 'monograph':
    case 'edited-book':
    case 'reference-book':
      return 'book'
    case 'dissertation':
      return 'thesis'
    default:
      return 'other'
  }
}

/**
 * Fill what the item does not state from a CrossRef work (`message` object).
 * The item's own values win: hand-entered titles are sentence case, where
 * CrossRef often has publisher capitalisation (JSTOR title case, AJB all caps).
 */
export function fillFromCrossref(item: QueueItem, work: any): QueueItem {
  const first = (v: unknown): string | null => str(Array.isArray(v) ? v[0] : v)
  const authors: QueueAuthor[] = (Array.isArray(work?.author) ? work.author : [])
    .filter((a: any) => str(a?.family))
    .map((a: any) => ({ family: a.family.trim(), given: str(a.given) }))
  const year = Number(work?.issued?.['date-parts']?.[0]?.[0])
  const abstract = str(work?.abstract)
  return {
    ...item,
    title: item.title ?? first(work?.title),
    year: item.year ?? (Number.isInteger(year) ? year : null),
    journal: item.journal ?? first(work?.['container-title']),
    abstract: item.abstract ?? (abstract ? abstract.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null),
    authors: item.authors ?? (authors.length ? authors : null),
    publicationType: item.publicationType ?? crossrefType(work?.type),
  }
}

/** What CrossRef could still add; false means a lookup would be wasted. */
export function needsCrossref(item: QueueItem): boolean {
  return !!item.doi && (!item.title || !item.authors || item.year === null)
}

/**
 * Object key in the serving bucket. Named from the work, not the row id:
 * ids differ between local and Neon, and both must point at one object.
 */
export function pdfServingKey(item: QueueItem): string {
  if (item.pdfKey) return item.pdfKey
  const ascii = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')
  const family = ascii(item.authors?.[0]?.family ?? 'Anon').replace(/[^A-Za-z]/g, '') || 'Anon'
  const words = ascii(item.title ?? '')
    .replace(/<[^>]+>/g, ' ')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 6)
    .join('-')
    .toLowerCase()
  return `publications/manual/${family}${item.year ?? ''}_${words || 'untitled'}.pdf`
}

export interface QueueDocument {
  title: string
  /** 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', widened to the first day; null = undated. */
  date: string | null
  documentType: string | null
  /** Identity of the document: the page it was found on. Re-runs match on it. */
  sourceUrl: string
  pdfLink: string | null
  pdfLocal: string | null
  summary: string | null
  /** Where the queue got it from, recorded in documents.provenance. */
  source: string | null
  ready: boolean
}

function httpUrl(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  try {
    return /^https?:$/.test(new URL(s).protocol) ? s : null
  } catch {
    return null
  }
}

/** The queue's `documents` section; empty for the curated list and for queues without one. */
export function parseQueueDocuments(json: unknown): QueueDocument[] {
  const raw = Array.isArray(json) ? undefined : (json as any)?.documents
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('"documents" must be an array')
  return raw.map((r, i) => {
    const where = `document ${i + 1} (${String(r?.title ?? '?').slice(0, 50)})`
    const title = str(r?.title)
    if (!title) throw new Error(`${where}: title is required`)
    const sourceUrl = httpUrl(r.sourceUrl)
    if (!sourceUrl) throw new Error(`${where}: sourceUrl must be an http(s) URL`)
    const pdfLink = r.pdfLink == null ? null : httpUrl(r.pdfLink)
    if (r.pdfLink != null && !pdfLink) throw new Error(`${where}: pdfLink must be an http(s) URL`)
    let date: string | null = null
    if (r.date != null) {
      const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(r.date))
      const iso = m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}` : null
      if (!iso || Number.isNaN(Date.parse(iso))) throw new Error(`${where}: date must be YYYY, YYYY-MM or YYYY-MM-DD`)
      date = iso
    }
    const documentType = str(r.documentType)
    if (documentType && !/^[a-z][a-z_]*$/.test(documentType)) {
      throw new Error(`${where}: documentType must be lower_snake_case`)
    }
    return {
      title,
      date,
      documentType,
      sourceUrl,
      pdfLink,
      pdfLocal: str(r.pdfLocal),
      summary: str(r.summary),
      source: str(r.source),
      ready: r.status === undefined || r.status === 'queued',
    }
  })
}
