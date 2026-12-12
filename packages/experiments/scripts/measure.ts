// Measurements m1–m4 for every implementation. Writes site/public/generated/measurements.json.
//
//   tsx scripts/measure.ts                 # everything
//   tsx scripts/measure.ts g-summaries     # one implementation
//   tsx scripts/measure.ts --skip-stress   # keep earlier m1 results, redo m2–m4
//
// m1 type-check cost: each stress scenario is written to <implementation>/.tmp and
//    checked alone with `tsc --extendedDiagnostics`.
// m2 bundle size: <implementation>/measure/bundle-entry.ts bundled, minified and gzipped.
// m3 new op: <implementation>/measure/new-op.ts, the code a user writes to add `abs`.
// m4 compile time: a benchmark program generated from the m1 spellings, run with tsx
//    against the libraries' TypeScript sources.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { RUNTIME_SCENARIOS, runtimeProgram, type RuntimeResult } from '../harness/runtime.js'
import { SCENARIOS, type StressSpelling } from '../harness/stress.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const implDir = join(root, 'implementations')
const outFile = join(root, 'site', 'public', 'generated', 'measurements.json')
const TIMEOUT_MS = 180_000

export interface StressResult {
    readonly scenario: string
    readonly description: string
    readonly checkSeconds: number | null
    readonly instantiations: number | null
    /** `ok`, `unsound` (an expected error was not raised), `timeout`, or `error`. */
    readonly outcome: 'ok' | 'unsound' | 'timeout' | 'error'
    readonly detail?: string
}
export interface ImplementationMeasurements {
    readonly gates: boolean
    readonly stress: readonly StressResult[]
    readonly bundle: { readonly minified: number; readonly gzip: number } | null
    readonly newOp: { readonly lines: number; readonly source: string } | null
    readonly runtime: readonly RuntimeResult[]
}
export type Measurements = Record<string, ImplementationMeasurements>

function tscStress(
    impl: string,
    scenario: (typeof SCENARIOS)[number],
    spelling: StressSpelling,
): StressResult {
    const dir = join(implDir, impl, '.tmp', scenario.name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'stress.ts'), scenario.generate(spelling))
    writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
            extends: '../../../../tsconfig.base.json',
            compilerOptions: { types: [] },
            include: ['stress.ts'],
        }),
    )
    const base = { scenario: scenario.name, description: scenario.description }
    let out: string
    let failed = false
    try {
        out = execFileSync(
            join(root, 'node_modules', '.bin', 'tsc'),
            ['-p', join(dir, 'tsconfig.json'), '--extendedDiagnostics'],
            { cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS },
        )
    } catch (e) {
        const err = e as { stdout?: unknown; stderr?: unknown; signal?: string }
        if (err.signal === 'SIGTERM')
            return {
                ...base,
                checkSeconds: null,
                instantiations: null,
                outcome: 'timeout',
                detail: `over ${TIMEOUT_MS / 1000}s`,
            }
        out = String(err.stdout ?? '') + String(err.stderr ?? '')
        failed = true
    }
    const checkSeconds = Number(/Check time:\s+([\d.]+)s/.exec(out)?.[1] ?? NaN)
    const instantiations = Number(/Instantiations:\s+(\d+)/.exec(out)?.[1] ?? NaN)
    const errors = out.split('\n').filter(l => l.includes('error TS'))
    const outcome = !failed
        ? 'ok'
        : errors.length > 0 && errors.every(l => l.includes('TS2578'))
          ? 'unsound'
          : 'error'
    return {
        ...base,
        checkSeconds: Number.isNaN(checkSeconds) ? null : checkSeconds,
        instantiations: Number.isNaN(instantiations) ? null : instantiations,
        outcome,
        ...(outcome === 'error' ? { detail: errors.slice(0, 3).join('\n') } : {}),
    }
}

