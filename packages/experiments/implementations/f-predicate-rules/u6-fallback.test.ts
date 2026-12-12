import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u6-fallback/fixtures.js'
import {
    Col,
    compile,
    groupAgg,
    makeIsKind,
    mean,
    mul,
    sub,
    table,
    type CanHandleChild,
    type DataShape,
    type IVOp,
    type Numeric,
    type Op,
    type OpMeta,
    type VisitNext,
} from './lib/core.js'
import { finalize, SQL_RULES, sqlf, type Sql, type SqlTarget } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Rule order gives the fallback: the native rule is tried first and checks the target version. ' +
        'The lowering rule accepts any target, so nothing checks statically that the rules handle the ops it produces.',
}

// --- @stats: a 3rd-party package --------------------------------------------

/** Population variance of a numeric column. Build with {@link varPop}. */
class VarPop<X extends IVOp> implements IVOp<'@stats/var_pop'> {
    static readonly meta: OpMeta = {
        kind: '@stats/var_pop',
        description: 'Population variance',
        since: '1.1.0',
    }
    readonly kind = '@stats/var_pop' as const
    constructor(readonly x: X) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

type NumOp = IVOp & { dtype(): Numeric; dshape(): DataShape }
/** Population variance of a numeric column. An aggregate: use in `groupAgg`. */
const varPop = <X extends NumOp>(x: X) => new VarPop(x)

/**
 * A rule for any rule list and target: compiles `var_pop(x)` as `mean(x*x) - mean(x)*mean(x)` with the same
 * rules. Put it after a native rule to use it as the fallback. Nothing checks that the rules handle
 * `mean`, `mul` and `sub`.
 */
function varPopLowering<Out, T>() {
    return {
        canHandle: makeIsKind<VarPop<NumOp>>('@stats/var_pop'),
        handle: (op: VarPop<NumOp>, _t: T, next: VisitNext<Out, T>): Out =>
            next(sub(mean(mul(op.x, op.x)), mul(mean(op.x), mean(op.x)))),
    }
}

const query = groupAgg(table(readings.name, readings.schema), ['sensor'], c => ({ v: varPop(c.x) }))

// --- end-user glue ---
const nativeVarPop = {
    canHandle: (op: Op, t: SqlTarget<'duckdb'>, c: CanHandleChild): op is VarPop<NumOp> =>
        op.kind === '@stats/var_pop' &&
        t.dialect === 'duckdb' &&
        (t.version ?? 0) >= 1 &&
        c((op as VarPop<NumOp>).x),
    handle: (op: VarPop<NumOp>, _t: SqlTarget<'duckdb'>, n: VisitNext<Sql, SqlTarget>) =>
        sqlf`var_pop(${n(op.x)})`,
}
const RULES = [...SQL_RULES, nativeVarPop, varPopLowering<Sql, SqlTarget>()] as const

const duckdb11 = { dialect: 'duckdb', version: 1.1 } as const
const duckdb08 = { dialect: 'duckdb', version: 0.8 } as const
const sqlite = { dialect: 'sqlite' } as const

describe('u6: native implementation with a portable fallback', () => {
    it('uses var_pop on DuckDB 1.1', async () => {
        const q = finalize(compile(query, duckdb11, RULES), duckdb11)
        expect(q.sql).toContain('var_pop(')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('falls back to the lowering on DuckDB 0.8', async () => {
        const q = finalize(compile(query, duckdb08, RULES), duckdb08)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on SQLite', async () => {
        const q = finalize(compile(query, sqlite, RULES), sqlite)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('sqlite', [readings], q), expected)
    })

    it('does not check that the rules handle what the lowering produces', () => {
        const tiny = [SQL_RULES[2], varPopLowering<Sql, SqlTarget>()] as const
        // Type-checks, then fails at runtime: `tiny` has no rule for sub or mean.
        expect(() => compile(varPop(new Col('x', 'float')), duckdb11, tiny)).toThrow(
            'No compilation rule handles op: sub',
        )
    })

    it('rejects the query before anything is adopted', () => {
        // @ts-expect-error — no SQL rule for var_pop
        expect(() => compile(query, sqlite, SQL_RULES)).toThrow(
            'No compilation rule handles op: group',
        )
    })
})
