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
export class AbsOp<DT extends Num = Num, DS extends ty.DataShape = ty.DataShape> extends ty.BaseVOp<
    DT,
    DS
> {
    readonly kind = '@me/abs' as const
    constructor(readonly operand: ty.IVOp<DT, DS>) {
        super(operand.dtype(), operand.dshape())
    }
}
export const abs = <DT extends Num, DS extends ty.DataShape>(x: ty.IVExpr<DT, DS>) =>
    ty.vOpToVExpr(new AbsOp(x.toOp()))

const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
export class MyDuckdb extends DuckDbSqlCompiler {
    override readonly vHandlers = {
        ...duckdbHandlers,
        '@me/abs'(this: SqlCompiler, op: AbsOp) {
            return f`ABS(${this.compileVOp(op.operand as SqlVOp)})`
        },
    } as VOpHandlers<SqlCompiler>
}

export const demo = new MyDuckdb().compileVOp(abs(ty.col('x', 'float64')).toOp() as SqlVOp)
