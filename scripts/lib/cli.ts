/**
 * Flag parsing for pipeline scripts (roadmap S3), on node:util parseArgs.
 *
 *   const args = parseCli({
 *     usage: 'npx tsx scripts/foo.ts [--dry-run] [--target=local|neon] [--limit=N]',
 *     description: 'What the script does, one or two lines.',
 *     options: { limit: { type: 'string', description: 'stop after N rows' } },
 *     db: true,   // adds --target, --dry-run and --yes
 *   })
 *   const limit = intFlag(args.limit, 'limit')
 *
 * - `--help` prints the usage and options and exits.
 * - Unknown flags are an error (a typo used to be ignored silently).
 * - `--key=value` keeps everything after the first `=`.
 */
import { parseArgs } from 'node:util'

export interface FlagSpec {
  type: 'string' | 'boolean'
  short?: string
  multiple?: boolean
  default?: string | boolean
  description?: string
}

export interface CliSpec<O extends Record<string, FlagSpec>> {
  usage: string
  description?: string
  options?: O
  /** Add the standard database flags: --target=local|neon (default local), --dry-run, --yes. */
  db?: boolean
  /** Allow positional arguments (default false). */
  positionals?: boolean
  argv?: string[]
  /** For tests: called instead of process.exit. */
  exit?: (code: number) => never
}

const DB_FLAGS = {
  target: { type: 'string', default: 'local', description: 'database: local or neon' },
  'dry-run': { type: 'boolean', default: false, description: 'report what would change, write nothing' },
  yes: { type: 'boolean', default: false, description: 'confirm a write to Neon (production)' },
} satisfies Record<string, FlagSpec>

type Value<S extends FlagSpec> = S['type'] extends 'boolean'
  ? (S['multiple'] extends true ? boolean[] : boolean)
  : (S['multiple'] extends true ? string[] : string)

type Parsed<O extends Record<string, FlagSpec>> = { [K in keyof O]: O[K] extends { default: unknown } ? Value<O[K]> : Value<O[K]> | undefined }

export type CliResult<O extends Record<string, FlagSpec>, D extends boolean | undefined> =
  Parsed<O> & (D extends true ? Parsed<typeof DB_FLAGS> & { target: 'local' | 'neon' } : object) & { _: string[] }

export function helpText(spec: CliSpec<Record<string, FlagSpec>>): string {
  const all = { ...(spec.db ? DB_FLAGS : {}), ...(spec.options ?? {}), help: { type: 'boolean', description: 'show this help' } } as Record<string, FlagSpec>
  const rows = Object.entries(all).map(([name, f]) => {
    const flag = `--${name}${f.type === 'string' ? '=<value>' : ''}${f.short ? `, -${f.short}` : ''}`
    const def = f.default !== undefined && f.default !== false ? ` (default ${f.default})` : ''
    return `  ${flag.padEnd(28)} ${f.description ?? ''}${def}`
  })
  return [`Usage: ${spec.usage}`, spec.description ? `\n${spec.description}` : '', '\nOptions:', ...rows].filter(Boolean).join('\n')
}

export function parseCli<O extends Record<string, FlagSpec> = Record<string, never>, D extends boolean | undefined = undefined>(
  spec: CliSpec<O> & { db?: D },
): CliResult<O, D> {
  const exit = spec.exit ?? ((code: number) => process.exit(code))
  const options = { ...(spec.db ? DB_FLAGS : {}), ...(spec.options ?? {}), help: { type: 'boolean' as const } }
  const pa: Record<string, { type: 'string' | 'boolean'; short?: string; multiple?: boolean; default?: string | boolean }> = {}
  for (const [k, f] of Object.entries(options) as [string, FlagSpec][]) {
    // parseArgs rejects keys that are present but undefined
    pa[k] = Object.fromEntries(Object.entries({ type: f.type, short: f.short, multiple: f.multiple, default: f.default }).filter(([, v]) => v !== undefined)) as (typeof pa)[string]
  }
  let parsed: ReturnType<typeof parseArgs>
  try {
    parsed = parseArgs({ args: spec.argv ?? process.argv.slice(2), options: pa as never, strict: true, allowPositionals: spec.positionals ?? false })
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${helpText(spec as CliSpec<Record<string, FlagSpec>>)}`)
    return exit(2)
  }
  if (parsed.values.help) {
    console.log(helpText(spec as CliSpec<Record<string, FlagSpec>>))
    return exit(0)
  }
  if (spec.db && !['local', 'neon'].includes(parsed.values.target as string)) {
    console.error(`--target must be local or neon (got "${parsed.values.target}")`)
    return exit(2)
  }
  const { help: _help, ...values } = parsed.values
  return { ...values, _: parsed.positionals } as CliResult<O, D>
}

/** Parse an integer flag; undefined stays undefined; anything else that isn't a whole number exits. */
export function intFlag(value: string | undefined, name: string, opts: { min?: number } = {}): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isInteger(n) || (opts.min !== undefined && n < opts.min)) {
    console.error(`--${name} must be a whole number${opts.min !== undefined ? ` ≥ ${opts.min}` : ''} (got "${value}")`)
    process.exit(2)
  }
  return n
}

/** Comma-separated list flag → trimmed non-empty items. */
export function listFlag(value: string | undefined): string[] {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}
