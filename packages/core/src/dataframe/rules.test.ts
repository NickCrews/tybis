// The dataframe builders type their results by applying the static rules of the op definitions
// (see `ir/typefn.ts`). Each test checks that a builder's result has the type of the node its op
// makes from the same inputs, statically and at runtime.
import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'
import * as ops from '../ir/ops/value.js'
import { Derive, Group, Select } from '../ir/ops/relation.js'
import type { IROp } from '../ir/ir.js'

const t = ty.table('t', { i: 'int32', f: 'float64', s: 'string', n: 'int64' })
const r = t.cols
// `Relation._op` is typed without its schema, which the relation carries itself.
const tOp = t._op as IROp<typeof t.schema>

describe('value builders agree with their ops', () => {
    it('add', () => {
        const e = r.i.add(r.f)
        const op = ops.Add.make({ left: r.i.toOp(), right: r.f.toOp() })
        expectTypeOf(e.toOp().dtype).toEqualTypeOf(op.dtype)
        expectTypeOf(e.toOp().dshape).toEqualTypeOf(op.dshape)
        expect(e.toOp().dtype).toEqual(op.dtype)
        expect(e.toOp().dshape).toBe(op.dshape)
    })

    it('add a JS number', () => {
        const e = r.i.add(1.5)
        expectTypeOf(e.toOp().dtype).toEqualTypeOf<ty.DTFloat<64>>()
        expectTypeOf(e.toOp().dshape).toEqualTypeOf<'columnar'>()
        expect(e.toOp().dtype).toMatchObject({ typecode: 'float', size: 64 })
    })

    it('div', () => {
        const e = r.i.div(r.n)
        const op = ops.Div.make({ left: r.i.toOp(), right: r.n.toOp() })
        expectTypeOf(e.toOp().dtype).toEqualTypeOf(op.dtype)
        expect(e.toOp().dtype).toEqual(op.dtype)
    })

    it('eq of scalars', () => {
        const e = ty.lit(1).eq(2)
        const op = ops.Eq.make({ left: ty.lit(1).toOp(), right: ty.lit(2).toOp() })
        expectTypeOf(e.toOp().dshape).toEqualTypeOf(op.dshape)
        expect(e.toOp().dshape).toBe(op.dshape)
    })

    it('sum', () => {
        const e = r.i.sum()
        const op = ops.Sum.make({ operand: r.i.toOp() })
        expectTypeOf(e.toOp().dtype).toEqualTypeOf(op.dtype)
        expectTypeOf(e.toOp().dshape).toEqualTypeOf(op.dshape)
        expect(e.toOp().dtype).toEqual(op.dtype)
    })

    it('asScalar', () => {
        const sub = t.select({ i: true }).take(1)
        const e = sub.asScalar()
        const op = ops.ScalarSubquery.make({ relation: sub._op as IROp<typeof sub.schema> })
        expectTypeOf(e.toOp().dtype).toEqualTypeOf(op.dtype)
        expect(e.toOp().dtype).toEqual(op.dtype)
    })
})

describe('relation builders agree with their ops', () => {
    it('derive', () => {
        const rel = t.derive({ s: r.i, g: r.f.add(1) })
        const op = Derive.make({
            source: tOp,
            exprs: { s: r.i.toOp(), g: r.f.add(1).toOp() },
        })
        expectTypeOf(rel.schema).toEqualTypeOf(op.schema)
        expect(rel.schema).toEqual(op.schema)
    })

    it('select', () => {
        const rel = t.select({ x: r.i, f: true })
        const op = Select.make({ source: tOp, exprs: { x: r.i.toOp(), f: r.f.toOp() } })
        expectTypeOf(rel.schema).toEqualTypeOf(op.schema)
        expect(rel.schema).toEqual(op.schema)
    })

    it('groupBy().agg()', () => {
        const rel = t.groupBy({ s: true }).agg(c => ({ total: c.i.sum() }))
        const op = Group.make({
            source: tOp,
            keys: { s: r.s.toOp() },
            aggs: { total: r.i.sum().toOp() },
        })
        expectTypeOf(rel.schema).toEqualTypeOf(op.schema)
        expect(rel.schema).toEqual(op.schema)
    })
})
