// Generator for the compile-time measurement (m4).
//
// Uses the same spellings as m1 to write one benchmark program per implementation.
// The program builds each scenario's tree, compiles it for DuckDB to the final SQL
// string, and prints one JSON line per scenario.

import { chainSketch, leafSketch, unsharedSketch, wideSketch } from './sketch.js'
import type { StressSpelling } from './stress.js'

export interface RuntimeScenario {
    readonly name: string
    readonly description: string
    /** The tree, as code. */
    readonly sketch: string
    /** JS source of a zero-argument function that builds the tree. */
    readonly build: string
}

export const RUNTIME_SCENARIOS: readonly RuntimeScenario[] = [
    {
        name: 'leaf',
        description: 'one timestamp comparison: the fixed cost of a compile call',
        sketch: leafSketch(),
        build: '() => leafT()',
    },
    {
        name: 'chain-200',
        description: '200 nested `and`s',
        sketch: chainSketch(200),
        build: '() => chain(200)',
    },
    {
        name: 'chain-2000',
        description: '2000 nested `and`s: 10× the nodes of `chain-200`',
        sketch: chainSketch(2000),
        build: '() => chain(2000)',
    },
    {
        name: 'wide-12',
        description:
            'a full binary tree of `and`s 12 levels deep built from shared subtrees: 13 distinct nodes, 4096 leaves in the SQL',
        sketch: wideSketch(12),
        build: '() => wide(12)',
    },
    {
        name: 'wide-12-unshared',
        description:
            'the same tree as `wide-12` with every node built separately: 8191 distinct nodes',
        sketch: unsharedSketch(12),
        build: '() => unshared(12)',
    },
]

/** One scenario's result. Times are the median over rounds, per call. */
export interface RuntimeResult {
    readonly scenario: string
    readonly description: string
    readonly buildMs: number | null
    readonly compileMs: number | null
    /** Length of the SQL string. */
    readonly sqlChars: number | null
    readonly outcome: 'ok' | 'error'
    readonly detail?: string
}

/** The benchmark program for one implementation. Paths in the spelling are relative to `<implementation>/.tmp/<dir>/`. */
export function runtimeProgram(s: StressSpelling): string {
    return `${s.header}
${s.renderImports ?? ''}
const leafT = () => ${s.timestampLeaf}
const leafP = () => ${s.plainLeaf}
const AND = (a: any, b: any) => ${s.and('a', 'b')}
const RENDER = (e: any): string => ${s.render('e')}
function chain(n: number) { let e: any = leafT(); for (let i = 0; i < n; i++) e = AND(e, leafP()); return e }
function wide(d: number) { let e: any = leafT(); for (let i = 0; i < d; i++) e = AND(e, e); return e }
function unshared(d: number): any { return d === 0 ? leafT() : AND(unshared(d - 1), unshared(d - 1)) }

const ROUNDS = 7
const ROUND_MS = 60
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
/** Median time per call of \`fn\`, each round repeating it until ROUND_MS has passed. */
function perCall(fn: () => unknown): number {
    const t0 = performance.now(); fn(); const once = performance.now() - t0
    const reps = Math.max(1, Math.min(100_000, Math.round(ROUND_MS / Math.max(once, 0.001))))
    const samples: number[] = []
    for (let r = 0; r < ROUNDS; r++) {
        const start = performance.now()
        for (let i = 0; i < reps; i++) fn()
        samples.push((performance.now() - start) / reps)
    }
    return median(samples)
}

const scenarios: [string, string, () => any][] = [
${RUNTIME_SCENARIOS.map(x => `    [${JSON.stringify(x.name)}, ${JSON.stringify(x.description)}, ${x.build}],`).join('\n')}
]
for (const [scenario, description, build] of scenarios) {
    try {
        const tree = build()
        const sql = RENDER(tree)
        for (let i = 0; i < 3; i++) RENDER(build())
        const buildMs = perCall(build)
        const compileMs = perCall(() => RENDER(tree))
        console.log(JSON.stringify({ scenario, description, buildMs, compileMs, sqlChars: sql.length, outcome: 'ok' }))
    } catch (e) {
        console.log(JSON.stringify({ scenario, description, buildMs: null, compileMs: null, sqlChars: null, outcome: 'error', detail: String(e).slice(0, 300) }))
    }
}
`
}
