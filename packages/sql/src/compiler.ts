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
} from '@tybis/core'
import { intervalEqSql, intervalLiteralSql, isIntervalEq } from './interval.js'
import { RawSql } from './ops.js'
import { SqlSelect, planSql, sqlPlanner, type SqlSelectOp } from './plan.js'
import { type CompiledQuery, type Sql, f, flattenSql, joinSql, param } from './types.js'

/** What SQL rules may depend on besides the op: identifier quoting and parameter placeholders. */
export interface SqlSyntax {
    /** The placeholder for the `n`th parameter, counting from 1: `$1` or `?`. */
    readonly placeholder: (n: number) => string
    /** Quote an identifier: `"name"` or `` `name` ``. */
    readonly quoteIdent: (name: string) => string
}

/** Resolve the parameters of `sql` into the syntax's placeholders. */
export function finalize(sql: Sql, syntax: SqlSyntax): CompiledQuery {
    const params: unknown[] = []
    let out = ''
    for (const frag of flattenSql(sql)) {
        if (typeof frag === 'string') {
            out += frag
        } else {
            params.push(frag.value)
            out += syntax.placeholder(params.length)
        }
    }
    return { sql: out, params }
}

/**
 * Rule kit for SQL compilers: rules produce {@link Sql} and see a {@link SqlSyntax}; compiling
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
export const sqlKit = ruleKit<Sql, SqlSyntax, CompiledQuery>(finalize)

/** ANSI quoting with `$n` placeholders. */
export const ANSI_SYNTAX: SqlSyntax = {
    placeholder: n => `$${n}`,
    quoteIdent: name => `"${name.replace(/"/g, '""')}"`,
}

type SqlCtx = Ctx<Sql, SqlSyntax>

const paren = (s: Sql): Sql => f`(${s})`

type Shift = { readonly args: { readonly operand: IVOp; readonly interval: IVOp } }

/** A date plus or minus an interval. Postgres and DuckDB make it a timestamp, so cast it back. */
function dateShiftSql(op: Shift, c: SqlCtx, sym: '+' | '-'): Sql {
    let operand = c.compile(op.args.operand)
    // A literal is an untyped parameter, so `$1 + INTERVAL ...` would be ambiguous.
    if (op.args.operand.kind === ops.DateLiteral.kind) operand = f`CAST(${operand} AS DATE)`
    return f`CAST((${operand} ${[sym]} ${c.compile(op.args.interval)}) AS DATE)`
}

/** A timestamp plus or minus an interval. */
function timestampShiftSql(op: Shift, c: SqlCtx, sym: '+' | '-'): Sql {
    let operand = c.compile(op.args.operand)
    if (op.args.operand.kind === ops.TimestampLiteral.kind) {
        operand = f`CAST(${operand} AS TIMESTAMPTZ)`
    }
    return f`(${operand} ${[sym]} ${c.compile(op.args.interval)})`
}

function infix(
    c: SqlCtx,
    op: { readonly args: { readonly left: IVOp; readonly right: IVOp } },
    sym: string,
): Sql {
    return f`${c.compile(op.args.left)} ${[sym]} ${c.compile(op.args.right)}`
}

/** `expr AS alias`, or `expr` alone when it is already a reference to `alias`. */
function aliasIfNeeded(expr: Sql, alias: string, c: SqlCtx): Sql {
    const quoted = c.options.quoteIdent(alias)
    if (expr.length === 1 && expr[0] === quoted) return expr
    return f`${expr} AS ${[quoted]}`
}

const JOIN_KEYWORD = {
    inner: 'INNER JOIN',
    left: 'LEFT JOIN',
    right: 'RIGHT JOIN',
    full: 'FULL JOIN',
    cross: 'CROSS JOIN',
} as const

/** The aliases of the two inputs of a join, which side-tagged column references use. */
const JOIN_ALIAS = { left: 'l', right: 'r' } as const

/** Whether `level` only reads a table, so it can be referenced by the table's name. */
function isBareTable(level: SqlSelectOp): boolean {
    const { args } = level
    return (
        args.table !== undefined &&
        args.filters.length === 0 &&
        Object.keys(args.derives).length === 0 &&
        !args.select &&
        !args.keys &&
        args.sort.length === 0 &&
        args.limit === undefined
    )
}

/** The inputs of `level` that are SELECTs of their own. */
function inputsOf(level: SqlSelectOp): SqlSelectOp[] {
    const { args } = level
    return [args.source, args.joinLeft, args.joinRight, args.existsRight].filter(
        (x): x is SqlSelectOp => x !== undefined,
    )
}

