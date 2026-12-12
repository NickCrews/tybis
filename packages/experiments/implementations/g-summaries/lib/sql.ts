// The `@sql` package: DuckDB and SQLite compilers for the core ops.
// It knows nothing about `@stats`.

import {
    Add,
    And,
    Coalesce,
    Col,
    Count,
    DenseRank,
    Derive,
    Eq,
    Filter,
    From,
    Group,
    Gt,
    InSubquery,
    IsNull,
    Join,
    Lit,
    Mean,
    Mul,
    Random,
    Rank,
    RowNumber,
    ScalarSubquery,
    Select,
    Sub,
    Sum,
    Upper,
    Window,
    compile,
    ruleKit,
    type AnyNode,
    type CompileCheck,
    type Compiler,
} from './core.js'

/** A value sent as a query parameter rather than inlined into the SQL text. */
export type Param = { readonly value: unknown }
/** SQL text and parameters. Children nest instead of being copied, so composing is linear in output size; {@link flattenSql} removes the nesting once, in {@link toSql}. */
export type Sql = readonly (string | Param | Sql)[]
/** What SQL rules may depend on: the parameter placeholder syntax and the engine version. */
export interface SqlTarget {
    /** The placeholder for the `i`th parameter, counting from 1: `$1` for DuckDB, `?` for SQLite. */
    readonly placeholder: (i: number) => string
    /** Engine version, for rules that depend on it. */
    readonly version?: number
}

/**
 * Compose SQL from a template. Interpolated values must be `Sql`, so a child compiled with `ctx.compile` drops in as-is.
 *
 * @example
 * ```ts
 * sqlf`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`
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

/** The aliases of a join's two inputs, which side-tagged column references use. */
const JOIN_ALIAS = { left: '_l', right: '_r' } as const
const JOIN_KEYWORD = {
    inner: 'JOIN',
    left: 'LEFT JOIN',
    right: 'RIGHT JOIN',
    full: 'FULL JOIN',
} as const

/** Rule kit for SQL compilers: rules produce {@link Sql} and see a {@link SqlTarget}. Use `sql.on` to write rules for your own ops. */
export const sql = ruleKit<Sql, SqlTarget>()

