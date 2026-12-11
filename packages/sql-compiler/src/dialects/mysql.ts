import { type DataType } from 'tybis'
import {
    type ROpPlanHandlers,
    type SourceHandlers,
    type SqlVOp,
    type VOpHandlers,
    SqlCompiler,
} from '../compiler.js'
import { ANSI_R_HANDLERS, ANSI_SOURCE_HANDLERS, ANSI_V_HANDLERS } from '../ansi-handlers.js'
import { f, param } from '../types.js'

export class MySqlSqlCompiler extends SqlCompiler {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`LOCATE(${this.compileVOp(op.pattern as SqlVOp)}, ${this.compileVOp(op.operand as SqlVOp)}) > 0`
        },
        starts_with(op) {
            const operand = this.compileVOp(op.operand as SqlVOp)
            const prefix = this.compileVOp(op.prefix as SqlVOp)
            return f`LEFT(${operand}, CHAR_LENGTH(${prefix})) = ${prefix}`
        },
        ends_with(op) {
            const operand = this.compileVOp(op.operand as SqlVOp)
            const suffix = this.compileVOp(op.suffix as SqlVOp)
            return f`RIGHT(${operand}, CHAR_LENGTH(${suffix})) = ${suffix}`
        },
        temporal_to_string(op) {
            return f`DATE_FORMAT(${this.compileVOp(op.operand as SqlVOp)}, ${[param(op.format)]})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS
    readonly sourceHandlers: SourceHandlers<SqlCompiler> = ANSI_SOURCE_HANDLERS

    /** MySQL's CAST accepts only a few target types, so several dtypes share one. */
    protected override castTypeName(dtype: DataType): string | undefined {
        switch (dtype.typecode) {
            case 'string':
                return 'CHAR'
            case 'uuid':
                return 'CHAR'
            case 'int':
                return 'SIGNED'
            case 'float':
                return dtype.size === 64 ? 'DOUBLE' : 'FLOAT'
            case 'date':
                return 'DATE'
            case 'time':
                return 'TIME(6)'
            case 'timestamp':
                return 'DATETIME(6)'
            // TRUE and FALSE are already integers, and MySQL has no interval type.
            case 'boolean':
                return undefined
            case 'interval':
                return undefined
            case 'null':
                return undefined
            case 'custom':
                return undefined
        }
    }

    protected override placeholder(_n: number): string {
        return `?`
    }
    protected override quoteIdent(name: string): string {
        return `\`${name.replace(/`/g, '``')}\``
    }
}
