import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { type UseCaseMeta } from '../../harness/index.js'
import { COV_DESCRIPTION } from '../../use-cases/u8-tooling/fixtures.js'
import {
    and,
    canHandle,
    Col,
    CORE_CLASSES,
    Count,
    gt,
    Lit,
    lit,
    opDocs,
    Upper,
    type IVOp,
    type KindsHandledBy,
    type Op,
    type OpMeta,
    type OpsIn,
} from './lib/core.js'
import { SQL_RULES, type SqlTarget } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Rules are opaque predicates, so a compiler cannot list what it supports. ' +
        'A tool has to probe it with sample ops, and its answer is only as good as the samples.',
}

// --- @stats: a 3rd-party package --------------------------------------------

/** Population covariance of two numeric columns. Build with {@link cov}. */
class Cov<X extends IVOp, Y extends IVOp> implements IVOp<'@stats/cov'> {
    static readonly meta: OpMeta = {
        kind: '@stats/cov',
        description: 'Population covariance',
        since: '1.0.0',
    }
    readonly kind = '@stats/cov' as const
    constructor(
        readonly x: X,
        readonly y: Y,
    ) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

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
/** Every `@stats` op class, for `opDocs`. */
const STATS_CLASSES = [Cov, VarPop] as const

const duckdb = { dialect: 'duckdb' } as const
const sqlite = { dialect: 'sqlite' } as const
const predicate = and(
    gt(new Col('at', 'timestamp'), lit('2026-01-01T00:00:00', 'timestamp')),
    gt(new Col('id', 'int'), lit(0, 'int')),
)

// --- tooling code: probe the rules with one sample of each op ---
const SAMPLES: Op[] = [
    new Lit(1, 'int'),
    new Col('x', 'float'),
    new Upper(new Col('s', 'string')),
    new Count(),
    new Cov(new Col('x', 'float'), new Col('y', 'float')),
]
const supportedKinds = (rules: readonly unknown[], target: SqlTarget) =>
    SAMPLES.filter(s =>
        (canHandle as (r: readonly unknown[], o: Op, t: SqlTarget) => boolean)(rules, s, target),
    ).map(s => s.kind)

describe('u8: tooling', () => {
    it('lists the ops a compiler supports at runtime, by probing', () => {
        expect(supportedKinds(SQL_RULES, duckdb)).toContain('upper')
        expect(supportedKinds(SQL_RULES, duckdb)).not.toContain('@stats/cov')
    })

    it('gives the supported set as a type', () => {
        type SqliteSupports = KindsHandledBy<typeof SQL_RULES, typeof sqlite>
        //   ^?
        expectTypeOf<'upper'>().toMatchTypeOf<SqliteSupports>()
    })

    it('gives the kinds a tree uses as a type', () => {
        type Used = OpsIn<typeof predicate>['kind']
        //   ^?
        expectTypeOf<Used>().toEqualTypeOf<'and' | 'gt' | 'col' | 'lit'>()
    })

    it('answers supports() without throwing', () => {
        expect(canHandle(SQL_RULES, predicate, duckdb)).toBe(true)
        expect(canHandle(SQL_RULES, predicate, sqlite)).toBe(false)
    })

    it('generates an op reference from the classes', () => {
        const docs = opDocs([...CORE_CLASSES, ...STATS_CLASSES])
        expect(docs).toContain(`\`@stats/cov\`: ${COV_DESCRIPTION}`)
        expect(docs).toContain(
            '`random`: A uniform random number in [0, 1) per row (since 0.1.0, nondeterministic)',
        )
    })
})
