import type { Metadata } from 'next'
import Link from 'next/link'
import { getDb } from '../lib/db'
import PublicationsMetricsChart, { type MetricsSeries } from '../components/PublicationsMetricsChart'
import { SHOW_STUDENT_AUTHOR_SERIES } from '../lib/feature-flags'
import { getAnnualReporting, PEER_REVIEWED, reportingListUrl, STUDENT_AUTHORS_SQL, STUDENT_PUBS_SQL, type ReportingRow } from '@/services/reporting-metrics'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Research Metrics — RMBL Knowledge Commons',
  description:
    'RMBL research output over time: all research outputs (papers + datasets), peer-reviewed RMBL research, student work, and REU publications.',
}

// RMBL was founded in 1928; earlier "years" in the data are entry errors.
const YEAR_MIN = 1928

// Peer-reviewed publication types — the primary metric. Theses and student
// papers are reported separately (they inflate raw publication counts).

// Colors validated for both site surfaces (dataviz palette checks, light+dark).
// 'all' is a deliberate de-emphasis gray context line, drawn first so the
// colored series sit on top; the rose↔green CVD floor-band pair is covered by
// direct labels + the table view (required secondary encoding).
const SERIES_META = [
  { key: 'all', label: 'All research outputs', color: '#7d7a70' },
  { key: 'peer', label: 'Peer-reviewed (RMBL research)', color: '#0f7d9e' },
  { key: 'students_theses', label: 'Student papers & theses', color: '#5e8b2f' },
  { key: 'datasets', label: 'Datasets', color: '#c05a6e' },
  { key: 'student', label: 'Peer-reviewed w/ student authors', color: '#F05028' },
  { key: 'reu', label: 'Peer-reviewed w/ REU authors', color: '#9a4ec4' },
] as const

