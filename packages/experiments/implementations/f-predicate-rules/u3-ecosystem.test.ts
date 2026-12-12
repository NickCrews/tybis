import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, readings } from '../../use-cases/u3-ecosystem/fixtures.js'
import {
    add,
    Col,
    compile,
    groupAgg,
    lit,
    makeIsKind,
    mean,
    mul,
    REPR_RULES,
    sub,
    table,
    type CanHandleChild,
    type DataShape,
    type IVOp,
    type Numeric,
    type Op,
    type OpMeta,
    type ReprTarget,
    type VisitNext,
} from './lib/core.js'
import { finalize, sqlf, SQL_RULES, type Sql, type SqlTarget } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'SQLite lowers cov by building core ops inside its handler. Nothing checks statically that the target can compile them.',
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

type NumOp = IVOp & { dtype(): Numeric; dshape(): DataShape }
/** Population covariance of two numeric columns. An aggregate: use in `groupAgg`. */
const cov = <X extends NumOp, Y extends NumOp>(x: X, y: Y) => new Cov(x, y)

/** `REPR_RULES` plus a rule for `@stats/cov`. */
const STATS_REPR_RULES = [
    ...REPR_RULES,
    {
        canHandle: makeIsKind<Cov<IVOp, IVOp>>('@stats/cov'),
        handle: (op: Cov<IVOp, IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `cov(${n(op.x)}, ${n(op.y)})`,
    },
] as const

const x = new Col('x', 'float')
const y = new Col('y', 'float')
const query = groupAgg(table(readings.name, readings.schema), ['sensor'], c => ({
    c: cov(c.x, c.y),
}))

// --- end-user glue: the only code that knows about both @stats and @sql ---
const isCovFor =
    <D extends SqlTarget['dialect']>(dialect: D) =>
    (op: Op, t: SqlTarget<D>, canHandleChild: CanHandleChild): op is Cov<NumOp, NumOp> =>
        op.kind === '@stats/cov' &&
        t.dialect === dialect &&
        canHandleChild((op as Cov<IVOp, IVOp>).x) &&
        canHandleChild((op as Cov<IVOp, IVOp>).y)
const USER_RULES = [
    ...SQL_RULES,
    {
        canHandle: isCovFor('duckdb'),
        handle: (op: Cov<NumOp, NumOp>, _t: SqlTarget<'duckdb'>, n: VisitNext<Sql, SqlTarget>) =>
            sqlf`covar_pop(${n(op.x)}, ${n(op.y)})`,
    },
    {
        canHandle: isCovFor('sqlite'),
        // No covariance function: compile the equivalent core ops instead.
        handle: (op: Cov<NumOp, NumOp>, _t: SqlTarget<'sqlite'>, n: VisitNext<Sql, SqlTarget>) =>
            n(sub(mean(mul(op.x, op.y)), mul(mean(op.x), mean(op.y)))),
    },
] as const

describe('u3: all four quadrants', () => {
    it('core op × core compiler', () => {
        expect(compile(add(x, lit(1, 'int')), {}, REPR_RULES)).toBe('(x + 1)')
    })

    it('3rd-party op × core compiler (taught by @stats)', () => {
        // @ts-expect-error — the core repr rules do not know cov
        expect(() => compile(cov(x, y), {}, REPR_RULES)).toThrow(
            'No compilation rule handles op: @stats/cov',
        )
        expect(compile(cov(x, y), {}, STATS_REPR_RULES)).toBe('cov(x, y)')
    })

    it('core op × 3rd-party compiler', () => {
        const t = { dialect: 'duckdb' } as const
        expect(finalize(compile(add(x, lit(1, 'int')), t, SQL_RULES), t).sql).toBe('("x" + $1)')
    })

    it('3rd-party op × 3rd-party compiler, before the glue', () => {
        // @ts-expect-error — no SQL rule for cov
        expect(() => compile(query, { dialect: 'duckdb' }, SQL_RULES)).toThrow(
            'No compilation rule handles op: group',
        )
    })

    it('3rd-party op × 3rd-party compiler, with the glue (DuckDB)', async () => {
        const t = { dialect: 'duckdb' } as const
        expectSameRows(
            await run('duckdb', [readings], finalize(compile(query, t, USER_RULES), t)),
            expected,
        )
    })

    it('3rd-party op × 3rd-party compiler, with the glue (SQLite)', async () => {
        const t = { dialect: 'sqlite' } as const
        expectSameRows(
            await run('sqlite', [readings], finalize(compile(query, t, USER_RULES), t)),
            expected,
        )
    })

    it('namespaces the kind', () => {
        expect(cov(x, y).kind).toBe('@stats/cov')
    })
})