/** One SELECT statement; `ref` names an input: a table, or the CTE it was emitted as. */
function emitLevel(level: SqlSelectOp, ref: (input: SqlSelectOp) => string, c: SqlCtx): Sql {
    const { args } = level
    const alias = (a: string) => c.options.quoteIdent(a)
    let from: string | Sql
    if (args.join) {
        const l = `${ref(args.joinLeft as SqlSelectOp)} AS ${alias(JOIN_ALIAS.left)}`
        const r = `${ref(args.joinRight as SqlSelectOp)} AS ${alias(JOIN_ALIAS.right)}`
        const joined = `${l} ${JOIN_KEYWORD[args.join]} ${r}`
        from = args.joinOn ? f`${[joined]} ON ${c.compile(args.joinOn)}` : [joined]
    } else if (args.exists) {
        from = `${ref(args.source as SqlSelectOp)} AS ${alias(JOIN_ALIAS.left)}`
    } else if (args.source) {
        from = ref(args.source as SqlSelectOp)
    } else {
        from = args.table!.map(part => c.options.quoteIdent(part)).join('.')
    }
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
        const shadows = args.sourceColumns.some(n => derived.has(n))
        const kept: Sql[] = shadows
            ? args.sourceColumns.filter(n => !derived.has(n)).map(n => [c.options.quoteIdent(n)])
            : [['*']]
        projection = joinSql([...kept, ...aliased(args.derives)], ', ')
    } else {
        projection = ['*']
    }

    const parts: Sql[] = [f`SELECT ${projection} FROM ${typeof from === 'string' ? [from] : from}`]
    const conds = args.filters.map(cond => c.compile(cond))
    if (args.exists) {
        const right = `${ref(args.existsRight as SqlSelectOp)} AS ${alias(JOIN_ALIAS.right)}`
        const not = args.exists === 'anti' ? 'NOT ' : ''
        conds.unshift(
            f`${[not]}EXISTS (SELECT 1 FROM ${[right]} WHERE ${c.compile(args.existsOn as IVOp)})`,
        )
    }
    if (conds.length > 0) {
        const wrapped = conds.length === 1 ? conds : conds.map(paren)
        parts.push(f` WHERE ${joinSql(wrapped, ' AND ')}`)
    }
    if (args.keys && Object.keys(args.keys).length > 0) {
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
    if (args.limit !== undefined) parts.push(f` LIMIT ${[String(args.limit)]}`)
    return joinSql(parts, '')
}

/**
 * A tree of SELECTs as one statement: every input that is not a bare table becomes a CTE,
 * named in the order it is emitted.
 */
function emitSelect(op: SqlSelectOp, c: SqlCtx): Sql {
    const names = new Map<SqlSelectOp, string>()
    const ctes: Sql[] = []
    const ref = (input: SqlSelectOp): string => {
        if (isBareTable(input)) {
            return input.args.table!.map(part => c.options.quoteIdent(part)).join('.')
        }
        const name = names.get(input)
        if (name === undefined) throw new Error('An input was referenced before it was emitted')
        return name
    }
    const visit = (level: SqlSelectOp): void => {
        for (const input of inputsOf(level)) {
            if (names.has(input) || isBareTable(input)) continue
            visit(input)
            const name = `_cte_${names.size}`
            names.set(input, name)
            ctes.push(f`${[name]} AS (${emitLevel(input, ref, c)})`)
        }
    }
    visit(op)
    const tail = emitLevel(op, ref, c)
    return ctes.length === 0 ? tail : f`WITH ${joinSql(ctes, ', ')} ${tail}`
}

