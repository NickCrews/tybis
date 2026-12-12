// m3: a user adds `abs` and teaches the DuckDB compiler about it.
import * as ty from 'tybis'
import {
    DuckDbSqlCompiler,
    f,
    type SqlCompiler,
    type SqlVOp,
    type VOpHandlers,
} from 'tybis-sql-compiler'

type Num = ty.DTInt<64> | ty.DTFloat<64>
export const Abs = ty.defineVOp({
    kind: '@me/abs',
    type: (args: { operand: ty.IVOp<Num> }) => ({
        dtype: args.operand.dtype,
        dshape: args.operand.dshape,
    }),
})
export const abs = <DT extends Num, DS extends ty.DataShape>(x: ty.IVExpr<DT, DS>) =>
    ty.vOpToVExpr(Abs.make({ operand: x.toOp() }, {}) as unknown as ty.IVOp<DT, DS>)

const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
export class MyDuckdb extends DuckDbSqlCompiler {
    override readonly vHandlers = {
        ...duckdbHandlers,
        '@me/abs'(this: SqlCompiler, op: ty.NodeOf<typeof Abs>) {
            return f`ABS(${this.compileVOp(op.args.operand as SqlVOp)})`
        },
    } as VOpHandlers<SqlCompiler>
}

export const demo = new MyDuckdb().compileVOp(abs(ty.col('x', 'float64')).toOp() as SqlVOp)
