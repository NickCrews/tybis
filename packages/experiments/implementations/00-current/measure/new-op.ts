// m3: a user adds `abs` and teaches the DuckDB compiler about it.
import * as ty from '@tybis/core'
import { duckdbSql, f, sqlKit } from '@tybis/sql'

type Num = ty.DTInt<64> | ty.DTFloat<64>
export const Abs = ty.defineVOp({
    kind: '@me/abs',
    args: ty.arg.object({ operand: ty.arg.vop('int', 'float') }),
    type: args => ({
        dtype: args.operand.dtype,
        dshape: args.operand.dshape,
    }),
})
export const abs = <DT extends Num, DS extends ty.DataShape>(x: ty.IVExpr<DT, DS>) =>
    ty.vOpToVExpr(Abs.make({ operand: x.toOp() }) as unknown as ty.IVOp<DT, DS>)

export const myDuckdb = ty.extend(duckdbSql, {
    name: 'duckdb+abs',
    rules: [sqlKit.on(Abs, (op, c) => f`ABS(${c.compile(op.args.operand)})`)],
})

export const demo = ty.compile(abs(ty.col('x', 'float64')).toOp(), myDuckdb)
