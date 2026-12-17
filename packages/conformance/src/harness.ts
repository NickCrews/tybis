import {
    childNodes,
    compile,
    ops,
    rewrite,
    rootNode,
    supports,
    type Compilable,
    type Compiler,
    type Engine,
    type IROp,
    type Node,
    type TablePath,
} from '@tybis/core'
import { resolveStatus, type Case, type CaseResult, type XFail } from './case.js'
import { compareRows } from './compare.js'

type AnyCompiler = Compiler<string, string, any, any, any>

/**
 * Check `compiler` against one case, with no data and no database. For a query it supports:
 *
 * - `compile` returns without throwing, since a compiler that claims an op must handle it;
 * - compiling twice gives equal output, and leaves the query's tree unchanged;
 * - each lowering returns only kinds the compiler has rules or later lowerings for;
 * - for a SQL compiler, whose output is `{ sql, params }`, the SQL has one placeholder per
 *   param, and every param is a JSON value.
 *
 * This says the compiler is consistent, not that it is correct: whether the SQL means the
 * right thing is decided by running it, with the engine suite.
 */
export function runCompilerCase(compiler: AnyCompiler, c: Case, xfail?: XFail): CaseResult {
    if (!supports(c.query, compiler)) return { id: c.id, status: 'unsupported' }
    let message: string | undefined
    try {
        message = checkCompiler(compiler, c.query)
    } catch (e) {
        message = `compile threw: ${e instanceof Error ? e.message : String(e)}`
    }
    return resolveStatus(c.id, message === undefined ? { ok: true } : { ok: false, message }, xfail)
}

function checkCompiler(compiler: AnyCompiler, query: Compilable): string | undefined {
    const root = rootNode(query)
    const before = JSON.stringify(root)
    const first: unknown = compile(root, compiler)
    const second: unknown = compile(root, compiler)
    if (JSON.stringify(root) !== before) return 'compiling changed the input tree'
    if (!deepEqual(first, second)) return 'compiling twice gave different output'

    const ruleKinds = new Set<string>(compiler.rules.map(r => r.def.kind))
    let node: Node = root
    for (const [i, lowering] of compiler.lowerings.entries()) {
        node = lowering.lower(node)
        const allowed = new Set(ruleKinds)
        for (const later of compiler.lowerings.slice(i + 1))
            for (const k of later.kinds) allowed.add(k)
        const stray = kindsIn(node).find(k => !allowed.has(k))
        if (stray !== undefined) {
            return `lowering ${i} returned a ${stray} node, which no rule or later lowering handles`
        }
    }
    if (isSqlOutput(first)) return checkSql(first, compiler.options)
    return undefined
}

function isSqlOutput(out: unknown): out is { sql: string; params: unknown[] } {
    return (
        typeof out === 'object' &&
        out !== null &&
        typeof (out as { sql?: unknown }).sql === 'string' &&
        Array.isArray((out as { params?: unknown }).params)
    )
}

function checkSql(out: { sql: string; params: unknown[] }, options: unknown): string | undefined {
    const bad = out.params.findIndex(p => !isJson(p))
    if (bad !== -1) return `param ${bad} is not a JSON value: ${String(out.params[bad])}`
    const placeholder = (options as { placeholder?: unknown } | undefined)?.placeholder
    if (typeof placeholder !== 'function') return undefined
    const p = placeholder as (n: number) => string
    // Literal text cannot hold a placeholder: the SQL compilers emit every string as a param,
    // so only quoted identifiers are removed before counting.
    const text = out.sql.replace(/"(?:[^"]|"")*"|`(?:[^`]|``)*`/g, '')
    if (p(1) === p(2)) {
        const count = text.split(p(1)).length - 1
        if (count !== out.params.length) {
            return `the SQL has ${count} placeholders but ${out.params.length} params`
        }
        return undefined
    }
    // Numbered placeholders, eg `$1`: each number from 1 to the param count, and no other.
    const pattern = new RegExp(escapeRegExp(p(1)).replace('1', '(\\d+)'), 'g')
    const used = new Set([...text.matchAll(pattern)].map(m => Number(m[1])))
    const expected = out.params.map((_, i) => i + 1)
    if (used.size !== expected.length || expected.some(n => !used.has(n))) {
        const list = [...used].sort((a, b) => a - b).join(', ')
        return `the SQL uses placeholders [${list}] for ${out.params.length} params`
    }
    return undefined
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function kindsIn(root: Node): string[] {
    const seen = new Set<Node>()
    const kinds = new Set<string>()
    const stack = [root]
    while (stack.length > 0) {
        const n = stack.pop()!
        if (seen.has(n)) continue
        seen.add(n)
        kinds.add(n.kind)
        stack.push(...childNodes(n))
    }
    return [...kinds]
}

