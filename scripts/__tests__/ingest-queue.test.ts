import { describe, expect, it } from 'vitest'
import { fillFromCrossref, needsCrossref, normalizeDoi, parseQueueFile, pdfServingKey } from '../lib/ingest-queue.js'

describe('parseQueueFile', () => {
  it('reads the curated list (bare array) as RMBL research, preferring CrossRef year/journal', () => {
    const [p] = parseQueueFile([
      { year: 2025, journal: 'J Anim Ecol', doi: 'https://doi.org/10.1111/ABC', crossrefYear: 2024, crossrefJournal: 'Journal of Animal Ecology', title: 'T', sheet: 's' },
    ])
    expect(p).toMatchObject({ rmblResearch: 'yes', ready: true, doi: '10.1111/abc', year: 2024, journal: 'Journal of Animal Ecology', publicationType: null })
  })

  it('leaves queue items unreviewed unless they say otherwise, and holds non-queued ones', () => {
    const items = parseQueueFile({
      items: [
        { title: 'A', year: 1974 },
        { title: 'B', year: 1988, rmblResearch: 'yes', status: 'queued' },
        { title: 'C', year: 2015, rmblResearch: 'no', status: 'hold' },
      ],
    })
    expect(items.map((i) => [i.rmblResearch, i.ready])).toEqual([[null, true], ['yes', true], ['no', false]])
  })

  it('rejects typos rather than defaulting', () => {
    expect(() => parseQueueFile({ items: [{ title: 'A', rmblResearch: 'Yes' }] })).toThrow(/rmblResearch/)
    expect(() => parseQueueFile({ items: [{ title: 'A', publicationType: 'report' }] })).toThrow(/publicationType/)
    expect(() => parseQueueFile({ items: [{ title: 'A', pdfRightsBasis: 'unknown' }] })).toThrow(/pdfRightsBasis/)
    expect(() => parseQueueFile({ papers: [] })).toThrow(/items/)
  })

  it('accepts the public rights bases', () => {
    for (const basis of ['rmbl_served', 'rmbl_owned', 'oa_published', 'oa_licensed:cc-by-nc']) {
      expect(parseQueueFile({ items: [{ title: 'A', pdfRightsBasis: basis }] })[0].pdfRightsBasis).toBe(basis)
    }
  })

  it('drops authors without a family name', () => {
    const [p] = parseQueueFile({ items: [{ title: 'A', authors: [{ family: ' Macior ', given: 'L. W.' }, { given: 'x' }] }] })
    expect(p.authors).toEqual([{ family: 'Macior', given: 'L. W.' }])
  })
})

describe('CrossRef fill', () => {
  const work = {
    type: 'book-chapter',
    title: ['High Altitude Climates'],
    'container-title': ['Tasks for Vegetation Science'],
    issued: { 'date-parts': [[2003]] },
    abstract: '<jats:p>Mountains  are <jats:italic>cold</jats:italic>.</jats:p>',
    author: [{ family: 'Inouye', given: 'D. W.' }, { name: 'Consortium' }, { family: 'Wielgolaski', given: 'F. E.' }],
  }

  it('fills only what the item lacks', () => {
    const [item] = parseQueueFile({ items: [{ doi: '10.1007/x', title: 'High altitude climates' }] })
    expect(needsCrossref(item)).toBe(true)
    const filled = fillFromCrossref(item, work)
    expect(filled).toMatchObject({
      title: 'High altitude climates',
      year: 2003,
      journal: 'Tasks for Vegetation Science',
      publicationType: 'chapter',
      abstract: 'Mountains are cold .',
    })
    expect(filled.authors?.map((a) => a.family)).toEqual(['Inouye', 'Wielgolaski'])
    expect(needsCrossref(filled)).toBe(false)
  })

  it('keeps a stated type and needs no lookup without a DOI', () => {
    const [item] = parseQueueFile({ items: [{ doi: '10.1/x', title: 'T', publicationType: 'article' }, { title: 'No DOI' }] })
    expect(fillFromCrossref(item, work).publicationType).toBe('article')
    expect(needsCrossref(parseQueueFile({ items: [{ title: 'No DOI' }] })[0])).toBe(false)
  })
})

describe('pdfServingKey', () => {
  it('names the object from the work, ASCII only', () => {
    const [p] = parseQueueFile({
      items: [{ title: 'Pollination ecology of the <i>Front</i> Range of the Colorado Rocky Mountains', year: 1974, authors: [{ family: 'Sardiñas', given: 'H.' }] }],
    })
    expect(pdfServingKey(p)).toBe('publications/manual/Sardinas1974_pollination-ecology-of-the-front-range.pdf')
  })
  it('honours an explicit key', () => {
    expect(pdfServingKey(parseQueueFile({ items: [{ title: 'A', pdfKey: 'publications/manual/x.pdf' }] })[0])).toBe('publications/manual/x.pdf')
  })
})

describe('normalizeDoi', () => {
  it('strips resolvers and case', () => {
    expect(normalizeDoi('https://doi.org/10.2307/ABC')).toBe('10.2307/abc')
    expect(normalizeDoi('doi: 10.1/x')).toBe('10.1/x')
    expect(normalizeDoi('')).toBeNull()
  })
})
