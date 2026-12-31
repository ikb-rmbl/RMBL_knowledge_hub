/**
 * Load the repo's .env into process.env, once. Importing this has no other side effects
 * (unlike lib/config.ts, which also demands PAYLOAD_ADMIN_PASSWORD), so database-only
 * scripts can use it through lib/db.ts.
 *
 * A variable already set in the shell wins over .env, as before. What changed: the
 * shell values that differ from .env are recorded in `shellOverrides`, and lib/db.ts
 * says so when it picks a connection string from one — a forgotten `export
 * DATABASE_URL=…` used to switch databases silently.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Parse .env text: KEY=value lines, optional `export `, quotes stripped, # comments. */
export function parseDotenv(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2]
    const q = value[0]
    if ((q === '"' || q === "'") && value.lastIndexOf(q) > 0) value = value.slice(1, value.lastIndexOf(q))
    else value = value.replace(/\s+#.*$/, '').trim()
    out.set(m[1], value)
  }
  return out
}

/** Keys whose shell value differs from the .env value (shell wins). */
export const shellOverrides = new Set<string>()

let loaded = false
export function loadEnv(path = join(REPO_ROOT, '.env')): void {
  if (loaded) return
  loaded = true
  if (!existsSync(path)) return
  for (const [key, value] of parseDotenv(readFileSync(path, 'utf-8'))) {
    const current = process.env[key]
    if (current === undefined || current === '') process.env[key] = value
    else if (current !== value) shellOverrides.add(key)
  }
}

loadEnv()
