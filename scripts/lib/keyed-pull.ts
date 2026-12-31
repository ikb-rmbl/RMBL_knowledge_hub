/**
 * Pure logic for pull-keyed-edits.ts: carrying admin edits on authors and
 * projects from Neon down to local by a natural key, never by id (author and
 * project ids differ between the two databases).
 */

/** curated_fields as an array of field names; the old buggy-sync string form counts as none. */
export function curatedList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

/** Natural key for a project: its research-plan id, else its trimmed lowercased name. */
export function projectKey(p: { plan_id: string | null; name: string | null }): string | null {
  if (p.plan_id) return `plan:${p.plan_id}`
  const n = p.name?.trim().toLowerCase()
  return n ? `name:${n}` : null
}

/** Index rows by key; a key held by more than one row is ambiguous and left out. */
export function indexByKey<T>(rows: T[], keyOf: (r: T) => string | null): { byKey: Map<string, T>; ambiguous: Set<string> } {
  const byKey = new Map<string, T>()
  const ambiguous = new Set<string>()
  for (const r of rows) {
    const k = keyOf(r)
    if (!k) continue
    if (byKey.has(k)) ambiguous.add(k)
    else byKey.set(k, r)
  }
  for (const k of ambiguous) byKey.delete(k)
  return { byKey, ambiguous }
}

/** Value equality for column values (numbers, strings, booleans, null, arrays). */
export function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === undefined || v === '' ? null : v)
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}

export type FieldAction = 'apply' | 'conflict' | 'same'

/**
 * Decide one curated field. Neon asserted it (it is in Neon's curated list).
 * If local also asserted it with a different value, both sides made a human
 * decision and neither wins: report it.
 */
export function decideField(neonValue: unknown, localValue: unknown, localCurated: boolean): FieldAction {
  if (sameValue(neonValue, localValue)) return 'same'
  return localCurated ? 'conflict' : 'apply'
}

/** Local curated list after the pull: local's names plus the Neon names that were applied or already equal. */
export function mergeCurated(local: string[], taken: string[]): string[] {
  const out = [...local]
  for (const f of taken) if (!out.includes(f)) out.push(f)
  return out
}

/** Ordered item ids of one relationship list; equal when same ids in the same order. */
export function sameList(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}
