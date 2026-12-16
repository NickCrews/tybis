import {
    ALL_TYPECODES,
    ops,
    ruleKit,
    type BuiltinVOp,
    type Ctx,
    type IVOp,
    type IROp,
    type DataType,
    type KindsOf,
    type NodeOf,
    type SupportedOf,
    type Typecode,
    someVOp,
} from '@tybis/core'
import { RawSql } from '@tybis/sql/ops'
import { duckdbReadCsv, duckdbReadParquet } from '@tybis/sql'

/** The names a join gives its inputs, which side-tagged column references use. */
const JOIN_ALIASES = { left: 'l', right: 'r' } as const

/** Rule kit for PRQL: rules produce PRQL text. Use `prqlKit.on` to write rules for your own ops. */
export const prqlKit = ruleKit<string, {}>()

type PrqlCtx = Ctx<string, {}>

const infix =
    (sym: string) =>
    (op: { readonly args: { readonly left: IVOp; readonly right: IVOp } }, c: PrqlCtx) =>
        `${c.compile(op.args.left)} ${sym} ${c.compile(op.args.right)}`
const prefix = (fn: string) => (op: { readonly args: { readonly operand: IVOp } }, c: PrqlCtx) =>
    `${fn} ${c.compile(op.args.operand)}`
const exprList = (exprs: { readonly [name: string]: IVOp }, c: PrqlCtx, indent: string) =>
    Object.entries(exprs)
        .map(([k, v]) => `${indent}${k} = ${c.compile(v)}`)
        .join(',\n')

const isWindow = (v: IVOp): v is NodeOf<typeof ops.Window> => v.kind === 'window'
const RANKING = new Set(['row_number', 'rank', 'dense_rank'])

/** A join input: a table name, or a parenthesized pipeline. */
function joinInput(op: IROp, c: PrqlCtx): string {
    if (op.kind === 'from') return (op.args['path'] as readonly string[]).map(prqlIdent).join('.')
    const inner = c
        .compile(op)
        .split('\n')
        .map(line => `  ${line}`)
        .join('\n')
    return `(\n${inner}\n)`
}

/**
 * A derive with window functions: one PRQL step per derivation, since each window needs its
 * own `group` and `sort`. A step reads the columns of the steps before it, so a derivation
 * may not read a column that an earlier one in the same derive replaces.
 */
function windowDerive(op: NodeOf<typeof ops.Derive>, c: PrqlCtx): string {
    const steps: string[] = [c.compile(op.args.source)]
    const replaced = new Set<string>()
    for (const [name, v] of Object.entries(op.args.exprs)) {
        if (someVOp(v, o => o.kind === 'col_ref' && replaced.has(o.args['name'] as string))) {
            throw new Error(
                `PRQL: derivation '${name}' reads a column that an earlier derivation of the same derive() replaces`,
            )
        }
        if (name in op.args.source.schema) replaced.add(name)
        if (!isWindow(v)) {
            steps.push(`derive {${name} = ${c.compile(v)}}`)
            continue
        }
        const { func, groupBy, sortBy } = v.args
        let body = `derive {${name} = ${c.compile(func)}}`
        // PRQL's default frame in a sorted window is the whole group; SQL's (and tybis's)
        // is the rows up to this row's peers. Ranking functions ignore the frame.
        if (sortBy.length > 0 && !RANKING.has(func.kind)) body = `window range:..0 (${body})`
        if (sortBy.length > 0) body = `sort {${sortBy.map(k => c.compile(k)).join(', ')}} | ${body}`
        if (groupBy.length > 0 || sortBy.length > 0) {
            body = `group {${groupBy.map(p => c.compile(p)).join(', ')}} (${body})`
        }
        steps.push(body)
    }
    return steps.join('\n')
}

const TIME_UNITS = [
    ['hours', 3_600_000_000],
    ['minutes', 60_000_000],
    ['seconds', 1_000_000],
    ['microseconds', 1],
] as const

/** A PRQL interval, eg `(3months + 4days)`: a sum of literals with units. */
function prqlInterval(v: { months: number; days: number; micros: number }): string {
    const parts: string[] = []
    if (v.months !== 0) parts.push(`${v.months}months`)
    if (v.days !== 0) parts.push(`${v.days}days`)
    let rest = Math.abs(v.micros)
    const sign = v.micros < 0 ? '-' : ''
    for (const [unit, size] of TIME_UNITS) {
        const n = Math.floor(rest / size)
        rest -= n * size
        if (n !== 0) parts.push(`${sign}${n}${unit}`)
    }
    if (parts.length === 0) return '0days'
    return `(${parts.join(' + ')})`
}

