import {
    ALL_TYPECODES,
    ops,
    ruleKit,
    type BuiltinVOp,
    type Ctx,
    type IVOp,
    type KindsOf,
    type SupportedOf,
} from 'tybis'
import { RawSql } from 'tybis-sql-compiler/ops'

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

/** The PRQL rules. PRQL has no interval literals, so there is no rule for them. */
export const PRQL_RULES = [
    prqlKit.on(ops.ColRef, op => op.params.name),
    prqlKit.on(ops.IntLiteral, op => String(op.params.value)),
    prqlKit.on(ops.FloatLiteral, op => String(op.params.value)),
    prqlKit.on(ops.StringLiteral, op => prqlString(op.params.value)),
    prqlKit.on(ops.BooleanLiteral, op => String(op.params.value)),
    prqlKit.on(ops.NullLiteral, () => 'null'),
    prqlKit.on(ops.TimestampLiteral, op => `@${op.params.value}`),
    prqlKit.on(ops.DateLiteral, op => `@${op.params.value}`),
    prqlKit.on(ops.TimeLiteral, op => `@${op.params.value}`),
    prqlKit.on(ops.UuidLiteral, op => `s"${op.params.value}"`),

    prqlKit.on(ops.Eq, infix('==')),
    prqlKit.on(ops.Gt, infix('>')),
    prqlKit.on(ops.Ge, infix('>=')),
    prqlKit.on(ops.Lt, infix('<')),
    prqlKit.on(ops.Le, infix('<=')),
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
        (op, c) => `date.to_text ${prqlString(op.params.format)} ${c.compile(op.args.operand)}`,
    ),

    prqlKit.on(ops.Mean, prefix('average')),
    prqlKit.on(ops.Sum, prefix('sum')),
    prqlKit.on(ops.Min, prefix('min')),
    prqlKit.on(ops.Max, prefix('max')),
    prqlKit.on(ops.CountStar, () => 'count this'),
    prqlKit.on(ops.Count, prefix('count')),
    prqlKit.on(RawSql, op => `s"${op.params.rawSql}"`),
    prqlKit.on(ops.SortKey, (op, c) => {
        if (op.params.nulls !== undefined) {
            throw new Error(`PRQL does not support NULLS FIRST/LAST in sort keys`)
        }
        const inner = c.compile(op.args.operand)
        return op.params.direction === 'desc' ? `-${inner}` : inner
    }),

    prqlKit.on(ops.From, op => `from ${op.params.path.map(prqlIdent).join('.')}`),
    prqlKit.on(
        ops.Filter,
        (op, c) => `${c.compile(op.args.source)}\nfilter ${c.compile(op.args.condition)}`,
    ),
    prqlKit.on(
        ops.Derive,
        (op, c) => `${c.compile(op.args.source)}\nderive {\n${exprList(op.args.exprs, c, '  ')}\n}`,
    ),
    prqlKit.on(
        ops.Select,
        (op, c) => `${c.compile(op.args.source)}\nselect {\n${exprList(op.args.exprs, c, '  ')}\n}`,
    ),
    prqlKit.on(ops.Group, (op, c) => {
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
    prqlKit.on(ops.Take, (op, c) => `${c.compile(op.args.source)}\ntake ${op.params.n}`),
] as const

/** Compile error here if a core value op other than an interval literal has no rule. */
const _exhaustive: [
    Exclude<BuiltinVOp['kind'], KindsOf<typeof PRQL_RULES> | 'interval_literal'>,
] extends [never]
    ? true
    : Exclude<BuiltinVOp['kind'], KindsOf<typeof PRQL_RULES> | 'interval_literal'> = true
void _exhaustive

/** Compiles to PRQL. */
export const prqlCompiler = prqlKit.compiler({
    name: 'prql',
    target: {},
    dtypes: ALL_TYPECODES,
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
