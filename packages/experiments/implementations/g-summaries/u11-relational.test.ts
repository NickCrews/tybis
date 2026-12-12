import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import {
    customers,
    employees,
    events,
    expected,
    orders,
    shipments,
} from '../../use-cases/u11-relational/fixtures.js'
import {
    defineOp,
    lit,
    rank,
    rowNumber,
    table,
    wrap,
    type Built,
    type CtxReq,
    type DTOf,
    type NoParams,
    type NumIn,
} from './lib/core.js'
import { duckdb, sql, sqlf, sqlite, toSql } from './lib/sql.js'
import { extend } from './lib/core.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes:
        'At most one row for `asScalar()` is checked when it is built, not by tsc. ' +
        'A window provides the aggregate context to its partition keys too, so an aggregate there is not rejected.',
}

const o = table(orders.name, { order_id: 'int', customer_id: 'int', amount: 'float', day: 'int' })
const c = table(customers.name, { id: 'int', name: 'string' })
const s = table(shipments.name, { order_id: 'int', carrier: 'string' })
const e = table(employees.name, { id: 'int', name: 'string', manager_id: 'int?' })
const ev = table(events.name, { id: 'int', at: 'timestamp' })

const both = async (
    q: Parameters<typeof toSql>[0] & object,
    rows: readonly Record<string, unknown>[],
    tables: Parameters<typeof run>[1],
) => {
    expectSameRows(await run('duckdb', tables, toSql(q as any, duckdb)), rows)
    expectSameRows(await run('sqlite', tables, toSql(q as any, sqlite)), rows)
}

// --- @stats: a 3rd-party aggregate ---------------------------------------------

/** Op definition of `max`. Declares that it reduces rows. */
const Max = defineOp({
    kind: '@stats/max',
    slots: { x: 'numeric' },
    type: ({ x }, _p: NoParams) => ({ dtype: x.dtype, dshape: 'scalar' as const }),
    meta: { context: ['aggregate'] },
})
const max = <X extends NumIn>(
    x: X,
): Built<'@stats/max' | CtxReq<'aggregate'>, DTOf<X>, 'scalar', X> =>
    wrap(Max.make({ x: x.node }, {})) as any
const withMax = <C extends typeof duckdb | typeof sqlite>(k: C) =>
    extend(k, { name: k.name, rules: [sql.on(Max, (op, x) => sqlf`MAX(${x.compile(op.args.x)})`)] })

