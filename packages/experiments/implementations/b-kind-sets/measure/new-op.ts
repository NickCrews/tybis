// m3: a user adds `abs` and teaches the DuckDB compiler about it.
import {
    Col,
    type DataShape,
    type DTOf,
    type Expr,
    type KindsOf,
    type Numeric,
} from '../lib/core.js'
import { duckdb, sqlf, toSql } from '../lib/sql.js'

export class Abs<
    K extends string = string,
    D extends Numeric = Numeric,
    S extends DataShape = DataShape,
> implements Expr<'@me/abs' | K, D, S> {
    declare readonly __kinds: '@me/abs' | K
    readonly kind = '@me/abs' as const
    constructor(readonly operand: Expr<string, Numeric>) {}
    dtype(): D {
        return this.operand.dtype() as D
    }
    dshape(): S {
        return this.operand.dshape() as S
    }
}
declare module '../lib/core.js' {
    interface KindMap {
        '@me/abs': Abs
    }
}
export const abs = <X extends Expr<string, Numeric>>(x: X) =>
    new Abs(x) as Abs<KindsOf<X>, DTOf<X>, ReturnType<X['dshape']>>

export const myDuckdb = duckdb.extend('duckdb', {
    '@me/abs': (op, r) => sqlf`ABS(${r(op.operand)})`,
})

export const demo = toSql(abs(new Col('x', 'float')), myDuckdb)
