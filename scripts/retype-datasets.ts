/**
 * Retype the datasets that discovery filed as resource_type='other'.
 *
 * discover-datasets.ts used to collapse every non-"Dataset" DataCite type to
 * 'other' (fixed: lib/dataset-discovery.ts mapDataciteResourceType), so
 * archived code releases, data collections and a few mis-typed datasets all
 * shared one label. The assignments below were reviewed by hand (2026-12-14)
 * and are keyed on DOI, so the same run works against either database.
 *
 * Only rows still typed 'other' and not admin-curated are changed; idempotent.
 * Three records are neither data nor code (reports/guidelines) and stay 'other'.
 *
 *   npx tsx scripts/retype-datasets.ts [--dry-run] [--target=neon]
 */
import './lib/config.js'
import pg from 'pg'
import { curatedSkipClause } from './lib/curation.js'

const dryRun = process.argv.includes('--dry-run')
const target = process.argv.find((a) => a.startsWith('--target='))?.split('=')[1] || 'local'

const RETYPE: Record<'dataset' | 'collection' | 'software', string[]> = {
  dataset: [
    '10.3334/ornldaac/1712', // Snowmelt Timing Maps (MODIS)
    '10.3334/ornldaac/1840', // Daymet V4
    '10.3334/ornldaac/2129', // Daymet V4 R1
    '10.5281/zenodo.3475429', // Data for the HydroMix manuscript
    '10.5281/zenodo.3704938', // Data supplementing Lichtenberg et al. 2020
    '10.6084/m9.figshare.25263157', // Bioaerosol data, Mt. Crested Butte (SAIL)
    '10.6084/m9.figshare.25407736', // Fractional live cell count, same paper
  ],
  collection: [
    '10.5066/f7p55kjn', // USGS Water Data for the Nation
    '10.6084/m9.figshare.c.7948797', // Supplementary material collection, "Nutrient niche dynamics"
  ],
  software: [
    '10.5066/p9x4l3ge', // dataRetrieval (R package)
    '10.5281/zenodo.10058594', // bsu-wrudisill/WRF-Run
    '10.5281/zenodo.12667698', // hydrokeira/Si_RandomForest
    '10.5281/zenodo.12775449', // hmworsham/er-forest-structure
    '10.5281/zenodo.1401488', // marmot_ipm_transientLTRE
    '10.5281/zenodo.14606082', // leahgibson/sailnet_paper_analysis_and_figures
    '10.5281/zenodo.14616861', // bsu-wrudisill/CRF_UCRB
    '10.5281/zenodo.14736815', // igraph for R
    '10.5281/zenodo.3951688', // bblonder/flir_thermal_control
    '10.5281/zenodo.3951689', // bblonder/thermal_analysis
    '10.5281/zenodo.4445383', // Qinayan/Soil-thickness (code + data)
    '10.5281/zenodo.4465155', // ammilten/ERTFaultMonteCarlo
    '10.5281/zenodo.5800132', // bblonder/aspen_neon
    '10.5281/zenodo.6575235', // climlab
    '10.5281/zenodo.6887003', // "Borgs…" — software for the paper's correlation analysis
    '10.5281/zenodo.7078560', // R code, changing environmental periodicity
    '10.5281/zenodo.7383085', // oysteiop/EvolDiv
    '10.5281/zenodo.7574747', // shorvath/MammalianMethylationConsortium
    '10.5281/zenodo.7675586', // bblonder/aspen_phenology_remote_sensing
    '10.5281/zenodo.7702749', // bsu-wrudisill/precipitation_inference_publish
    '10.5281/zenodo.7865389', // kcarrowsmith/communityBEF (code + data)
    '10.5281/zenodo.8045105', // bsu-wrudisill/NRCSSnotel-Downloader
  ],
}

async function main() {
  const connectionString = target === 'neon' ? process.env.NEON_DIRECT_URL : process.env.DATABASE_URL
  if (!connectionString) throw new Error(`${target === 'neon' ? 'NEON_DIRECT_URL' : 'DATABASE_URL'} is not set`)
  console.log(`Target: ${target}${dryRun ? ' (dry-run)' : ''}`)
  const db = new pg.Pool({ connectionString })
  try {
    const where = `lower(doi) = ANY($1) AND resource_type = 'other' AND ${curatedSkipClause(['resource_type'])}`
    for (const [type, dois] of Object.entries(RETYPE)) {
      const { rows } = dryRun
        ? await db.query(`SELECT id FROM datasets WHERE ${where}`, [dois])
        : await db.query(
            `UPDATE datasets SET resource_type = $2::enum_datasets_resource_type, updated_at = NOW()
             WHERE ${where} RETURNING id`,
            [dois, type],
          )
      console.log(`  ${type}: ${rows.length} of ${dois.length} ${dryRun ? 'would change' : 'changed'}`)
    }
    const { rows: left } = await db.query(
      `SELECT id, doi, left(title, 80) AS title FROM datasets WHERE resource_type = 'other' ORDER BY id`,
    )
    console.log(`  still 'other': ${left.length}`)
    for (const r of left) console.log(`    #${r.id} ${r.doi ?? '(no doi)'} — ${r.title}`)
  } finally {
    await db.end()
  }
}

main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
