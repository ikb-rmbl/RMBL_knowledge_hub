/**
 * Author registry A2 (specification/roadmap.md): the rules that decide whether one name on
 * a paper's author list links to a registry author. Pure — resolve-authors.ts does the
 * database work. A missing link is cheap to add later; a wrong one is expensive to find,
 * so anything short of the evidence below goes to review.
 *
 * | Evidence                                                              | Decision      |
 * |-----------------------------------------------------------------------|---------------|
 * | ORCID on the paper matches one registry author (same surname)         | link: orcid   |
 * | One candidate, and the name as written is a stored variant of theirs  | link: variant |
 * |   (full given name — initials alone are not enough)                   |               |
 * | Corroboration picks out exactly one candidate: co-author overlap with | link:         |
 * |   someone already linked on this paper, or topic similarity >= 0.6    | corroborated  |
 * | Several candidates or weak evidence                                   | review        |
 * | No candidate, paper is RMBL research                                  | new author    |
 * | No candidate, paper is not RMBL research                              | none          |
 *
 * A candidate = a registry author with the same surname (familyKey) whose given name does
 * not conflict (compareGiven) and whose ORCID, if both have one, is the same.
 */
import { compareGiven, familyKey, givenKey, nameKey } from './author-identity'

export const TOPIC_SIMILARITY = 0.6

export interface ListedName {
  given: string
  family: string
  orcid: string | null
}

export interface Candidate {
  id: number
  family: string
  given: string
  /** given-name part of the display name, when it says more than `given` ("Patricia M." vs "Patricia") */
  displayGiven?: string
  orcid: string | null
  /** name_keys of this author's stored variants (author_name_variants) */
  variantKeys: Set<string>
  /** shares a publication with an author already linked on this paper */
  coauthorOverlap?: boolean
  /** highest cosine similarity between this paper and the candidate's linked works */
  topicSimilarity?: number | null
}

export type Decision =
  | { action: 'link'; authorId: number; method: 'orcid' | 'variant' | 'corroborated'; confidence: number; evidence: string }
  | { action: 'review'; reason: string; candidateIds: number[] }
  | { action: 'new'; evidence: string }
  | { action: 'none'; reason: string }

const normOrcid = (o: string | null | undefined) => (o || '').replace(/^https?:\/\/orcid\.org\//i, '').trim().toUpperCase() || null

/** True when every given-name token is a bare initial ("J. A.", "JA"). */
export function initialsOnly(given: string): boolean {
  const t = givenKey(given).split(' ').filter(Boolean)
  return t.length > 0 && t.every((x) => x.length === 1)
}

/** Registry authors this name could be (see the header). */
export function candidatesFor(name: ListedName, pool: Candidate[]): Candidate[] {
  const fam = familyKey(name.family)
  const orcid = normOrcid(name.orcid)
  return pool.filter((c) => {
    if (familyKey(c.family) !== fam) return false
    const co = normOrcid(c.orcid)
    if (orcid && co && orcid !== co) return false
    return compareGiven(name.given || '', c.given || '') !== 'conflict' &&
      compareGiven(name.given || '', c.displayGiven ?? c.given ?? '') !== 'conflict'
  })
}

/** Strong tiers only (ORCID, stored variant) — run first, so their links can corroborate the rest. */
export function decideStrong(name: ListedName, pool: Candidate[]): Decision | null {
  const orcid = normOrcid(name.orcid)
  if (orcid) {
    const byOrcid = pool.filter((c) => normOrcid(c.orcid) === orcid)
    if (byOrcid.length === 1 && familyKey(byOrcid[0].family) === familyKey(name.family)) {
      return { action: 'link', authorId: byOrcid[0].id, method: 'orcid', confidence: 0.99, evidence: `ORCID ${orcid}` }
    }
  }
  const cands = candidatesFor(name, pool)
  if (cands.length === 1 && !initialsOnly(name.given) && cands[0].variantKeys.has(nameKey(name.family, name.given))) {
    return { action: 'link', authorId: cands[0].id, method: 'variant', confidence: 0.9, evidence: `"${name.given} ${name.family}" is a stored name of the only candidate` }
  }
  return null
}

/** Full decision, with corroboration filled in on the candidates. */
export function decide(name: ListedName, pool: Candidate[], paperIsRmbl: boolean): Decision {
  const strong = decideStrong(name, pool)
  if (strong) return strong
  const cands = candidatesFor(name, pool)
  if (cands.length === 0) {
    return paperIsRmbl
      ? { action: 'new', evidence: 'no registry author with this surname and a compatible given name' }
      : { action: 'none', reason: 'no candidate; paper is not RMBL research' }
  }
  const corroborated = cands.filter((c) => c.coauthorOverlap || (c.topicSimilarity ?? 0) >= TOPIC_SIMILARITY)
  if (corroborated.length === 1) {
    const c = corroborated[0]
    const why = [
      c.coauthorOverlap ? 'has co-authored with an author already linked on this paper' : null,
      (c.topicSimilarity ?? 0) >= TOPIC_SIMILARITY ? `topic similarity ${c.topicSimilarity!.toFixed(2)} to their works` : null,
    ].filter(Boolean).join('; ')
    const both = c.coauthorOverlap && (c.topicSimilarity ?? 0) >= TOPIC_SIMILARITY
    return {
      action: 'link', authorId: c.id, method: 'corroborated',
      confidence: both ? 0.85 : 0.75,
      evidence: `${why}${cands.length > 1 ? ` (1 of ${cands.length} candidates)` : ''}`,
    }
  }
  return {
    action: 'review',
    reason: corroborated.length > 1 ? `${corroborated.length} candidates corroborated` : cands.length > 1 ? `${cands.length} candidates, none corroborated` : 'one candidate, not corroborated',
    candidateIds: cands.map((c) => c.id),
  }
}