type Shift = { readonly args: { readonly operand: IVOp; readonly interval: IVOp } }

/** A date plus or minus an interval. Most SQL backends make it a timestamp, so cast it back. */
const dateShift = (sym: '+' | '-') => (op: Shift, c: PrqlCtx) =>
    `(${c.compile(op.args.operand)} ${sym} ${c.compile(op.args.interval)} | as date)`

/** A timestamp plus or minus an interval. */
const timestampShift = (sym: '+' | '-') => (op: Shift, c: PrqlCtx) =>
    `(${c.compile(op.args.operand)} ${sym} ${c.compile(op.args.interval)})`

/**
 * The PRQL type for a `cast` target. PRQL has one int and one float type, whatever the size,
 * and no decimal type.
 */
function prqlType(to: DataType): string {
    switch (to.typecode) {
        case 'int':
            return 'int'
        case 'float':
            return 'float'
        case 'string':
            return 'text'
        default:
            throw new Error(`prql cannot compile: a cast to ${to.typecode}`)
    }
}

/**
 * The PRQL rules. PRQL has no scalar or `IN` subqueries, semi and anti joins, interval
 * equality that compares months, days and time apart, or decimals, so there are no rules for them.
 */
export const PRQL_RULES = [
    prqlKit.on(ops.ColRef, op =>
        op.args.side === undefined ? op.args.name : `${JOIN_ALIASES[op.args.side]}.${op.args.name}`,
    ),
    prqlKit.on(ops.Coalesce, (op, c) => op.args.operands.map(o => c.compile(o)).join(' ?? ')),
    prqlKit.on(ops.RowNumber, () => 'row_number this'),
    // PRQL's rank functions take a column argument that does not affect the result.
    prqlKit.on(ops.Rank, () => 'rank 0'),
    prqlKit.on(ops.DenseRank, () => 'rank_dense 0'),
    prqlKit.on(ops.Window, () => {
        throw new Error('PRQL has window functions only as a whole column of derive()')
    }),
    prqlKit.on(ops.IntLiteral, op => String(op.args.value)),
    prqlKit.on(ops.FloatLiteral, op => String(op.args.value)),
    prqlKit.on(ops.StringLiteral, op => prqlString(op.args.value)),
    prqlKit.on(ops.BooleanLiteral, op => String(op.args.value)),
    prqlKit.on(ops.NullLiteral, () => 'null'),
    prqlKit.on(ops.TimestampLiteral, op => `@${op.args.value}`),
    prqlKit.on(ops.DateLiteral, op => `@${op.args.value}`),
    prqlKit.on(ops.TimeLiteral, op => `@${op.args.value}`),
    prqlKit.on(ops.UuidLiteral, op => `s"${op.args.value}"`),
    prqlKit.on(ops.IntervalLiteral, op => prqlInterval(op.args)),

    prqlKit.on(ops.Eq, infix('==')),
    prqlKit.on(
        ops.Eq,
        () => {
            throw new Error(
                "prql cannot compile: eq of intervals. PRQL's == is the backend's, which treats 1 month as 30 days",
            )
        },
        op => op.args.left.dtype.typecode === 'interval',
    ),
    prqlKit.on(ops.Gt, infix('>')),
    prqlKit.on(ops.Ge, infix('>=')),
    prqlKit.on(ops.Lt, infix('<')),
    prqlKit.on(ops.Le, infix('<=')),
    prqlKit.on(ops.InValues, (op, c) => {
        const operand = c.compile(op.args.operand)
        const values = ops.inValuesCandidates(op)
        if (values.length > 0) {
            return `(${operand} | in [${values.map(v => c.compile(v)).join(', ')}])`
        }
        // prqlc compiles `in []` to false, which is wrong for a null operand.
        if (!op.args.operand.dtype.nullable) return 'false'
        return `case [${operand} == null => null, true => false]`
    }),
    prqlKit.on(ops.IsNotNull, (op, c) => `${c.compile(op.args.operand)} != null`),
    prqlKit.on(ops.IsNull, (op, c) => `${c.compile(op.args.operand)} == null`),

    prqlKit.on(ops.LogicalNot, (op, c) => `!(${c.compile(op.args.operand)})`),
    prqlKit.on(
        ops.LogicalAnd,
        (op, c) => `(${c.compile(op.args.left)}) && (${c.compile(op.args.right)})`,
    ),
    prqlKit.on(
        ops.LogicalOr,
        (op, c) => `(${c.compile(op.args.left)}) || (${c.compile(op.args.right)})`,
    ),

    prqlKit.on(ops.Add, infix('+')),
    prqlKit.on(ops.Sub, infix('-')),
    prqlKit.on(ops.Mul, infix('*')),
    prqlKit.on(ops.Div, infix('/')),
    prqlKit.on(ops.Cast, (op, c) => `(${c.compile(op.args.operand)} | as ${prqlType(op.args.to)})`),

    prqlKit.on(ops.Upper, prefix('upper')),
    prqlKit.on(ops.Lower, prefix('lower')),
    prqlKit.on(
        ops.Contains,
        (op, c) => `contains ${c.compile(op.args.operand)} ${c.compile(op.args.pattern)}`,
    ),
    prqlKit.on(
        ops.StartsWith,
        (op, c) => `starts_with ${c.compile(op.args.operand)} ${c.compile(op.args.prefix)}`,
    ),
    prqlKit.on(
        ops.EndsWith,
        (op, c) => `ends_with ${c.compile(op.args.operand)} ${c.compile(op.args.suffix)}`,
    ),
    // invoice_date | date.to_text "%d/%m/%Y"
    prqlKit.on(
        ops.TemporalToString,
        (op, c) => `date.to_text ${prqlString(op.args.format)} ${c.compile(op.args.operand)}`,
    ),

    prqlKit.on(ops.DateAdd, dateShift('+')),
    prqlKit.on(ops.DateSub, dateShift('-')),
    prqlKit.on(ops.TimestampAdd, timestampShift('+')),
    prqlKit.on(ops.TimestampSub, timestampShift('-')),
    prqlKit.on(ops.IntervalAdd, (op, c) => `(${infix('+')(op, c)})`),
    prqlKit.on(ops.IntervalSub, (op, c) => `(${infix('-')(op, c)})`),
    prqlKit.on(
        ops.IntervalMul,
        (op, c) => `(${c.compile(op.args.interval)} * ${c.compile(op.args.factor)})`,
    ),

    prqlKit.on(ops.Mean, prefix('average')),
    prqlKit.on(ops.Sum, prefix('sum')),
    prqlKit.on(ops.Min, prefix('min')),
    prqlKit.on(ops.Max, prefix('max')),
    prqlKit.on(ops.CountStar, () => 'count this'),
    prqlKit.on(ops.Count, prefix('count')),
    prqlKit.on(ops.CountDistinct, prefix('count_distinct')),
    prqlKit.on(RawSql, op => `s"${op.args.rawSql}"`),
    prqlKit.on(ops.SortKey, (op, c) => {
        if (op.args.nulls !== undefined) {
            throw new Error(`PRQL does not support NULLS FIRST/LAST in sort keys`)
        }
        const inner = c.compile(op.args.operand)
        return op.args.direction === 'desc' ? `-${inner}` : inner
    }),

    prqlKit.on(ops.From, op => `from ${op.args.path.map(prqlIdent).join('.')}`),
    prqlKit.on(ops.MemTable, (op, c) => {
        if (op.args.rows.length === 0) {
            throw new Error(
                'PRQL has no syntax for an empty inline relation, so a memTable() with no rows cannot be compiled to PRQL',
            )
        }
        const columns = Object.keys(op.args.schema)
        // tybis writes a uuid literal as an s-string, which a PRQL relation literal rejects.
        const uuid = columns.find(name => op.args.schema[name]!.typecode === 'uuid')
        if (uuid !== undefined) {
            throw new Error(
                `PRQL relation literals cannot hold uuid values, so memTable() column '${uuid}' cannot be compiled to PRQL`,
            )
        }
        const rows = op.args.rows.map(row => {
            const fields = row.map((cell, j) => `${prqlIdent(columns[j]!)} = ${c.compile(cell)}`)
            return `  {${fields.join(', ')}}`
        })
        return `from [\n${rows.join(',\n')}\n]`
    }),
    // PRQL's own read_csv and read_parquet take no schema, so these call DuckDB through an
    // s-string, which PRQL requires to start with SELECT when it is used as a table.
    prqlKit.on(
        ops.CsvFile,
        op =>
            `from s"${escapeSString(`SELECT * FROM ${duckdbReadCsv(op.args.path, op.args.schema, op.args.options)}`)}"`,
    ),
    prqlKit.on(
        ops.ParquetFile,
        op =>
            `from s"${escapeSString(duckdbReadParquet(op.args.path, op.args.schema, op.args.options))}"`,
    ),
    prqlKit.on(
        ops.Filter,
        (op, c) => `${c.compile(op.args.source)}\nfilter ${c.compile(op.args.condition)}`,
    ),
    prqlKit.on(
        ops.Derive,
        (op, c) => `${c.compile(op.args.source)}\nderive {\n${exprList(op.args.exprs, c, '  ')}\n}`,
    ),
    prqlKit.on(ops.Derive, windowDerive, op => Object.values(op.args.exprs).some(isWindow)),
    prqlKit.on(
        ops.Select,
        (op, c) => `${c.compile(op.args.source)}\nselect {\n${exprList(op.args.exprs, c, '  ')}\n}`,
    ),
    prqlKit.on(ops.Join, (op, c) => {
        const how = op.args.how
        const left = `from ${JOIN_ALIASES.left} = ${joinInput(op.args.left, c)}`
        const side = how === 'cross' || how === 'inner' ? '' : ` side:${how}`
        const on = op.args.on === undefined ? 'true' : `(${c.compile(op.args.on)})`
        const join = `join${side} ${JOIN_ALIASES.right} = ${joinInput(op.args.right, c)} ${on}`
        const outputs = Object.entries(op.args.outputs)
            .map(([name, v]) => {
                const compiled = c.compile(v)
                return v.kind === 'col_ref' && v.args['name'] === name
                    ? `  ${compiled}`
                    : `  ${name} = ${compiled}`
            })
            .join(',\n')
        return `${left}\n${join}\nselect {\n${outputs}\n}`
    }),
    prqlKit.on(ops.Group, (op, c) => {
        if (Object.keys(op.args.keys).length === 0) {
            return `${c.compile(op.args.source)}\naggregate {\n${exprList(op.args.aggs, c, '  ')}\n}`
        }
        const keys = Object.entries(op.args.keys)
            .map(([k, v]) => {
                const compiled = c.compile(v)
                return compiled === k ? k : `${k} = ${compiled}`
            })
            .join(', ')
        const aggs = exprList(op.args.aggs, c, '    ')
        return `${c.compile(op.args.source)}\ngroup {${keys}} (\n  aggregate {\n${aggs}\n  }\n)`
    }),
    prqlKit.on(
        ops.Sort,
        (op, c) =>
            `${c.compile(op.args.source)}\nsort {${op.args.keys.map(k => c.compile(k)).join(', ')}}`,
    ),
    prqlKit.on(ops.Take, (op, c) => `${c.compile(op.args.source)}\ntake ${op.args.n}`),
] as const

