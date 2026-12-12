import {
    ALL_TYPECODES,
    ops,
    ruleKit,
    type AnyOpDef,
    type BuiltinVOp,
    type Ctx,
    type IVOp,
    type KindsOf,
    type Rule,
} from 'tybis'
import { RawSql } from './ops.js'
import { SqlSelect, sqlPlanner, type SqlSelectOp } from './plan.js'
import { type CompiledQuery, type Sql, f, flattenSql, joinSql, param } from './types.js'

/** What SQL rules may depend on besides the op: identifier quoting and parameter placeholders. */
export interface SqlTarget {
    /** The placeholder for the `n`th parameter, counting from 1: `$1` or `?`. */
    readonly placeholder: (n: number) => string
    /** Quote an identifier: `"name"` or `` `name` ``. */
    readonly quoteIdent: (name: string) => string
}

/** Resolve the parameters of `sql` into the target's placeholders. */
export function finalize(sql: Sql, target: SqlTarget): CompiledQuery {
    const params: unknown[] = []
    let out = ''
    for (const frag of flattenSql(sql)) {
        if (typeof frag === 'string') {
            out += frag
        } else {
            params.push(frag.value)
            out += target.placeholder(params.length)
        }
    }
    return { sql: out, params }
}

/**
 * Rule kit for SQL compilers: rules produce {@link Sql} and see a {@link SqlTarget}; compiling
 * returns a {@link CompiledQuery}. Use `sqlKit.on` to write rules for your own ops.
 *
 * @example
 * ```ts
 * const duckdbStats = extend(duckdbSql, {
 *     name: 'duckdb+stats',
 *     rules: [sqlKit.on(Cov, (op, c) => f`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`)],
 * })
 * ```
 */
export const sqlKit = ruleKit<Sql, SqlTarget, CompiledQuery>(finalize)

/** ANSI quoting with `$n` placeholders. */
export const ANSI_TARGET: SqlTarget = {
    placeholder: n => `$${n}`,
    quoteIdent: name => `"${name.replace(/"/g, '""')}"`,
}

type SqlCtx = Ctx<Sql, SqlTarget>

const paren = (s: Sql): Sql => f`(${s})`

function infix(
    c: SqlCtx,
    op: { readonly args: { readonly left: IVOp; readonly right: IVOp } },
    sym: string,
): Sql {
    return f`${c.compile(op.args.left)} ${[sym]} ${c.compile(op.args.right)}`
}

/** `expr AS alias`, or `expr` alone when it is already a reference to `alias`. */
function aliasIfNeeded(expr: Sql, alias: string, c: SqlCtx): Sql {
    const quoted = c.target.quoteIdent(alias)
    if (expr.length === 1 && expr[0] === quoted) return expr
    return f`${expr} AS ${[quoted]}`
}

/** One SELECT statement, reading `from`. */
function emitLevel(level: SqlSelectOp, from: string, c: SqlCtx): Sql {
    const { args, params } = level
    const aliased = (exprs: { readonly [name: string]: IVOp }): Sql[] =>
        Object.entries(exprs).map(([name, op]) => aliasIfNeeded(c.compile(op), name, c))

    let projection: Sql
    if (args.keys && args.aggs) {
        projection = joinSql([...aliased(args.keys), ...aliased(args.aggs)], ', ')
    } else if (args.select) {
        projection = joinSql(aliased(args.select), ', ')
    } else if (Object.keys(args.derives).length > 0) {
        // A derive that shadows an input column must list the other columns explicitly.
        const derived = new Set(Object.keys(args.derives))
        const shadows = params.sourceColumns.some(n => derived.has(n))
        const kept: Sql[] = shadows
            ? params.sourceColumns.filter(n => !derived.has(n)).map(n => [c.target.quoteIdent(n)])
            : [['*']]
        projection = joinSql([...kept, ...aliased(args.derives)], ', ')
    } else {
        projection = ['*']
    }

    const parts: Sql[] = [f`SELECT ${projection} FROM ${[from]}`]
    if (args.filters.length > 0) {
        const conds = args.filters.map(cond => c.compile(cond))
        const wrapped = conds.length === 1 ? conds : conds.map(paren)
        parts.push(f` WHERE ${joinSql(wrapped, ' AND ')}`)
    }
    if (args.keys) {
        parts.push(
            f` GROUP BY ${joinSql(
                Object.values(args.keys).map(k => c.compile(k)),
                ', ',
            )}`,
        )
    }
    if (args.sort.length > 0) {
        parts.push(
            f` ORDER BY ${joinSql(
                args.sort.map(s => c.compile(s)),
                ', ',
            )}`,
        )
    }
    if (params.limit !== undefined) parts.push(f` LIMIT ${[String(params.limit)]}`)
    return joinSql(parts, '')
}

