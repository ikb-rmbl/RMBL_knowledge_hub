import { describe, expect, it, vi } from 'vitest'
import { parseDotenv } from '../lib/env'
import { isLocalUrl, maskUrl, normalizeSsl, resolveDatabase } from '../lib/db'
import { intFlag, listFlag, parseCli } from '../lib/cli'

const LOCAL = 'postgresql://ian@localhost:5432/rmbl_knowledge_hub'
const NEON = 'postgresql://owner:s3cret@ep-x.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require'

describe('parseDotenv', () => {
  it('reads plain, quoted and exported values; keeps "=" inside values', () => {
    const m = parseDotenv('A=1\n# c\nexport B="two words"\nC=\'x=y\'\nD=postgres://u:p@h/db?a=b # note\n\nbad line')
    expect(Object.fromEntries(m)).toEqual({ A: '1', B: 'two words', C: 'x=y', D: 'postgres://u:p@h/db?a=b' })
  })
})

describe('resolveDatabase', () => {
  const env = { DATABASE_URL: LOCAL, NEON_DIRECT_URL: NEON }
  it('maps targets to env vars', () => {
    expect(resolveDatabase({ target: 'local', env }).url).toBe(LOCAL)
    const neon = resolveDatabase({ target: 'neon', env })
    expect(neon.host).toBe('ep-x.us-east-1.aws.neon.tech')
    expect(neon.url).toContain('sslmode=verify-full')
  })
  it('refuses a local target that points elsewhere, and the reverse', () => {
    expect(() => resolveDatabase({ target: 'local', env: { DATABASE_URL: NEON } })).toThrow(/not this machine/)
    expect(() => resolveDatabase({ target: 'neon', env: { NEON_DIRECT_URL: LOCAL } })).toThrow(/not Neon/)
  })
  it('needs --yes for a Neon write only', () => {
    expect(() => resolveDatabase({ target: 'neon', write: true, env })).toThrow(/--yes/)
    expect(() => resolveDatabase({ target: 'neon', write: true, yes: true, env })).not.toThrow()
    expect(() => resolveDatabase({ target: 'neon', write: false, env })).not.toThrow()
    expect(() => resolveDatabase({ target: 'local', write: true, env })).not.toThrow()
  })
  it('rejects unknown targets and unset variables', () => {
    expect(() => resolveDatabase({ target: 'prod', env })).toThrow(/local or neon/)
    expect(() => resolveDatabase({ target: 'neon', env: {} })).toThrow(/NEON_DIRECT_URL is not set/)
  })
  it('never puts the password in an error', () => {
    try { resolveDatabase({ target: 'local', env: { DATABASE_URL: NEON } }) } catch (e) { expect(String(e)).not.toContain('s3cret') }
  })
})

describe('url helpers', () => {
  it('treats sockets and loopback as local', () => {
    expect(isLocalUrl('postgresql:///rmbl?host=/tmp')).toBe(true)
    expect(isLocalUrl('postgresql://127.0.0.1/db')).toBe(true)
    expect(isLocalUrl(NEON)).toBe(false)
  })
  it('leaves explicit libpq compatibility alone', () => {
    expect(normalizeSsl('postgresql://h/db?uselibpqcompat=true&sslmode=require')).toContain('sslmode=require')
  })
  it('masks passwords', () => {
    expect(maskUrl(`failed: ${NEON}`)).toBe('failed: postgresql://owner:***@ep-x.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require')
  })
})

describe('parseCli', () => {
  const exit = ((code: number) => { throw new Error(`exit ${code}`) }) as (code: number) => never
  const spec = {
    usage: 'x.ts',
    options: { limit: { type: 'string' as const }, ids: { type: 'string' as const }, verbose: { type: 'boolean' as const, default: false } },
    db: true as const,
    exit,
  }
  it('parses db flags with defaults and keeps values containing "="', () => {
    const a = parseCli({ ...spec, argv: ['--limit=5', '--ids=a=b,c'] })
    expect(a.target).toBe('local')
    expect(a['dry-run']).toBe(false)
    expect(a.limit).toBe('5')
    expect(a.ids).toBe('a=b,c')
    expect(parseCli({ ...spec, argv: ['--target=neon', '--yes', '--dry-run'] })).toMatchObject({ target: 'neon', yes: true, 'dry-run': true })
  })
  it('rejects unknown flags and bad targets; --help exits 0', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(() => parseCli({ ...spec, argv: ['--dryrun'] })).toThrow('exit 2')
    expect(() => parseCli({ ...spec, argv: ['--target=prod'] })).toThrow('exit 2')
    expect(() => parseCli({ ...spec, argv: ['--help'] })).toThrow('exit 0')
    expect(log.mock.calls[0][0]).toContain('--target=<value>')
    err.mockRestore(); log.mockRestore()
  })
  it('list and int helpers', () => {
    expect(listFlag(' a, b,,c ')).toEqual(['a', 'b', 'c'])
    expect(intFlag(undefined, 'n')).toBeUndefined()
    expect(intFlag('12', 'n')).toBe(12)
  })
})
