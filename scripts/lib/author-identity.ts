/**
 * Author identity (roadmap "Author registry", A1): name keys for the variants table and the
 * rules that pair an author row on one database with the same person's row on another.
 * Pure functions — the database work is in scripts/assign-author-keys.ts.
 */
const fold = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** Surname reduced to letters: "De la Cruz-Ortiz" → "delacruzortiz". */
export function familyKey(family: string): string {
  return fold(family).replace(/[^a-z]/g, '')
}

/** Given names as lowercase tokens without dots; compact initials are split ("JA" → "j a"). */
export function givenKey(given: string): string {
  return (given || '')
    .replace(/\([^)]*\)|"[^"]*"|“[^”]*”/g, ' ')
    .replace(/[.,]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => (/^[A-Z]{2,3}$/.test(t) ? t.split('').join(' ') : t))
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Lookup key of one name form: "Inouye" + "David W." → "inouye|david w". */
export function nameKey(family: string, given: string): string {
  return `${familyKey(family)}|${givenKey(given)}`
}

/** Coarse candidate key: surname + first initial. Never enough to link on its own. */
export function initialKey(family: string, given: string): string {
  return `${familyKey(family)}|${givenKey(given).slice(0, 1)}`
}

export interface AuthorRow {
  id: number
  display_name: string
  family_name: string
  given_name: string | null
  orcid: string | null
  /** ids of linked publications (aligned between databases) */
  works: Set<number>
}

/**
 * How two given-name forms relate, token by token:
 *  'same'       — equal once dots, case and accents are ignored
 *  'compatible' — nothing disagrees: an initial against a spelled-out name ("D." ~ "David",
 *                 "Ken" ~ "Kenneth"), or one form simply has more names ("Ben" ~ "B. W.")
 *  'conflict'   — some position disagrees ("J. E." vs "J. B.", "John" vs "Jill")
 * 'compatible' is not evidence that two people are the same — only that the names allow it.
 */
export function compareGiven(a: string, b: string): 'same' | 'compatible' | 'conflict' {
  const ta = givenKey(a).split(' ').filter(Boolean)
  const tb = givenKey(b).split(' ').filter(Boolean)
  if (ta.join(' ') === tb.join(' ')) return 'same'
  for (let i = 0; i < Math.min(ta.length, tb.length); i++) {
    if (!ta[i].startsWith(tb[i]) && !tb[i].startsWith(ta[i])) return 'conflict'
  }
  return 'compatible'
}

/** Same surname and no disagreement between the given names. */
export function namesCompatible(a: AuthorRow, b: AuthorRow): boolean {
  return familyKey(a.family_name) === familyKey(b.family_name) && compareGiven(a.given_name || '', b.given_name || '') !== 'conflict'
}

export const sharedWorks = (a: AuthorRow, b: AuthorRow): number => {
  let n = 0
  for (const w of a.works) if (b.works.has(w)) n++
  return n
}

export interface Pairing {
  /** remote id → source id */
  pairs: Map<number, number>
  basis: Map<number, 'id' | 'orcid' | 'name+works' | 'name'>
  /** remote rows with no counterpart, with the reason and any candidates */
  review: { remote: AuthorRow; reason: string; candidates: AuthorRow[] }[]
  /** source rows nobody on the remote side was paired with */
  sourceOnly: AuthorRow[]
}

/**
 * Pair each remote (Neon) author with the source (local) row for the same person.
 *  1. same id, and the names are compatible or the ORCIDs are equal
 *  2. same ORCID
 *  3. same full name key, one candidate on each side, and they share a linked work
 *     (or neither has any linked work)
 * Everything else is left for review: a wrong pairing would give two people one identity.
 */
export function pairAuthors(source: AuthorRow[], remote: AuthorRow[]): Pairing {
  const pairs = new Map<number, number>()
  const basis: Pairing['basis'] = new Map()
  const review: Pairing['review'] = []
  const takenSource = new Set<number>()
  const sourceById = new Map(source.map((r) => [r.id, r]))
  const take = (r: AuthorRow, s: AuthorRow, how: 'id' | 'orcid' | 'name+works' | 'name') => {
    pairs.set(r.id, s.id)
    basis.set(r.id, how)
    takenSource.add(s.id)
  }

  for (const r of remote) {
    const s = sourceById.get(r.id)
    if (!s) continue
    const orcidClash = r.orcid && s.orcid && r.orcid !== s.orcid
    if ((r.orcid && r.orcid === s.orcid) || (!orcidClash && namesCompatible(r, s))) take(r, s, 'id')
  }

  const sourceByOrcid = new Map<string, AuthorRow>()
  for (const s of source) if (s.orcid && !takenSource.has(s.id)) sourceByOrcid.set(s.orcid, s)
  for (const r of remote) {
    if (pairs.has(r.id) || !r.orcid) continue
    const s = sourceByOrcid.get(r.orcid)
    if (s && !takenSource.has(s.id)) take(r, s, 'orcid')
  }

  const key = (a: AuthorRow) => nameKey(a.family_name, a.given_name || '')
  const group = (rows: AuthorRow[]) => {
    const m = new Map<string, AuthorRow[]>()
    for (const a of rows) m.set(key(a), [...(m.get(key(a)) || []), a])
    return m
  }
  const openSource = group(source.filter((s) => !takenSource.has(s.id)))
  const openRemote = group(remote.filter((r) => !pairs.has(r.id)))
  for (const [k, rs] of openRemote) {
    const ss = (openSource.get(k) || []).filter((s) => !takenSource.has(s.id))
    for (const r of rs) {
      if (rs.length !== 1 || ss.length !== 1) {
        review.push({ remote: r, reason: ss.length === 0 ? 'no counterpart with this name' : 'several rows share this name', candidates: ss })
        continue
      }
      const s = ss[0]
      if (r.orcid && s.orcid && r.orcid !== s.orcid) review.push({ remote: r, reason: 'ORCIDs differ', candidates: ss })
      else if (sharedWorks(r, s) > 0) take(r, s, 'name+works')
      else if (r.works.size === 0 && s.works.size === 0) take(r, s, 'name')
      else review.push({ remote: r, reason: 'same name but no linked work in common', candidates: ss })
    }
  }

  return { pairs, basis, review, sourceOnly: source.filter((s) => !takenSource.has(s.id)) }
}

/**
 * For an author row with no linked works: the one other author who could be the same
 * person (same surname, no disagreement between the given names) and does hold works.
 * Null when there is none or more than one — the caller must not guess between namesakes.
 */
export function soleHolder<T extends { family_name: string; given_name: string | null }>(empty: { family_name: string; given_name: string | null }, withWorks: T[]): T | null {
  const fits = withWorks.filter(
    (c) => familyKey(c.family_name) === familyKey(empty.family_name) && compareGiven(c.given_name || '', empty.given_name || '') !== 'conflict',
  )
  return fits.length === 1 ? fits[0] : null
}
