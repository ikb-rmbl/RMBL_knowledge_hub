import { describe, it, expect } from 'vitest'
import { scholarMetaTags } from '../scholar-meta'
import { publicationJsonLd, datasetJsonLd } from '../json-ld'

const article = {
  id: 1, title: 'Marmot phenology', publicationType: 'article', year: 2019,
  authors: [{ family: 'Inouye', given: 'David W.' }, { family: 'Blumstein' }],
  journal: 'Ecology', volume: '100', issue: '4', pages: '1124-1129',
  doi: '10.1002/ecy.1234', pdfLink: 'https://example.org/a.pdf', pdfRestricted: false,
}
const studentPaper = {
  id: 2, title: 'Pollinator visits', publicationType: 'student_paper', year: 2024,
  authors: [{ family: 'Doe', given: 'Jane' }], publisher: 'UNKNOWN', journal: null, pages: '???',
}

describe('scholarMetaTags', () => {
  it('describes a journal article', () => {
    const t = scholarMetaTags(article)
    expect(t.citation_journal_title).toBe('Ecology')
    expect(t.citation_author).toEqual(['Inouye, David W.', 'Blumstein'])
    expect(t.citation_firstpage).toBe('1124')
    expect(t.citation_lastpage).toBe('1129')
    expect(t.citation_doi).toBe('10.1002/ecy.1234')
    expect(t.citation_pdf_url).toBe('https://example.org/a.pdf')
  })

  it('files a student paper as an RMBL technical report, never a journal article', () => {
    const t = scholarMetaTags({ ...studentPaper, journal: 'Ecology' })
    expect(t.citation_technical_report_institution).toBe('Rocky Mountain Biological Laboratory')
    expect(t.citation_journal_title).toBeUndefined()
    expect(t.citation_firstpage).toBeUndefined()
  })

  it('drops placeholder values and restricted PDFs', () => {
    const t = scholarMetaTags({ ...article, publicationType: 'thesis', publisher: 'UNKNOWN', pdfRestricted: true })
    expect(t.citation_dissertation_institution).toBeUndefined()
    expect(t.citation_pdf_url).toBeUndefined()
    expect(t.citation_journal_title).toBeUndefined()
  })
})

describe('publicationJsonLd', () => {
  it('types by publication type', () => {
    expect(publicationJsonLd(article)['@type']).toBe('ScholarlyArticle')
    expect(publicationJsonLd({ ...article, publicationType: 'thesis' })['@type']).toBe('Thesis')
    const sp = publicationJsonLd(studentPaper)
    expect(sp['@type']).toBe('Report')
    expect(sp.genre).toBe('Student paper (not peer reviewed)')
    expect(sp.isPartOf).toBeUndefined()
  })
})

describe('datasetJsonLd', () => {
  const ds = {
    id: 9, title: 'Snow depth', resourceType: 'dataset', doi: '10.15485/1234', publicationYear: 2021,
    creators: [{ name: 'Unknown' }, { name: 'Carroll, Rosemary', orcid: '0000-0002-1825-0097' }],
    dataPublisher: 'ESS-DIVE', spatialDescription: 'East River, Colorado',
    temporalExtent: { start: '2015-06-01T00:00:00.000Z', end: '2019-06-01T00:00:00.000Z' },
  }
  it('describes a dataset from the Payload document', () => {
    const ld = datasetJsonLd(ds)
    expect(ld['@type']).toBe('Dataset')
    expect(ld.temporalCoverage).toBe('2015/2019')
    expect(ld.creator).toHaveLength(1)
    expect(ld.sameAs).toBe('https://doi.org/10.15485/1234')
  })
  it('does not call software or other records a Dataset', () => {
    expect(datasetJsonLd({ ...ds, resourceType: 'software' })['@type']).toBe('SoftwareSourceCode')
    const other = datasetJsonLd({ ...ds, resourceType: 'other' })
    expect(other['@type']).toBe('CreativeWork')
    expect(other.temporalCoverage).toBeUndefined()
  })
})
