import { describe, expect, expectTypeOf, it } from 'vitest'
import { DTFloat, DTInt, DTString } from './datatype.js'
import { defineROp, defineVOp, type IVOp } from './ir.js'
import * as ops from './ops/index.js'
import * as arg from './args.js'
import { CORE_OPS, CORE_ROPS, CORE_VOPS, type BuiltinOp } from './ops/core.js'
import type { BuiltinROp } from './ops/relation.js'
import type { BuiltinVOp } from './ops/value.js'
import {
    defaultOps,
    getOp,
    hasOp,
    opSet,
    withoutOps,
    type KindsWithMeta,
    type NodesOf,
    type OpKindsOf,
} from './opset.js'

const Cov = defineVOp({
    kind: '@test/cov',
    args: arg.object({ x: arg.vop(), y: arg.vop() }),
    dtype: DTFloat(64),
    dshape: 'scalar',
    meta: { aggregate: true, description: 'Population covariance' },
})
const Sample = defineROp({
    kind: '@test/sample',
    args: arg.object({ source: arg.rop(), n: arg.int() }),
    schema: a => a.source.schema,
})

const col = (name: string) => ops.ColRef.make({ name, dtype: DTInt(64) })
const strCol = (name: string) =>
    ops.ColRef.make({ name, dtype: DTString() }) as IVOp as IVOp<DTString>

describe('CORE_OPS', () => {
    it('has every op definition exported as `ops`', () => {
        const exported = Object.values(ops)
            .filter(v => typeof v === 'object' && v !== null && 'make' in v)
            .map(def => (def as { kind: string }).kind)
        expect([...CORE_OPS.kinds].sort()).toEqual(exported.sort())
    })

    it('is the value ops followed by the relational ops', () => {
        expect(CORE_OPS.kinds).toEqual([...CORE_VOPS.kinds, ...CORE_ROPS.kinds])
    })

    it('derives the node unions from the sets', () => {
        expectTypeOf<BuiltinROp['kind']>().toEqualTypeOf<
            | 'from'
            | 'unbound_relation'
            | 'mem_table'
            | 'csv_file'
            | 'parquet_file'
            | 'filter'
            | 'derive'
            | 'select'
            | 'group'
            | 'sort'
            | 'take'
            | 'join'
            | 'semi_join'
            | 'anti_join'
        >()
        expectTypeOf<BuiltinVOp['kind']>().toEqualTypeOf<OpKindsOf<typeof CORE_VOPS>>()
        expectTypeOf<BuiltinOp>().toEqualTypeOf<BuiltinVOp | BuiltinROp>()
        expectTypeOf<Extract<BuiltinROp, { kind: 'take' }>['args']['n']>().toEqualTypeOf<number>()
    })

    it('knows the aggregate and ranking kinds in the type and at runtime', () => {
        type Aggregates =
            | 'count_star'
            | 'count'
            | 'count_distinct'
            | 'min'
            | 'max'
            | 'sum'
            | 'mean'
            | 'collect'
        type Rankings = 'row_number' | 'rank' | 'dense_rank'
        expectTypeOf<
            KindsWithMeta<typeof CORE_OPS, { aggregate: true }>
        >().toEqualTypeOf<Aggregates>()
        expectTypeOf<KindsWithMeta<typeof CORE_OPS, { ranking: true }>>().toEqualTypeOf<Rankings>()

        const aggregates = CORE_OPS.kinds.filter(k => getOp(CORE_OPS, k)?.meta.aggregate)
        expect(aggregates.sort()).toEqual([
            'collect',
            'count',
            'count_distinct',
            'count_star',
            'max',
            'mean',
            'min',
            'sum',
        ])
    })
})

describe('opSet()', () => {
    it('adds ops to a set', () => {
        const statsOps = opSet(CORE_OPS, Cov, Sample)
        expect(statsOps.kinds).toEqual([...CORE_OPS.kinds, '@test/cov', '@test/sample'])
        expect(statsOps.defs['@test/cov']).toBe(Cov)
        expect(statsOps.defs.sum).toBe(ops.Sum)
        expectTypeOf<OpKindsOf<typeof statsOps>>().toEqualTypeOf<
            OpKindsOf<typeof CORE_OPS> | '@test/cov' | '@test/sample'
        >()
        expectTypeOf<
            Extract<NodesOf<typeof statsOps>, { kind: '@test/sample' }>['args']['n']
        >().toEqualTypeOf<number>()
    })

    it('throws when two ops have the same kind', () => {
        // A copy, so the default op set's 'sum' is not replaced.
        const OtherSum = { ...ops.Sum }
        expect(() => opSet(CORE_OPS, OtherSum)).toThrow(
            "An op set cannot have two ops of kind 'sum'",
        )
        expect(() => opSet(Cov, Cov)).toThrow("two ops of kind '@test/cov'")
        expect(() => opSet(CORE_OPS, CORE_VOPS)).toThrow("two ops of kind 'int_literal'")
    })

    it('is frozen', () => {
        const s = opSet(Cov)
        expect(Object.isFrozen(s)).toBe(true)
        expect(Object.isFrozen(s.defs)).toBe(true)
        expect(Object.isFrozen(s.kinds)).toBe(true)
    })
})

