/**
 * Plain text from a JATS article (the XML PubMed Central and Europe PMC serve).
 *
 * Keeps what search, entity extraction and the funding classifier read: title,
 * abstract, body, and the back matter except the reference list (the
 * acknowledgments and funding statements live there). Returns null when the
 * XML carries no body — PMC answers with a stub when the publisher does not
 * allow XML download.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
}

function block(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, 'i'))
  return m ? m[0] : ''
}

function strip(xml: string): string {
  return decode(
    xml
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(xref|sup|sub|italic|bold|sc|monospace|underline|ext-link|uri|named-content|styled-content)\b[^>]*>/gi, '')
      .replace(/<\/(xref|sup|sub|italic|bold|sc|monospace|underline|ext-link|uri|named-content|styled-content)>/gi, '')
      .replace(/<\/(title|p|sec|caption|td|th|tr|list-item|label|ack|abstract|fn)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function jatsToText(xml: string): string | null {
  const body = block(xml, 'body')
  if (!body) return null
  const title = block(xml, 'article-title')
  const abstract = block(xml, 'abstract')
  const back = block(xml, 'back').replace(/<ref-list[\s>][\s\S]*?<\/ref-list>/gi, ' ')
  return [title, abstract, body, back].map(strip).filter(Boolean).join('\n\n')
}