/** Rules shared by every SQL dialect. */
export const ANSI_RULES = [
    sqlKit.on(SqlSelect, emitSelect),
    sqlKit.on(ops.ColRef, (op, c) => {
        const col = c.options.quoteIdent(op.args.name)
        const side = op.args.side
        return side ? [`${c.options.quoteIdent(JOIN_ALIAS[side])}.${col}`] : [col]
    }),
    sqlKit.on(
        ops.Coalesce,
        (op, c) =>
            f`COALESCE(${joinSql(
                op.args.operands.map(o => c.compile(o)),
                ', ',
            )})`,
    ),
    sqlKit.on(ops.RowNumber, () => ['ROW_NUMBER()']),
    sqlKit.on(ops.Rank, () => ['RANK()']),
    sqlKit.on(ops.DenseRank, () => ['DENSE_RANK()']),
    sqlKit.on(ops.Window, (op, c) => {
        const spec: Sql[] = []
        const { groupBy, sortBy } = op.args
        if (groupBy.length > 0) {
            spec.push(
                f`PARTITION BY ${joinSql(
                    groupBy.map(p => c.compile(p)),
                    ', ',
                )}`,
            )
        }
        if (sortBy.length > 0) {
            spec.push(
                f`ORDER BY ${joinSql(
                    sortBy.map(o => c.compile(o)),
                    ', ',
                )}`,
            )
        }
        return f`${c.compile(op.args.func)} OVER (${joinSql(spec, ' ')})`
    }),
    sqlKit.on(ops.ScalarSubquery, (op, c) => f`(${c.compile(planSql(op.args.relation))})`),
    sqlKit.on(
        ops.InSubquery,
        (op, c) => f`${c.compile(op.args.operand)} IN (${c.compile(planSql(op.args.relation))})`,
    ),

    sqlKit.on(ops.IntLiteral, op => [String(op.args.value)]),
    sqlKit.on(ops.FloatLiteral, op => {
        const v = op.args.value
        if (Number.isNaN(v)) return [`'NaN'`]
        if (!Number.isFinite(v)) return [v > 0 ? `'Infinity'` : `'-Infinity'`]
        return [String(v)]
    }),
    sqlKit.on(ops.StringLiteral, op => [param(op.args.value)]),
    sqlKit.on(ops.BooleanLiteral, op => [op.args.value ? 'TRUE' : 'FALSE']),
    sqlKit.on(ops.NullLiteral, () => ['NULL']),
    sqlKit.on(ops.TimestampLiteral, op => [param(op.args.value)]),
    sqlKit.on(ops.DateLiteral, op => [param(op.args.value)]),
    sqlKit.on(ops.TimeLiteral, op => [param(op.args.value)]),
    sqlKit.on(ops.IntervalLiteral, op => intervalLiteralSql(op.args)),
    sqlKit.on(ops.UuidLiteral, op => [param(op.args.value)]),

    sqlKit.on(ops.IsNull, (op, c) => f`${c.compile(op.args.operand)} IS NULL`),
    sqlKit.on(ops.IsNotNull, (op, c) => f`${c.compile(op.args.operand)} IS NOT NULL`),
    sqlKit.on(ops.CountStar, () => ['COUNT(*)']),
    sqlKit.on(ops.Count, (op, c) => f`COUNT(${c.compile(op.args.operand)})`),
    sqlKit.on(RawSql, op => [op.args.rawSql]),

    sqlKit.on(ops.Eq, (op, c) => infix(c, op, '=')),
    sqlKit.on(
        ops.Eq,
        (op, c) => intervalEqSql(c.compile(op.args.left), c.compile(op.args.right)),
        isIntervalEq,
    ),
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
        const withDir: Sql = op.args.direction === 'desc' ? f`${inner} DESC` : inner
        if (op.args.nulls === 'first') return f`${withDir} NULLS FIRST`
        if (op.args.nulls === 'last') return f`${withDir} NULLS LAST`
        return withDir
    }),

    sqlKit.on(
        ops.TemporalToString,
        (op, c) => f`TO_CHAR(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
    ),

    sqlKit.on(ops.DateAdd, (op, c) => dateShiftSql(op, c, '+')),
    sqlKit.on(ops.DateSub, (op, c) => dateShiftSql(op, c, '-')),
    sqlKit.on(ops.TimestampAdd, (op, c) => timestampShiftSql(op, c, '+')),
    sqlKit.on(ops.TimestampSub, (op, c) => timestampShiftSql(op, c, '-')),
    sqlKit.on(ops.IntervalAdd, (op, c) => paren(infix(c, op, '+'))),
    sqlKit.on(ops.IntervalSub, (op, c) => paren(infix(c, op, '-'))),
    sqlKit.on(
        ops.IntervalMul,
        (op, c) => f`(${c.compile(op.args.interval)} * ${c.compile(op.args.factor)})`,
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
    const Rs extends readonly Rule<AnyOpDef, Sql, SqlSyntax>[],
>(name: Name, syntax: SqlSyntax, rules: Rs) {
    return sqlKit.compiler({
        name,
        options: syntax,
        dtypes: ALL_TYPECODES,
        rules: [...ANSI_RULES, ...rules],
        lowerings: [sqlPlanner],
    })
}
