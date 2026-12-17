import { describe, it, expect } from 'vitest'
import { htmlToText, firstHeading, storyTitle, storyTypeFor, toStory, type WpPost } from '../lib/rmbl-stories'

const post = (over: Partial<WpPost> = {}): WpPost => ({
  id: 1,
  date: '2026-12-01T09:00:33',
  link: 'https://rmbl.org/science-stories-december-2026/',
  title: { rendered: 'Science Stories &#8212; December 2026' },
  content: { rendered: `<h2>The Summer After</h2><p>${'Snowpack was low. '.repeat(30)}</p>` },
  excerpt: { rendered: '<p>Lucy follows RMBL scientists through the summer after. [&hellip;]</p>' },
  categories: [25],
  ...over,
})
const cats = new Map([[25, 'Science Stories'], [21, 'Featured'], [24, "Director's Letters"], [1, 'Uncategorized']])

describe('htmlToText', () => {
  it('keeps paragraphs on their own lines and decodes entities', () => {
    expect(htmlToText('<p>Director&#8217;s &amp; staff</p><p>Second&nbsp;line<br>third</p>')).toBe(
      'Director’s & staff\nSecond line\nthird',
    )
  })
  it('drops scripts, styles and photo captions', () => {
    expect(htmlToText('<style>p{}</style><figure><img><figcaption>Photo by X</figcaption></figure><p>Body</p>')).toBe('Body')
  })
})

describe('titles', () => {
  it('appends the body headline to a month-named series title', () => {
    expect(storyTitle(post())).toBe('Science Stories — December 2026: The Summer After')
  })
  it('leaves the title alone with no heading, or when the heading repeats it', () => {
    expect(storyTitle(post({ content: { rendered: '<p>No heading here</p>' } }))).toBe('Science Stories — December 2026')
    expect(firstHeading('<h1>Hi</h1>')).toBeNull()
    expect(storyTitle(post({ title: { rendered: 'The Summer After' } }))).toBe('The Summer After')
  })
})

describe('storyTypeFor', () => {
  it('prefers the named series over Featured / Uncategorized', () => {
    expect(storyTypeFor(['Featured', "Director's Letters"])).toBe('rmbl_directors_letter')
    expect(storyTypeFor(["Director's Blog"])).toBe('rmbl_directors_letter')
    expect(storyTypeFor(['Video', 'Voices of RMBL'])).toBe('rmbl_voices')
  })
  it('falls back to RMBL news', () => {
    expect(storyTypeFor(['Uncategorized'])).toBe('rmbl_news')
    expect(storyTypeFor([])).toBe('rmbl_news')
  })
})

describe('toStory', () => {
  it('builds a story row', () => {
    const s = toStory(post(), cats)!
    expect(s.storyType).toBe('rmbl_science_story')
    expect(s.date).toBe('2026-12-01')
    expect(s.summary).toBe('Lucy follows RMBL scientists through the summer after.…')
    expect(s.sourceUrl).toBe('https://rmbl.org/science-stories-december-2026/')
    expect(s.fullText.startsWith('The Summer After\nSnowpack was low.')).toBe(true)
  })
  it('skips stub posts', () => {
    expect(toStory(post({ content: { rendered: '<p>Crystal Cabin Lower</p>' } }), cats)).toBeNull()
  })
})
