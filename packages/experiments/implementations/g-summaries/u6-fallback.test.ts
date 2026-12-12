import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u6-fallback/fixtures.js'
import {
    Col,
    defineOp,
    definePass,
    extend,
    mean,
    Mul,
    mul,
    sub,
    table,
    withPass,
    wrap,
    type Built,
    type NoParams,
    type NumIn,
} from './lib/core.js'
import { duckdb, sql, sqlf, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

// --- @stats: a 3rd-party package --------------------------------------------

/** Op definition of population variance. Build with {@link varPop}. */
const VarPop = defineOp({
    kind: '@stats/var_pop',
    slots: { x: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: { description: 'Population variance', since: '1.1.0' },
})

/** Population variance of a numeric column. An aggregate: use inside `agg()`. */
function varPop<X extends NumIn>(x: X): Built<'@stats/var_pop', 'float', 'scalar', X> {
    return wrap(VarPop.make({ x: x.node }, {})) as any
}

/** Lowers `var_pop(x)` to `mean(x*x) - mean(x)*mean(x)`. Adopt it with {@link withPass}. */
const varPopToArithmetic = definePass(VarPop, op => {
    const x = wrap(op.args.x)
    return sub(mean(mul(x, x)), mul(mean(x), mean(x)))
})

const query = table(readings.name, readings.schema)
    .groupBy('sensor')
    .agg(r => ({ v: varPop(r.x) }))

// --- end-user glue ---
// One DuckDB compiler: a native rule guarded by the target version, and the @stats lowering behind it.
const duckdbStats = withPass(
    extend(duckdb, {
        name: 'duckdb',
        rules: [
            sql.on(
                VarPop,
                (op, c) => sqlf`var_pop(${c.compile(op.args.x)})`,
                (_op, t) => (t.version ?? 0) >= 1,
            ),
        ],
        target: { ...duckdb.target, version: 1.1 },
    }),
    varPopToArithmetic,
)
// The same rules with an older target.
const duckdb08 = extend(duckdbStats, {
    name: 'duckdb',
    rules: [],
    target: { ...duckdb.target, version: 0.8 },
})
const sqliteStats = withPass(sqlite, varPopToArithmetic)

describe('u6: native implementation with a portable fallback', () => {
    it('uses var_pop on DuckDB 1.1', async () => {
        const q = toSql(query, duckdbStats)
        expect(q.sql).toContain('var_pop(')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('falls back to the lowering on DuckDB 0.8', async () => {
        const q = toSql(query, duckdb08)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('duckdb', [readings], q), expected)
    })

    it('uses the lowering on SQLite', async () => {
        const q = toSql(query, sqliteStats)
        expect(q.sql).not.toContain('var_pop')
        expectSameRows(await run('sqlite', [readings], q), expected)
    })

    it('checks that a compiler can compile what the lowering produces', () => {
        const tiny = sql.compiler({
            name: 'tiny',
            target: duckdb.target,
            dtypes: ['float'],
            rules: [
                sql.on(Col, op => [op.params.name]),
                sql.on(
                    Mul,
                    (op, c) => sqlf`${c.compile(op.args.left)} * ${c.compile(op.args.right)}`,
                ),
            ],
        })
        // @ts-expect-error — the lowering produces sub and mean, which `tiny` lacks
        void withPass(tiny, varPopToArithmetic)
    })

    it('rejects the query before anything is adopted', () => {
        // @ts-expect-error — sqlite cannot compile: @stats/var_pop
        expect(() => toSql(query, sqlite)).toThrow('sqlite cannot compile: @stats/var_pop')
    })
})