export default async function MetricsPage() {
  const db = getDb()

  const [{ rows: perYear }, { rows: [totals] }, { rows: datasetsPerYear }, { rows: [reuse] }, { rows: reusePerYear }, reporting] = await Promise.all([
    db.query(`
      SELECT p.year::int AS year,
             count(*)::int AS pubs_all,
             count(*) FILTER (WHERE p.rmbl_research = 'yes' AND p.publication_type IN ${PEER_REVIEWED})::int AS peer,
             count(*) FILTER (WHERE p.publication_type IN ('student_paper', 'thesis'))::int AS students_theses,
             count(*) FILTER (WHERE sp.has_student)::int AS student,
             count(*) FILTER (WHERE sp.has_reu)::int AS reu
      FROM publications p
      -- Same student-authorship definition as the Annual reporting table.
      LEFT JOIN (${STUDENT_PUBS_SQL}) sp ON sp.publication_id = p.id
      WHERE p.year >= $1 AND p.year <= extract(year FROM now())::int
      GROUP BY p.year ORDER BY p.year
    `, [YEAR_MIN]),
    db.query(`
      SELECT
        (SELECT count(*) FROM publications)::int AS total,
        (SELECT count(*) FROM publications WHERE rmbl_research = 'yes' AND publication_type IN ${PEER_REVIEWED})::int AS peer,
        (SELECT count(*) FROM publications WHERE publication_type IN ('student_paper', 'thesis'))::int AS students_theses,
        (SELECT count(*) FROM publications WHERE rmbl_research IS NULL)::int AS unreviewed,
        (SELECT count(*) FROM (${STUDENT_PUBS_SQL}) x WHERE has_student)::int AS student_pubs,
        (SELECT count(DISTINCT person) FROM (${STUDENT_AUTHORS_SQL}) x)::int AS student_authors,
        (SELECT count(*) FROM (${STUDENT_PUBS_SQL}) x WHERE has_reu)::int AS reu_pubs,
        (SELECT count(DISTINCT person) FROM (${STUDENT_AUTHORS_SQL}) x WHERE reu)::int AS reu_authors,
        (SELECT count(*) FROM datasets)::int AS datasets_total
    `),
    db.query(
      `SELECT publication_year::int AS year, count(*)::int AS n
       FROM datasets WHERE publication_year >= $1 AND publication_year <= extract(year FROM now())::int
       GROUP BY 1 ORDER BY 1`,
      [YEAR_MIN],
    ),
    // FAIR R-rate — official denominator: RMBL-origin datasets WITH a DOI
    // (untracked-without-DOI ≠ not re-used; see specification/dataset-reuse-design.md)
    db.query(`
      SELECT
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'yes')::int AS rmbl_datasets,
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'no')::int AS reference_datasets,
        (SELECT count(*) FROM datasets WHERE rmbl_origin IS NULL)::int AS unreviewed_datasets,
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'yes' AND doi IS NOT NULL)::int AS doi_denominator,
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'yes' AND doi IS NOT NULL AND reuse_independent)::int AS independent,
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'yes' AND doi IS NOT NULL
           AND publication_year <= extract(year FROM now())::int - 5)::int AS aged_denominator,
        (SELECT count(*) FROM datasets WHERE rmbl_origin = 'yes' AND doi IS NOT NULL AND reuse_independent
           AND publication_year <= extract(year FROM now())::int - 5)::int AS aged_independent,
        (SELECT count(DISTINCT e.dataset_id) FROM dataset_reuse_events e
           JOIN datasets d ON d.id = e.dataset_id
           WHERE e.use_class = 'data_used' AND e.independence = 'independent'
             AND d.rmbl_origin = 'yes' AND d.doi IS NOT NULL)::int AS verified
    `),
    db.query(`
      SELECT e.citing_year::int AS year,
             count(*) FILTER (WHERE e.independence = 'independent')::int AS independent,
             count(*) FILTER (WHERE e.independence IN ('same_group', 'collaborators'))::int AS own_group
      FROM dataset_reuse_events e
      JOIN datasets d ON d.id = e.dataset_id
      WHERE d.rmbl_origin = 'yes' AND d.doi IS NOT NULL
        AND e.confidence > 0 AND e.citing_year IS NOT NULL
        AND e.citing_year >= 2000 AND e.citing_year <= extract(year FROM now())::int
      GROUP BY 1 ORDER BY 1
    `),
    getAnnualReporting(db),
  ])
  const thisYear = new Date().getFullYear()

  const dsByYear = new Map<number, number>(datasetsPerYear.map((r: any) => [r.year, r.n]))
  const allYears = [...new Set([...perYear.map((r: any) => r.year), ...dsByYear.keys()])].sort()
  const yearMax = allYears.length > 0 ? allYears[allYears.length - 1] : new Date().getFullYear()
  const yearMin = allYears.length > 0 ? allYears[0] : YEAR_MIN

  const pubRow = new Map<number, any>(perYear.map((r: any) => [r.year, r]))
  const valueFor = (key: string, year: number): number => {
    const r = pubRow.get(year)
    if (key === 'all') return (r?.pubs_all ?? 0) + (dsByYear.get(year) ?? 0)
    if (key === 'datasets') return dsByYear.get(year) ?? 0
    return r?.[key] ?? 0
  }

  const haveReuData = totals.reu_pubs > 0

  // FAIR re-use tiles + series (official DOI'd RMBL-origin denominator)
  const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')
  const reuseTiles = [
    { label: 'Independently re-used', value: pct(reuse.independent, reuse.doi_denominator), note: `${reuse.independent} of ${reuse.doi_denominator} DOI'd RMBL datasets` },
    { label: 'Re-used (5+ yrs old)', value: pct(reuse.aged_independent, reuse.aged_denominator), note: `${reuse.aged_independent} of ${reuse.aged_denominator} published 5+ years ago` },
    { label: 'Verified data use', value: reuse.verified.toLocaleString(), note: 'independent teams whose citation context confirms the data was used' },
  ]
  // separate chart, so palette slots restart — teal for the headline series,
  // gray for the deliberate own-group context line (drawn first, sits under)
  const reuseSeries: MetricsSeries[] = [
    { key: 'own_group', label: 'Creators & collaborators', color: '#7d7a70',
      values: Object.fromEntries(reusePerYear.map((r: any) => [r.year, r.own_group])) },
    { key: 'independent', label: 'Independent re-use', color: '#0f7d9e',
      values: Object.fromEntries(reusePerYear.map((r: any) => [r.year, r.independent])) },
  ]
  const reuseYears = reusePerYear.map((r: any) => r.year)
  const reuseYearMin = reuseYears.length ? reuseYears[0] : 2000
  const reuseYearMax = reuseYears.length ? reuseYears[reuseYears.length - 1] : new Date().getFullYear()
  const series: MetricsSeries[] = SERIES_META
    // hide the REU series until roster data exists — a flat zero line is noise
    .filter((m) => m.key !== 'reu' || haveReuData)
    // student-author series hidden until tagging improves (see feature-flags.ts)
    .filter((m) => m.key !== 'student' || SHOW_STUDENT_AUTHOR_SERIES)
    .map((m) => ({
      ...m,
      values: Object.fromEntries(allYears.map((y) => [y, valueFor(m.key, y)])),
    }))

  const tiles = [
    { label: 'All research outputs', value: (totals.total + totals.datasets_total).toLocaleString(), note: `${totals.total.toLocaleString()} papers + ${totals.datasets_total.toLocaleString()} datasets, all provenances` },
    { label: 'Peer-reviewed publications', value: totals.peer.toLocaleString(), note: `RMBL research · ${totals.unreviewed} awaiting review` },
    { label: 'RMBL datasets', value: reuse.rmbl_datasets.toLocaleString(), note: `of ${totals.datasets_total.toLocaleString()} total · ${reuse.reference_datasets} reference · ${reuse.unreviewed_datasets} unreviewed` },
    { label: 'Student papers & theses', value: totals.students_theses.toLocaleString(), note: 'reported separately' },
    { label: 'Pubs with student authors', value: totals.student_pubs.toLocaleString(), note: `${totals.student_authors.toLocaleString()} undergraduate-program authors` },
    { label: 'Pubs with REU authors', value: haveReuData ? totals.reu_pubs.toLocaleString() : '—', note: haveReuData ? `${totals.reu_authors.toLocaleString()} REU authors · roster ends 2020` : 'awaiting REU cohort roster' },
  ]

  return (
    <div className="detail" style={{ maxWidth: '960px' }}>
      <h1>Research Metrics</h1>
      <p style={{ color: 'var(--fg-2)', maxWidth: '68ch' }}>
        RMBL research output over time — papers and datasets.
        <strong> Peer-reviewed publications from RMBL research are the primary metric</strong>;
        student papers and theses are reported separately, and &ldquo;all research
        outputs&rdquo; counts every paper and dataset in the Commons regardless of
        provenance. Datasets are split by provenance: RMBL/Gunnison Basin data vs. external
        reference datasets researchers use. Student authorship counts undergraduates from
        RMBL&rsquo;s summer program on peer-reviewed papers (see Annual reporting below).
      </p>

      {/* KPI row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', margin: '20px 0 28px' }}>
        {tiles.map((t) => (
          <div key={t.label} style={{ background: 'var(--color-surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '14px 16px' }}>
            <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--fg-1)', lineHeight: 1.1 }}>{t.value}</div>
            <div style={{ fontSize: '13px', color: 'var(--fg-2)', marginTop: '4px' }}>{t.label}</div>
            {t.note && <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '2px' }}>{t.note}</div>}
          </div>
        ))}
      </div>

      <AnnualReporting rows={reporting} thisYear={thisYear} />

      <div className="detail-section">
        <h2 style={{ margin: 0 }}>Data re-use — the R in FAIR</h2>
        <p style={{ color: 'var(--fg-2)', maxWidth: '68ch', marginTop: '8px' }}>
          Evidence that RMBL datasets are re-used by research groups <strong>independent</strong> of
          their creators (no shared authors, no co-authorship ties), from formal data citations
          plus citations of companion papers whose context indicates the data itself was used.
          Denominator: RMBL-origin datasets with a DOI — datasets without one cannot be tracked
          externally. All figures are lower bounds; teaching, agency, and field use leave no
          citation trace.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', margin: '16px 0 8px' }}>
          {reuseTiles.map((t) => (
            <div key={t.label} style={{ background: 'var(--color-surface)', border: '1px solid var(--border)', borderRadius: '8px', padding: '14px 16px' }}>
              <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--fg-1)', lineHeight: 1.1 }}>{t.value}</div>
              <div style={{ fontSize: '13px', color: 'var(--fg-2)', marginTop: '4px' }}>{t.label}</div>
              {t.note && <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '2px' }}>{t.note}</div>}
            </div>
          ))}
        </div>

        {reuseSeries.length > 0 && (
          <>
            <h3 style={{ marginTop: '20px', marginBottom: '4px' }}>Re-use events by citing year</h3>
            <PublicationsMetricsChart series={reuseSeries} yearMin={reuseYearMin} yearMax={reuseYearMax} />
            <details style={{ marginTop: '12px' }}>
              <summary style={{ cursor: 'pointer', fontSize: '14px', color: 'var(--fg-2)' }}>Data table</summary>
              <div style={{ overflowX: 'auto', marginTop: '8px' }}>
                <table style={{ borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr>
                      <th style={{ padding: '4px 10px', borderBottom: '1px solid var(--border)', textAlign: 'left' }}>Year</th>
                      <th style={{ padding: '4px 10px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>Independent</th>
                      <th style={{ padding: '4px 10px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>Creators &amp; collaborators</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reusePerYear.map((r: any) => (
                      <tr key={r.year}>
                        <td style={{ padding: '3px 10px' }}>{r.year}</td>
                        <td style={{ padding: '3px 10px', textAlign: 'right' }}>{r.independent}</td>
                        <td style={{ padding: '3px 10px', textAlign: 'right' }}>{r.own_group}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </div>

      <div className="detail-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ margin: 0 }}>Research outputs per year</h2>
          {/* A CSV download from a route handler, not a page. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/metrics/csv" style={{ fontSize: '13px', color: 'var(--accent)' }}>Download CSV</a>
        </div>
        <div style={{ marginTop: '16px' }}>
          <PublicationsMetricsChart series={series} yearMin={yearMin} yearMax={yearMax} />
        </div>

        {/* Table view — every charted value reachable without hovering */}
        <details style={{ marginTop: '16px' }}>
          <summary style={{ cursor: 'pointer', fontSize: '14px', color: 'var(--fg-2)' }}>Data table</summary>
          <div style={{ overflowX: 'auto', marginTop: '8px' }}>
            <table style={{ borderCollapse: 'collapse', fontSize: '13px' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '4px 12px 4px 0', borderBottom: '1px solid var(--border)' }}>Year</th>
                  {series.map((s) => (
                    <th key={s.key} style={{ textAlign: 'right', padding: '4px 12px', borderBottom: '1px solid var(--border)' }}>{s.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allYears.slice().reverse().map((y) => (
                  <tr key={y}>
                    <td style={{ padding: '3px 12px 3px 0' }}>{y}</td>
                    {series.map((s) => (
                      <td key={s.key} style={{ textAlign: 'right', padding: '3px 12px' }}>
                        {s.key === 'peer' && valueFor(s.key, y) > 0
                          ? <Link prefetch={false} href={reportingListUrl(y, 'peerReviewed')}>{valueFor(s.key, y)}</Link>
                          : valueFor(s.key, y)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      <p style={{ fontSize: '13px', color: 'var(--color-text-muted)', maxWidth: '68ch' }}>
        Review queue: <Link href="/search?type=publications">discovered publications</Link> without an
        RMBL-research determination are triaged in the admin panel, as are papers whose SFA/SAIL
        status is not yet classified.
      </p>
    </div>
  )
}

const th = { padding: '6px 10px', borderBottom: '1px solid var(--border)', textAlign: 'right' as const, verticalAlign: 'bottom' as const, fontWeight: 600 }
const td = { padding: '4px 10px', textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums' as const, whiteSpace: 'nowrap' as const }
const muted = { color: 'var(--color-text-muted)', fontSize: '12px', marginLeft: '6px' }

/** Computed value, with the previously reported figure beside it when one exists. */
function Cell({ value, reported, pending, href }: { value: number | null; reported?: number | null; pending?: number | null; href?: string }) {
  if (value == null) return <td style={{ ...td, color: 'var(--color-text-muted)' }} title="Program not yet running">—</td>
  return (
    <td style={td}>
      {href && value > 0 ? <Link prefetch={false} href={href} title="List these publications">{value}</Link> : value}
      {pending ? <span style={muted} title={`${pending} not yet classified`}>+{pending}?</span> : null}
      {reported != null && <span style={muted} title="Previously reported">({reported})</span>}
    </td>
  )
}

/**
 * The figures RMBL reports each year, computed from the Commons, beside what
 * was previously reported (legacy Publications Database era). Definitions live
 * in src/services/reporting-metrics.ts.
 */
function AnnualReporting({ rows, thisYear }: { rows: ReportingRow[]; thisYear: number }) {
  return (
    <div className="detail-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
        <h2 style={{ margin: 0 }}>Annual reporting</h2>
        {/* A CSV download from a route handler, not a page. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/metrics/reporting-csv" style={{ fontSize: '13px', color: 'var(--accent)' }}>Download CSV</a>
      </div>
      <p style={{ color: 'var(--fg-2)', maxWidth: '68ch', marginTop: '8px' }}>
        The numbers RMBL reports each year. Figures in <span style={{ color: 'var(--color-text-muted)' }}>(parentheses)</span> are
        what was previously reported, where a figure exists; <span style={{ color: 'var(--color-text-muted)' }}>+N?</span> is
        papers not yet classified (usually no full text), so the count could rise by up to N.
        Linked counts open the list of publications behind them.
      </p>
      <div style={{ overflowX: 'auto', marginTop: '12px' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: '14px' }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left' }}>Year</th>
              <th style={th}>Peer-reviewed<br />journal articles</th>
              <th style={th}>SFA papers</th>
              <th style={th}>SAIL papers</th>
              <th style={th}># Pubs with<br />Student Authors</th>
              <th style={th}># Student Authors<br />on Pubs</th>
              <th style={th}># Pubs with<br />REU Authors</th>
              <th style={th}># REU Authors</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.year}>
                <td style={{ ...td, textAlign: 'left' }}>
                  {r.year}
                  {r.year === thisYear && <span style={muted}>to date</span>}
                </td>
                <Cell value={r.articles} reported={r.reported.articles} href={reportingListUrl(r.year, 'articles')} />
                <Cell value={r.sfa} reported={r.reported.sfa} pending={r.sfaUnclassified} href={reportingListUrl(r.year, 'sfa')} />
                <Cell value={r.sail} pending={r.sailUnclassified} href={reportingListUrl(r.year, 'sail')} />
                <Cell value={r.studentPubs} reported={r.reported.undergradArticles} href={reportingListUrl(r.year, 'studentPubs')} />
                <Cell value={r.studentAuthors} reported={r.reported.undergradAuthors} />
                <Cell value={r.reuPubs} />
                <Cell value={r.reuAuthors} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul style={{ fontSize: '13px', color: 'var(--color-text-muted)', maxWidth: '72ch', paddingLeft: '18px', marginTop: '12px' }}>
        <li><strong>Journal articles</strong>: publications reviewed as RMBL research, type journal article.</li>
        <li><strong>SFA</strong>: listed on the <a href="https://watershed.lbl.gov/research-results/publications/">Watershed Function SFA&rsquo;s publication list</a>. <strong>SAIL</strong>: uses ARM SAIL campaign (2021–2023) data, read from each paper&rsquo;s text with the supporting quote kept for review.</li>
        <li><strong>Student authors</strong>: undergraduates in RMBL&rsquo;s summer program (REU, independent research, courses, and the earlier NSF URP) who are authors on RMBL peer-reviewed papers, chapters or books published within six years of their RMBL student paper. Students are identified from their RMBL student papers, the REU program&rsquo;s roster and publication list, student markings carried over from the old Publications Database, and manual curation. Graduate students are not counted.</li>
        <li><strong># Pubs with Student Authors</strong> also counts papers the old Publications Database marked as having a student author when that author can&rsquo;t be identified — so it can exceed what the author count implies.</li>
        <li><strong>REU</strong> columns are the subset of student authors supported by NSF Research Experiences for Undergraduates (including its predecessor, URP). The REU cohort roster ends in 2020, so recent years are incomplete until later cohort lists are added; students typically publish 2–6 years after their summer.</li>
      </ul>
    </div>
  )
}

