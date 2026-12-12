// m3: a user adds `abs` and teaches the DuckDB compiler about it.
import {
    col,
    defineOp,
    extend,
    wrap,
    type Built,
    type DSOf,
    type DTOf,
    type NoParams,
    type NumIn,
} from '../lib/core.js'
import { duckdb, sql, sqlf, toSql } from '../lib/sql.js'

export const Abs = defineOp({
    kind: '@me/abs',
    slots: { operand: 'numeric' },
    type: ({ operand }, _p: NoParams) => ({ dtype: operand.dtype, dshape: operand.dshape }),
})
export function abs<X extends NumIn>(x: X): Built<'@me/abs', DTOf<X>, DSOf<X>, X> {
    return wrap(Abs.make({ operand: x.node }, {})) as any
}

export const myDuckdb = extend(duckdb, {
    name: 'duckdb+abs',
    rules: [sql.on(Abs, (op, c) => sqlf`ABS(${c.compile(op.args.operand)})`)],
})

export const demo = toSql(abs(col('x', 'float')), myDuckdb)
