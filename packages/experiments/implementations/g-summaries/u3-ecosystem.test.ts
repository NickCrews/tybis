import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u3-ecosystem/fixtures.js'
import {
    col,
    compile,
    defineOp,
    definePass,
    extend,
    lit,
    lower,
    mean,
    mul,
    repr,
    reprCompiler,
    sub,
    table,
    withPass,
    wrap,
    type Built,
    type NoParams,
    type NumIn,
    type ReqOf,
} from './lib/core.js'
import { duckdb, sql, sqlf, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

// --- @stats: a 3rd-party package --------------------------------------------
// It knows the core ops and the repr compiler, and nothing about @sql.

/** Op definition of population covariance. Build with {@link cov}. */
const Cov = defineOp({
    kind: '@stats/cov',
    slots: { x: 'numeric', y: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: { description: 'Population covariance', since: '1.0.0' },
})

/** Population covariance of two numeric columns. An aggregate: use inside `agg()`. */
function cov<X extends NumIn, Y extends NumIn>(
    x: X,
    y: Y,
): Built<'@stats/cov', 'float', 'scalar', X | Y> {
    return wrap(Cov.make({ x: x.node, y: y.node }, {})) as any
}

/** The debug-repr compiler extended with `@stats` ops. */
const statsRepr = extend(reprCompiler, {
    name: 'repr+stats',
    rules: [repr.on(Cov, (op, c) => `cov(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`)],
})

/**
 * Lowers `cov(x, y)` to `mean(x*y) - mean(x)*mean(y)`, for compilers with no covariance function. Adopt it
 * with {@link withPass}; its output requirements are inferred from the builders.
 */
const covToArithmetic = definePass(Cov, op => {
    const x = wrap(op.args.x),
        y = wrap(op.args.y)
    return sub(mean(mul(x, y)), mul(mean(x), mean(y)))
})

const x = col('x', 'float')
const y = col('y', 'float')

const query = table(readings.name, readings.schema)
    .groupBy('sensor')
    .agg(r => ({ c: cov(r.x, r.y) }))

// --- end-user glue: the only code that knows about both @stats and @sql ---
const duckdbStats = extend(duckdb, {
    name: 'duckdb+stats',
    rules: [
        sql.on(Cov, (op, c) => sqlf`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`),
    ],
})
// SQLite has no covariance function: adopt the lowering @stats ships.
const sqliteStats = withPass(sqlite, covToArithmetic)

describe('u3: all four quadrants', () => {
    it('core op × core compiler', () => {
        expect(compile(x.add(lit(1, 'int')), reprCompiler)).toBe('(x + 1)')
    })

    it('3rd-party op × core compiler (taught by @stats)', () => {
        // @ts-expect-error — repr cannot compile: @stats/cov
        expect(() => compile(cov(x, y), reprCompiler)).toThrow('repr cannot compile: @stats/cov')
        expect(compile(cov(x, y), statsRepr)).toBe('cov(x, y)')
    })

    it('core op × 3rd-party compiler', () => {
        expect(toSql(x.add(lit(1, 'int')), duckdb).sql).toBe('("x" + $1)')
    })

    it('3rd-party op × 3rd-party compiler, before the glue', () => {
        // @ts-expect-error — duckdb cannot compile: @stats/cov
        expect(() => toSql(query, duckdb)).toThrow('duckdb cannot compile: @stats/cov')
    })

    it('3rd-party op × 3rd-party compiler, with a hand-written rule (DuckDB)', async () => {
        expectSameRows(await run('duckdb', [readings], toSql(query, duckdbStats)), expected)
    })

    it('3rd-party op × 3rd-party compiler, with the shipped lowering (SQLite)', async () => {
        expectSameRows(await run('sqlite', [readings], toSql(query, sqliteStats)), expected)
    })

    it('lowering rewrites the summary', () => {
        const lowered = lower(cov(x, y).node, covToArithmetic)
        type Req = ReqOf<typeof lowered>
        //   ^?
        expectTypeOf<Req>().toEqualTypeOf<
            'col' | 'sub' | 'mul' | 'mean' | 'dtype:float' | 'ctx:aggregate'
        >()
        expect(lowered.kind).toBe('sub')
    })

    it('namespaces the kind', () => {
        expect(Cov.kind).toBe('@stats/cov')
    })
})
