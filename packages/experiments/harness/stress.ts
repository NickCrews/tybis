// Generators for the type-check cost measurement (m1).
//
// Each implementation describes how to spell a few expressions in its API; the
// scenarios below assemble them into a file that builds one tree and compiles it.
// The tree is the u2 predicate made bigger: a timestamp comparison at the bottom,
// combined with `and`. Implementations that gate dialects also compile it for
// SQLite under `@ts-expect-error`, so an unsound pass shows as an unused directive.

import { callsConstSketch, chainConstSketch, wideConstSketch } from './sketch.js'

export interface StressSpelling {
    /** True if the implementation rejects timestamp for SQLite statically. */
    readonly gates: boolean
    /** Imports and declarations. Paths are relative to `<implementation>/.tmp/<scenario>/`. */
    readonly header: string
    /** A boolean expression comparing a timestamp column with a timestamp literal. */
    readonly timestampLeaf: string
    /** A boolean expression with no timestamp in it. */
    readonly plainLeaf: string
    and(a: string, b: string): string
    compile(expr: string, dialect: 'duckdb' | 'sqlite'): string
    /** m4: imports `render` needs beyond `header`. */
    readonly renderImports?: string
    /** m4: an expression that compiles `expr` for DuckDB to the final SQL string. */
    render(expr: string): string
}

export interface Scenario {
    readonly name: string
    readonly description: string
    /** The tree, as code. */
    readonly sketch: string
    readonly generate: (s: StressSpelling) => string
}

function finish(s: StressSpelling, top: string): string {
    let out = `void ${s.compile(top, 'duckdb')}\n`
    if (s.gates)
        out += `// @ts-expect-error — SQLite has no timestamp\nvoid (() => ${s.compile(top, 'sqlite')})\n`
    return out
}

function chain(n: number): Scenario {
    return {
        name: `chain-${n}`,
        description: `${n} nested \`and\`s, each a new \`const\`, timestamp at the bottom`,
        sketch: chainConstSketch(n),
        generate: s => {
            let out = `${s.header}\nconst e0 = ${s.timestampLeaf}\n`
            for (let i = 1; i <= n; i++) out += `const e${i} = ${s.and(`e${i - 1}`, s.plainLeaf)}\n`
            return out + finish(s, `e${n}`)
        },
    }
}

function wide(depth: number): Scenario {
    return {
        name: `wide-${depth}`,
        description: `a full binary tree of \`and\`s ${depth} levels deep (2^${depth} leaves, shared subtrees), timestamp at every leaf`,
        sketch: wideConstSketch(depth),
        generate: s => {
            let out = `${s.header}\nconst w0 = ${s.timestampLeaf}\n`
            for (let i = 1; i <= depth; i++)
                out += `const w${i} = ${s.and(`w${i - 1}`, `w${i - 1}`)}\n`
            return out + finish(s, `w${depth}`)
        },
    }
}

function calls(n: number): Scenario {
    return {
        name: `calls-${n}`,
        description: `a 20-deep chain compiled ${n} times`,
        sketch: callsConstSketch(n, 20),
        generate: s => {
            let out = `${s.header}\nconst e0 = ${s.timestampLeaf}\n`
            for (let i = 1; i <= 20; i++)
                out += `const e${i} = ${s.and(`e${i - 1}`, s.plainLeaf)}\n`
            for (let i = 0; i < n; i++) out += `void ${s.compile('e20', 'duckdb')}\n`
            return out + finish(s, 'e20')
        },
    }
}

export const SCENARIOS: readonly Scenario[] = [
    chain(1),
    chain(10),
    chain(20),
    chain(50),
    chain(200),
    wide(4),
    wide(8),
    wide(12),
    wide(16),
    calls(50),
]