function isJson(v: unknown): boolean {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return true
    if (typeof v === 'number') return Number.isFinite(v)
    if (Array.isArray(v)) return v.every(isJson)
    if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        return Object.values(v as object).every(isJson)
    }
    return false
}

function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    return ka.every(
        k =>
            Object.prototype.hasOwnProperty.call(b, k) &&
            deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
}

/** An engine that can create a table from a `memTable()`, as every `sqlEngine` can. */
export interface TableLoader {
    loadTable(path: TablePath, rows: Compilable): Promise<void>
}

function canLoadTables(engine: Engine): engine is Engine & TableLoader {
    return typeof (engine as Partial<TableLoader>).loadTable === 'function'
}

export interface EngineCaseOptions {
    xfail?: XFail | undefined
    /**
     * Load each fixture the case reads as a table, swap the case's memTables for reads of
     * those tables, and run that instead. Needs an engine with `loadTable`.
     */
    tableMode?: boolean
}

/**
 * Run one case on `engine` and compare its rows to the expected rows. A case the engine
 * does not `supports` is unsupported, not failed.
 */
export async function runEngineCase(
    engine: Engine,
    c: Case,
    opts: EngineCaseOptions = {},
): Promise<CaseResult> {
    if (!engine.supports(c.query)) return { id: c.id, status: 'unsupported' }
    let message: string | undefined
    try {
        const query = opts.tableMode ? await withTables(engine, c.query) : c.query
        const rows = await engine.run(query)
        message = compareRows(rows, c.expected, c.query.schema, c.ordered)
    } catch (e) {
        message = `threw: ${e instanceof Error ? e.message : String(e)}`
    }
    return resolveStatus(
        c.id,
        message === undefined ? { ok: true } : { ok: false, message },
        opts.xfail,
    )
}

/** The tables each engine has loaded, by the memTable node they hold. */
const loaded = new WeakMap<Engine, Map<Node, Promise<TablePath>>>()

/** `query` with each memTable replaced by a table holding its rows, loaded once per engine. */
async function withTables(engine: Engine, query: Compilable): Promise<IROp> {
    if (!canLoadTables(engine)) throw new Error(`${engine.name} has no loadTable for table mode`)
    let tables = loaded.get(engine)
    if (!tables) loaded.set(engine, (tables = new Map()))
    const root = rootNode(query)
    const paths = new Map<Node, TablePath>()
    const memTables = new Set<Node>()
    const stack = [root]
    while (stack.length > 0) {
        const n = stack.pop()!
        if (n.kind === 'mem_table') memTables.add(n)
        stack.push(...childNodes(n))
    }
    for (const m of memTables) {
        let path = tables.get(m)
        if (!path) {
            const p: TablePath = [`tybis_fixture_${tables.size}`]
            path = engine.loadTable(p, m).then(() => p)
            tables.set(m, path)
        }
        paths.set(m, await path)
    }
    return rewrite(root, n => {
        const path = paths.get(n)
        return path && ops.From.make({ path, schema: (n as IROp).schema })
    }) as IROp
}
