import type { Metadata } from 'next'
import Link from 'next/link'
import { getDb } from '../lib/db'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'About — RMBL Knowledge Commons',
  description: 'How the RMBL Knowledge Commons works: data sources, knowledge graph construction, and technical architecture.',
}

export default async function AboutPage() {
  const db = getDb()

  // Fetch live counts for the stats section
  const { rows: counts } = await db.query(`
    SELECT
      (SELECT count(*) FROM publications)::int as publications,
      (SELECT count(*) FROM datasets)::int as datasets,
      (SELECT count(*) FROM documents)::int as documents,
      (SELECT count(*) FROM stories)::int as stories,
      (SELECT count(*) FROM authors WHERE work_count > 0)::int as authors,
      (SELECT count(*) FROM species WHERE publication_count > 0)::int as species,
      (SELECT count(*) FROM concepts)::int as concepts,
      (SELECT count(*) FROM protocols)::int as protocols,
      (SELECT count(*) FROM places WHERE publication_count > 0)::int as places,
      (SELECT count(*) FROM neighborhoods)::int as neighborhoods,
      (SELECT count(*) FROM neighborhoods WHERE primer IS NOT NULL)::int as primers,
      (SELECT count(*) FROM frontiers)::int as frontiers,
      (SELECT count(*) FROM entity_mentions)::int as entity_mentions,
      (SELECT count(*) FROM references_cited)::int as references
  `)
  const c = counts[0]

  return (
    <div className="detail" style={{ maxWidth: '780px' }}>
      <h1>About the Knowledge Commons</h1>

      <p style={{ fontSize: '15px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '24px' }}>
        The RMBL Knowledge Commons is a unified search and discovery platform for environmental research at the{' '}
        <a href="https://www.rmbl.org" target="_blank" rel="noopener noreferrer">Rocky Mountain Biological Laboratory</a>{' '}
        in Gothic, Colorado. It connects scientific publications, community documents, research datasets, news stories,
        and a knowledge graph of species, concepts, protocols, and places studied at one of the longest-running field biology stations in North America.
      </p>

      {/* ===== At a Glance ===== */}
      <div className="detail-section">
        <h2>At a Glance</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '12px', margin: '16px 0' }}>
          {[
            { label: 'Publications', value: c.publications.toLocaleString(), href: '/search?type=publications' },
            { label: 'Datasets', value: c.datasets.toLocaleString(), href: '/search?type=datasets' },
            { label: 'Documents', value: c.documents.toLocaleString(), href: '/search?type=documents' },
            { label: 'Stories', value: c.stories.toLocaleString(), href: '/stories' },
            { label: 'Authors', value: c.authors.toLocaleString(), href: '/authors' },
            { label: 'Species', value: c.species.toLocaleString(), href: '/species' },
            { label: 'Concepts', value: c.concepts.toLocaleString(), href: '/concepts' },
            { label: 'Protocols', value: c.protocols.toLocaleString(), href: '/protocols' },
            { label: 'Places', value: c.places.toLocaleString(), href: '/places' },
            { label: 'Neighborhoods', value: c.neighborhoods.toLocaleString(), href: '/neighborhoods' },
            { label: 'Research Primers', value: c.primers.toLocaleString(), href: '/neighborhoods' },
            { label: 'Frontiers', value: c.frontiers.toLocaleString(), href: '/frontiers' },
            { label: 'Entity Mentions', value: c.entity_mentions.toLocaleString() },
            { label: 'Citation Links', value: c.references.toLocaleString() },
          ].map((stat) => (
            <div key={stat.label} style={{ padding: '12px 16px', background: 'var(--bg-inset)', borderRadius: 'var(--radius)', border: '1px solid var(--border)' }}>
              <div style={{ fontSize: '22px', fontWeight: 700, color: 'var(--accent)' }}>{stat.value}</div>
              {stat.href ? (
                <Link href={stat.href} style={{ fontSize: '13px', color: 'var(--fg-2)', textDecoration: 'none' }}>{stat.label}</Link>
              ) : (
                <div style={{ fontSize: '13px', color: 'var(--fg-2)' }}>{stat.label}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* ===== FAQ Section ===== */}
      <div className="detail-section">
        <h2>Frequently Asked Questions</h2>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>What is the RMBL Knowledge Commons?</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The Knowledge Commons is a search and discovery tool that brings together the scientific output of RMBL and the
            Gunnison Basin into one searchable platform. It includes peer-reviewed publications dating back to 1928,
            community and policy documents from the Sustainable Living Library and the Federal Register, documents
            rescued from RMBL&apos;s legacy website, and research datasets from multiple
            repositories. A knowledge graph connects these resources through shared species, concepts, research methods,
            and geographic locations.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Who is this for?</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The Hub is designed for researchers, students, land managers, community members, and policymakers interested
            in the environmental research and stewardship of the Gunnison Basin. It is equally useful for scientists
            looking for related work and for community members exploring how research connects to local policy issues.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>What are Knowledge Neighborhoods?</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Knowledge Neighborhoods are research communities detected automatically by analyzing the connections in the
            knowledge graph. Using a community-detection algorithm (Louvain), the system identifies clusters of
            tightly connected authors, publications, species, concepts, and places. Each neighborhood represents a
            distinct research theme — from marmot behavioral ecology to watershed biogeochemistry to federal land
            management policy. Many neighborhoods include AI-generated research primers that summarize the key findings
            and cite specific publications.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>What are Research Frontiers?</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Research Frontiers are synthesized boundaries between what scientists know and what they don&apos;t,
            with identifiable paths to push the boundary forward. The system extracts atomic gap-statements
            from neighborhood research primers, clusters them by semantic similarity, and uses a language model
            to weave each cluster into a narrative with context, key questions, barriers, opportunities, and
            concrete actions categorized by category (data, experiment, model, synthesis, framework, etc.) and
            effort tier (near-term, ambitious, major, consortium). Each frontier links back to its contributing
            neighborhoods, source statements, and the strongest concepts, species, places, and protocols
            involved — so you can trace any claim back to the underlying evidence.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>How do I use the API or MCP server?</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The Hub provides a REST API at <code>/api/v1/</code> with endpoints for search, publication detail, entity
            lookup, related works, and more. Add <code>?format=text</code> to any endpoint for LLM-friendly plain text.
            For AI assistants like Claude Desktop, an MCP server is available — see the{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/tree/main/mcp" target="_blank" rel="noopener noreferrer">
              MCP documentation
            </a>{' '}
            for setup instructions. See <a href="/llms.txt">/llms.txt</a> for a machine-readable index of available endpoints.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>How can I help improve the data?</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            <p>Every detail page has a &ldquo;Report an issue&rdquo; link below the title. Click it to flag
            a record that has incorrect data, is a duplicate, is missing information, or has other problems.
            You can describe what&rsquo;s wrong and suggest corrections — no account needed.</p>

            <p style={{ marginTop: '8px' }}>Flags are reviewed by RMBL administrators through the Payload CMS admin panel.
            You can optionally include your email address if you&rsquo;d like to be notified when the issue is resolved.</p>

            <p style={{ marginTop: '8px' }}>For technical issues with the site itself (bugs, broken features),
            please submit an issue on the{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/issues" target="_blank" rel="noopener noreferrer">
              GitHub repository
            </a>.</p>
          </div>
        </details>
      </div>

      {/* ===== AI Integration ===== */}
      <div className="detail-section">
        <h2>AI Integration</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          The Knowledge Commons can be queried by AI assistants via the REST API or the MCP (Model Context Protocol) server.
          This allows tools like Claude Desktop, ChatGPT, and custom scripts to search publications, explore research
          neighborhoods, and access the knowledge graph programmatically.
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>REST API</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p style={{ marginBottom: '12px' }}>
              All API endpoints are at <code>/api/v1/</code> and support <code>?format=text</code> for LLM-friendly plain text.
              See <a href="/llms.txt">/llms.txt</a> for a complete list. Examples:
            </p>
            <pre style={{ fontSize: '13px', lineHeight: 1.5, padding: '12px 16px', background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'auto' }}>
{`# Search for publications about alpine pollination
curl "https://rmblknowledgecommons.org/api/v1/search?q=alpine+pollination&format=text"

# Get publication details
curl "https://rmblknowledgecommons.org/api/v1/publications/13?format=text"

# Explore a research neighborhood with primer
curl "https://rmblknowledgecommons.org/api/v1/neighborhoods/620?format=text"

# Look up a species
curl "https://rmblknowledgecommons.org/api/v1/entities/species/8426?format=text"

# Find related works
curl "https://rmblknowledgecommons.org/api/v1/related/publications/13?format=text"`}
            </pre>
          </div>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>MCP Server for Claude Desktop (recommended)</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p style={{ marginBottom: '12px' }}>
              The easiest way to connect: add the Knowledge Commons as a <strong>Custom Connector</strong> in Claude Desktop.
              No installation required — just a URL.
            </p>

            <p style={{ marginBottom: '8px' }}>
              <strong>Option A: Remote connector (no install):</strong>
            </p>
            <ol style={{ paddingLeft: '20px', marginBottom: '12px' }}>
              <li>Open Claude Desktop &rarr; <strong>Settings &rarr; Connectors</strong></li>
              <li>Click <strong>Add custom connector</strong></li>
              <li>Enter URL: <code>https://rmblknowledgecommons.org/api/mcp</code></li>
              <li>10 Knowledge Commons tools are immediately available</li>
            </ol>

            <p style={{ marginBottom: '8px' }}>
              <strong>Option B: Local server (for development):</strong>
            </p>
            <pre style={{ fontSize: '13px', lineHeight: 1.5, padding: '12px 16px', background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'auto' }}>
{`git clone https://github.com/ikb-rmbl/RMBL_knowledge_hub.git
cd RMBL_knowledge_hub/mcp
npm install && npm run build`}
            </pre>
            <p style={{ marginTop: '8px', marginBottom: '8px' }}>
              Then add to Claude Desktop config (<code>~/Library/Application Support/Claude/claude_desktop_config.json</code>):
            </p>
            <pre style={{ fontSize: '13px', lineHeight: 1.5, padding: '12px 16px', background: 'var(--bg-inset)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'auto' }}>
{`{
  "mcpServers": {
    "rmbl-knowledge-commons": {
      "command": "node",
      "args": ["/path/to/RMBL_knowledge_hub/mcp/dist/index.js"],
      "env": {
        "RMBL_API_URL": "https://rmblknowledgecommons.org"
      }
    }
  }
}`}
            </pre>

            <p style={{ marginTop: '12px', marginBottom: '8px' }}>
              <strong>Try asking:</strong>
            </p>
            <ul style={{ paddingLeft: '20px' }}>
              <li>&ldquo;Search for publications about marmot hibernation at RMBL&rdquo;</li>
              <li>&ldquo;What is research neighborhood 620 about?&rdquo;</li>
              <li>&ldquo;Find works related to publication 13&rdquo;</li>
              <li>&ldquo;Look up the species Marmota flaviventer&rdquo;</li>
            </ul>

            <p style={{ marginTop: '12px', fontSize: '13px', color: 'var(--fg-3)' }}>
              <strong>Note:</strong> The MCP server currently supports Claude Desktop and other clients that use the
              Streamable HTTP transport. OpenAI/ChatGPT requires the older SSE transport with long-lived connections,
              which is not compatible with our serverless hosting. We plan to add OpenAI support when they adopt
              the Streamable HTTP standard. In the meantime, ChatGPT users can access the same data via
              the <a href="/llms.txt" style={{ color: 'var(--accent)' }}>REST API</a> with <code>?format=text</code>.
            </p>
          </div>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Available MCP Tools</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', overflow: 'auto' }}>
            <table style={{ fontSize: '13px', borderCollapse: 'collapse', width: '100%', maxWidth: '65ch' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-strong)' }}>
                  <th style={{ textAlign: 'left', padding: '8px 12px', fontWeight: 600 }}>Tool</th>
                  <th style={{ textAlign: 'left', padding: '8px 12px', fontWeight: 600 }}>Description</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['search_rmbl', 'Full-text search across all collections'],
                  ['get_publication', 'Publication detail with authors, abstract, entities, citations'],
                  ['get_dataset', 'Dataset detail with creators and entities'],
                  ['get_document', 'Document detail with entities and stakeholders'],
                  ['get_entity', 'Entity lookup (species, concept, protocol, place, stakeholder)'],
                  ['find_related', 'Related works via semantic similarity, shared entities, co-authorship, citations'],
                  ['explore_neighborhood', 'Research neighborhood detail with primer'],
                  ['list_neighborhoods', 'Browse or search 146 research neighborhoods'],
                  ['get_frontier', 'Research frontier detail: key questions (with verbatim primary-paper cites), data gaps, currency state, contributing neighborhoods'],
                  ['list_frontiers', 'Browse or search paper-grounded research frontiers (sortable by breadth/leverage)'],
                ].map(([tool, desc]) => (
                  <tr key={tool} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '6px 12px', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{tool}</td>
                    <td style={{ padding: '6px 12px', color: 'var(--fg-2)' }}>{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      {/* ===== Futures methodology ===== */}
      <div className="detail-section" id="futures-methodology">
        <h2>Futures methodology — how the scenarios and stories were made</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          The <Link href="/futures" style={{ color: 'var(--rmbl-orange-deep)' }}>Futures</Link> collection is a set of <strong>planning artifacts</strong>, not forecasts or RMBL institutional commitments. They are produced through a pipeline that pairs a human-authored specification with an AI model that drafts the prose.
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>The specification</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The Future Scenarios Framework (currently v0.16, version-controlled at{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/specification/Future_scenarios_framework.md" style={{ color: 'var(--rmbl-orange-deep)' }}>specification/Future_scenarios_framework.md</a>)
            sets the rules: what a scenario is, what fields it must include, what register the prose should be in, what is forbidden, and how multiple scenarios within a set must be distinguishable from each other. Each scenario starts as a structured YAML entry with a distinguishing thesis, a magnitude bracket, a frontier portfolio, and (for upside/downside sets) the favorable or unfavorable conditions it depends on. RMBL staff write these inputs.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>The drafting</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Claude Opus drafts each scenario by reading the spec sections, the YAML inputs, the RMBL institutional grounding, the candidate research frontiers from the Commons, and the existing era primers. The model&apos;s output is the prose body of each scenario .md file. Stories are drafted the same way against a separate story-prompt that reads the scenario as context plus a linked Commons frontier the protagonist is pushing.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Three sets: central, upside, downside</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The central set (<code>centennial-2027</code>, twelve scenarios) is contingency-honest about realistic-bracket campaign outcomes — each scenario names what would invalidate it and what other scenarios exist as alternatives. The upside companion set (<code>centennial-2027-upside</code>, three scenarios) explores what becomes possible when several favorable conditions stack. The downside companion set (<code>centennial-2027-downside</code>, three scenarios) explores what becomes the texture when unfavorable conditions stack. Each set has its own forbidden-pattern rules — the upside set must avoid utopian register, the downside set must avoid collapse register.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Stories as companions, not documentary</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Each scenario has at least one companion story — short literary fiction (1,400–1,600 words) grounded in the scenario. Characters are fictional roles, not real RMBL staff or guest scientists. The fictional voice helps readers inhabit possibilities at a register the strategic-planning artifacts cannot reach.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Provenance and version control</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Every scenario and story page shows when it was generated, against which framework version, by which model. The source <code>.md</code> file is linked from each detail page. All artifacts are version-controlled in git; they evolve with the framework. Re-running the pipeline against an updated spec produces a new version stamp without overwriting the prior one.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>View the actual prompts</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The prompt templates that Claude Opus receives live in the generation scripts:{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/generate-scenarios.ts#L86" style={{ color: 'var(--rmbl-orange-deep)' }}>scenario prompt</a>,{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/generate-stories.ts#L118" style={{ color: 'var(--rmbl-orange-deep)' }}>story prompt</a>. Each is the full text the model sees, including the spec sections, the YAML inputs, the institutional grounding, and the frontier context. Reading them is the most direct way to verify what the model was asked to do.
          </p>
        </details>
      </div>

      {/* ===== Neighborhood primers methodology ===== */}
      <div className="detail-section" id="neighborhood-primers-methodology">
        <h2>Neighborhood primers — how the research-neighborhood summaries were made</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          The research primer at the top of each{' '}
          <Link href="/neighborhoods" style={{ color: 'var(--rmbl-orange-deep)' }}>knowledge neighborhood</Link>{' '}
          is an AI-synthesized literature-review-style narrative. The neighborhood itself is detected algorithmically (Louvain community detection over the knowledge graph); the primer is then drafted by Claude Opus from the publications, datasets, and documents that landed in the neighborhood.
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Inputs the model sees</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The prompt assembles a tiered context: ~15 landmark publications (abstracts + key findings), ~15 frontier publications from the last few years, ~60 breadth publications (one finding each), plus all linked concepts with definitions. For policy-flavored neighborhoods, a parallel prompt includes management documents and federal-register notices. The prompt asks for citation-grounded prose — every claim should be traceable to a specific publication in the input.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>How to read it</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            A primer is a synthesized map of what is in this neighborhood and how the work connects, not a peer-reviewed literature review. The cited publications are real and grounded in the Commons; the synthesis itself is the model&apos;s reading. Verification is a click away — every citation links to the publication&apos;s detail page.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>View the actual prompt</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The exact prompt templates Claude Opus receives live in{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/generate-primers.ts#L42-L142" style={{ color: 'var(--rmbl-orange-deep)' }}>generate-primers.ts</a>{' '}
            (RESEARCH_PROMPT at L42, POLICY_PROMPT at L85). Reading them is the most direct way to verify what the model was asked to do.
          </p>
        </details>
      </div>

      {/* ===== Era primers methodology ===== */}
      <div className="detail-section" id="era-primers-methodology">
        <h2>Era primers — how the period summaries were made</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          Each entry in the <Link href="/eras" style={{ color: 'var(--rmbl-orange-deep)' }}>Eras</Link> collection has an AI-synthesized period primer summarizing the dominant research questions, methods, and findings during that window. Two prompt registers are used: one for decade-or-bucket eras and one for the century-scale primer.
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Inputs the model sees</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The prompt assembles publications and documents whose year falls in the era&apos;s window, ranked by citation count and topic-distinctiveness. The model is asked to characterize the period&apos;s questions and methods without pretending to be authoritative — to surface trends, not write a history.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>How to read it</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Read it as a synthesized characterization of a research period, not as an authoritative history. The publications cited are real and linked; the period framing — what was distinctive, what shifted — is the model&apos;s reading of the corpus.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>View the actual prompt</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The exact prompt templates Claude Opus receives live in{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/generate-era-primers.ts#L87-L153" style={{ color: 'var(--rmbl-orange-deep)' }}>generate-era-primers.ts</a>{' '}
            (PROMPT at L87, PROMPT_CENTURY at L154 for the century-scale variant).
          </p>
        </details>
      </div>

      {/* ===== Frontier syntheses methodology ===== */}
      <div className="detail-section" id="frontier-syntheses-methodology">
        <h2>Frontier syntheses — how the knowledge boundaries were named</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          Each entry in the <Link href="/frontiers" style={{ color: 'var(--rmbl-orange-deep)' }}>Frontiers</Link> collection is an AI-synthesized articulation of a knowledge boundary — a coherent gap between what scientists know and what they don&apos;t. The default view shows <strong>paper-grounded frontiers</strong>: every key question and data gap on a grounded frontier cites at least one primary paper with a verbatim snippet you can verify, and the system periodically asks the LLM whether newer literature has addressed each open question (the &ldquo;currency&rdquo; tag on each item).
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>The grounded pipeline</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Five stages: (1) per neighborhood, the LLM reads top papers and emits atomic frontier statements, each with a verbatim cite snippet — statements that can&apos;t be grounded in source text are dropped; (2) the statements are embedded with Voyage AI and clustered by greedy-centroid similarity with recency weighting; (3) the LLM synthesizes each cluster into a named frontier with key questions and data gaps that carry the verbatim cite snippets through; (4) the frontier loads to the DB with snapshot history; (5) a currency-validation pass asks per question whether newer papers in the same neighborhoods have addressed it.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Legacy frontiers (toggle)</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            An earlier (&ldquo;legacy&rdquo;) set of 98 frontiers was synthesized from neighborhood-primer prose rather than direct paper grounding. Those are kept in the DB because they anchor the downstream planning corpus, but they&apos;re hidden from the default <Link href="/frontiers" style={{ color: 'var(--rmbl-orange-deep)' }}>/frontiers</Link> view; surface them with the <em>Include legacy</em> filter chip.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>How to read it</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Read a frontier as a synthesized articulation of where the literature points toward a knowledge boundary, not as an authoritative research agenda. Click any cite chip on a key question to open the source paper and verify the snippet word-for-word. The contributing neighborhoods are listed so you can trace the frontier back to its evidence base.
          </p>
        </details>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>View the actual prompts</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            The grounded extractor lives in{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/extract-frontiers-grounded.ts" style={{ color: 'var(--rmbl-orange-deep)' }}>extract-frontiers-grounded.ts</a>, the synthesizer in{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/synthesize-frontiers-grounded.ts" style={{ color: 'var(--rmbl-orange-deep)' }}>synthesize-frontiers-grounded.ts</a>, and the currency validator in{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/validate-frontier-currency.ts" style={{ color: 'var(--rmbl-orange-deep)' }}>validate-frontier-currency.ts</a>. Full design spec:{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/specification/grounded-frontiers-design.md" style={{ color: 'var(--rmbl-orange-deep)' }}>grounded-frontiers-design.md</a>.
          </p>
        </details>
      </div>

      {/* ===== Frontier planning methodology ===== */}
      <div className="detail-section" id="planning-clusters-methodology">
        <h2>Frontier planning — cluster and theme syntheses</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          The frontier planning pipeline produces several layers of AI-synthesized content that surface in board and leadership planning conversations rather than in the public detail pages — cluster descriptions of related planning items, cross-lens theme syntheses, and long-reach opportunity statements that draw across themes.
        </p>

        <details style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Cluster descriptions</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Each cluster of related planning items (actions, questions, data gaps, barriers, or impacts) gets a title and summary synthesized by Claude Opus. View the prompt:{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/describe-frontier-planning-clusters.ts#L45" style={{ color: 'var(--rmbl-orange-deep)' }}>describe-frontier-planning-clusters.ts</a>.
          </p>
        </details>

        <details id="planning-themes-methodology" style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Cross-lens theme syntheses</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            Second-order Louvain over cluster descriptions surfaces twelve cross-lens themes. Each gets an invitational opportunity statement synthesized for planning conversation. View the prompt:{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/describe-planning-themes.ts#L44" style={{ color: 'var(--rmbl-orange-deep)' }}>describe-planning-themes.ts</a>.
          </p>
        </details>

        <details id="long-reach-opportunities-methodology" style={{ marginBottom: '12px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Long-reach opportunities</summary>
          <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 12px', maxWidth: '65ch' }}>
            A final cross-theme synthesis stage surfaces strategic opportunities that scale beyond the basin. View the prompt:{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/blob/main/scripts/synthesize-long-reach-opportunities.ts#L30" style={{ color: 'var(--rmbl-orange-deep)' }}>synthesize-long-reach-opportunities.ts</a>.
          </p>
        </details>
      </div>

      {/* ===== Technical Deep-Dive ===== */}
      <div className="detail-section">
        <h2>Technical Deep-Dive</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '16px', maxWidth: '65ch' }}>
          The sections below describe how data flows into the Knowledge Commons and how the knowledge graph is constructed.
        </p>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Data Sources</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p><strong>Publications</strong> are sourced from the RMBL publications database, with additional
            discovery via OpenAlex and CrossRef. Each record is enriched with metadata from CrossRef (authors, DOIs,
            abstracts, citation counts) and Unpaywall (open access links). Full text is extracted from PDFs using
            pdftotext with OCR fallback via Tesseract.</p>

            <p style={{ marginTop: '12px' }}><strong>Datasets</strong> are discovered from eight repository sources including
            EDI, DataONE, Dryad, Zenodo, USGS ScienceBase, Pangaea, NCBI, and Figshare. Each dataset is enriched with
            EML/DataCite metadata including temporal and spatial coverage, creator information, and licensing.</p>

            <p style={{ marginTop: '12px' }}><strong>Documents</strong> come from three sources. The Sustainable Living
            Library is a collection of community and policy documents relevant to the Gunnison Basin, including management
            plans, environmental impact statements, water quality reports, and local planning documents. Federal Register
            notices cover federal rulemaking that affects the basin. The legacy rmbl.org website (2000–2014), lost in a
            site crash and recovered from the Internet Archive&apos;s Wayback Machine, contributes RMBL newsletters,
            species checklists, identification keys, course syllabi, and field-station history. Each document&apos;s page
            names its source, and rescued pages link to the archived original.</p>

            <p style={{ marginTop: '12px' }}><strong>Stories</strong> are news articles about RMBL and the Gunnison Basin
            from local newspapers (Crested Butte News, Gunnison Country Times) and national/international outlets via
            LexisNexis. Full text is stored for search indexing and entity extraction but is not displayed on detail pages
            to respect copyright. Each story links to its original source when available.</p>
          </div>
        </details>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Author Deduplication</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p>Authors are deduplicated across all collections using a two-phase process. First, authors with matching
            ORCID identifiers are merged. Then, authors sharing the same family name are compared by given name initials,
            with checks to prevent false merges when middle initials differ (e.g., &ldquo;R. J. Smith&rdquo; is kept separate from
            &ldquo;R. A. Smith&rdquo;). Author ordering on publications is repaired from CrossRef metadata to ensure
            correct first-author attribution.</p>
          </div>
        </details>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Entity Extraction &amp; Knowledge Graph</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p>Entities (species, concepts, protocols, places, and stakeholders) are extracted from publication and
            document full text using Claude vision models (VLM extraction). Each entity mention is linked to its source
            item with a confidence score and extraction method. Entities are then deduplicated using embedding-based
            clustering (Voyage AI voyage-4, 1024 dimensions) with type-specific similarity thresholds.</p>

            <p style={{ marginTop: '12px' }}>Species names are validated against the ITIS (Integrated Taxonomic
            Information System) database. Places are enriched with coordinates from GNIS (Geographic Names Information
            System) and organized into a parent-child hierarchy.</p>

            <p style={{ marginTop: '12px' }}>The resulting knowledge graph has {c.entity_mentions.toLocaleString()} entity
            mentions linking items to entities, plus {c.references.toLocaleString()} citation references with internal
            cross-links between publications.</p>
          </div>
        </details>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Community Detection &amp; Primers</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p>Knowledge Neighborhoods are detected using the Louvain community detection algorithm on the unified
            knowledge graph. The graph includes all entities and items as nodes, with edges from co-occurrence in
            publications, co-authorship, and citations. Edge weights are boosted for structural relationships
            (co-authorship &times;5, citations &times;3) to ensure that social and citation structure drives community
            boundaries rather than just shared terminology.</p>

            <p style={{ marginTop: '12px' }}>Research primers are generated for the largest neighborhoods using Claude
            (Opus model) with tiered context assembly: landmark papers (full abstracts + key findings), frontier
            papers (2020+), breadth papers (single best finding each), and entity context (species, concepts, methods,
            places). Each primer includes parenthetical citations linked to specific publications in the Hub. Policy-focused
            neighborhoods receive primers with document citations instead.</p>
          </div>
        </details>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Search &amp; Similarity</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p>Full-text search uses PostgreSQL tsvector with weighted ranking (title &gt; abstract &gt; full text) and
            stemmed query matching. Search results include highlighted snippets via ts_headline.</p>

            <p style={{ marginTop: '12px' }}>Related works are found using four signals: semantic similarity (pgvector
            cosine distance on Voyage AI embeddings), shared entity mentions (at least 3 shared entities), co-authorship
            (shared authors across publications), and citation links (from the references_cited table). Signals are
            merged with a multi-signal bonus for items connected by multiple pathways.</p>
          </div>
        </details>

        <details style={{ marginBottom: '16px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '15px', padding: '8px 0' }}>Technology Stack</summary>
          <div style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', padding: '4px 0 16px', maxWidth: '65ch' }}>
            <p>The Knowledge Commons is built with Next.js and Payload CMS on PostgreSQL with pgvector. Graph visualizations
            use Sigma.js (WebGL). The data pipeline is a set of TypeScript scripts for scraping, enrichment, entity
            extraction, and graph construction. Vector embeddings are generated by Voyage AI (voyage-4, 1024 dimensions).
            The site is hosted on Vercel with the database on Neon (serverless PostgreSQL).</p>

            <p style={{ marginTop: '12px' }}>The project is open source at{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub" target="_blank" rel="noopener noreferrer">
              github.com/ikb-rmbl/RMBL_knowledge_hub
            </a>.</p>
          </div>
        </details>
      </div>

      {/* ===== Feedback ===== */}
      <div className="detail-section">
        <h2>Feedback &amp; Contact</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', marginBottom: '12px', maxWidth: '65ch' }}>
          The Knowledge Commons is an evolving platform and we welcome feedback from the community. If you notice
          missing publications, incorrect data, broken links, or have ideas for new features, there are two ways
          to get in touch:
        </p>
        <ul style={{ fontSize: '14px', lineHeight: 1.9, color: 'var(--fg-2)', paddingLeft: '20px', maxWidth: '65ch' }}>
          <li>
            <strong>Report an issue on GitHub:</strong>{' '}
            <a href="https://github.com/ikb-rmbl/RMBL_knowledge_hub/issues" target="_blank" rel="noopener noreferrer">
              github.com/ikb-rmbl/RMBL_knowledge_hub/issues
            </a>
            {' '}&mdash; best for bug reports, data corrections, and feature requests.
          </li>
          <li>
            <strong>Contact the developer:</strong>{' '}
            Ian Breckheimer &mdash;{' '}
            <a href="mailto:ikb@rmbl.org">ikb@rmbl.org</a>
          </li>
        </ul>
      </div>

      {/* ===== Acknowledgments ===== */}
      <div className="detail-section">
        <h2>Acknowledgments</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.7, color: 'var(--fg-2)', maxWidth: '65ch' }}>
          The RMBL Knowledge Commons was developed with support from the Clark Family Foundation.
          Built by <a href="https://www.rmbl.org" target="_blank" rel="noopener noreferrer">RMBL</a> using
          data from CrossRef, OpenAlex, Unpaywall, ITIS, GNIS, and multiple data repositories.
        </p>
      </div>
    </div>
  )
}
