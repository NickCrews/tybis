import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { type UseCaseMeta } from '../../harness/index.js'
import { COV_DESCRIPTION } from '../../use-cases/u8-tooling/fixtures.js'
import {
    and,
    Col,
    CORE_CLASSES,
    gt,
    lit,
    opDocs,
    type Expr,
    type KindsHandledBy,
    type KindsOf,
    type Numeric,
    type OpMeta,
} from './lib/core.js'
import { duckdb, sqlf, sqlite } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'Leaf kinds carry the dtype (`col:timestamp`), so a menu lists `lit:int` … `lit:timestamp` separately.',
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
        '@stats/cov': Cov
        '@stats/var_pop': VarPop
    }
}

/** Every `@stats` op class, for `opDocs`. */
const STATS_CLASSES = [Cov, VarPop] as const

const duckdbStats = duckdb.extend('duckdb', {
    '@stats/cov': (op, r) => sqlf`covar_pop(${r(op.x)}, ${r(op.y)})`,
})
const predicate = and(
    gt(new Col('at', 'timestamp'), lit('2026-01-01T00:00:00', 'timestamp')),
    gt(new Col('id', 'int'), lit(0, 'int')),
)

describe('u8: tooling', () => {
    it('lists the ops a compiler supports at runtime', () => {
        expect(duckdb.kinds()).toContain('upper')
        expect(duckdb.kinds()).not.toContain('@stats/cov')
        expect(duckdbStats.kinds()).toContain('@stats/cov')
    })

    it('gives the supported set as a type', () => {
        type SqliteSupports = KindsHandledBy<typeof sqlite>
        //   ^?
        expectTypeOf<'col:timestamp'>().not.toMatchTypeOf<SqliteSupports>()
        expectTypeOf<'@stats/cov'>().toMatchTypeOf<KindsHandledBy<typeof duckdbStats>>()
    })

    it('gives the kinds a tree uses as a type', () => {
        type Used = KindsOf<typeof predicate>
        //   ^?
        expectTypeOf<Used>().toEqualTypeOf<
            'and' | 'gt' | 'col:timestamp' | 'lit:timestamp' | 'col:int' | 'lit:int'
        >()
    })

    it('answers supports() without throwing', () => {
        expect(duckdb.canCompile(predicate)).toBe(true)
        expect(sqlite.canCompile(predicate)).toBe(false)
    })

    it('generates an op reference from the classes', () => {
        const docs = opDocs([...CORE_CLASSES, ...STATS_CLASSES])
        expect(docs).toContain(`\`@stats/cov\`: ${COV_DESCRIPTION}`)
        expect(docs).toContain(
            '`random`: A uniform random number in [0, 1) per row (since 0.1.0, nondeterministic)',
        )
    })
})
