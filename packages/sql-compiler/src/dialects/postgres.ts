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

export class PostgresSqlCompiler extends SqlCompiler {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`strpos(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.pattern as SqlVOp)}) > 0`
        },
        starts_with(op) {
            return f`starts_with(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.prefix as SqlVOp)})`
        },
        ends_with(op) {
            const suffix = this.compileVOp(op.suffix as SqlVOp)
            return f`right(${this.compileVOp(op.operand as SqlVOp)}, length(${suffix})) = ${suffix}`
        },
        temporal_to_string(op) {
            return f`to_char(${this.compileVOp(op.operand as SqlVOp)}, ${[param(op.format)]})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS
    readonly sourceHandlers: SourceHandlers<SqlCompiler> = ANSI_SOURCE_HANDLERS

    protected override castTypeName(dtype: DataType): string | undefined {
        switch (dtype.typecode) {
            case 'string':
                return 'TEXT'
            case 'boolean':
                return 'BOOLEAN'
            // Postgres has no 1-byte integer, so int8 widens to SMALLINT.
            case 'int':
                return { 8: 'SMALLINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[dtype.size]
            case 'float':
                return dtype.size === 64 ? 'DOUBLE PRECISION' : 'REAL'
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
                return undefined
            case 'custom':
                return undefined
        }
    }
}
