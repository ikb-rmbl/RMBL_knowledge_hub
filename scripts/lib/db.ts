/**
 * One way for pipeline scripts to open a database (roadmap S3).
 *
 *   const db = await openDb({ target: args.target, write: !args['dry-run'], yes: args.yes })
 *   const { rows } = await db.query('SELECT 1')
 *   await db.close()
 *
 * - target 'local' → DATABASE_URL, which must point at this machine; target 'neon' →
 *   NEON_DIRECT_URL, which must not. A mix-up fails before connecting.
 * - Prints which database it opened (host only, never the password) on stderr.
 * - A Neon write needs `yes` (the script's --yes flag); dry runs and reads do not.
 * - sslmode=require is passed as verify-full: the same behavior pg 8 already has,
 *   without its deprecation warning on every run.
 * - Says when the connection string came from the shell rather than .env.
 */
import pg from 'pg'
import { shellOverrides } from './env'

export type Target = 'local' | 'neon'

export const TARGET_ENV: Record<Target, string> = { local: 'DATABASE_URL', neon: 'NEON_DIRECT_URL' }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', ''])

/** Replace the password in any postgres:// URL inside a string (for logs and errors). */
export function maskUrl(s: string): string {
  return s.replace(/(postgres(?:ql)?:\/\/[^:/@\s"']+):[^@\s"']+@/g, '$1:***@')
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    throw new Error(`not a valid connection URL: ${maskUrl(url)}`)
  }
}

/** Is this a connection to this machine (TCP to localhost, or a Unix socket)? */
export function isLocalUrl(url: string): boolean {
  const u = new URL(url)
  const socketHost = u.searchParams.get('host')
  if (socketHost) return socketHost.startsWith('/') || LOCAL_HOSTS.has(socketHost)
  return LOCAL_HOSTS.has(u.hostname)
}

/** sslmode=require|prefer|verify-ca → verify-full (pg 8's actual behavior), unless libpq compat is asked for. */
export function normalizeSsl(url: string): string {
  const u = new URL(url)
  const mode = u.searchParams.get('sslmode')
  if (mode && ['require', 'prefer', 'verify-ca'].includes(mode) && u.searchParams.get('uselibpqcompat') !== 'true') {
    u.searchParams.set('sslmode', 'verify-full')
  }
  return u.toString()
}

export interface ResolveOptions {
  target: Target | string
  /** The script will write. On Neon this needs `yes`. */
  write?: boolean
  yes?: boolean
  env?: Record<string, string | undefined>
}

/**
 * Pick and check the connection string; no connection is made. Throws with a usable message.
 * `url` is for node-postgres; `libpqUrl` is the string as configured, for psql / pg_dump
 * (libpq's verify-full needs a root certificate file, so it must not get the rewrite).
 */
export function resolveDatabase(opts: ResolveOptions): { target: Target; url: string; libpqUrl: string; host: string; envVar: string } {
  const env = opts.env ?? process.env
  if (opts.target !== 'local' && opts.target !== 'neon') throw new Error(`--target must be local or neon (got "${opts.target}")`)
  const target = opts.target as Target
  const envVar = TARGET_ENV[target]
  const raw = env[envVar]
  if (!raw) throw new Error(`${envVar} is not set (needed for --target=${target}).`)
  const host = hostOf(raw)
  const local = isLocalUrl(raw)
  if (target === 'local' && !local) {
    throw new Error(`${envVar} points at ${host}, not this machine. For production use --target=neon; otherwise fix ${envVar}.`)
  }
  if (target === 'neon' && local) throw new Error(`${envVar} points at this machine (${host}), not Neon.`)
  if (target === 'neon' && opts.write && !opts.yes) {
    throw new Error('This writes to Neon (production): add --yes, or run with --dry-run first to see what it would do.')
  }
  return { target, url: target === 'neon' ? normalizeSsl(raw) : raw, libpqUrl: raw, host, envVar }
}

export interface Db {
  pool: pg.Pool
  target: Target
  host: string
  query: pg.Pool['query']
  connect: pg.Pool['connect']
  /** Run fn in one transaction on one client; rolls back on error. */
  transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export interface OpenOptions extends ResolveOptions {
  /** Pool size (default 4). */
  max?: number
  /** Suppress the "Target: …" line. */
  quiet?: boolean
}

export async function openDb(opts: OpenOptions): Promise<Db> {
  let resolved: ReturnType<typeof resolveDatabase>
  try {
    resolved = resolveDatabase(opts)
  } catch (err) {
    // A refusal is a message for the person running the script, not a crash.
    console.error((err as Error).message)
    process.exit(2)
  }
  const { target, url, host, envVar } = resolved
  if (!opts.quiet) {
    const from = shellOverrides.has(envVar) ? ` — ${envVar} from the shell environment, not .env` : ''
    console.error(`Target: ${target} (${host})${opts.write === false ? ' [read-only]' : ''}${from}`)
  }
  const pool = new pg.Pool({ connectionString: url, max: opts.max ?? 4 })
  pool.on('error', (err) => console.error(`database pool error: ${maskUrl(String(err))}`))
  try {
    await pool.query('SELECT 1')
  } catch (err) {
    await pool.end().catch(() => {})
    throw new Error(`could not connect to ${target} (${host}): ${maskUrl(String((err as Error).message ?? err))}`)
  }
  return {
    pool,
    target,
    host,
    query: pool.query.bind(pool) as pg.Pool['query'],
    connect: pool.connect.bind(pool) as pg.Pool['connect'],
    async transaction(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const out = await fn(client)
        await client.query('COMMIT')
        return out
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}
