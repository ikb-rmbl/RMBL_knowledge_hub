/**
 * Posts from rmbl.org/stories (WordPress REST API) → story rows.
 * Pure helpers for ingest-rmbl-stories.ts.
 */

export interface WpPost {
  id: number
  date: string
  link: string
  title: { rendered: string }
  content: { rendered: string }
  excerpt?: { rendered: string }
  categories: number[]
}

export interface RmblStory {
  wpId: number
  title: string
  storyType: string
  date: string
  summary: string | null
  fullText: string
  sourceUrl: string
}

/** Shorter posts are stubs: event notices, cabin pages, link-only items. */
export const MIN_STORY_CHARS = 300

/** Every type written here starts with this, so "RMBL's own writing" is one prefix test. */
export const RMBL_STORY_PREFIX = 'rmbl_'

export const RMBL_STORY_TYPE_LABELS: Record<string, string> = {
  rmbl_directors_letter: "Director's Letter",
  rmbl_science_story: 'Science Story',
  rmbl_voices: 'Voices of RMBL',
  rmbl_staff_spotlight: 'Staff Spotlight',
  rmbl_field_notes: 'RMBL Field Notes',
  rmbl_education_story: 'Education Story',
  rmbl_news: 'RMBL News',
}

// First match wins: a post filed under both "Featured" and a named series belongs to the series.
const CATEGORY_TYPES: Array<[RegExp, string]> = [
  [/^director/i, 'rmbl_directors_letter'],
  [/^science stor/i, 'rmbl_science_story'],
  [/^voices of rmbl/i, 'rmbl_voices'],
  [/^staff spotlight/i, 'rmbl_staff_spotlight'],
  [/^field notes/i, 'rmbl_field_notes'],
  [/^education stor/i, 'rmbl_education_story'],
]

export function storyTypeFor(categoryNames: string[]): string {
  for (const [re, type] of CATEGORY_TYPES) {
    if (categoryNames.some((c) => re.test(c))) return type
  }
  return 'rmbl_news'
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

/** Rendered post HTML → plain text, one paragraph per line. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style|figcaption)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(text)
    .replace(/[​﻿]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** The first heading inside the post body: the story's real headline. */
export function firstHeading(html: string): string | null {
  const m = html.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i)
  if (!m) return null
  const h = htmlToText(m[1]).replace(/\s+/g, ' ').trim()
  return h.length >= 4 && h.length <= 160 ? h : null
}

/**
 * Series posts are titled by month ("Science Stories — December 2026"); the headline is
 * the first heading in the body. Keep both so the story is findable either way.
 */
export function storyTitle(post: WpPost): string {
  const title = htmlToText(post.title.rendered).replace(/\s+/g, ' ').trim()
  const heading = firstHeading(post.content.rendered)
  if (!heading || title.toLowerCase().includes(heading.toLowerCase())) return title
  return `${title}: ${heading}`
}

export function toStory(post: WpPost, categoryNames: Map<number, string>): RmblStory | null {
  const fullText = htmlToText(post.content.rendered)
  if (fullText.length < MIN_STORY_CHARS) return null
  const excerpt = post.excerpt ? htmlToText(post.excerpt.rendered).replace(/\s+/g, ' ').trim() : ''
  return {
    wpId: post.id,
    title: storyTitle(post),
    storyType: storyTypeFor(post.categories.map((c) => categoryNames.get(c) ?? '')),
    date: post.date.slice(0, 10),
    summary: excerpt.length >= 20 ? excerpt.replace(/\s*\[(…|\.\.\.)\]$/, '…') : null,
    fullText,
    sourceUrl: post.link,
  }
}
