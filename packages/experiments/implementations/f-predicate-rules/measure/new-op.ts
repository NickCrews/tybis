// m3: a user adds `abs` and teaches the DuckDB rules about it.
import {
    Col,
    compile,
    makeIsKind,
    type DataShape,
    type IVOp,
    type Numeric,
    type VisitNext,
} from '../lib/core.js'
import { SQL_RULES, sqlf, type Sql, type SqlTarget } from '../lib/sql.js'

export class Abs<X extends IVOp & { dtype(): Numeric }> implements IVOp<'@me/abs'> {
    readonly kind = '@me/abs' as const
    constructor(readonly operand: X) {}
    dtype(): ReturnType<X['dtype']> {
        return this.operand.dtype() as ReturnType<X['dtype']>
    }
    dshape(): DataShape {
        return this.operand.dshape()
    }
}
export const abs = <X extends IVOp & { dtype(): Numeric }>(x: X) => new Abs(x)

export const MY_RULES = [
    ...SQL_RULES,
    {
        canHandle: makeIsKind<Abs<IVOp & { dtype(): Numeric }>>('@me/abs'),
        handle: (
            op: Abs<IVOp & { dtype(): Numeric }>,
            _t: SqlTarget,
            n: VisitNext<Sql, SqlTarget>,
        ) => sqlf`ABS(${n(op.operand)})`,
    },
] as const

export const demo = compile(abs(new Col('x', 'float')), { dialect: 'duckdb' } as const, MY_RULES)
