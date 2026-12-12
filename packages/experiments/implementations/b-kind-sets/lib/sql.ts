// The `@sql` package: DuckDB and SQLite compilers. SQLite has no handlers for
// timestamp leaves, so a tree containing one fails the kind-set check.

import {
    Compiler,
    DTYPES,
    perDtype,
    type CompileCheck,
    type CoreKind,
    type DataType,
    type Handler,
    type Handlers,
    type KindsOf,
    type Lit,
    type Node,
} from './core.js'

/** A value sent as a query parameter rather than inlined into the SQL text. */
export type Param = { readonly value: unknown }
/** SQL text and parameters. Children nest instead of being copied, so composing is linear in output size; {@link flattenSql} removes the nesting once, in {@link toSql}. */
export type Sql = readonly (string | Param | Sql)[]

/**
 * Compose SQL from a template. Interpolated values must be `Sql`, so a child compiled with `rec` drops in as-is.
 *
 * @example
 * ```ts
 * sqlf`covar_pop(${r(op.x)}, ${r(op.y)})`
 * ```
 */
export function sqlf(strings: TemplateStringsArray, ...parts: Sql[]): Sql {
    const out: (string | Param | Sql)[] = []
    strings.forEach((s, i) => {
        if (s !== '') out.push(s)
        const part = parts[i]
        if (part !== undefined) out.push(part)
    })
    return out
}
/** Join SQL pieces with a separator. */
export const join = (parts: Sql[], sep: string): Sql =>
    parts.flatMap((p, i) => (i ? [sep, p] : [p]))

/** The fragments of `sql` in order, with the nesting removed. Uses an explicit stack, so deep SQL cannot overflow the call stack. */
export function flattenSql(sql: Sql): (string | Param)[] {
    const out: (string | Param)[] = []
    const stack: { items: Sql; i: number }[] = [{ items: sql, i: 0 }]
    while (stack.length > 0) {
        const top = stack[stack.length - 1]!
        if (top.i === top.items.length) {
            stack.pop()
            continue
        }
        const item = top.items[top.i++]!
        if (Array.isArray(item)) stack.push({ items: item as Sql, i: 0 })
        else out.push(item as string | Param)
    }
    return out
}
const ident = (name: string): Sql => [`"${name.replace(/"/g, '""')}"`]
const literal = (op: Lit): Sql =>
    op.dtype() === 'boolean' ? [op.value ? 'TRUE' : 'FALSE'] : [{ value: op.value }]

type NoTimestamp = Exclude<DataType, 'timestamp'>
const NO_TIMESTAMP = DTYPES.filter((d): d is NoTimestamp => d !== 'timestamp')
type Shared = Exclude<CoreKind, `lit:${DataType}` | `col:${DataType}`>
const bin =
    (sym: string): Handler<'add' | 'sub' | 'mul' | 'eq' | 'gt' | 'and', Sql> =>
    (op, r) =>
        sqlf`(${r(op.left)} ${[sym]} ${r(op.right)})`

const SHARED: Handlers<Shared, Sql> = {
    add: bin('+'),
    sub: bin('-'),
    mul: bin('*'),
    eq: bin('='),
    gt: bin('>'),
    and: bin('AND'),
    upper: (op, r) => sqlf`UPPER(${r(op.operand)})`,
    count: () => ['COUNT(*)'],
    random: () => ['random()'],
    sum: (op, r) => sqlf`SUM(${r(op.operand)})`,
    mean: (op, r) => sqlf`AVG(${r(op.operand)})`,
    from: op => sqlf`SELECT * FROM ${ident(op.table)}`,
    filter: (op, r) => sqlf`SELECT * FROM (${r(op.source)}) AS _t WHERE ${r(op.cond)}`,
    derive: (op, r) => {
        const items = Object.entries(op.exprs).map(([k, v]) => sqlf`${r(v)} AS ${ident(k)}`)
        return sqlf`SELECT *, ${join(items, ', ')} FROM (${r(op.source)}) AS _t`
    },
    group: (op, r) => {
        const keys = op.keys.map(ident)
        const aggs = Object.entries(op.aggs).map(([k, v]) => sqlf`${r(v)} AS ${ident(k)}`)
        return sqlf`SELECT ${join([...keys, ...aggs], ', ')} FROM (${r(op.source)}) AS _t GROUP BY ${join(keys, ', ')}`
    },
}

/** The DuckDB compiler. Handles every core kind. */
export const duckdb = new Compiler('duckdb', {
    ...SHARED,
    ...perDtype('lit', DTYPES, op =>
        op.dtype() === 'timestamp'
            ? sqlf`CAST(${[{ value: op.value }]} AS TIMESTAMP)`
            : literal(op),
    ),
    ...perDtype('col', DTYPES, op => ident(op.name)),
})

/** The SQLite compiler. Has no handlers for `lit:timestamp` or `col:timestamp`. */
export const sqlite = new Compiler('sqlite', {
    ...SHARED,
    ...perDtype('lit', NO_TIMESTAMP, literal),
    ...perDtype('col', NO_TIMESTAMP, op => ident(op.name)),
})

/**
 * Compile a tree to a SQL string and its parameters. A type error, naming the missing kinds, unless the compiler
 * handles every kind in the tree.
 *
 * @example
 * ```ts
 * const { sql, params } = toSql(query, duckdb)
 * ```
 */
export function toSql<N extends Node, S extends string>(
    tree: N & CompileCheck<KindsOf<N>, S>,
    compiler: Compiler<S, Sql>,
) {
    const params: unknown[] = []
    const sql = flattenSql(compiler.compile(tree))
        .map(f =>
            typeof f === 'string'
                ? f
                : (params.push(f.value), compiler.name === 'sqlite' ? '?' : `$${params.length}`),
        )
        .join('')
    return { sql, params }
}