/** A chain of SELECTs as one statement: every level but the last becomes a CTE. */
function emitSelect(op: SqlSelectOp, c: SqlCtx): Sql {
    const chain: SqlSelectOp[] = []
    for (let cur: SqlSelectOp | undefined = op; cur; cur = cur.args.source as SqlSelectOp) {
        chain.unshift(cur)
    }
    const fromOf = (i: number): string => {
        if (i > 0) return `_cte_${i - 1}`
        const table = chain[0]!.params.table
        if (!table) throw new Error('The first SELECT must read a table')
        return table.map(part => c.target.quoteIdent(part)).join('.')
    }
    const last = chain.length - 1
    const tail = emitLevel(chain[last]!, fromOf(last), c)
    if (last === 0) return tail
    const ctes = chain
        .slice(0, last)
        .map((lvl, i) => f`${[`_cte_${i}`]} AS (${emitLevel(lvl, fromOf(i), c)})`)
    return f`WITH ${joinSql(ctes, ', ')} ${tail}`
}

/** Rules shared by every SQL dialect. */
export const ANSI_RULES = [
    sqlKit.on(SqlSelect, emitSelect),
    sqlKit.on(ops.ColRef, (op, c) => [c.target.quoteIdent(op.params.name)]),

    sqlKit.on(ops.IntLiteral, op => [String(op.params.value)]),
    sqlKit.on(ops.FloatLiteral, op => {
        const v = op.params.value
        if (Number.isNaN(v)) return [`'NaN'`]
        if (!Number.isFinite(v)) return [v > 0 ? `'Infinity'` : `'-Infinity'`]
        return [String(v)]
    }),
    sqlKit.on(ops.StringLiteral, op => [param(op.params.value)]),
    sqlKit.on(ops.BooleanLiteral, op => [op.params.value ? 'TRUE' : 'FALSE']),
    sqlKit.on(ops.NullLiteral, () => ['NULL']),
    sqlKit.on(ops.TimestampLiteral, op => [param(op.params.value)]),
    sqlKit.on(ops.DateLiteral, op => [param(op.params.value)]),
    sqlKit.on(ops.TimeLiteral, op => [param(op.params.value)]),
    sqlKit.on(ops.IntervalLiteral, op => [param(op.params.value)]),
    sqlKit.on(ops.UuidLiteral, op => [param(op.params.value)]),

    sqlKit.on(ops.IsNull, (op, c) => f`${c.compile(op.args.operand)} IS NULL`),
    sqlKit.on(ops.IsNotNull, (op, c) => f`${c.compile(op.args.operand)} IS NOT NULL`),
    sqlKit.on(ops.CountStar, () => ['COUNT(*)']),
    sqlKit.on(ops.Count, (op, c) => f`COUNT(${c.compile(op.args.operand)})`),
    sqlKit.on(RawSql, op => [op.params.rawSql]),

    sqlKit.on(ops.Eq, (op, c) => infix(c, op, '=')),
    sqlKit.on(ops.Gt, (op, c) => infix(c, op, '>')),
    sqlKit.on(ops.Ge, (op, c) => infix(c, op, '>=')),
    sqlKit.on(ops.Lt, (op, c) => infix(c, op, '<')),
    sqlKit.on(ops.Le, (op, c) => infix(c, op, '<=')),
    sqlKit.on(ops.Min, (op, c) => f`MIN(${c.compile(op.args.operand)})`),
    sqlKit.on(ops.Max, (op, c) => f`MAX(${c.compile(op.args.operand)})`),

    sqlKit.on(ops.LogicalNot, (op, c) => f`NOT ${paren(c.compile(op.args.operand))}`),
    sqlKit.on(
        ops.LogicalAnd,
        (op, c) => f`${paren(c.compile(op.args.left))} AND ${paren(c.compile(op.args.right))}`,
    ),
    sqlKit.on(
        ops.LogicalOr,
        (op, c) => f`${paren(c.compile(op.args.left))} OR ${paren(c.compile(op.args.right))}`,
    ),

    sqlKit.on(ops.Add, (op, c) => paren(infix(c, op, '+'))),
    sqlKit.on(ops.Sub, (op, c) => paren(infix(c, op, '-'))),
    sqlKit.on(ops.Mul, (op, c) => paren(infix(c, op, '*'))),
    sqlKit.on(ops.Div, (op, c) => paren(infix(c, op, '/'))),
    sqlKit.on(ops.Sum, (op, c) => f`SUM(${c.compile(op.args.operand)})`),
    sqlKit.on(ops.Mean, (op, c) => f`AVG(${c.compile(op.args.operand)})`),

    sqlKit.on(ops.Upper, (op, c) => f`UPPER(${c.compile(op.args.operand)})`),
    sqlKit.on(ops.Lower, (op, c) => f`LOWER(${c.compile(op.args.operand)})`),
    sqlKit.on(
        ops.Contains,
        (op, c) => f`POSITION(${c.compile(op.args.pattern)} IN ${c.compile(op.args.operand)}) > 0`,
    ),
    sqlKit.on(ops.StartsWith, (op, c) => {
        const operand = c.compile(op.args.operand)
        const prefix = c.compile(op.args.prefix)
        return f`SUBSTRING(${operand} FROM 1 FOR LENGTH(${prefix})) = ${prefix}`
    }),
    sqlKit.on(ops.EndsWith, (op, c) => {
        const operand = c.compile(op.args.operand)
        const suffix = c.compile(op.args.suffix)
        return f`SUBSTRING(${operand} FROM LENGTH(${operand}) - LENGTH(${suffix}) + 1) = ${suffix}`
    }),

    sqlKit.on(ops.SortKey, (op, c) => {
        const inner = c.compile(op.args.operand)
        const withDir: Sql = op.params.direction === 'desc' ? f`${inner} DESC` : inner
        if (op.params.nulls === 'first') return f`${withDir} NULLS FIRST`
        if (op.params.nulls === 'last') return f`${withDir} NULLS LAST`
        return withDir
    }),

    sqlKit.on(
        ops.TemporalToString,
        (op, c) => f`TO_CHAR(${c.compile(op.args.operand)}, ${[param(op.params.format)]})`,
    ),
] as const

/** Every value op kind the ANSI rules must handle. */
type CoreVOpKind = BuiltinVOp['kind'] | 'raw_sql'
/** Compile error here if a core op has no ANSI rule. */
const _exhaustive: [Exclude<CoreVOpKind, KindsOf<typeof ANSI_RULES>>] extends [never]
    ? true
    : Exclude<CoreVOpKind, KindsOf<typeof ANSI_RULES>> = true
void _exhaustive

/** Build a SQL dialect compiler: the ANSI rules, the planner, every dtype, and the dialect's overrides. */
export function sqlDialect<
    const Name extends string,
    const Rs extends readonly Rule<AnyOpDef, Sql, SqlTarget>[],
>(name: Name, target: SqlTarget, rules: Rs) {
    return sqlKit.compiler({
        name,
        target,
        dtypes: ALL_TYPECODES,
        rules: [...ANSI_RULES, ...rules],
        lowerings: [sqlPlanner],
    })
}
