// The `@sql` package: one rule list for DuckDB and SQLite. Dialect-specific
// rules are siblings whose target type names the dialects they serve.

import {
    Add,
    And,
    Col,
    Count,
    Derive,
    Eq,
    Filter,
    From,
    Group,
    Gt,
    Lit,
    Mean,
    Mul,
    Random,
    Sub,
    Sum,
    Upper,
    makeIsKind,
    type CanHandleChild,
    type DataType,
    type IVOp,
    type IROp,
    type Op,
    type Schema,
    type VisitNext,
} from './core.js'

/** The SQL dialects the rules serve. */
export type Dialect = 'duckdb' | 'sqlite'
/** What SQL rules may depend on: the dialect, and the engine version. */
export interface SqlTarget<D extends Dialect = Dialect> {
    readonly dialect: D
    /** Engine version, for rules that depend on it. */
    readonly version?: number
}

/** A value sent as a query parameter rather than inlined into the SQL text. */
export type Param = { readonly value: unknown }
/** SQL text and parameters. Children nest instead of being copied, so composing is linear in output size; {@link flattenSql} removes the nesting once, in {@link finalize}. */
export type Sql = readonly (string | Param | Sql)[]
type Next = VisitNext<Sql, SqlTarget>

/**
 * Compose SQL from a template. Interpolated values must be `Sql`, so a child compiled with `visit` drops in as-is.
 *
 * @example
 * ```ts
 * sqlf`covar_pop(${visit(op.x)}, ${visit(op.y)})`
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

type NoTimestamp = Exclude<DataType, 'timestamp'>
const literal = (op: Lit): Sql =>
    op.dtype() === 'boolean' ? [op.value ? 'TRUE' : 'FALSE'] : [{ value: op.value }]
const isFor = <D extends Dialect>(t: SqlTarget, ...ds: D[]): t is SqlTarget<D> =>
    (ds as Dialect[]).includes(t.dialect)

/**
 * Rules for the core ops in DuckDB and SQLite. Leaves that carry a dtype have one rule per dialect, and
 * SQLite's exclude `timestamp`. Pass to {@link compile} with a target such as `{ dialect: 'duckdb' }`.
 */