describe('u11: joins, subqueries and window functions', () => {
    it('joins: left join with a predicate', async () => {
        const q = o.join(c, (l, r) => l.customer_id.eq(r.id), { how: 'left' })
        expectTypeOf(q.node.schema).toEqualTypeOf<{
            readonly order_id: 'int'
            readonly customer_id: 'int'
            readonly amount: 'float'
            readonly day: 'int'
            id: 'int?'
            name: 'string?'
        }>()
        expect(q.node.schema).toEqual({
            order_id: 'int',
            customer_id: 'int',
            amount: 'float',
            day: 'int',
            id: 'int?',
            name: 'string?',
        })
        await both(q, expected.leftJoin, [orders, customers])
    })

    it('joins: full join on a shared key keeps one key column', async () => {
        const q = o.join(s, 'order_id', { how: 'full' })
        expectTypeOf(q.node.schema.order_id).toEqualTypeOf<'int?'>()
        expectTypeOf(q.node.schema.carrier).toEqualTypeOf<'string?'>()
        expect(Object.keys(q.node.schema)).toEqual([
            'order_id',
            'customer_id',
            'amount',
            'day',
            'carrier',
        ])
        await both(q, expected.fullOnKey, [orders, shipments])
    })

    it('joins: self-join with a suffix', async () => {
        const q = e.join(e, (a, m) => a.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
        expectTypeOf(q.node.schema.name_manager).toEqualTypeOf<'string?'>()
        await both(q, expected.selfJoin, [employees])
    })

    it('joins: a suffix that still collides is a type error and a runtime error', () => {
        const e2 = e.derive(r => ({ name_x: r.name }))
        // @ts-expect-error — join: 'name_x' is taken; pick another suffix
        expect(() => e2.join(e, 'id', { suffix: '_x' })).toThrow("'name_x' is taken")
    })

    it('joins: semi, anti and cross', async () => {
        await both(
            c.semiJoin(o, (l, r) => l.id.eq(r.customer_id)),
            expected.semi,
            [customers, orders],
        )
        await both(
            c.antiJoin(o, (l, r) => l.id.eq(r.customer_id)),
            expected.anti,
            [customers, orders],
        )
        const rows = await run('sqlite', [customers, shipments], toSql(c.crossJoin(s), sqlite))
        expect(rows).toHaveLength(customers.rows.length * shipments.rows.length)
    })

    it('subqueries: a scalar subquery', async () => {
        const avg = o.agg(r => ({ avg: r.amount.mean() })).asScalar()
        expectTypeOf(avg.node.nullable).toEqualTypeOf<true>()
        await both(
            o.filter(r => r.amount.gt(avg)),
            expected.aboveAverage,
            [orders],
        )
    })

    it('subqueries: one column statically, at most one row at runtime', () => {
        // @ts-expect-error — a relation used as a value must have exactly one column
        void (() => o.agg(r => ({ a: r.amount.mean(), b: r.amount.sum() })).asScalar())
        expect(() => o.select('amount').asScalar()).toThrow('more than one row')
    })

    it('subqueries: IN', async () => {
        const q = o.filter(r => r.customer_id.isIn(c.select('id')))
        await both(q, expected.inCustomers, [orders, customers])
    })

    it('windows: aggregates and ranking functions over a window', async () => {
        const q = o.derive(r => ({
            customer_total: r.amount.sum().over({ partitionBy: [r.customer_id] }),
            running_total: r.amount.sum().over({ partitionBy: [r.customer_id], orderBy: [r.day] }),
            rnk: rank().over({ partitionBy: [r.customer_id], orderBy: [r.amount.desc()] }),
            pos: rowNumber().over({
                partitionBy: [r.customer_id],
                orderBy: [r.amount.desc(), r.order_id],
            }),
        }))
        await both(q, expected.windows, [orders])
        // @ts-expect-error — a ranking function requires orderBy
        void (() => rowNumber().over({ partitionBy: [] }))
    })

    it('context: aggregates and windows only where they are valid', () => {
        // @ts-expect-error — derive: an aggregate needs agg() or .over()
        expect(() => o.derive(r => ({ t: r.amount.sum() }))).toThrow(
            'an aggregate needs agg() or .over()',
        )
        // @ts-expect-error — filter: an aggregate needs agg() or .over()
        expect(() => o.filter(r => r.amount.sum().gt(lit(1, 'float')))).toThrow(
            'an aggregate needs',
        )
        expect(() =>
            // @ts-expect-error — filter: a window is only allowed in derive()
            o.filter(r => r.amount.sum().over().gt(lit(1, 'float'))),
        ).toThrow('a window is only allowed in derive()')
        // @ts-expect-error — agg() needs scalar expressions; a window is columnar
        void (() => o.agg(r => ({ t: r.amount.sum().over() })))
        // @ts-expect-error — over() needs an aggregate
        void (() => o.derive(r => ({ t: r.amount.over() })))
        // A window's result is a column: filtering on it after derive() is fine.
        o.derive(r => ({ t: r.amount.sum().over() })).filter(r => r.t.gt(lit(1, 'float')))
    })

    it('context: a 3rd-party aggregate gets the same checks', async () => {
        // @ts-expect-error — derive: an aggregate needs agg() or .over()
        expect(() => o.derive(r => ({ m: max(r.amount) }))).toThrow('an aggregate needs')
        const q = o.derive(r => ({ m: max(r.amount).over({ partitionBy: [r.customer_id] }) }))
        const rows = await run('duckdb', [orders], toSql(q, withMax(duckdb)))
        expect(rows.find(x => x['order_id'] === 2)?.['m']).toBe(100)
    })

    it('requirements flow through subqueries and join inputs', () => {
        const latest = ev.agg(r => ({ n: r.id.sum() })).asScalar()
        const q1 = o.filter(r => r.customer_id.gt(latest))
        const q2 = o.join(ev, (l, r) => l.order_id.eq(r.id))
        toSql(q1, duckdb)
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        expect(() => toSql(q1, sqlite)).toThrow('dtype:timestamp')
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        expect(() => toSql(q2, sqlite)).toThrow('dtype:timestamp')
    })

    it('rejects correlated references when the subquery is built', () => {
        expect(() =>
            o.filter(r =>
                r.amount.gt(
                    o
                        .filter(x => x.customer_id.eq(r.customer_id))
                        .agg(x => ({ a: x.amount.mean() }))
                        .asScalar(),
                ),
            ),
        ).toThrow("column 'customer_id' belongs to another relation")
    })
})
