import {
    type Compiler,
    type BuiltinROp,
    type BuiltinVOp,
    type IROp,
    type AnyDtReq,
    SUPPORTS,
} from 'tybis'
import { type RawSqlOp } from 'tybis-sql-compiler/ops'

export type SupportedPrqlVops =
    | Exclude<BuiltinVOp, { kind: 'interval_literal' }> // PRQL doesn't support interval literals (at least for now)
    | RawSqlOp
export type SupportedPrqlROps = BuiltinROp
/** The requirement tokens the PRQL compiler supports. */
export type PrqlSupported = SupportedPrqlVops['kind'] | SupportedPrqlROps['kind'] | AnyDtReq
export class PrqlCompiler implements Compiler<
    string,
    string,
    SupportedPrqlVops,
    IROp,
    PrqlSupported
> {
    declare readonly [SUPPORTS]?: PrqlSupported
    compileVOp(op: SupportedPrqlVops): string {
        const kind = op.kind
        switch (kind) {
            case 'col_ref':
                return op.params.name
            case 'int_literal':
                return String(op.params.value)
            case 'float_literal':
                return String(op.params.value)
            case 'string_literal':
                return prqlString(op.params.value)
            case 'boolean_literal':
                return String(op.params.value)
            case 'null_literal':
                return 'null'
            case 'timestamp_literal':
                return `@${op.params.value}`
            case 'date_literal':
                return `@${op.params.value}`
            case 'time_literal':
                return `@${op.params.value}`
            case 'uuid_literal':
                return `s"${op.params.value}"`

            case 'eq':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} == ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'gt':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} > ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'ge':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} >= ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'lt':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} < ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'le':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} <= ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'is_not_null':
                return `${this.compileVOp(op.args.operand as SupportedPrqlVops)} != null`
            case 'is_null':
                return `${this.compileVOp(op.args.operand as SupportedPrqlVops)} == null`

            case 'not':
                return `!(${this.compileVOp(op.args.operand as SupportedPrqlVops)})`
            case 'and':
                return `(${this.compileVOp(op.args.left as SupportedPrqlVops)}) && (${this.compileVOp(op.args.right as SupportedPrqlVops)})`
            case 'or':
                return `(${this.compileVOp(op.args.left as SupportedPrqlVops)}) || (${this.compileVOp(op.args.right as SupportedPrqlVops)})`

            case 'add':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} + ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'sub':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} - ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'mul':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} * ${this.compileVOp(op.args.right as SupportedPrqlVops)}`
            case 'div':
                return `${this.compileVOp(op.args.left as SupportedPrqlVops)} / ${this.compileVOp(op.args.right as SupportedPrqlVops)}`

            case 'upper':
                return `upper ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'lower':
                return `lower ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'contains':
                return `contains ${this.compileVOp(op.args.operand as SupportedPrqlVops)} ${this.compileVOp(op.args.pattern as SupportedPrqlVops)}`
            case 'starts_with':
                return `starts_with ${this.compileVOp(op.args.operand as SupportedPrqlVops)} ${this.compileVOp(op.args.prefix as SupportedPrqlVops)}`
            case 'ends_with':
                return `ends_with ${this.compileVOp(op.args.operand as SupportedPrqlVops)} ${this.compileVOp(op.args.suffix as SupportedPrqlVops)}`

            // invoice_date | date.to_text "%d/%m/%Y"
            case 'temporal_to_string':
                return `date.to_text ${prqlString(op.params.format)} ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`

            case 'mean':
                return `average ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'sum':
                return `sum ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'min':
                return `min ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'max':
                return `max ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'count_star':
                return 'count this'
            case 'count':
                return `count ${this.compileVOp(op.args.operand as SupportedPrqlVops)}`
            case 'raw_sql':
                return `s"${op.params.rawSql}"`
            case 'sort_key': {
                if (op.params.nulls !== undefined) {
                    throw new Error(`PRQL does not support NULLS FIRST/LAST in sort keys`)
                }
                const inner = this.compileVOp(op.args.operand as SupportedPrqlVops)
                return op.params.direction === 'desc' ? `-${inner}` : inner
            }
            default: {
                throw new Error(`Unhandled op: ${kind satisfies never}`)
            }
        }
    }

    compileROp(op: IROp): string {
        const node = op as SupportedPrqlROps
        switch (node.kind) {
            case 'from':
                return `from ${node.params.path.map(prqlIdent).join('.')}`
            case 'filter':
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\nfilter ${this.compileVOp(node.args.condition as SupportedPrqlVops)}`
            case 'derive': {
                const dervs = Object.entries(node.args.exprs)
                    .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\nderive {\n${dervs}\n}`
            }
            case 'select': {
                const sels = Object.entries(node.args.exprs)
                    .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\nselect {\n${sels}\n}`
            }
            case 'group': {
                const keys = Object.entries(node.args.keys)
                    .map(([k, v]) => {
                        const compiled = this.compileVOp(v as SupportedPrqlVops)
                        return compiled === k ? k : `${k} = ${compiled}`
                    })
                    .join(', ')
                const aggs = Object.entries(node.args.aggs)
                    .map(([k, v]) => `    ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\ngroup {${keys}} (\n  aggregate {\n${aggs}\n  }\n)`
            }
            case 'sort': {
                const keys = node.args.keys
                    .map(k => this.compileVOp(k as SupportedPrqlVops))
                    .join(', ')
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\nsort {${keys}}`
            }
            case 'take':
                return `${this.compileROp(node.args.source as SupportedPrqlROps)}\ntake ${node.params.n}`
            default:
                throw new Error(`Unhandled IR node: ${node satisfies never as any}`)
        }
    }
}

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
