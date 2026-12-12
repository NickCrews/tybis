import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from 'tybis'
import { duckdbSql, f, sqlKit, sqliteSql } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import {
    customers,
    employees,
    expected,
    orders,
    shipments,
} from '../../use-cases/u11-relational/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Joins, subqueries and windows are ops with relation children; PRQL lacks rules for semi/anti joins and ' +
        'subqueries, so those are type errors there. Context checks (aggregates and windows only where valid) run ' +
        'when the relation is built, not in the types, and see 3rd-party aggregates through `meta.aggregate`. ' +
        'A 3rd-party aggregate has no `.over()` method; it builds the `window` op itself. ' +
        'Column references are names, so a correlated subquery is not detected. ' +
        'SQLite declares `dtype:timestamp`, so there is no requirement to flow through.',
}

const o = ty.table(orders.name, tybisSchema(orders.schema))
const c = ty.table(customers.name, tybisSchema(customers.schema))
const s = ty.table(shipments.name, tybisSchema(shipments.schema))
const e = ty.table(employees.name, tybisSchema(employees.schema))

const both = async (
    q: ty.Relation<any, ty.ReqOf<typeof duckdbSql> & ty.ReqOf<typeof sqliteSql>>,
    rows: readonly Record<string, unknown>[],
    tables: Parameters<typeof run>[1],
) => {
    expectSameRows(await run('duckdb', tables, q.compile(duckdbSql)), rows)
    expectSameRows(await run('sqlite', tables, q.compile(sqliteSql)), rows)
}

// --- @stats: a 3rd-party aggregate ---
const Std = ty.defineVOp({
    kind: '@stats/std',
    type: ({ x }: { x: ty.IVOp<ty.DTFloat<64>> }) => ({ dtype: x.dtype, dshape: 'scalar' }),
    meta: { aggregate: true },
})
const std = (x: ty.IVExpr<ty.DTFloat<64>>) =>
    ty.vOpToVExpr<ty.DTFloat<64>, 'scalar', '@stats/std'>(
        Std.make({ x: x.toOp() }, {}) as ty.IVOp<ty.DTFloat<64>, 'scalar'>,
    )
const overPartition = (agg: ty.IVExpr, key: ty.IVExpr) =>
    ty.vOpToVExpr<ty.DTFloat<64>, 'columnar', '@stats/std' | 'window'>(
        ty.ops.Window.make(
            { func: agg.toOp(), partitionBy: [key.toOp()], orderBy: [] },
            {},
        ) as ty.IVOp<ty.DTFloat<64>, 'columnar'>,
    )
const withStd = ty.extend(duckdbSql, {
    name: 'duckdb+stats',
    rules: [sqlKit.on(Std, (op, k) => f`stddev_pop(${k.compile(op.args.x)})`)],
})

describe('u11: joins, subqueries and window functions', () => {
    it('joins: left join with a predicate', async () => {
        const q = o.join(c, (l, r) => l.customer_id.eq(r.id), { how: 'left' })
        expect(Object.keys(q.schema)).toEqual([
            'order_id',
            'customer_id',
            'amount',
            'day',
            'id',
            'name',
        ])
        await both(q, expected.leftJoin, [orders, customers])
    })

    it('joins: full join on a shared key keeps one key column', async () => {
        const q = o.join(s, 'order_id', { how: 'full' })
        expect(Object.keys(q.schema)).toEqual([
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
        expectTypeOf(q.schema.name_manager.typecode).toEqualTypeOf<'string'>()
        await both(q, expected.selfJoin, [employees])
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
        const rows = await run('sqlite', [customers, shipments], c.crossJoin(s).compile(sqliteSql))
        expect(rows).toHaveLength(customers.rows.length * shipments.rows.length)
    })

    it('subqueries: a scalar subquery', async () => {
        const avg = o.agg(r => ({ avg: r.amount.mean() })).asScalar()
        expect(avg.dtype().nullable).toBe(true)
        await both(
            o.filter(r => r.amount.gt(avg)),
            expected.aboveAverage,
            [orders],
        )
    })

    it('subqueries: one column statically, at most one row at runtime', () => {
        // @ts-expect-error a relation used as a value must have exactly one column
        void (() => o.agg(r => ({ a: r.amount.mean(), b: r.amount.sum() })).asScalar())
        expect(() => o.select({ amount: true }).asScalar()).toThrow('at most one row')
    })

    it('subqueries: IN', async () => {
        const q = o.filter(r => r.customer_id.isIn(c.select({ id: true })))
        await both(q, expected.inCustomers, [orders, customers])
    })

    it('windows: aggregates and ranking functions over a window', async () => {
        const q = o.derive(r => ({
            customer_total: r.amount.sum().over({ partitionBy: r.customer_id }),
            running_total: r.amount.sum().over({ partitionBy: r.customer_id, orderBy: r.day }),
            rnk: ty.rank().over({ partitionBy: r.customer_id, orderBy: r.amount.desc() }),
            pos: ty.rowNumber().over({
                partitionBy: r.customer_id,
                orderBy: [r.amount.desc(), r.order_id],
            }),
        }))
        await both(q, expected.windows, [orders])
        // @ts-expect-error a ranking function requires orderBy
        void (() => ty.rowNumber().over({ partitionBy: [] }))
    })

    it('context: aggregates and windows only where they are valid, checked at runtime', () => {
        expect(() => o.derive(r => ({ t: r.amount.sum() }))).toThrow('cannot contain an aggregate')
        expect(() => o.filter(r => r.amount.sum().gt(1))).toThrow('cannot contain an aggregate')
        expect(() => o.filter(r => r.amount.sum().over().gt(1))).toThrow('window')
        // @ts-expect-error agg() needs scalar expressions; a window is columnar
        void (() => o.agg(r => ({ t: r.amount.sum().over() })))
        o.derive(r => ({ t: r.amount.sum().over() })).filter(r => r.t.gt(1))
    })

    it('context: a 3rd-party aggregate gets the same checks', async () => {
        expect(() => o.derive(r => ({ m: std(r.amount) }))).toThrow('cannot contain an aggregate')
        const q = o.derive(r => ({ m: overPartition(std(r.amount), r.customer_id) }))
        const rows = await run('duckdb', [orders], q.compile(withStd))
        expect(rows.find(x => x['order_id'] === 2)?.['m']).toBe(30)
    })

    it('does not detect a correlated reference', () => {
        const q = o.filter(r =>
            r.amount.gt(
                o
                    .filter(x => x.customer_id.eq(r.customer_id))
                    .agg(x => ({ a: x.amount.mean() }))
                    .asScalar(),
            ),
        )
        expect(q.compile(duckdbSql).sql).toContain('"customer_id" = "customer_id"')
    })
})
