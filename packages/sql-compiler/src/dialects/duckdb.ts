import { type ROpPlanHandlers, type SqlVOp, type VOpHandlers, SqlCompiler } from '../compiler.js'
import { ANSI_R_HANDLERS, ANSI_V_HANDLERS } from '../ansi-handlers.js'
import { f, param } from '../types.js'

export class DuckDbSqlCompiler<Extra extends string = never> extends SqlCompiler<Extra> {
    readonly vHandlers: VOpHandlers<SqlCompiler> = {
        ...ANSI_V_HANDLERS,
        contains(op) {
            return f`contains(${this.compileVOp(op.args.operand as SqlVOp)}, ${this.compileVOp(op.args.pattern as SqlVOp)})`
        },
        starts_with(op) {
            return f`starts_with(${this.compileVOp(op.args.operand as SqlVOp)}, ${this.compileVOp(op.args.prefix as SqlVOp)})`
        },
        ends_with(op) {
            return f`ends_with(${this.compileVOp(op.args.operand as SqlVOp)}, ${this.compileVOp(op.args.suffix as SqlVOp)})`
        },
        temporal_to_string(op) {
            return f`strftime(${this.compileVOp(op.args.operand as SqlVOp)}, ${[param(op.params.format)]})`
        },
    }
    readonly rHandlers: ROpPlanHandlers<SqlCompiler> = ANSI_R_HANDLERS
}
