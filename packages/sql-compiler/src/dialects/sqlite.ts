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

export class SqliteSqlCompiler extends SqlCompiler {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`instr(${this.compileVOp(op.operand as SqlVOp)}, ${this.compileVOp(op.pattern as SqlVOp)}) > 0`
        },
        starts_with(op) {
            const operand = this.compileVOp(op.operand as SqlVOp)
            const prefix = this.compileVOp(op.prefix as SqlVOp)
            return f`substr(${operand}, 1, length(${prefix})) = ${prefix}`
        },
        ends_with(op) {
            const operand = this.compileVOp(op.operand as SqlVOp)
            const suffix = this.compileVOp(op.suffix as SqlVOp)
            return f`substr(${operand}, length(${operand}) - length(${suffix}) + 1) = ${suffix}`
        },
        temporal_to_string(op) {
            return f`strftime(${[param(op.format)]}, ${this.compileVOp(op.operand as SqlVOp)})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS
    readonly sourceHandlers: SourceHandlers<SqlCompiler> = ANSI_SOURCE_HANDLERS

    /**
     * SQLite stores dates and times as TEXT, and its literals already have the right
     * storage class, so it never casts. `CAST('2024-01-02' AS DATE)` would give 2024.
     */
    protected override castTypeName(_dtype: DataType): string | undefined {
        return undefined
    }

    protected override placeholder(_n: number): string {
        return `?`
    }
}