describe('withoutOps()', () => {
    it('removes ops from a set', () => {
        const s = withoutOps(CORE_OPS, 'scalar_subquery', 'in_subquery')
        expect(s.kinds).toEqual(
            CORE_OPS.kinds.filter(k => k !== 'scalar_subquery' && k !== 'in_subquery'),
        )
        expect(hasOp(s, 'scalar_subquery')).toBe(false)
        expect(hasOp(CORE_OPS, 'scalar_subquery')).toBe(true)
        expectTypeOf<OpKindsOf<typeof s>>().toEqualTypeOf<
            Exclude<OpKindsOf<typeof CORE_OPS>, 'scalar_subquery' | 'in_subquery'>
        >()
    })

    it('throws for a kind not in the set', () => {
        // @ts-expect-error: '@test/cov' is not a core op
        expect(() => withoutOps(CORE_OPS, '@test/cov')).toThrow(
            "The op set has no op of kind '@test/cov'",
        )
    })
})

describe('getOp() and hasOp()', () => {
    it('look up a kind given as any string', () => {
        const kind: string = 'sum'
        expect(getOp(CORE_OPS, kind)).toBe(ops.Sum)
        expect(getOp(CORE_OPS, 'nope')).toBeUndefined()
        if (hasOp(CORE_OPS, kind)) expectTypeOf(kind).toEqualTypeOf<OpKindsOf<typeof CORE_OPS>>()
    })

    it('do not find properties of Object.prototype', () => {
        for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
            expect(hasOp(CORE_OPS, kind)).toBe(false)
            expect(getOp(CORE_OPS, kind)).toBeUndefined()
        }
    })
})

describe('defaultOps()', () => {
    it('has every op defined so far', () => {
        for (const kind of CORE_OPS.kinds) {
            expect(getOp(defaultOps(), kind)).toBe(getOp(CORE_OPS, kind))
        }
        expect(getOp(defaultOps(), '@test/cov')).toBe(Cov)
    })

    it('replaces an op when its kind is defined again', () => {
        const before = defaultOps()
        const First = defineVOp({
            kind: '@test/redefined',
            args: arg.object({}),
            dtype: DTInt(64),
            dshape: 'scalar',
        })
        const Second = defineVOp({
            kind: '@test/redefined',
            args: arg.object({}),
            dtype: DTInt(64),
            dshape: 'scalar',
            meta: { aggregate: true },
        })
        expect(getOp(defaultOps(), '@test/redefined')).toBe(Second)
        expect(getOp(defaultOps(), '@test/redefined')).not.toBe(First)
        expect(defaultOps().kinds.filter(k => k === '@test/redefined')).toHaveLength(1)
        // Earlier snapshots do not change.
        expect(hasOp(before, '@test/redefined')).toBe(false)
    })
})

describe('make() with an op set', () => {
    const window = (func: IVOp) => ({ func, groupBy: [col('g')], sortBy: [] })

    it('uses the default op set when given none', () => {
        const w = ops.Window.make(window(Cov.make({ x: col('x'), y: col('y') })))
        expect(w.dshape).toBe('columnar')
        expect(() => ops.Window.make(window(ops.Upper.make({ operand: strCol('s') })))).toThrow(
            'A window function must be an aggregate or a ranking function, got: upper',
        )
    })

    it('looks up the definitions of the children in the given set', () => {
        const covNode = Cov.make({ x: col('x'), y: col('y') })
        expect(ops.Window.make(window(covNode), opSet(CORE_OPS, Cov)).dshape).toBe('columnar')
        expect(() => ops.Window.make(window(covNode), CORE_OPS)).toThrow(
            'A window function must be an aggregate or a ranking function, got: @test/cov',
        )
    })

    it('does not put op metadata on nodes', () => {
        const node = ops.Sum.make({ operand: col('x') })
        expect(Object.keys(node).sort()).toEqual(['args', 'dshape', 'dtype', 'kind'])
    })

    it('cannot define an op that is both aggregate and ranking', () => {
        expect(() =>
            defineVOp({
                kind: '@test/both',
                args: arg.object({}),
                dtype: DTInt(64),
                dshape: 'scalar',
                meta: { aggregate: true, ranking: true },
            }),
        ).toThrow("Op '@test/both' cannot be both an aggregate and a ranking op")
    })
})
