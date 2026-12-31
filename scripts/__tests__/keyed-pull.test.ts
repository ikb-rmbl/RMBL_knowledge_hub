import { describe, expect, it } from 'vitest'
import { curatedList, decideField, indexByKey, mergeCurated, projectKey, sameList, sameValue } from '../lib/keyed-pull.js'

describe('keyed-pull', () => {
  it('reads curated_fields arrays only', () => {
    expect(curatedList(['name', 'pi'])).toEqual(['name', 'pi'])
    expect(curatedList('["name"]')).toEqual([])
    expect(curatedList(null)).toEqual([])
  })

  it('keys projects by plan id, else name', () => {
    expect(projectKey({ plan_id: 'RS2024-913', name: 'X' })).toBe('plan:RS2024-913')
    expect(projectKey({ plan_id: null, name: '  SAIL Campaign ' })).toBe('name:sail campaign')
    expect(projectKey({ plan_id: null, name: null })).toBeNull()
  })

  it('drops ambiguous keys from the index', () => {
    const { byKey, ambiguous } = indexByKey([{ k: 'a' }, { k: 'b' }, { k: 'a' }], (r) => r.k)
    expect([...byKey.keys()]).toEqual(['b'])
    expect([...ambiguous]).toEqual(['a'])
  })

  it('treats empty string and null as equal', () => {
    expect(sameValue('', null)).toBe(true)
    expect(sameValue(2019, 2019)).toBe(true)
    expect(sameValue('A', 'B')).toBe(false)
  })

  it('applies a Neon curation unless local curated a different value', () => {
    expect(decideField('Thomas', 'Tom', false)).toBe('apply')
    expect(decideField('Thomas', 'Tom', true)).toBe('conflict')
    expect(decideField('Thomas', 'Thomas', true)).toBe('same')
  })

  it('merges curated lists without duplicates', () => {
    expect(mergeCurated(['orcid'], ['displayName', 'orcid'])).toEqual(['orcid', 'displayName'])
  })

  it('compares ordered lists', () => {
    expect(sameList([1, 2], [1, 2])).toBe(true)
    expect(sameList([1, 2], [2, 1])).toBe(false)
  })
})
