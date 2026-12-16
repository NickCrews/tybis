import { describe, expect, it } from 'vitest'
import * as ty from '../index.js'

const orders = ty.table(['shop', 'orders'], {
    id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed: 'timestamp',
    note: 'string',
})
const customers = ty.table('customers', { id: 'int64', name: 'string', since: 'date' })
const vips = ty.memTable([{ id: 1 }, { id: 2 }], { id: 'int64' })
const refunds = ty.csvFile('refunds.csv', { order_id: 'int64' }, { header: true })
const people = ty.table('people', { id: 'int64', tags: ty.DTList('string') })

/** Queries with each shape of op (leaves, single-input ops, joins, windows, subqueries), built through the dataframe API. */
const queries = {
    filterAndSort: orders
        .filter(r => r.amount.gt(10).and(r.note.upper().startsWith('X').not()))
        .sort({ placed: 'desc' })
        .take(5),
    groupAndWindow: orders
        .derive(r => ({
            rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.placed }),
            next_week: r.placed.add(ty.interval({ days: 7 })),
            cost: r.amount.div(2).mul(3).sub(1),
        }))
        .groupBy({ customer_id: true })
        .agg(r => ({ n: ty.count(), total: r.amount.sum(), top: r.amount.max() })),
    joins: orders
        .join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
        .semiJoin(vips, (l, v) => l.customer_id.eq(v.id))
        .antiJoin(refunds, (l, f) => l.id.eq(f.order_id)),
    subqueries: orders.filter(r =>
        r.customer_id
            .isIn(vips)
            .or(r.amount.gt(orders.agg(o => ({ avg: o.amount.mean() })).asScalar())),
    ),
    inValues: orders.filter(r =>
        r.note
            .isIn(['a', 'b'])
            .and(r.amount.isIn([r.customer_id, 1.5]))
            .or(r.id.isIn([])),
    ),
    lists: people
        .filter(r => r.tags.hasAny(['a', null]).and(r.tags.hasAll(r.tags)))
        .groupBy({ tags: true })
        .agg(r => ({ ids: r.id.collect(), n: r.tags.length().max() })),
}

describe('parse() of queries built with the dataframe API', () => {
    for (const [name, query] of Object.entries(queries)) {
        it(`rebuilds ${name} from its JSON`, () => {
            const json = JSON.parse(JSON.stringify(query._op))
            expect(ty.parse(json, ty.CORE_OPS)).toEqual(query._op)
        })
    }

    it('rejects a query that uses an op outside the given set', () => {
        const noSubqueries = ty.withoutOps(ty.CORE_OPS, 'scalar_subquery', 'in_subquery')
        const json = JSON.parse(JSON.stringify(queries.subqueries._op))
        expect(() => ty.parse(json, noSubqueries)).toThrow("unknown op kind 'in_subquery'")
    })
})
