import { describe, expect, it } from 'vitest'
import { type AuthorRow, compareGiven, familyKey, nameKey, pairAuthors, soleHolder } from '../lib/author-identity'

const row = (id: number, given: string, family: string, works: number[] = [], orcid: string | null = null): AuthorRow => ({
  id, display_name: `${given} ${family}`.trim(), family_name: family, given_name: given, orcid, works: new Set(works),
})

describe('name keys', () => {
  it('folds accents, case and punctuation', () => {
    expect(familyKey('Muñoz-García')).toBe('munozgarcia')
    expect(nameKey('Inouye', 'David W.')).toBe('inouye|david w')
    expect(nameKey('Inouye', 'DW')).toBe('inouye|d w')
    expect(nameKey('Williams', 'Kenneth (Ken) H.')).toBe('williams|kenneth h')
  })
})

describe('compareGiven', () => {
  it('treats initials and extra names as compatible', () => {
    expect(compareGiven('David W.', 'david w')).toBe('same')
    expect(compareGiven('D. W.', 'David William')).toBe('compatible')
    expect(compareGiven('Ben', 'B. W.')).toBe('compatible')
    expect(compareGiven('', 'J.')).toBe('compatible')
  })
  it('flags disagreeing names and middle initials', () => {
    expect(compareGiven('J. E.', 'J. B.')).toBe('conflict')
    expect(compareGiven('John L.', 'Jill Theresa')).toBe('conflict')
  })
})

describe('pairAuthors', () => {
  it('pairs by id when the names agree, and refuses when they do not', () => {
    const p = pairAuthors([row(1, 'David W.', 'Inouye'), row(2, 'Rebecca', 'Cole', [5])], [row(1, 'D. W.', 'Inouye'), row(2, 'Rex D.', 'Cole', [9])])
    expect(p.pairs.get(1)).toBe(1)
    expect(p.pairs.has(2)).toBe(false)
    expect(p.review.map((r) => r.remote.id)).toEqual([2])
    expect(p.sourceOnly.map((s) => s.id)).toEqual([2])
  })
  it('pairs rows with different ids by ORCID, then by name with a shared work', () => {
    const source = [row(10, 'Jane', 'Doe', [1], '0000-0001'), row(11, 'A. B.', 'Smith', [7, 8]), row(12, 'C.', 'Lee', [3])]
    const remote = [row(20, 'J.', 'Doe', [1], '0000-0001'), row(21, 'A. B.', 'Smith', [8]), row(22, 'C.', 'Lee', [4])]
    const p = pairAuthors(source, remote)
    expect(p.basis.get(20)).toBe('orcid')
    expect(p.basis.get(21)).toBe('name+works')
    expect(p.pairs.has(22)).toBe(false) // same name, nothing in common: review
  })
  it('never gives one source row to two remote rows', () => {
    const p = pairAuthors([row(1, 'A.', 'Smith')], [row(5, 'A.', 'Smith'), row(6, 'A.', 'Smith')])
    expect(p.pairs.size).toBe(0)
    expect(p.review).toHaveLength(2)
  })
})

describe('soleHolder', () => {
  const c = (id: number, given: string, family: string) => ({ id, given_name: given, family_name: family })
  it('finds the one compatible namesake', () => {
    expect(soleHolder({ given_name: 'J. D.', family_name: 'Thomson' }, [c(1, 'James D.', 'Thomson'), c(2, 'Helen', 'Thomson')])?.id).toBe(1)
  })
  it('does not choose between two compatible namesakes, or accept a conflicting one', () => {
    expect(soleHolder({ given_name: 'M.', family_name: 'Smith' }, [c(1, 'M. D.', 'Smith'), c(2, 'M. E.', 'Smith')])).toBeNull()
    expect(soleHolder({ given_name: 'R. K.', family_name: 'Wayne' }, [c(1, 'Charlotte', 'Wayne')])).toBeNull()
  })
})
