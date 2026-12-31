import { describe, it, expect } from 'vitest'
import { nameKey } from '../lib/author-identity'
import { type Candidate, candidatesFor, decide, initialsOnly } from '../lib/author-resolver'

const author = (id: number, given: string, family: string, extra: Partial<Candidate> = {}): Candidate => ({
  id, given, family, orcid: null, variantKeys: new Set([nameKey(family, given)]), ...extra,
})

describe('initialsOnly', () => {
  it('recognises initials in their usual forms', () => {
    expect(initialsOnly('J. A.')).toBe(true)
    expect(initialsOnly('JA')).toBe(true)
    expect(initialsOnly('David W.')).toBe(false)
  })
})

describe('candidatesFor', () => {
  it('keeps same-surname authors whose given names do not conflict', () => {
    const pool = [author(1, 'David W.', 'Inouye'), author(2, 'Brian D.', 'Inouye'), author(3, 'David', 'Smith')]
    expect(candidatesFor({ given: 'D.', family: 'Inouye', orcid: null }, pool).map((c) => c.id)).toEqual([1])
  })
  it('checks the display name too, when it carries a middle initial the given name lacks', () => {
    const pool = [author(1, 'Patricia', 'Fox', { displayGiven: 'Patricia M.' })]
    expect(candidatesFor({ given: 'Patricia S.', family: 'Fox', orcid: null }, pool)).toEqual([])
  })
  it('drops a candidate whose ORCID differs', () => {
    const pool = [author(1, 'Jessica', 'Forrest', { orcid: '0000-0001-0000-0001' })]
    expect(candidatesFor({ given: 'Jessica', family: 'Forrest', orcid: '0000-0002-0000-0002' }, pool)).toEqual([])
  })
})

describe('decide', () => {
  it('links on ORCID', () => {
    const pool = [author(7, 'Jessica R. K.', 'Forrest', { orcid: 'https://orcid.org/0000-0002-1234-5678' })]
    const d = decide({ given: 'J.', family: 'Forrest', orcid: '0000-0002-1234-5678' }, pool, false)
    expect(d).toMatchObject({ action: 'link', authorId: 7, method: 'orcid' })
  })

  it('links a full stored name with one candidate', () => {
    const d = decide({ given: 'David W.', family: 'Inouye', orcid: null }, [author(1, 'David W.', 'Inouye')], false)
    expect(d).toMatchObject({ action: 'link', authorId: 1, method: 'variant' })
  })

  it('does not link initials on a stored variant alone', () => {
    const pool = [author(1, 'D. W.', 'Inouye')]
    expect(decide({ given: 'D. W.', family: 'Inouye', orcid: null }, pool, false)).toMatchObject({ action: 'review' })
  })

  it('links initials when a co-author link corroborates', () => {
    const pool = [author(1, 'David W.', 'Inouye', { coauthorOverlap: true })]
    expect(decide({ given: 'D.', family: 'Inouye', orcid: null }, pool, false)).toMatchObject({ action: 'link', method: 'corroborated' })
  })

  it('picks the one corroborated candidate among namesakes', () => {
    const pool = [author(1, 'J.', 'Smith', { topicSimilarity: 0.71 }), author(2, 'Jane', 'Smith', { topicSimilarity: 0.3 })]
    expect(decide({ given: 'J.', family: 'Smith', orcid: null }, pool, true)).toMatchObject({ action: 'link', authorId: 1 })
  })

  it('sends two corroborated namesakes to review', () => {
    const pool = [author(1, 'J.', 'Smith', { coauthorOverlap: true }), author(2, 'Jane', 'Smith', { topicSimilarity: 0.8 })]
    expect(decide({ given: 'J.', family: 'Smith', orcid: null }, pool, true)).toMatchObject({ action: 'review', candidateIds: [1, 2] })
  })

  it('creates an author only for RMBL research', () => {
    expect(decide({ given: 'Grace', family: 'Fung', orcid: null }, [], true)).toMatchObject({ action: 'new' })
    expect(decide({ given: 'Grace', family: 'Fung', orcid: null }, [], false)).toMatchObject({ action: 'none' })
  })

  it('treats a conflicting given name as a different person', () => {
    const pool = [author(1, 'John', 'Harte')]
    expect(decide({ given: 'Jill', family: 'Harte', orcid: null }, pool, true)).toMatchObject({ action: 'new' })
  })
})