function runtime(impl: string, spelling: StressSpelling): RuntimeResult[] {
    const dir = join(implDir, impl, '.tmp', 'm4')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'bench.ts')
    writeFileSync(file, runtimeProgram(spelling))
    let out: string
    try {
        out = execFileSync(
            join(root, 'node_modules', '.bin', 'tsx'),
            ['--tsconfig', join(root, 'tsconfig.base.json'), file],
            { cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS },
        )
    } catch (e) {
        const detail = String((e as { stderr?: unknown }).stderr ?? e).slice(0, 300)
        return RUNTIME_SCENARIOS.map(x => ({
            scenario: x.name,
            description: x.description,
            buildMs: null,
            compileMs: null,
            sqlChars: null,
            outcome: 'error',
            detail,
        }))
    }
    return out
        .split('\n')
        .filter(l => l.startsWith('{'))
        .map(l => JSON.parse(l) as RuntimeResult)
}

async function bundleSize(impl: string) {
    const entry = join(implDir, impl, 'measure', 'bundle-entry.ts')
    if (!existsSync(entry)) return null
    const result = await build({
        entryPoints: [entry],
        bundle: true,
        minify: true,
        format: 'esm',
        platform: 'neutral',
        write: false,
        tsconfig: join(root, 'tsconfig.base.json'),
        logLevel: 'silent',
    })
    const code = result.outputFiles[0]!.contents
    return { minified: code.byteLength, gzip: gzipSync(code).byteLength }
}

/** Lines of code, without blank lines, comments and imports. */
function countLines(source: string): number {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map(l => l.replace(/\/\/.*$/, '').trim())
        .filter(
            l =>
                l &&
                !l.startsWith('import ') &&
                !l.startsWith('} from ') &&
                !/^[\w\s,{}]*\} from /.test(l),
        ).length
}

function newOp(impl: string) {
    const file = join(implDir, impl, 'measure', 'new-op.ts')
    if (!existsSync(file)) return null
    const source = readFileSync(file, 'utf8')
    return { lines: countLines(source), source }
}

async function measure(
    impl: string,
    previous: ImplementationMeasurements | undefined,
): Promise<ImplementationMeasurements> {
    const { spelling } = (await import(
        pathToFileURL(join(implDir, impl, 'measure', 'stress.ts')).href
    )) as { spelling: StressSpelling }
    const rest = () => {
        const rt = runtime(impl, spelling)
        for (const r of rt)
            console.log(
                `${impl.padEnd(20)} ${r.scenario.padEnd(18)} build ${String(r.buildMs?.toFixed(3) ?? '-').padStart(9)}ms  compile ${String(r.compileMs?.toFixed(3) ?? '-').padStart(9)}ms  ${r.outcome} ${r.detail ?? ''}`,
            )
        return { runtime: rt, newOp: newOp(impl) }
    }
    if (skipStress && previous)
        return { ...previous, gates: spelling.gates, bundle: await bundleSize(impl), ...rest() }
    rmSync(join(implDir, impl, '.tmp'), { recursive: true, force: true })
    const stress: StressResult[] = []
    for (const scenario of SCENARIOS) {
        const r = tscStress(impl, scenario, spelling)
        console.log(
            `${impl.padEnd(20)} ${r.scenario.padEnd(10)} ${String(r.checkSeconds ?? '-').padStart(7)}s ${String(r.instantiations ?? '-').padStart(10)} ${r.outcome} ${r.detail ?? ''}`,
        )
        stress.push(r)
    }
    return { gates: spelling.gates, stress, bundle: await bundleSize(impl), ...rest() }
}

const skipStress = process.argv.includes('--skip-stress')
const only = process.argv.slice(2).filter(a => !a.startsWith('--'))
const impls = readdirSync(implDir).filter(
    d => existsSync(join(implDir, d, 'measure', 'stress.ts')) && (!only.length || only.includes(d)),
)
const previous: Measurements = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : {}
const results: Measurements = { ...previous }
for (const impl of impls) results[impl] = await measure(impl, previous[impl])
mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, JSON.stringify(results, null, 2))
console.log(`wrote ${outFile}`)
