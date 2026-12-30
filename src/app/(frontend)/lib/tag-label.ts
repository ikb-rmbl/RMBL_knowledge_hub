/**
 * Display labels for dataset tags. Tags come from repository keywords (EML,
 * DataCite) and are stored as topic names verbatim, so some arrive
 * HTML-escaped ("EARTH SCIENCE &#x3E; SOILS") or carry the keyword
 * thesaurus marker ESS-DIVE prefixes ("CATEGORICAL:NONE Anions"). The stored
 * name stays as is: it is the topic's key, and search links use it.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return ENTITIES[code.toLowerCase()] ?? m
  })
}

/** A readable label for a stored tag, or null for a placeholder that carries nothing. */
export function tagLabel(raw: string): string | null {
  const s = decodeEntities(raw)
    .replace(/^CATEGORICAL:\s*\S*\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s || /^(none|n\/?a|not applicable|unknown)$/i.test(s)) return null
  return s
}

/** Tags to show: cleaned, placeholders dropped, one per label (first raw name kept for the link). */
export function displayTags(raw: string[]): { label: string; name: string }[] {
  const seen = new Set<string>()
  const out: { label: string; name: string }[] = []
  for (const name of raw) {
    const label = tagLabel(name)
    if (!label || seen.has(label.toLowerCase())) continue
    seen.add(label.toLowerCase())
    out.push({ label, name })
  }
  return out
}
