import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import * as dt from '../../ir/datatype.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed_at: 'timestamp',
})

type NonNullInt64 = { typecode: 'int'; size: 64; nullable: false }

describe('aggregate.over()', () => {
    it('gives a columnar value with the aggregate dtype', () => {
        const e = orders.cols.amount.sum().over({ groupBy: orders.cols.customer_id })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e).toMatchTypeOf<ty.IVExpr<dt.DTFloat<64>, 'columnar'>>()
        expect(e.toOp()).toMatchObject({
            kind: 'window',
            args: {
                func: { kind: 'sum' },
                groupBy: [{ kind: 'col_ref', args: { name: 'customer_id' } }],
                sortBy: [],
            },
        })
    })

    it('takes single keys or arrays, with sort directions', () => {
        const e = orders.cols.amount.mean().over({
            groupBy: [orders.cols.customer_id],
            sortBy: [orders.cols.placed_at.desc(), orders.cols.order_id],
        })
        expect(e.toOp()).toMatchObject({
            args: {
                sortBy: [{ args: { direction: 'desc' } }, { args: { direction: 'asc' } }],
            },
        })
    })

    it('is available on count(), countDistinct(), min, max, sum and mean', () => {
        const kinds = [
            ty.count(),
            orders.cols.customer_id.countDistinct(),
            orders.cols.amount.min(),
            orders.cols.amount.max(),
            orders.cols.amount.sum(),
            orders.cols.amount.mean(),
        ].map(a => (a.over().toOp().args['func'] as ty.Node).kind)
        expect(kinds).toEqual(['count_star', 'count_distinct', 'min', 'max', 'sum', 'mean'])
    })

    it('is not available on a non-aggregate', () => {
        // @ts-expect-error - over() exists only on aggregates
        expect(() => orders.cols.amount.add(1).over()).toThrow()
        // @ts-expect-error - an expression of an aggregate is no longer an aggregate
        expect(() => orders.cols.amount.sum().add(1).over()).toThrow()
    })

    it('rejects an aggregate in the window spec', () => {
        expect(() =>
            orders.cols.amount.sum().over({ sortBy: orders.cols.amount.sum() as any }),
        ).toThrow('cannot contain an aggregate')
    })

    it('rejects a window inside a window', () => {
        const inner = ty.rowNumber().over({ sortBy: orders.cols.order_id })
        expect(() => ty.count().over({ groupBy: inner })).toThrow(
            'cannot contain another window function',
        )
    })
})

describe('ranking functions', () => {
    it('rowNumber, rank and denseRank give a non-null int64 per row', () => {
        for (const [fn, kind] of [
            [ty.rowNumber, 'row_number'],
            [ty.rank, 'rank'],
            [ty.denseRank, 'dense_rank'],
        ] as const) {
            const e = fn().over({
                groupBy: orders.cols.customer_id,
                sortBy: orders.cols.amount.desc(),
            })
            expect(e.toOp()).toMatchObject({ kind: 'window', args: { func: { kind } } })
            expect(e.dtype()).toEqual({ typecode: 'int', size: 64, nullable: false })
            expectTypeOf(e.dtype()).toEqualTypeOf<NonNullInt64>()
            expect(e.dshape()).toBe('columnar')
        }
    })

    it('need an sortBy', () => {
        // @ts-expect-error - sortBy is required
        expect(() => ty.rank().over({ groupBy: orders.cols.customer_id })).toThrow(
            'rank() needs an sortBy',
        )
    })

    it('are not values until windowed', () => {
        // @ts-expect-error - a ranking function is not an expression
        expect(() => orders.derive({ rn: ty.rowNumber() })).toThrow()
    })
})

describe('where windows may appear', () => {
    it('derive and select accept windows', () => {
        const q = orders.derive(r => ({
            running: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
            rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
        }))
        expectTypeOf(q.schema.rn).toEqualTypeOf<NonNullInt64>()
        expectTypeOf(q.schema.running).toEqualTypeOf<dt.DTFloat<64>>()
        expect(q.schema.rn).toEqual({ typecode: 'int', size: 64, nullable: false })
        const s = orders.select(r => ({
            order_id: true,
            share: r.amount.div(r.amount.sum().over()),
        }))
        expect(Object.keys(s.schema)).toEqual(['order_id', 'share'])
    })

    it('agg() rejects a window, in the types and at runtime', () => {
        expect(() =>
            orders
                .groupBy({ customer_id: true })
                // @ts-expect-error - a windowed aggregate is columnar
                .agg(r => ({ s: r.amount.sum().over() })),
        ).toThrow('must be a scalar expression')
        // @ts-expect-error - a windowed aggregate is columnar
        expect(() => orders.agg(r => ({ s: r.amount.sum().over() }))).toThrow(
            'must be a scalar expression',
        )
    })

    it('filter, sort and groupBy reject a window', () => {
        const rn = () => ty.rowNumber().over({ sortBy: orders.cols.order_id })
        expect(() => orders.filter(() => rn().le(3))).toThrow(
            'filter() cannot contain a window function',
        )
        expect(() => orders.sort(() => rn())).toThrow('sort() cannot contain a window function')
        expect(() => orders.groupBy(() => ({ k: rn() }))).toThrow(
            'groupBy() cannot contain a window function',
        )
    })

    it('derive, select and filter reject an aggregate that is not windowed', () => {
        expect(() => orders.derive(r => ({ t: r.amount.sum() }))).toThrow(
            'derive() cannot contain an aggregate',
        )
        expect(() => orders.select(r => ({ t: r.amount.sum() }))).toThrow(
            'select() cannot contain an aggregate',
        )
        expect(() => orders.filter(r => r.amount.gt(r.amount.mean()))).toThrow(
            'filter() cannot contain an aggregate',
        )
    })

    it('a scalar subquery of an aggregate is not a bare aggregate', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        expect(() => orders.filter(r => r.amount.gt(avg))).not.toThrow()
    })
})
