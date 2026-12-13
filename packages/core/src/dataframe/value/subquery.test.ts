import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
})
const vips = ty.table('vips', { id: 'int64', since: 'date' })

describe('Relation.asScalar()', () => {
    it('turns a one-row, one-column relation into a nullable scalar', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        expect(avg.dshape()).toBe('scalar')
        expect(avg.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
        expectTypeOf(avg.dtype()).toEqualTypeOf<{ typecode: 'float'; size: 64; nullable: true }>()
        expect(avg.toOp().kind).toBe('scalar_subquery')
    })

    it('is usable as a value in a filter', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const q = orders.filter(r => r.amount.gt(avg))
        expect((q._op.args['condition'] as ty.Node).kind).toBe('gt')
    })

    it('accepts take(1) and ops after the row-reducing op', () => {
        const last = orders
            .sort(r => r.order_id.desc())
            .take(1)
            .select({ amount: true })
            .asScalar()
        expect(last.toOp().kind).toBe('scalar_subquery')
        const filtered = orders
            .agg(r => ({ m: r.amount.max() }))
            .filter(r => r.m.gt(0))
            .asScalar()
        expect(filtered.toOp().kind).toBe('scalar_subquery')
    })

    it('rejects a relation with more than one column', () => {
        const two = orders.agg(r => ({ a: r.amount.max(), b: r.amount.min() }))
        // @ts-expect-error - two columns
        expect(() => two.asScalar()).toThrow('exactly one column, got 2')
    })

    it('rejects a relation that may have several rows', () => {
        expect(() => orders.select({ amount: true }).asScalar()).toThrow('at most one row')
        expect(() => orders.take(2).select({ amount: true }).asScalar()).toThrow('at most one row')
        expect(() =>
            orders
                .groupBy({ customer_id: true })
                .agg(r => ({ m: r.amount.max() }))
                .select({ m: true })
                .asScalar(),
        ).toThrow('at most one row')
    })
})

describe('isIn()', () => {
    it('builds an IN (subquery) predicate', () => {
        const e = orders.cols.customer_id.isIn(vips.select({ id: true }))
        expect(e.toOp().kind).toBe('in_subquery')
        expect(e.dtype().typecode).toBe('boolean')
        expect(e.dshape()).toBe('columnar')
    })

    it('rejects a relation with more than one column', () => {
        // @ts-expect-error - vips has two columns
        expect(() => orders.cols.customer_id.isIn(vips)).toThrow('exactly one column, got 2')
    })

    it('rejects a column of an incomparable dtype', () => {
        // @ts-expect-error - int64 is not comparable to date
        expect(() => orders.cols.customer_id.isIn(vips.select({ since: true }))).toThrow(
            'cannot compare',
        )
    })
})
