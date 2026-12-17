/**
 * Ingest RMBL's own stories from rmbl.org/stories into the Stories collection.
 *
 * Source: the site's WordPress REST API (public; robots.txt allows crawling). Posts carry
 * the series as a category — Director's Letters, Science Stories, Voices of RMBL, Staff
 * Spotlight, Field Notes, Education Stories — which becomes story_type 'rmbl_*'
 * (lib/rmbl-stories.ts). The monthly "newsletter" post type is only an index of links to
 * these posts and is not ingested.
 *
 * Full text is stored for search and entity extraction; the story page shows the summary
 * (the post's excerpt) and links to rmbl.org, like any other non-oral-history story.
 *
 * Matched by source_url: new posts are inserted, existing rows are left alone unless
 * --refresh (re-reads title/summary/text/date from the site). Tombstoned stories are
 * skipped. Posts under 300 chars of text (event stubs, cabin pages) are skipped.
 *
 * The fetched posts are cached in scripts/output/rmbl-org-stories/posts-raw.json;
 * --cached reuses that file instead of fetching.
 *
 * Usage:
 *   npx tsx scripts/ingest-rmbl-stories.ts --dry-run
 *   npx tsx scripts/ingest-rmbl-stories.ts [--cached] [--refresh] [--target=neon]
 *
 * Local run first; sync-stories-to-neon.ts carries new rows to Neon with their local ids
 * (do not use --target=neon for rows the ordered push will carry).
 * Then: generate-embeddings.ts, extract-story-entities.ts, load-story-extractions.ts.
 */
import pg from 'pg'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import './lib/config.js'
import { OUTPUT_DIR } from './lib/config.js'
import { sleep } from './lib/concurrency.js'
import { extractKeys, matchesAnyTombstone } from './lib/dedup-keys.js'
import { toStory, MIN_STORY_CHARS, type WpPost, type RmblStory } from './lib/rmbl-stories.js'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const cached = args.includes('--cached')
const refresh = args.includes('--refresh')
const target = args.find((a) => a.startsWith('--target='))?.split('=')[1] || 'local'

const API = 'https://rmbl.org/wp-json/wp/v2'
const HEADERS = { 'User-Agent': 'RMBL-Knowledge-Commons/1.0 (story ingest)', Accept: 'application/json' }
const CACHE_DIR = `${OUTPUT_DIR}/rmbl-org-stories`
const POSTS_CACHE = `${CACHE_DIR}/posts-raw.json`
const CATS_CACHE = `${CACHE_DIR}/categories.json`

async function getJson(url: string): Promise<{ body: any; totalPages: number }> {
  const res = await fetch(url, { headers: HEADERS })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return { body: await res.json(), totalPages: Number(res.headers.get('x-wp-totalpages') || 1) }
}

async function fetchAll(): Promise<{ posts: WpPost[]; cats: Array<{ id: number; name: string }> }> {
  const fields = 'id,date,modified,slug,link,title,content,excerpt,categories'
  const posts: WpPost[] = []
  for (let page = 1, pages = 1; page <= pages; page++) {
    const { body, totalPages } = await getJson(`${API}/posts?per_page=100&page=${page}&_fields=${fields}`)
    pages = totalPages
    posts.push(...body)
    process.stdout.write(`\r  fetched ${posts.length} posts (page ${page}/${pages})`)
    await sleep(1500)
  }
  console.log()
  const cats = (await getJson(`${API}/categories?per_page=100&_fields=id,name`)).body
  mkdirSync(CACHE_DIR, { recursive: true })
  writeFileSync(POSTS_CACHE, JSON.stringify(posts))
  writeFileSync(CATS_CACHE, JSON.stringify(cats))
  return { posts, cats }
}

async function main() {
  let posts: WpPost[]
  let cats: Array<{ id: number; name: string }>
  if (cached) {
    if (!existsSync(POSTS_CACHE) || !existsSync(CATS_CACHE)) throw new Error(`--cached: no cache in ${CACHE_DIR}`)
    posts = JSON.parse(readFileSync(POSTS_CACHE, 'utf-8'))
    cats = JSON.parse(readFileSync(CATS_CACHE, 'utf-8'))
    console.log(`  ${posts.length} posts from cache`)
  } else {
    ;({ posts, cats } = await fetchAll())
  }
  const catNames = new Map(cats.map((c) => [c.id, c.name]))

  const stories: RmblStory[] = []
  const stubs: WpPost[] = []
  for (const p of posts) {
    const s = toStory(p, catNames)
    if (s) stories.push(s)
    else stubs.push(p)
  }
  console.log(`  ${stories.length} stories, ${stubs.length} stubs under ${MIN_STORY_CHARS} chars skipped`)
  const byType = new Map<string, number>()
  for (const s of stories) byType.set(s.storyType, (byType.get(s.storyType) || 0) + 1)
  for (const [t, n] of [...byType].sort((a, b) => b[1] - a[1])) console.log(`    ${t.padEnd(24)} ${n}`)

  const connectionString = target === 'neon' ? process.env.NEON_DIRECT_URL : process.env.DATABASE_URL
  if (!connectionString) throw new Error(`${target === 'neon' ? 'NEON_DIRECT_URL' : 'DATABASE_URL'} is not set`)
  console.log(`Target: ${target}${dryRun ? ' (dry-run)' : ''}`)
  const db = new pg.Pool({ connectionString, max: 2 })
  try {
    const tombstones = (await db.query(`SELECT keys FROM duplicate_tombstones WHERE collection = 'stories'`)).rows.map((r) => r.keys)
    const existing = new Map<string, number>(
      (await db.query(`SELECT id, source_url FROM stories WHERE source_url LIKE 'https://rmbl.org/%'`)).rows.map((r) => [r.source_url, r.id]),
    )
    let inserted = 0, updated = 0, unchanged = 0, skipped = 0
    for (const s of stories) {
      if (matchesAnyTombstone(extractKeys('stories', { source_url: s.sourceUrl, title: s.title }), tombstones)) {
        skipped++
        continue
      }
      const id = existing.get(s.sourceUrl)
      if (id && !refresh) { unchanged++; continue }
      if (id) {
        if (!dryRun) {
          await db.query(
            `UPDATE stories SET title = $1, date = $2, summary = $3, full_text = $4, updated_at = NOW()
              WHERE id = $5 AND (title, coalesce(summary, ''), full_text) IS DISTINCT FROM ($1, coalesce($3, ''), $4)`,
            [s.title, s.date, s.summary, s.fullText, id],
          )
        }
        updated++
      } else {
        if (!dryRun) {
          await db.query(
            `INSERT INTO stories (title, story_type, date, summary, full_text, source_url, media_type, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'text', NOW(), NOW())`,
            [s.title, s.storyType, s.date, s.summary, s.fullText, s.sourceUrl],
          )
        }
        inserted++
      }
    }
    console.log(
      `${dryRun ? '[dry-run] ' : ''}Done: ${inserted} inserted, ${refresh ? `${updated} refreshed` : `${unchanged} already present`}, ${skipped} tombstone-skipped.`,
    )
    if (!dryRun && inserted > 0 && target === 'local') {
      console.log('\nNext: generate-embeddings.ts, extract-story-entities.ts, load-story-extractions.ts')
    }
  } finally {
    await db.end()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
