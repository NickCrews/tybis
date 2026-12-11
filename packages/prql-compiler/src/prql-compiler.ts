import type { Compiler, BuiltinROp, BuiltinVOp, IROp, Schema } from 'tybis'
import { type RawSqlOp } from 'tybis-sql-compiler/ops'
import { duckDbReadParquet, duckDbTypeName, sqlStringLiteral } from 'tybis-sql-compiler'

export type SupportedPrqlVops =
    | Exclude<BuiltinVOp, { kind: 'interval_literal' }> // PRQL doesn't support interval literals (at least for now)
    | RawSqlOp
export type SupportedPrqlROps = BuiltinROp
export class PrqlCompiler implements Compiler<string, string, SupportedPrqlVops, IROp> {
    compileVOp(op: SupportedPrqlVops): string {
        const kind = op.kind
        switch (kind) {
            case 'col_ref':
                return op.name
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

    compileROp(op: IROp): string {
        const node = op as SupportedPrqlROps
        switch (node.kind) {
            case 'from':
                return `from ${node.path.map(prqlIdent).join('.')}`
            case 'unbound': {
                const columns = Object.keys(node.schema()).join(', ')
                throw new Error(
                    `Cannot compile a relation() placeholder (columns: ${columns}). ` +
                        `Use replace(rel, [[placeholder, source]]) to say where its rows come from.`,
                )
            }
            case 'mem_table': {
                if (node.rows.length === 0) {
                    throw new Error(
                        'PRQL has no syntax for an empty inline relation, so a memTable() with no rows cannot be compiled to PRQL',
                    )
                }
                const rows = node.literalRows().map(row => {
                    const fields = row.map(
                        (cell, j) =>
                            `${prqlIdent(node.columns[j]!)} = ${this.compileVOp(cell as SupportedPrqlVops)}`,
                    )
                    return `  {${fields.join(', ')}}`
                })
                return `from [\n${rows.join(',\n')}\n]`
            }
            case 'csv_file': {
                // PRQL's own read_csv takes no schema, so call DuckDB's read_csv through an s-string,
                // which PRQL requires to start with SELECT when it is used as a table.
                // PRQL requires a table s-string to start with SELECT.
                const sch: Schema = node.schema()
                const columns = Object.entries(sch)
                    .map(
                        ([name, dtype]) =>
                            `${sqlStringLiteral(name)}: ${sqlStringLiteral(duckDbTypeName(dtype))}`,
                    )
                    .join(', ')
                const args = [sqlStringLiteral(node.path), `columns = {${columns}}`]
                if (node.options.header !== undefined) args.push(`header = ${node.options.header}`)
                if (node.options.delimiter !== undefined)
                    args.push(`delim = ${sqlStringLiteral(node.options.delimiter)}`)
                if (node.options.nullString !== undefined)
                    args.push(`nullstr = ${sqlStringLiteral(node.options.nullString)}`)
                return `from s"SELECT * FROM read_csv(${escapeSString(args.join(', '))})"`
            }
            case 'filter':
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nfilter ${this.compileVOp(node.condition as SupportedPrqlVops)}`
            case 'derive': {
                const dervs = node.derivations
                    .map(([k, v]) => `  ${k} = ${this.compileVOp(v as SupportedPrqlVops)}`)
                    .join(',\n')
                return `${this.compileROp(node.source as SupportedPrqlROps)}\nderive {\n${dervs}\n}`
            }
            case 'select': {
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
            case 'parquet_file':
                // PRQL's own read_parquet does not cast, so call DuckDB through an s-string,
                // which PRQL requires to start with SELECT when it is used as a table.
                return `from s"${escapeSString(duckDbReadParquet(node.path, node.schema()))}"`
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

/** Escape text for the inside of a PRQL s-string, where `{` and `}` delimit interpolations. */
function escapeSString(text: string): string {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\{/g, '{{')
        .replace(/\}/g, '}}')
}