/** Rules shared by every SQL dialect. */
export const ANSI_RULES = [
    sql.on(Lit, op => {
        if (op.dtype === 'boolean') return [op.params.value ? 'TRUE' : 'FALSE']
        return [{ value: op.params.value }]
    }),
    sql.on(Col, op =>
        op.params.side
            ? [...ident(JOIN_ALIAS[op.params.side]), '.', ...ident(op.params.name)]
            : ident(op.params.name),
    ),
    sql.on(Add, (op, c) => sqlf`(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`),
    sql.on(Sub, (op, c) => sqlf`(${c.compile(op.args.left)} - ${c.compile(op.args.right)})`),
    sql.on(Mul, (op, c) => sqlf`(${c.compile(op.args.left)} * ${c.compile(op.args.right)})`),
    sql.on(Eq, (op, c) => sqlf`(${c.compile(op.args.left)} = ${c.compile(op.args.right)})`),
    sql.on(Gt, (op, c) => sqlf`(${c.compile(op.args.left)} > ${c.compile(op.args.right)})`),
    sql.on(And, (op, c) => sqlf`(${c.compile(op.args.left)} AND ${c.compile(op.args.right)})`),
    sql.on(
        Coalesce,
        (op, c) => sqlf`COALESCE(${c.compile(op.args.left)}, ${c.compile(op.args.right)})`,
    ),
    sql.on(IsNull, (op, c) => sqlf`(${c.compile(op.args.operand)} IS NULL)`),
    sql.on(Upper, (op, c) => sqlf`UPPER(${c.compile(op.args.operand)})`),
    sql.on(Count, () => ['COUNT(*)']),
    sql.on(Random, () => ['random()']),
    sql.on(Sum, (op, c) => sqlf`SUM(${c.compile(op.args.operand)})`),
    sql.on(Mean, (op, c) => sqlf`AVG(${c.compile(op.args.operand)})`),
    sql.on(From, op => sqlf`SELECT * FROM ${ident(op.params.table)}`),
    sql.on(
        Filter,
        (op, c) =>
            sqlf`SELECT * FROM (${c.compile(op.args.source)}) AS _t WHERE ${c.compile(op.args.cond)}`,
    ),
    sql.on(Derive, (op, c) => {
        const items = Object.entries(op.args.exprs).map(
            ([k, v]) => sqlf`${c.compile(v)} AS ${ident(k)}`,
        )
        return sqlf`SELECT *, ${join(items, ', ')} FROM (${c.compile(op.args.source)}) AS _t`
    }),
    sql.on(Group, (op, c) => {
        const keys = op.params.keys.map(ident)
        const aggs = Object.entries(op.args.aggs).map(
            ([k, v]) => sqlf`${c.compile(v)} AS ${ident(k)}`,
        )
        const select = sqlf`SELECT ${join([...keys, ...aggs], ', ')} FROM (${c.compile(op.args.source)}) AS _t`
        return keys.length ? sqlf`${select} GROUP BY ${join(keys, ', ')}` : select
    }),
    sql.on(
        Select,
        (op, c) =>
            sqlf`SELECT ${join(op.params.keys.map(ident), ', ')} FROM (${c.compile(op.args.source)}) AS _t`,
    ),
    sql.on(Join, (op, c) => {
        const l = sqlf`(${c.compile(op.args.left)}) AS ${ident(JOIN_ALIAS.left)}`
        const r = sqlf`(${c.compile(op.args.right)}) AS ${ident(JOIN_ALIAS.right)}`
        const items = Object.entries(op.args.outputs).map(
            ([k, v]) => sqlf`${c.compile(v)} AS ${ident(k)}`,
        )
        const select = sqlf`SELECT ${join(items, ', ')} FROM`
        const how = op.params.how
        if (how === 'semi' || how === 'anti') {
            const exists = sqlf`EXISTS (SELECT 1 FROM ${r} WHERE ${c.compile(op.args.on)})`
            return sqlf`${select} ${l} WHERE ${how === 'anti' ? sqlf`NOT ${exists}` : exists}`
        }
        if (how === 'cross') return sqlf`${select} ${l} CROSS JOIN ${r}`
        return sqlf`${select} ${l} ${[JOIN_KEYWORD[how]]} ${r} ON ${c.compile(op.args.on)}`
    }),
    sql.on(ScalarSubquery, (op, c) => sqlf`(${c.compile(op.args.source)})`),
    sql.on(
        InSubquery,
        (op, c) => sqlf`(${c.compile(op.args.value)} IN (${c.compile(op.args.source)}))`,
    ),
    sql.on(Window, (op, c) => {
        const parts: Sql[] = []
        const partition = Object.values(op.args.partitionBy).map(v => c.compile(v))
        if (partition.length) parts.push(sqlf`PARTITION BY ${join(partition, ', ')}`)
        const order = Object.values(op.args.orderBy).map((v, i) =>
            op.params.descending[i] ? sqlf`${c.compile(v)} DESC` : c.compile(v),
        )
        if (order.length) parts.push(sqlf`ORDER BY ${join(order, ', ')}`)
        return sqlf`${c.compile(op.args.func)} OVER (${join(parts, ' ')})`
    }),
    sql.on(RowNumber, () => ['ROW_NUMBER()']),
    sql.on(Rank, () => ['RANK()']),
    sql.on(DenseRank, () => ['DENSE_RANK()']),
]

/** The DuckDB compiler. Supports every core op and dtype. */
export const duckdb = sql.compiler({
    name: 'duckdb',
    target: { placeholder: i => `$${i}` },
    dtypes: ['int', 'float', 'string', 'boolean', 'timestamp'],
    rules: [
        ...ANSI_RULES,
        // A runtime-guarded sibling: static support is per kind, finer choices are runtime.
        sql.on(
            Lit,
            op => sqlf`CAST(${[{ value: op.params.value }]} AS TIMESTAMP)`,
            op => op.dtype === 'timestamp',
        ),
    ],
})

/** The SQLite compiler. Supports every core op, but not the `timestamp` dtype. */
export const sqlite = sql.compiler({
    name: 'sqlite',
    target: { placeholder: () => '?' },
    // No timestamp type.
    dtypes: ['int', 'float', 'string', 'boolean'],
    rules: ANSI_RULES,
})

/**
 * Compile a tree to a SQL string and its parameters. A type error, naming what is missing, unless the compiler
 * supports every requirement of the tree.
 *
 * @example
 * ```ts
 * const { sql, params } = toSql(query, duckdb)
 * ```
 */
export function toSql<
    N extends AnyNode | { readonly node: AnyNode },
    Name extends string,
    S extends string,
>(
    tree: N & CompileCheck<N, Name, S>,
    c: Compiler<Name, S, Sql, SqlTarget>,
): { sql: string; params: unknown[] } {
    const params: unknown[] = []
    const text = flattenSql(compile<N, Name, S, Sql>(tree, c))
        .map(f =>
            typeof f === 'string' ? f : (params.push(f.value), c.target.placeholder(params.length)),
        )
        .join('')
    return { sql: text, params }
}
