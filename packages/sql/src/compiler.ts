import {
    ALL_TYPECODES,
    dtype,
    ops,
    type Typecode,
    ruleKit,
    type AnyOpDef,
    type BuiltinVOp,
    type Ctx,
    type DataType,
    type TablePath,
    type IVOp,
    type KindsOf,
    type NodeOf,
    type Rule,
} from '@tybis/core'
import { intervalEqSql, intervalLiteralSql, isIntervalEq } from './interval.js'
import { RawSql } from './ops.js'
import { SqlSelect, sqlPlanner, type LevelInput, type SqlSelectOp } from './plan.js'
import { type CompiledQuery, type Sql, f, flattenSql, joinSql, param } from './types.js'

/** What SQL rules may depend on besides the op: placeholders, identifier quoting and type names. */
export interface SqlSyntax {
    /** The placeholder for the `n`th parameter, counting from 1: `$1` or `?`. */
    readonly placeholder: (n: number) => string
    /** Quote an identifier: `"name"` or `` `name` ``. */
    readonly quoteIdent: (name: string) => string
    /**
     * The dialect's type for `dtype`, as written in `CAST(x AS <type>)`, eg `DOUBLE PRECISION`.
     * Throws for a dtype the dialect has no type for.
     */
    readonly compileDtype: (dtype: DataType) => string
    /** Where the dialect puts nulls in an `ORDER BY` key that has no `NULLS FIRST/LAST`. */
    readonly nullsOrder: (direction: 'asc' | 'desc') => ops.NullsOrder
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
/** The standard SQL type for a dtype. */
export function ansiCompileDtype(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'string':
            return 'VARCHAR'
        case 'boolean':
            return 'BOOLEAN'
        case 'int':
            // Standard SQL has no 1-byte integer, so int8 widens to SMALLINT.
            return { 8: 'SMALLINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[dtype.size]
        case 'float':
            return dtype.size === 64 ? 'DOUBLE PRECISION' : 'REAL'
        case 'decimal':
            return `NUMERIC(${dtype.precision}, ${dtype.scale})`
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME'
        case 'timestamp':
            return 'TIMESTAMP'
        case 'interval':
            return 'INTERVAL'
        case 'uuid':
            return 'UUID'
        case 'null':
        case 'custom':
        case 'list':
            throw new Error(`SQL has no type for the ${dtype.typecode} dtype`)
    }
}

export const ANSI_SYNTAX: SqlSyntax = {
    placeholder: n => `$${n}`,
    quoteIdent: name => `"${name.replace(/"/g, '""')}"`,
    compileDtype: ansiCompileDtype,
    // Postgres's order: nulls compare greater than every value.
    nullsOrder: direction => (direction === 'asc' ? 'last' : 'first'),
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

/** A table path as a quoted, dot-separated name. */
function tableName(path: TablePath, c: SqlCtx): string {
    return path.map(part => c.options.quoteIdent(part)).join('.')
}

/** The table that `level` reads and does nothing else to, which can be referenced by its name. */
function bareTable(level: SqlSelectOp): TablePath | undefined {
    const { args } = level
    if (args.input.kind !== 'leaf' || args.input.op.kind !== 'from') return undefined
    const isBare =
        args.filters.length === 0 &&
        Object.keys(args.derives).length === 0 &&
        !args.select &&
        !args.keys &&
        args.sort.length === 0 &&
        args.limit === undefined
    return isBare ? (args.input.op.args['path'] as TablePath) : undefined
}

/** Names a level that another level reads: a table, or the CTE it was emitted as. */
type Ref = (level: SqlSelectOp) => string

/** How the SQL emitter handles one kind of {@link LevelInput}. */
interface InputEmitter<I extends LevelInput> {
    /** The levels it reads, which the statement emits first. */
    readonly levels: (input: I) => SqlSelectOp[]
    /** Its FROM clause, and a condition the level's WHERE must include. */
    readonly emit: (input: I, ref: Ref, c: SqlCtx) => { from: Sql; where?: Sql }
}

type InputOf<K extends LevelInput['kind']> = Extract<LevelInput, { kind: K }>

const INPUT_EMITTERS: { [K in LevelInput['kind']]: InputEmitter<InputOf<K>> } = {
    leaf: {
        levels: () => [],
        // A table is read by its name; any other leaf, such as a subquery, needs an alias.
        emit: ({ op }, _ref, c) => ({
            from: op.kind === 'from' ? c.compile(op) : f`${c.compile(op)} AS ${[SOURCE_ALIAS]}`,
        }),
    },
    level: {
        levels: ({ level }) => [level as SqlSelectOp],
        emit: ({ level }, ref) => ({ from: [ref(level as SqlSelectOp)] }),
    },
    join: {
        levels: ({ left, right }) => [left as SqlSelectOp, right as SqlSelectOp],
        emit: ({ how, left, right, on }, ref, c) => {
            const alias = c.options.quoteIdent
            const l = `${ref(left as SqlSelectOp)} AS ${alias(JOIN_ALIAS.left)}`
            const r = `${ref(right as SqlSelectOp)} AS ${alias(JOIN_ALIAS.right)}`
            const joined = `${l} ${JOIN_KEYWORD[how]} ${r}`
            return { from: on ? f`${[joined]} ON ${c.compile(on)}` : [joined] }
        },
    },
    exists: {
        levels: ({ left, right }) => [left as SqlSelectOp, right as SqlSelectOp],
        emit: ({ anti, left, right, on }, ref, c) => {
            const alias = c.options.quoteIdent
            const r = `${ref(right as SqlSelectOp)} AS ${alias(JOIN_ALIAS.right)}`
            return {
                from: [`${ref(left as SqlSelectOp)} AS ${alias(JOIN_ALIAS.left)}`],
                where: f`${[anti ? 'NOT ' : '']}EXISTS (SELECT 1 FROM ${[r]} WHERE ${c.compile(on)})`,
            }
        },
    },
}

function inputEmitter(input: LevelInput): InputEmitter<LevelInput> {
    return INPUT_EMITTERS[input.kind] as InputEmitter<LevelInput>
}

/** One SELECT statement; `ref` names an input: a table, or the CTE it was emitted as. */
function emitLevel(level: SqlSelectOp, ref: Ref, c: SqlCtx): Sql {
    const { args } = level
    const input = inputEmitter(args.input).emit(args.input, ref, c)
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

    const parts: Sql[] = [f`SELECT ${projection} FROM ${input.from}`]
    const conds = args.filters.map(cond => c.compile(cond))
    if (input.where) conds.unshift(input.where)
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
 * A DAG of SELECTs as one statement: every input that is not a bare table becomes a CTE,
 * named in the order it is emitted. An input read twice is emitted once.
 */
function emitSelect(op: SqlSelectOp, c: SqlCtx): Sql {
    const names = new Map<SqlSelectOp, string>()
    const ctes: Sql[] = []
    const ref = (input: SqlSelectOp): string => {
        const table = bareTable(input)
        if (table) return tableName(table, c)
        const name = names.get(input)
        if (name === undefined) throw new Error('An input was referenced before it was emitted')
        return name
    }
    const visit = (level: SqlSelectOp): void => {
        for (const input of inputEmitter(level.args.input).levels(level.args.input)) {
            if (names.has(input) || bareTable(input)) continue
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

/** The alias of a leaf that is not a table, such as a `mem_table`'s subquery, in a FROM clause. */
export const SOURCE_ALIAS = '_src'

/**
 * A `mem_table` as `(SELECT ... UNION ALL SELECT ...)`, wrapped in a SELECT that casts each
 * column to the dialect's type for its dtype, since a literal only says whether a value is a
 * string, a number or NULL. A column of the null dtype is not cast: it has no type.
 * The cast is outside the UNION ALL because some engines, eg DuckDB, type a UNION ALL of a
 * DATE and a string as a string.
 */
function emitMemTable(op: NodeOf<typeof ops.MemTable>, c: SqlCtx): Sql {
    const { schema, rows } = op.args
    const columns = Object.keys(schema)
    const quote = c.options.quoteIdent
    let selects: Sql[]
    if (rows.length === 0) {
        // Zero rows that still have the right column names.
        selects = [f`SELECT ${[columns.map(name => `NULL AS ${quote(name)}`).join(', ')]} LIMIT 0`]
    } else {
        selects = rows.map((row, i) => {
            const items = row.map((cell, j) => {
                const value = c.compile(cell)
                // A UNION ALL takes its column names from its first SELECT.
                return i === 0 ? f`${value} AS ${[quote(columns[j]!)]}` : value
            })
            return f`SELECT ${joinSql(items, ', ')}`
        })
    }
    const union = f`(${joinSql(selects, ' UNION ALL ')})`
    const items = columns.map(name => {
        const dtype = schema[name]!
        return dtype.typecode === 'null'
            ? quote(name)
            : `CAST(${quote(name)} AS ${c.options.compileDtype(dtype)}) AS ${quote(name)}`
    })
    return f`(SELECT ${[items.join(', ')]} FROM ${union} AS _rows)`
}

/** Quote a string as a SQL string literal, doubling single quotes. */
export function sqlStringLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`
}

/** Rules shared by every SQL dialect. */
export const ANSI_RULES = [
    sqlKit.on(SqlSelect, emitSelect),
    sqlKit.on(ops.From, (op, c) => [tableName(op.args.path, c)]),
    sqlKit.on(ops.MemTable, emitMemTable),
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
    // The planner has already turned a subquery's relation into a SELECT.
    sqlKit.on(ops.ScalarSubquery, (op, c) => f`(${c.compile(op.args.relation)})`),
    sqlKit.on(
        ops.InSubquery,
        (op, c) => f`${c.compile(op.args.operand)} IN (${c.compile(op.args.relation)})`,
    ),
    sqlKit.on(ops.InValues, (op, c) => {
        const operand = op.args.operand
        const values = ops.inValuesCandidates(op)
        if (values.length > 0) {
            return f`${c.compile(operand)} IN (${joinSql(
                values.map(v => c.compile(v)),
                ', ',
            )})`
        }
        // `IN ()` is invalid in most dialects, and SQLite's is false for a null operand.
        if (!operand.dtype.nullable) return ['FALSE']
        return f`CASE WHEN ${c.compile(operand)} IS NULL THEN NULL ELSE FALSE END`
    }),

    sqlKit.on(ops.IntLiteral, op => [String(op.args.value)]),
    // The digits are checked by the op, so they are written inline: a parameter would reach
    // the database as a string or a float.
    sqlKit.on(ops.DecimalLiteral, (op, c) => [
        `CAST(${op.args.value} AS ${c.options.compileDtype(op.args.dtype)})`,
    ]),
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
    sqlKit.on(ops.CountDistinct, (op, c) => f`COUNT(DISTINCT ${c.compile(op.args.operand)})`),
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
    // Most dialects truncate int / int, and Postgres and MySQL give a decimal for a decimal
    // quotient, so the left operand is cast to a float first unless either is one already.
    sqlKit.on(ops.Div, (op, c) => {
        const { left, right } = op.args
        if (left.dtype.typecode === 'float' || right.dtype.typecode === 'float') {
            return paren(infix(c, op, '/'))
        }
        const float = c.options.compileDtype(dtype('float64'))
        return f`(CAST(${c.compile(left)} AS ${[float]}) / ${c.compile(right)})`
    }),
    sqlKit.on(ops.Sum, (op, c) => f`SUM(${c.compile(op.args.operand)})`),
    sqlKit.on(
        ops.Cast,
        (op, c) =>
            f`CAST(${c.compile(op.args.operand)} AS ${[c.options.compileDtype(op.args.to)]})`,
    ),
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

    // A key without `nulls` sorts nulls last, so `NULLS LAST` is written only where the dialect
    // would put them first. A given `nulls` is always written.
    sqlKit.on(ops.SortKey, (op, c) => {
        const inner = c.compile(op.args.operand)
        const withDir: Sql = op.args.direction === 'desc' ? f`${inner} DESC` : inner
        const nulls = op.args.nulls
        if (nulls === undefined && c.options.nullsOrder(op.args.direction) === 'last') {
            return withDir
        }
        return nulls === 'first' ? f`${withDir} NULLS FIRST` : f`${withDir} NULLS LAST`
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

/** Every value op kind the ANSI rules must handle. The list ops are left to dialects with lists. */
type CoreVOpKind = Exclude<BuiltinVOp['kind'], ops.ListKind> | 'raw_sql'
/** Compile error here if a core op has no ANSI rule. */
const _exhaustive: [Exclude<CoreVOpKind, KindsOf<typeof ANSI_RULES>>] extends [never]
    ? true
    : Exclude<CoreVOpKind, KindsOf<typeof ANSI_RULES>> = true
void _exhaustive

/** Every typecode but `list`, for a dialect with no list type, such as SQLite and MySQL. */
export const NO_LIST_TYPECODES = ALL_TYPECODES.filter(
    (tc): tc is Exclude<Typecode, 'list'> => tc !== 'list',
)

type AnySqlRule = Rule<AnyOpDef, Sql, SqlSyntax>

/**
 * The rules of a dialect with a list type: `rules` and the shared list rules. `list_value` is
 * `CAST(ARRAY[...] AS <type>)`, since a literal element is often an untyped parameter, and
 * `collect` is `array_agg`; `rules` has the rest, which differ by dialect. If a list op has
 * no rule, the result is an object that names the missing kinds, which cannot be spread into
 * a dialect's rules: a type error.
 */
export function listRules<const Rs extends readonly AnySqlRule[]>(
    rules: Rs,
): [Exclude<ops.ListKind, KindsOf<[...typeof SHARED_LIST_RULES, ...Rs]>>] extends [never]
    ? readonly [...typeof SHARED_LIST_RULES, ...Rs]
    : { missing: Exclude<ops.ListKind, KindsOf<[...typeof SHARED_LIST_RULES, ...Rs]>> } {
    return [...SHARED_LIST_RULES, ...rules] as never
}
const SHARED_LIST_RULES = [
    sqlKit.on(ops.ListValue, (op, c) => {
        const elements = joinSql(
            op.args.elements.map(e => c.compile(e)),
            ', ',
        )
        return f`CAST(ARRAY[${elements}] AS ${[c.options.compileDtype(op.dtype)]})`
    }),
    sqlKit.on(ops.Collect, (op, c) => f`array_agg(${c.compile(op.args.operand)})`),
    sqlKit.on(ops.ListElement, op => [listElementSql(op.args.name)]),
] as const

/**
 * The SQL name of a list lambda's element, eg `_tybis_e1`. The prefix keeps it apart from the
 * columns the lambda may read, which an element of the same name would hide.
 */
export function listElementSql(name: string): string {
    return `_tybis_${name}`
}

/**
 * Build a SQL dialect compiler: the ANSI rules, the planner, the dialect's dtypes (every one
 * unless given) and the dialect's overrides.
 */
export function sqlDialect<
    const Name extends string,
    const Rs extends readonly AnySqlRule[],
    const TC extends Typecode = Typecode,
>(
    name: Name,
    syntax: SqlSyntax,
    rules: Rs,
    dtypes: readonly TC[] = ALL_TYPECODES as readonly Typecode[] as readonly TC[],
) {
    return sqlKit.compiler({
        name,
        options: syntax,
        dtypes,
        rules: [...ANSI_RULES, ...rules],
        lowerings: [sqlPlanner],
    })
}
