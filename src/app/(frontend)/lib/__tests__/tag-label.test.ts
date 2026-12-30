import { describe, it, expect } from 'vitest'
import { displayTags, tagLabel } from '../tag-label'

describe('tagLabel', () => {
  it('decodes escaped GCMD separators', () => {
    expect(tagLabel('EARTH SCIENCE &#x3E; LAND SURFACE &#x3E; SOILS')).toBe('EARTH SCIENCE > LAND SURFACE > SOILS')
    expect(tagLabel('earth science &gt; paleoclimate &gt; tree ring')).toBe('earth science > paleoclimate > tree ring')
    expect(tagLabel('Water &amp; carbon')).toBe('Water & carbon')
  })

  it('strips the ESS-DIVE thesaurus marker', () => {
    expect(tagLabel('CATEGORICAL:NONE Anions')).toBe('Anions')
    expect(tagLabel('CATEGORICAL:GCMD EARTH SCIENCE &#x3E; LAND SURFACE')).toBe('EARTH SCIENCE > LAND SURFACE')
  })

  it('drops placeholders', () => {
    expect(tagLabel('CATEGORICAL:NONE')).toBeNull()
    expect(tagLabel('N/A')).toBeNull()
    expect(tagLabel('  ')).toBeNull()
  })

  it('leaves ordinary tags alone', () => {
    expect(tagLabel('Snow water equivalent')).toBe('Snow water equivalent')
    expect(tagLabel('UNKNOWN PLATFORMS OF GERMANY')).toBe('UNKNOWN PLATFORMS OF GERMANY')
  })
})

describe('displayTags', () => {
  it('collapses tags that clean to the same label and keeps the first raw name for the link', () => {
    const tags = displayTags([
      'CATEGORICAL:NONE EARTH SCIENCE &#x3E; SURFACE WATER',
      'EARTH SCIENCE &gt; SURFACE WATER',
      'none',
      'Discharge',
    ])
    expect(tags).toEqual([
      { label: 'EARTH SCIENCE > SURFACE WATER', name: 'CATEGORICAL:NONE EARTH SCIENCE &#x3E; SURFACE WATER' },
      { label: 'Discharge', name: 'Discharge' },
    ])
  })
})
