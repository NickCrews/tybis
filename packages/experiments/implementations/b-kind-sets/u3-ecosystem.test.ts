import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u3-ecosystem/fixtures.js'
import {
    add,
    Col,
    groupAgg,
    lit,
    mean,
    mul,
    repr,
    sub,
    table,
    type DataShape,
    type Expr,
    type KindsOf,
    type Numeric,
    type OpMeta,
} from './lib/core.js'
import { duckdb, sqlf, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'The SQLite handler builds core ops and compiles them with `rec`. Nothing checks statically that the compiler handles them.',
}

// --- @stats: a 3rd-party package --------------------------------------------
// Op classes register with compilers by merging into `KindMap`, which is global
// to the program: every file that compiles these ops sees this declaration.

/** Population covariance of two numeric columns. Build with {@link cov}. */
class Cov<K extends string = string> implements Expr<'@stats/cov' | K, 'float', 'scalar'> {
    static readonly meta: OpMeta = {
        kind: '@stats/cov',
        description: 'Population covariance',
        since: '1.0.0',
    }
    declare readonly __kinds: '@stats/cov' | K
    readonly kind = '@stats/cov' as const
    constructor(
        readonly x: Expr<string, Numeric>,
        readonly y: Expr<string, Numeric>,
    ) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

declare module './lib/core.js' {
    interface KindMap {
        '@stats/cov': Cov
    }
}

type NumExpr = Expr<string, Numeric, DataShape>
/** Population covariance of two numeric columns. An aggregate: use in `groupAgg`. */
const cov = <X extends NumExpr, Y extends NumExpr>(x: X, y: Y) =>
    new Cov(x, y) as Cov<KindsOf<X> | KindsOf<Y>>

/** The repr compiler with a handler for `@stats/cov`. */
const statsRepr = repr.extend('repr', { '@stats/cov': (op, r) => `cov(${r(op.x)}, ${r(op.y)})` })

const x = new Col('x', 'float')
const y = new Col('y', 'float')
const query = groupAgg(table(readings.name, readings.schema), ['sensor'], c => ({
    c: cov(c.x, c.y),
}))

// --- end-user glue: the only code that knows about both @stats and @sql ---
const myDuckdb = duckdb.extend('duckdb', {
    '@stats/cov': (op, r) => sqlf`covar_pop(${r(op.x)}, ${r(op.y)})`,
})
const mySqlite = sqlite.extend('sqlite', {
    // No covariance function: compile the equivalent core ops instead.
    '@stats/cov': (op, r) => r(sub(mean(mul(op.x, op.y)), mul(mean(op.x), mean(op.y)))),
})

describe('u3: all four quadrants', () => {
    it('core op × core compiler', () => {
        expect(repr.compile(add(x, lit(1, 'int')))).toBe('(x + 1)')
    })

    it('3rd-party op × core compiler (taught by @stats)', () => {
        // @ts-expect-error — the core repr compiler has no handler for '@stats/cov'
        expect(() => repr.compile(cov(x, y))).toThrow(
            `compiler has no handler for kind '@stats/cov'`,
        )
        expect(statsRepr.compile(cov(x, y))).toBe('cov(x, y)')
    })

    it('core op × 3rd-party compiler', () => {
        expect(toSql(add(x, lit(1, 'int')), duckdb).sql).toBe('("x" + $1)')
    })

    it('3rd-party op × 3rd-party compiler, before the glue', () => {
        // @ts-expect-error — @sql's DuckDB compiler has no handler for '@stats/cov'
        expect(() => toSql(query, duckdb)).toThrow(`compiler has no handler for kind '@stats/cov'`)
    })

    it('3rd-party op × 3rd-party compiler, with the glue (DuckDB)', async () => {
        expectSameRows(await run('duckdb', [readings], toSql(query, myDuckdb)), expected)
    })

    it('3rd-party op × 3rd-party compiler, with the glue (SQLite)', async () => {
        expectSameRows(await run('sqlite', [readings], toSql(query, mySqlite)), expected)
    })

    it('namespaces the kind', () => {
        expect(cov(x, y).kind).toBe('@stats/cov')
    })
})