/**
 * The core value ops PRQL cannot express, which therefore have no rule. PRQL has no list type,
 * so the list ops are among them.
 */
type Inexpressible = 'scalar_subquery' | 'in_subquery' | 'decimal_literal' | ops.ListKind
/** Compile error here if any other core value op has no rule. */
const _exhaustive: [
    Exclude<BuiltinVOp['kind'], KindsOf<typeof PRQL_RULES> | Inexpressible>,
] extends [never]
    ? true
    : Exclude<BuiltinVOp['kind'], KindsOf<typeof PRQL_RULES> | Inexpressible> = true
void _exhaustive

/** Compiles to PRQL. */
export const prqlCompiler = prqlKit.compiler({
    name: 'prql',
    options: {},
    // PRQL has no decimal or list type.
    dtypes: ALL_TYPECODES.filter(
        (tc): tc is Exclude<Typecode, 'decimal' | 'list'> => tc !== 'decimal' && tc !== 'list',
    ),
    rules: PRQL_RULES,
})

/** The requirement tokens the PRQL compiler supports. */
export type PrqlSupported = SupportedOf<typeof prqlCompiler>

/** Backtick-quote an identifier unless PRQL accepts it bare. */
function prqlIdent(name: string): string {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `\`${name}\``
}

/**
 * Quote a value as a PRQL string literal. Backslash, double quote, and control
 * characters are escaped, so the literal holds exactly `value`.
 */
function prqlString(value: string): string {
    // Matching control characters is the point of this regex.
    // oxlint-disable-next-line no-control-regex
    const escaped = value.replace(/[\\"\u0000-\u001f\u007f]/g, ch => {
        switch (ch) {
            case '\\':
                return '\\\\'
            case '"':
                return '\\"'
            case '\n':
                return '\\n'
            case '\r':
                return '\\r'
            case '\t':
                return '\\t'
            default:
                return `\\u{${ch.charCodeAt(0).toString(16)}}`
        }
    })
    return `"${escaped}"`
}

/** Escape text for the inside of a PRQL s-string, where `{` and `}` delimit interpolations. */
function escapeSString(text: string): string {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\{/g, '{{')
        .replace(/\}/g, '}}')
}
