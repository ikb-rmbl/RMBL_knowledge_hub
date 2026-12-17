import { describe, it, expect } from 'vitest'
import { jatsToText } from '../lib/jats-text.js'

const ARTICLE = `<article><front><journal-meta><journal-title>Some Journal</journal-title></journal-meta>
<article-meta><title-group><article-title>Marmots &amp; snow</article-title></title-group>
<abstract><p>We studied <italic>Marmota flaviventer</italic>.</p></abstract></article-meta></front>
<body><sec><title>Methods</title><p>Plots at 2,900&#xA0;m<xref rid="r1">1</xref>.</p></sec></body>
<back><ack><p>We thank the RMBL staff.</p></ack>
<ref-list><ref id="r1"><mixed-citation>Smith 2001. Cited paper title.</mixed-citation></ref></ref-list></back></article>`

describe('jatsToText', () => {
  const text = jatsToText(ARTICLE)!

  it('keeps title, abstract, body and acknowledgments', () => {
    expect(text).toContain('Marmots & snow')
    expect(text).toContain('We studied Marmota flaviventer.')
    expect(text).toContain('Methods\nPlots at 2,900 m1.')
    expect(text).toContain('We thank the RMBL staff.')
  })

  it('drops the reference list and journal metadata', () => {
    expect(text).not.toContain('Cited paper title')
    expect(text).not.toContain('Some Journal')
  })

  it('returns null for the stub PMC serves when XML download is not allowed', () => {
    expect(jatsToText('<article><front><article-title>T</article-title></front><!--The publisher of this article does not allow downloading of the full text in XML form.--></article>')).toBeNull()
  })
})
