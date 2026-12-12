import { type ROpPlanHandlers, type SqlVOp, type VOpHandlers, SqlCompiler } from '../compiler.js'
import { ANSI_R_HANDLERS, ANSI_V_HANDLERS } from '../ansi-handlers.js'
import { f, param } from '../types.js'

export class SqliteSqlCompiler<Extra extends string = never> extends SqlCompiler<Extra> {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`instr(${this.compileVOp(op.args.operand as SqlVOp)}, ${this.compileVOp(op.args.pattern as SqlVOp)}) > 0`
        },
        starts_with(op) {
            const operand = this.compileVOp(op.args.operand as SqlVOp)
            const prefix = this.compileVOp(op.args.prefix as SqlVOp)
            return f`substr(${operand}, 1, length(${prefix})) = ${prefix}`
        },
        ends_with(op) {
            const operand = this.compileVOp(op.args.operand as SqlVOp)
            const suffix = this.compileVOp(op.args.suffix as SqlVOp)
            return f`substr(${operand}, length(${operand}) - length(${suffix}) + 1) = ${suffix}`
        },
        temporal_to_string(op) {
            return f`strftime(${[param(op.params.format)]}, ${this.compileVOp(op.args.operand as SqlVOp)})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS

    protected override placeholder(_n: number): string {
        return `?`
    }
}