export const SQL_RULES = [
    // Leaves that carry a dtype come in dialect siblings: SQLite's exclude timestamp.
    {
        name: 'lit (duckdb)',
        canHandle: (op: Op, t: SqlTarget<'duckdb'>): op is Lit =>
            op.kind === 'lit' && isFor(t, 'duckdb'),
        handle: (op: Lit): Sql =>
            op.dtype() === 'timestamp'
                ? sqlf`CAST(${[{ value: op.value }]} AS TIMESTAMP)`
                : literal(op),
    },
    {
        name: 'lit (sqlite)',
        canHandle: (op: Op, t: SqlTarget<'sqlite'>): op is Lit<NoTimestamp> =>
            op.kind === 'lit' && isFor(t, 'sqlite') && (op as Lit).dtype() !== 'timestamp',
        handle: (op: Lit<NoTimestamp>): Sql => literal(op),
    },
    {
        name: 'col (duckdb)',
        canHandle: (op: Op, t: SqlTarget<'duckdb'>): op is Col =>
            op.kind === 'col' && isFor(t, 'duckdb'),
        handle: (op: Col): Sql => ident(op.name),
    },
    {
        name: 'col (sqlite)',
        canHandle: (op: Op, t: SqlTarget<'sqlite'>): op is Col<string, NoTimestamp> =>
            op.kind === 'col' && isFor(t, 'sqlite') && (op as Col).dtype() !== 'timestamp',
        handle: (op: Col<string, NoTimestamp>): Sql => ident(op.name),
    },
    {
        name: 'from (duckdb)',
        canHandle: (op: Op, t: SqlTarget<'duckdb'>): op is From =>
            op.kind === 'from' && isFor(t, 'duckdb'),
        handle: (op: From): Sql => sqlf`SELECT * FROM ${ident(op.table)}`,
    },
    {
        name: 'from (sqlite)',
        canHandle: (op: Op, t: SqlTarget<'sqlite'>): op is From<Record<string, NoTimestamp>> =>
            op.kind === 'from' &&
            isFor(t, 'sqlite') &&
            !Object.values((op as From).schema()).includes('timestamp'),
        handle: (op: From<Record<string, NoTimestamp>>): Sql =>
            sqlf`SELECT * FROM ${ident(op.table)}`,
    },
    {
        canHandle: makeIsKind<Add<IVOp, IVOp>>('add'),
        handle: (op: Add<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} + ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Sub<IVOp, IVOp>>('sub'),
        handle: (op: Sub<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} - ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Mul<IVOp, IVOp>>('mul'),
        handle: (op: Mul<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} * ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Eq<IVOp, IVOp>>('eq'),
        handle: (op: Eq<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} = ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Gt<IVOp, IVOp>>('gt'),
        handle: (op: Gt<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} > ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<And<IVOp, IVOp>>('and'),
        handle: (op: And<IVOp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`(${n(op.left)} AND ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Upper<IVOp>>('upper'),
        handle: (op: Upper<IVOp>, _t: SqlTarget, n: Next) => sqlf`UPPER(${n(op.operand)})`,
    },
    { canHandle: makeIsKind<Count>('count'), handle: (): Sql => ['COUNT(*)'] },
    { canHandle: makeIsKind<Random>('random'), handle: (): Sql => ['random()'] },
    {
        canHandle: makeIsKind<Sum<IVOp>>('sum'),
        handle: (op: Sum<IVOp>, _t: SqlTarget, n: Next) => sqlf`SUM(${n(op.operand)})`,
    },
    {
        canHandle: makeIsKind<Mean<IVOp>>('mean'),
        handle: (op: Mean<IVOp>, _t: SqlTarget, n: Next) => sqlf`AVG(${n(op.operand)})`,
    },
    {
        canHandle: makeIsKind<Filter<IROp, IVOp>>('filter'),
        handle: (op: Filter<IROp, IVOp>, _t: SqlTarget, n: Next) =>
            sqlf`SELECT * FROM (${n(op.source)}) AS _t WHERE ${n(op.cond)}`,
    },
    {
        canHandle: makeIsKind<Derive<IROp, Record<string, IVOp>>>('derive'),
        handle: (op: Derive<IROp, Record<string, IVOp>>, _t: SqlTarget, n: Next) => {
            const items = Object.entries(op.exprs).map(([k, v]) => sqlf`${n(v)} AS ${ident(k)}`)
            return sqlf`SELECT *, ${join(items, ', ')} FROM (${n(op.source)}) AS _t`
        },
    },
    {
        canHandle: makeIsKind<Group<IROp, string, Record<string, IVOp>>>('group'),
        handle: (op: Group<IROp, string, Record<string, IVOp>>, _t: SqlTarget, n: Next) => {
            const keys = op.keys.map(ident)
            const aggs = Object.entries(op.aggs).map(([k, v]) => sqlf`${n(v)} AS ${ident(k)}`)
            return sqlf`SELECT ${join([...keys, ...aggs], ', ')} FROM (${n(op.source)}) AS _t GROUP BY ${join(keys, ', ')}`
        },
    },
] as const

/** Turn compiled SQL into a string and its parameters, with the dialect's placeholders. */
export function finalize(sql: Sql, target: SqlTarget): { sql: string; params: unknown[] } {
    const params: unknown[] = []
    const text = flattenSql(sql)
        .map(f =>
            typeof f === 'string'
                ? f
                : (params.push(f.value), target.dialect === 'duckdb' ? `$${params.length}` : '?'),
        )
        .join('')
    return { sql: text, params }
}

export type { CanHandleChild, Schema }
