import { type DataType, type Schema } from 'tybis'
import {
    type ROpPlanHandlers,
    type SourceHandlers,
    type SqlVOp,
    type VOpHandlers,
    SqlCompiler,
} from '../compiler.js'
import {
    ANSI_R_HANDLERS,
    ANSI_SOURCE_HANDLERS,
    ANSI_V_HANDLERS,
    SOURCE_ALIAS,
    duckDbReadParquet,
    duckDbTypeName,
    sqlStringLiteral,
} from '../ansi-handlers.js'
import { f, param } from '../types.js'

export class DuckDbSqlCompiler extends SqlCompiler {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`contains(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.pattern as SqlVOp)})`
        },
        starts_with(op) {
            return f`starts_with(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.prefix as SqlVOp)})`
        },
        ends_with(op) {
            return f`ends_with(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.suffix as SqlVOp)})`
        },
        temporal_to_string(op) {
            return f`strftime(${this.compileVOp(op.operand as SqlVOp)}, ${[param(op.format)]})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS
    readonly sourceHandlers: SourceHandlers<SqlCompiler> = {
        ...ANSI_SOURCE_HANDLERS,
        csv_file(op) {
            const sch: Schema = op.schema()
            const columns = Object.entries(sch)
                .map(
                    ([name, dtype]) =>
                        `${sqlStringLiteral(name)}: ${sqlStringLiteral(duckDbTypeName(dtype))}`,
                )
                .join(', ')
            const args = [sqlStringLiteral(op.path), `columns = {${columns}}`]
            if (op.options.header !== undefined) args.push(`header = ${op.options.header}`)
            if (op.options.delimiter !== undefined)
                args.push(`delim = ${sqlStringLiteral(op.options.delimiter)}`)
            if (op.options.nullString !== undefined)
                args.push(`nullstr = ${sqlStringLiteral(op.options.nullString)}`)
            return { kind: 'expr', sql: [`read_csv(${args.join(', ')})`], alias: SOURCE_ALIAS }
        },
        parquet_file(op) {
            return {
                kind: 'expr',
                sql: [`(${duckDbReadParquet(op.path, op.schema())})`],
                alias: SOURCE_ALIAS,
            }
        },
    }

    protected override castTypeName(dtype: DataType): string | undefined {
        if (dtype.typecode === 'null') return undefined
        return duckDbTypeName(dtype)
    }
}
