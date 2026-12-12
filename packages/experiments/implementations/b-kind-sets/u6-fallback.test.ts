import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u6-fallback/fixtures.js'
import {
    groupAgg,
    mean,
    mul,
    sub,
    table,
    type DataShape,
    type Expr,
    type KindsOf,
    type Numeric,
    type OpMeta,
    type Rec,
} from './lib/core.js'
import { duckdb, sqlf, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Handlers see no target, so the DuckDB version is a choice between two compiler values. ' +
        'The lowering is one generic handler any compiler can adopt, but nothing checks that the compiler handles the ops it produces.',
}

// --- @stats: a 3rd-party package --------------------------------------------
// Op classes register with compilers by merging into `KindMap`, which is global
// to the program: every file that compiles these ops sees this declaration.

/** Population variance of a numeric column. Build with {@link varPop}. */
class VarPop<K extends string = string> implements Expr<'@stats/var_pop' | K, 'float', 'scalar'> {
    static readonly meta: OpMeta = {
        kind: '@stats/var_pop',
        description: 'Population variance',
        since: '1.1.0',
    }
    declare readonly __kinds: '@stats/var_pop' | K
    readonly kind = '@stats/var_pop' as const
    constructor(readonly x: Expr<string, Numeric>) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
declare module './lib/core.js' {
    interface KindMap {
        '@stats/var_pop': VarPop
    }
}

type NumExpr = Expr<string, Numeric, DataShape>
/** Population variance of a numeric column. An aggregate: use in `groupAgg`. */
const varPop = <X extends NumExpr>(x: X) => new VarPop(x) as VarPop<KindsOf<X>>

/**
 * A handler for any compiler: compiles `var_pop(x)` as `mean(x*x) - mean(x)*mean(x)` with the same compiler.
 * Nothing checks that the compiler handles `mean`, `mul` and `sub`.
 */
const lowerVarPop = <Out>(op: VarPop, rec: Rec<Out>): Out =>
    rec(sub(mean(mul(op.x, op.x)), mul(mean(op.x), mean(op.x))))

const query = groupAgg(table(readings.name, readings.schema), ['sensor'], c => ({ v: varPop(c.x) }))

// --- end-user glue ---
const duckdb11 = duckdb.extend('duckdb', { '@stats/var_pop': (op, r) => sqlf`var_pop(${r(op.x)})` })
const duckdb08 = duckdb.extend('duckdb', { '@stats/var_pop': lowerVarPop })
const sqliteStats = sqlite.extend('sqlite', { '@stats/var_pop': lowerVarPop })

describe('u6: native implementation with a portable fallback', () => {
    it('uses var_pop on DuckDB 1.1', async () => {
        const q = toSql(query, duckdb11)
        expect(q.sql).toContain('var_pop(')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on DuckDB 0.8, as a second compiler value', async () => {
        const q = toSql(query, duckdb08)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on SQLite', async () => {
        const q = toSql(query, sqliteStats)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('sqlite', [readings], q), expected)
    })

    it('rejects the query before anything is adopted', () => {
        // @ts-expect-error — sqlite has no handler for '@stats/var_pop'
        expect(() => toSql(query, sqlite)).toThrow(
            `compiler has no handler for kind '@stats/var_pop'`,
        )
    })
})
