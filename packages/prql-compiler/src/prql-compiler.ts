import {
    someVOp,
    type Compiler,
    type BuiltinROp,
    type BuiltinVOp,
    type DeriveOp,
    type IROp,
    type IVOp,
    type JoinOp,
    type Schema,
    type WindowOp,
} from 'tybis'

/** The names a join gives its inputs, which side-tagged column references use. */
const JOIN_ALIASES = { left: 'l', right: 'r' } as const
import { type RawSqlOp } from 'tybis-sql-compiler/ops'

export type SupportedPrqlVops =
    | Exclude<BuiltinVOp, { kind: 'interval_literal' }> // PRQL doesn't support interval literals (at least for now)
    | RawSqlOp
export type SupportedPrqlROps = BuiltinROp
export class PrqlCompiler implements Compiler<string, string, SupportedPrqlVops, IROp> {
    compileVOp(op: SupportedPrqlVops): string {
        const kind = op.kind
        switch (kind) {
            case 'col_ref':
                return op.side === undefined ? op.name : `${JOIN_ALIASES[op.side]}.${op.name}`
            case 'coalesce':
                return op.operands.map(o => this.compileVOp(o as SupportedPrqlVops)).join(' ?? ')
            case 'int_literal':
                return String(op.value)
            case 'float_literal':
                return String(op.value)
            case 'string_literal':
                return prqlString(op.value)
            case 'boolean_literal':
                return String(op.value)
            case 'null_literal':
                return 'null'
            case 'timestamp_literal':
                return `@${op.value.toISOString()}`
            case 'date_literal':
                return `@${op.value}`
            case 'time_literal':
                return `@${op.value}`
            case 'uuid_literal':
                return `s"${op.value}"`

            case 'eq':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} == ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'gt':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} > ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'ge':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} >= ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'lt':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} < ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'le':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} <= ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'is_not_null':
                return `${this.compileVOp(op.operand as SupportedPrqlVops)} != null`
            case 'is_null':
                return `${this.compileVOp(op.operand as SupportedPrqlVops)} == null`

            case 'not':
                return `!(${this.compileVOp(op.operand as SupportedPrqlVops)})`
            case 'and':
                return `(${this.compileVOp(op.left as SupportedPrqlVops)}) && (${this.compileVOp(op.right as SupportedPrqlVops)})`
            case 'or':
                return `(${this.compileVOp(op.left as SupportedPrqlVops)}) || (${this.compileVOp(op.right as SupportedPrqlVops)})`

            case 'add':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} + ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'sub':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} - ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'mul':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} * ${this.compileVOp(op.right as SupportedPrqlVops)}`
            case 'div':
                return `${this.compileVOp(op.left as SupportedPrqlVops)} / ${this.compileVOp(op.right as SupportedPrqlVops)}`

            case 'upper':
                return `upper ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'lower':
                return `lower ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'contains':
                return `contains ${this.compileVOp(op.operand as SupportedPrqlVops)} ${this.compileVOp(op.pattern as SupportedPrqlVops)}`
            case 'starts_with':
                return `starts_with ${this.compileVOp(op.operand as SupportedPrqlVops)} ${this.compileVOp(op.prefix as SupportedPrqlVops)}`
            case 'ends_with':
                return `ends_with ${this.compileVOp(op.operand as SupportedPrqlVops)} ${this.compileVOp(op.suffix as SupportedPrqlVops)}`

            // invoice_date | date.to_text "%d/%m/%Y"
            case 'temporal_to_string':
                return `date.to_text ${prqlString(op.format)} ${this.compileVOp(op.operand as SupportedPrqlVops)}`

            case 'mean':
                return `average ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'sum':
                return `sum ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'min':
                return `min ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'max':
                return `max ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'count_star':
                return 'count this'
            case 'count':
                return `count ${this.compileVOp(op.operand as SupportedPrqlVops)}`
            case 'raw_sql':
                return `s"${op.rawSql}"`
            case 'window':
                throw new Error('PRQL has window functions only directly in derive()')
            case 'row_number':
                return 'row_number this'
            // PRQL's rank functions take a column argument that does not affect the result.
            case 'rank':
                return 'rank 0'
            case 'dense_rank':
                return 'rank_dense 0'
            case 'scalar_subquery':
                throw new Error('PRQL has no scalar subqueries')
            case 'in_subquery':
                throw new Error('PRQL has no IN (subquery); use a join')
            default: {
                throw new Error(`Unhandled op: ${kind satisfies never}`)
            }
        }
    }

    compileSortKey(spec: {
        op: SupportedPrqlVops
        direction: 'asc' | 'desc'
        nulls?: 'first' | 'last'
    }): string {
        if (spec.nulls !== undefined) {
            throw new Error(`PRQL does not support NULLS FIRST/LAST in sort keys`)
        }
        const inner = this.compileVOp(spec.op)
        return spec.direction === 'desc' ? `-${inner}` : inner
    }

    /** A join input: a table name, or a parenthesized pipeline. */
    private compileJoinInput(op: IROp): string {
        const node = op as SupportedPrqlROps
        if (node.kind === 'from') return node.path.map(prqlIdent).join('.')
        const inner = this.compileROp(node)
            .split('\n')
            .map(line => `  ${line}`)
            .join('\n')
        return `(\n${inner}\n)`
    }

    private compileJoin(op: JoinOp<Schema>): string {
        if (op.how === 'semi' || op.how === 'anti') {
            throw new Error(`PRQL has no ${op.how} join`)
        }
        const left = `from ${JOIN_ALIASES.left} = ${this.compileJoinInput(op.left)}`
        const side = op.how === 'cross' || op.how === 'inner' ? '' : ` side:${op.how}`
        const on = op.on === undefined ? 'true' : `(${this.compileVOp(op.on as SupportedPrqlVops)})`
        const join = `join${side} ${JOIN_ALIASES.right} = ${this.compileJoinInput(op.right)} ${on}`
        const outputs = op.outputs
            .map(([name, v]) => {
                const compiled = this.compileVOp(v as SupportedPrqlVops)
                return v.kind === 'col_ref' && (v as unknown as { name: string }).name === name
                    ? `  ${compiled}`
                    : `  ${name} = ${compiled}`
            })
            .join(',\n')
        return `${left}\n${join}\nselect {\n${outputs}\n}`
    }

    /**
     * A derive with window functions: one PRQL step per derivation, since each window
     * needs its own `group` and `sort`. A step reads the columns of the steps before it,
     * so a derivation may not read a column that an earlier one in the same derive replaces.
     */
    private compileWindowDerive(op: DeriveOp<Schema, Record<string, IVOp>>): string {
        const steps: string[] = [this.compileROp(op.source)]
        const replaced = new Set<string>()
        for (const [name, v] of op.derivations) {
            if (
                someVOp(
                    v,
                    o =>
                        o.kind === 'col_ref' &&
                        replaced.has((o as unknown as { name: string }).name),
                )
            ) {
                throw new Error(
                    `PRQL: derivation '${name}' reads a column that an earlier derivation of the same derive() replaces`,
                )
            }
            if (name in op.source.schema()) replaced.add(name)
            if (v.kind !== 'window') {
                steps.push(`derive {${name} = ${this.compileVOp(v as SupportedPrqlVops)}}`)
                continue
            }
            const w = v as WindowOp
            let body = `derive {${name} = ${this.compileVOp(w.func as SupportedPrqlVops)}}`
            // PRQL's default frame in a sorted window is the whole partition; SQL's (and tybis's)
            // is the rows up to this row's peers. Ranking functions ignore the frame.
            if (
                w.orderBy.length > 0 &&
                w.func.kind !== 'row_number' &&
                w.func.kind !== 'rank' &&
                w.func.kind !== 'dense_rank'
            ) {
                body = `window range:..0 (${body})`
            }
            if (w.orderBy.length > 0) {
                const keys = w.orderBy
                    .map(k =>
                        this.compileSortKey(
                            k.nulls !== undefined
                                ? {
                                      op: k.op as SupportedPrqlVops,
                                      direction: k.direction,
                                      nulls: k.nulls,
                                  }
                                : { op: k.op as SupportedPrqlVops, direction: k.direction },
                        ),
                    )
                    .join(', ')
                body = `sort {${keys}} | ${body}`
            }
            if (w.partitionBy.length > 0 || w.orderBy.length > 0) {
                const keys = w.partitionBy
                    .map(p => this.compileVOp(p as SupportedPrqlVops))
                    .join(', ')
                body = `group {${keys}} (${body})`
            }
            steps.push(body)
        }
        return steps.join('\n')
    }

    compileROp(op: IROp): string {
        const node = op as SupportedPrqlROps
        switch (node.kind) {
            case 'from':
                return `from ${node.path.map(prqlIdent).join('.')}`
            case 'filter':
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nfilter ${this.compileVOp(node.condition as SupportedPrqlVops)}`
            case 'derive': {
                if (node.derivations.some(([, v]) => v.kind === 'window')) {
                    return this.compileWindowDerive(node)
                }
                if (node.derivations.some(([, v]) => someVOp(v, o => o.kind === 'window'))) {
                    throw new Error(
                        'PRQL supports a window function only as a whole derived column; derive it, then derive the expression',
                    )
                }
                const dervs = node.derivations
                    .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nderive {\n${dervs}\n}`
            }
            case 'select': {
                if (node.selections.some(([, v]) => someVOp(v, o => o.kind === 'window'))) {
                    throw new Error(
                        'PRQL supports window functions only in derive(); derive the window, then select',
                    )
                }
                const sels = node.selections
                    .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nselect {\n${sels}\n}`
            }
            case 'group': {
                const keys = node.keys
                    .map(([k, v]) => {
                        const compiled = this.compileVOp(v as SupportedPrqlVops)
                        return compiled === k ? k : `${k} = ${compiled}`
                    })
                    .join(', ')
                if (node.keys.length === 0) {
                    const aggs = node.aggregations
                        .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                        .join(',\n')
                    return `${this.compileROp(node.source as SupportedPrqlROps)}\naggregate {\n${aggs}\n}`
                }
                const aggs = node.aggregations
                    .map(([k, v]) => `    ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.source as SupportedPrqlROps)}\ngroup {${keys}} (\n  aggregate {\n${aggs}\n  }\n)`
            }
            case 'sort': {
                const keys = node.keys
                    .map(k =>
                        this.compileSortKey(
                            k.nulls !== undefined
                                ? {
                                      op: k.op as SupportedPrqlVops,
                                      direction: k.direction,
                                      nulls: k.nulls,
                                  }
                                : { op: k.op as SupportedPrqlVops, direction: k.direction },
                        ),
                    )
                    .join(', ')
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nsort {${keys}}`
            }
            case 'take':
                return `${this.compileROp(node.source as SupportedPrqlROps)}\ntake ${node.n}`
            case 'join':
                return this.compileJoin(node)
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
