import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { sqliteDb } from './test-utils/sqlite.js'

const t = ty.table('t', { x: 'int64' })
const db = sqliteDb({ t: [{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }] })

describe('level boundaries, run on SQLite', () => {
    it('take then filter filters the taken rows', () => {
        const q = t
            .sort({ x: 'asc' })
            .take(2)
            .filter(r => r.x.gt(1))
        expect(db.run(q)).toEqual([{ x: 2 }])
    })

    it('a derive can read a column derived just before it', () => {
        const q = t
            .derive(r => ({ a: r.x.add(1) }))
            .derive(r => ({ b: r.a.add(1) }))
            .sort({ x: 'asc' })
        expect(db.run(q)[0]).toEqual({ x: 1, a: 2, b: 3 })
    })

    it('a filter on a shadowed column reads the new value', () => {
        const q = t
            .derive(r => ({ x: r.x.mul(10) }))
            .filter(r => r.x.gt(25))
            .sort({ x: 'asc' })
        expect(db.run(q)).toEqual([{ x: 30 }, { x: 40 }])
    })
})

describe('div(), run on SQLite', () => {
    it('divides two ints without truncating', () => {
        const ab = ty.table('ab', { a: 'int64', b: 'int64' })
        const db = sqliteDb({ ab: [{ a: 7, b: 2 }] })
        expect(db.run(ab.select(r => ({ q: r.a.div(r.b) })))).toEqual([{ q: 3.5 }])
    })
})

describe('sort, run on SQLite', () => {
    const n = ty.table('n', { x: 'int64' })
    const db = sqliteDb({ n: [{ x: 2 }, { x: null }, { x: 1 }] })
    const xs = (q: ty.Relation<any, any>) => db.run(q).map(r => r.x)

    it('puts nulls last in both directions by default', () => {
        expect(xs(n.sort({ x: 'asc' }))).toEqual([1, 2, null])
        expect(xs(n.sort({ x: 'desc' }))).toEqual([2, 1, null])
    })

    it('puts nulls first when told to', () => {
        expect(xs(n.sort(r => r.x.asc({ nulls: 'first' })))).toEqual([null, 1, 2])
        expect(xs(n.sort(r => r.x.desc({ nulls: 'first' })))).toEqual([null, 2, 1])
    })
})

describe('whole-relation agg(), run on SQLite', () => {
    it('returns one row', () => {
        const q = t.agg(r => ({ n: ty.count(), total: r.x.sum() }))
        expect(db.run(q)).toEqual([{ n: 4, total: 10 }])
    })
})

describe('joins, run on SQLite', () => {
    const orders = ty.table('orders', {
        order_id: 'int64',
        customer_id: 'int64',
        amount: 'float64',
    })
    const customers = ty.table('customers', { id: 'int64', name: 'string' })
    const employees = ty.table('employees', { id: 'int64', name: 'string', manager_id: 'int64' })
    const db = sqliteDb({
        orders: [
            { order_id: 1, customer_id: 1, amount: 10 },
            { order_id: 2, customer_id: 1, amount: 20 },
            { order_id: 3, customer_id: 2, amount: 30 },
            { order_id: 4, customer_id: 9, amount: 40 },
        ],
        customers: [
            { id: 1, name: 'Ann' },
            { id: 2, name: 'Bo' },
            { id: 3, name: 'Cy' },
        ],
        employees: [
            { id: 1, name: 'Boss', manager_id: null },
            { id: 2, name: 'Mid', manager_id: 1 },
            { id: 3, name: 'Low', manager_id: 2 },
        ],
    })
    const byOrder = { order_id: 'asc' } as const

    it('inner', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id)).sort(byOrder)
        expect(db.run(q).map(r => [r.order_id, r.name])).toEqual([
            [1, 'Ann'],
            [2, 'Ann'],
            [3, 'Bo'],
        ])
    })

    it('left keeps unmatched left rows with nulls', () => {
        const q = orders
            .join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
            .sort(byOrder)
        expect(db.run(q).map(r => r.name)).toEqual(['Ann', 'Ann', 'Bo', null])
    })

    it('full on a shared key coalesces the key', () => {
        const a = ty.table('orders', { customer_id: 'int64', amount: 'float64' })
        const b = customers.select(r => ({ customer_id: r.id, name: true }))
        const q = a
            .join(b, 'customer_id', { how: 'full' })
            .sort({ customer_id: 'asc', amount: 'asc' })
        expect(db.run(q).map(r => [r.customer_id, r.name])).toEqual([
            [1, 'Ann'],
            [1, 'Ann'],
            [2, 'Bo'],
            [3, 'Cy'],
            [9, null],
        ])
    })

    it('cross pairs every row', () => {
        expect(db.run(customers.crossJoin(customers))).toHaveLength(9)
    })

    it('self-join', () => {
        const q = employees
            .join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
            .sort({ id: 'asc' })
        expect(db.run(q).map(r => [r.name, r.name_manager])).toEqual([
            ['Boss', null],
            ['Mid', 'Boss'],
            ['Low', 'Mid'],
        ])
    })

    it('semi keeps each matching left row once', () => {
        const q = customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id)).sort({ id: 'asc' })
        expect(db.run(q)).toEqual([
            { id: 1, name: 'Ann' },
            { id: 2, name: 'Bo' },
        ])
    })

    it('anti keeps the left rows with no match', () => {
        const q = customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))
        expect(db.run(q)).toEqual([{ id: 3, name: 'Cy' }])
    })

    it('filter and group after a join', () => {
        const q = orders
            .join(customers, (o, c) => o.customer_id.eq(c.id))
            .filter(r => r.amount.gt(15))
            .groupBy({ name: true })
            .agg(r => ({ total: r.amount.sum() }))
            .sort({ name: 'asc' })
        expect(db.run(q)).toEqual([
            { name: 'Ann', total: 20 },
            { name: 'Bo', total: 30 },
        ])
    })
})

describe('subqueries, run on SQLite', () => {
    const orders = ty.table('orders', {
        order_id: 'int64',
        customer_id: 'int64',
        amount: 'float64',
    })
    const customers = ty.table('customers', { id: 'int64', name: 'string' })
    const db = sqliteDb({
        orders: [
            { order_id: 1, customer_id: 1, amount: 10 },
            { order_id: 2, customer_id: 1, amount: 20 },
            { order_id: 3, customer_id: 2, amount: 60 },
        ],
        customers: [
            { id: 1, name: 'Ann' },
            { id: 2, name: 'Bo' },
            { id: 3, name: null },
        ],
    })

    it('compares with a scalar subquery', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const q = orders.filter(r => r.amount.gt(avg)).derive(r => ({ above: r.amount.sub(avg) }))
        expect(db.run(q)).toEqual([{ order_id: 3, customer_id: 2, amount: 60, above: 30 }])
    })

    it('a scalar subquery over no rows is null', () => {
        const none = orders
            .filter(r => r.amount.gt(1000))
            .sort({ amount: 'asc' })
            .take(1)
            .select({ amount: true })
            .asScalar()
        const q = orders.agg({ n: ty.count() }).derive({ v: none })
        expect(db.run(q)).toEqual([{ n: 3, v: null }])
    })

    it('filters with IN (subquery)', () => {
        const ann = customers.filter(c => c.name.eq('Ann')).select({ id: true })
        const q = orders.filter(r => r.customer_id.isIn(ann)).sort({ order_id: 'asc' })
        expect(db.run(q).map(r => r.order_id)).toEqual([1, 2])
    })
})

describe('isIn([...values]), run on SQLite', () => {
    const items = ty.table('items', { id: 'int64', tag: 'string' })
    const db = sqliteDb({
        items: [
            { id: 1, tag: 'a' },
            { id: 2, tag: 'b' },
            { id: 3, tag: null },
        ],
    })
    const ids = (q: ty.Relation<any, any>) => db.run(q.sort({ id: 'asc' })).map(r => r.id)

    it('keeps the rows whose value is in the list', () => {
        expect(ids(items.filter(r => r.tag.isIn(['a', 'c'])))).toEqual([1])
        expect(ids(items.filter(r => r.id.isIn([2, 3])))).toEqual([2, 3])
    })

    /** The value of `e(row)` for each row, by id; SQLite returns booleans as 0 and 1. */
    const values = (e: (r: (typeof items)['cols']) => ty.VExpr<any, any>) =>
        db.run(items.derive(r => ({ e: e(r) })).sort({ id: 'asc' })).map(row => row.e)

    it('is null for a null operand and false otherwise, for an empty list', () => {
        expect(ids(items.filter(r => r.id.isIn([])))).toEqual([])
        expect(values(r => r.tag.isIn([]))).toEqual([0, 0, null])
    })

    it('ignores nulls in the list', () => {
        expect(values(r => r.tag.isIn(['a', null]))).toEqual([1, 0, null])
        expect(values(r => r.tag.isIn([null]))).toEqual([0, 0, null])
    })

    it('follows SQL for a value that is null at runtime: no match gives null', () => {
        expect(values(r => ty.lit('z').isIn([r.tag]))).toEqual([0, 0, null])
    })

    it('is null for a null operand, so .not() drops that row too', () => {
        expect(ids(items.filter(r => r.tag.isIn(['a']).not()))).toEqual([2])
    })

    it('keeps every non-null row for .not() of an empty list', () => {
        expect(ids(items.filter(r => r.tag.isIn([]).not()))).toEqual([1, 2])
    })

    it('keeps nulls with .or(isNull())', () => {
        expect(ids(items.filter(r => r.tag.isIn(['a']).or(r.tag.isNull())))).toEqual([1, 3])
    })

    it('compares an int column with float values', () => {
        expect(ids(items.filter(r => r.id.isIn([2.0, ty.lit(3.5)])))).toEqual([2])
    })
})

describe('countDistinct(), run on SQLite', () => {
    const v = ty.table('v', { g: 'string', x: 'int64' })
    const db = sqliteDb({
        v: [
            { g: 'a', x: 1 },
            { g: 'a', x: 1 },
            { g: 'a', x: 2 },
            { g: 'a', x: null },
            { g: 'b', x: 3 },
            { g: 'b', x: null },
        ],
    })

    it('counts distinct non-null values per group', () => {
        const q = v
            .groupBy({ g: true })
            .agg(r => ({ n: r.x.countDistinct(), rows: ty.count() }))
            .sort({ g: 'asc' })
        expect(db.run(q)).toEqual([
            { g: 'a', n: 2, rows: 4 },
            { g: 'b', n: 1, rows: 2 },
        ])
    })

    it('counts distinct non-null values over the whole relation', () => {
        expect(db.run(v.agg(r => ({ n: ty.countDistinct(r.x) })))).toEqual([{ n: 3 }])
    })
})

describe('window functions, run on SQLite', () => {
    const events = ty.table('events', { id: 'int64', customer_id: 'int64', amount: 'float64' })
    const db = sqliteDb({
        events: [
            { id: 1, customer_id: 1, amount: 10 },
            { id: 2, customer_id: 1, amount: 30 },
            { id: 3, customer_id: 1, amount: 30 },
            { id: 4, customer_id: 2, amount: 5 },
        ],
    })

    it('ranks and aggregates per group', () => {
        const q = events
            .derive(r => ({
                rk: ty.rank().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
                dr: ty.denseRank().over({ sortBy: r.amount.desc() }),
                total: r.amount.sum().over({ groupBy: r.customer_id }),
                running: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.id }),
            }))
            .sort({ id: 'asc' })
        expect(db.run(q).map(r => [r.id, r.rk, r.dr, r.total, r.running])).toEqual([
            [1, 3, 2, 70, 10],
            [2, 1, 1, 70, 40],
            [3, 1, 1, 70, 70],
            [4, 1, 3, 5, 5],
        ])
    })

    it('top N per group', () => {
        const q = events
            .derive(r => ({
                rn: ty
                    .rowNumber()
                    .over({ groupBy: r.customer_id, sortBy: [r.amount.desc(), r.id] }),
            }))
            .filter(r => r.rn.le(1))
            .sort({ id: 'asc' })
        expect(db.run(q).map(r => r.id)).toEqual([2, 4])
    })

    it('a filter after a window derive keeps the window over all rows', () => {
        const q = events.derive({ n: ty.count().over() }).filter(r => r.amount.gt(20))
        expect(db.run(q).map(r => r.n)).toEqual([4, 4])
    })
})

describe('date and timestamp plus an interval, run on SQLite', () => {
    const t = ty.table('t', { k: 'int64', d: 'date', ts: 'timestamp' })
    const db = sqliteDb({
        t: [
            { k: 1, d: '2024-01-31', ts: '2024-01-31T10:00:00.000Z' },
            { k: 2, d: '2024-03-31', ts: '2024-03-10T06:30:00.000Z' },
        ],
    })

    it('adds months then days, clamping to the last day of the month', () => {
        const q = t.select(r => ({ k: r.k, v: r.d.add({ months: 1, days: 1 }) })).sort({ k: 'asc' })
        expect(db.run(q)).toEqual([
            { k: 1, v: '2024-03-01' },
            { k: 2, v: '2024-05-01' },
        ])
    })

    it('subtracts a multiple of an interval', () => {
        const q = t
            .select(r => ({ k: r.k, v: r.d.sub(ty.interval({ months: 1 }).mul(2)) }))
            .sort({ k: 'asc' })
        expect(db.run(q)).toEqual([
            { k: 1, v: '2023-11-30' },
            { k: 2, v: '2024-01-31' },
        ])
    })

    it('shifts a timestamp, keeping its format', () => {
        const q = t
            .select(r => ({ k: r.k, v: r.ts.add({ months: 1, hours: 1, milliseconds: 500 }) }))
            .sort({ k: 'asc' })
        expect(db.run(q)).toEqual([
            { k: 1, v: '2024-02-29T11:00:00.500Z' },
            { k: 2, v: '2024-04-10T07:30:00.500Z' },
        ])
    })
})

describe('memTable() and replace(), run on SQLite', () => {
    it('reads the rows of a memTable, nulls included', () => {
        const m = ty.memTable(
            [
                { name: "O'Brien", n: 1, d: '2024-01-02' },
                { name: null, n: null, d: null },
            ],
            { name: 'string', n: 'int32', d: 'date' },
        )
        expect(db.run(m.sort({ n: 'asc' }))).toEqual([
            { name: "O'Brien", n: 1, d: '2024-01-02' },
            { name: null, n: null, d: null },
        ])
    })

    it('reads zero rows from an empty memTable', () => {
        expect(db.run(ty.memTable([], { a: 'int32' }))).toEqual([])
    })

    it('joins two placeholders with the same schema, each replaced by its own rows', () => {
        const a = ty.relation({ id: 'int32', name: 'string' })
        const b = ty.relation({ id: 'int32', name: 'string' })
        const joined = a.join(b, (l, r) => l.id.eq(r.id))
        const q = ty.replace(joined, [
            [
                a,
                ty.memTable(
                    [
                        { id: 1, name: 'x' },
                        { id: 2, name: 'y' },
                    ],
                    a.schema,
                ),
            ],
            [
                b,
                ty.memTable(
                    [
                        { id: 1, name: 'z' },
                        { id: 2, name: 'z' },
                        { id: 3, name: 'w' },
                    ],
                    b.schema,
                ),
            ],
        ])
        expect(db.run(q.sort({ id: 'asc' }))).toEqual([
            { id: 1, name: 'x', id_right: 1, name_right: 'z' },
            { id: 2, name: 'y', id_right: 2, name_right: 'z' },
        ])
    })

    it('fills a template stored as JSON, matching its placeholder by id', () => {
        const people = ty.relation({ name: 'string', age: 'int32' })
        const stored = JSON.stringify(people.filter(r => r.age.ge(18)).select({ name: true })._op)
        const template = new ty.Relation(JSON.parse(stored) as ty.IROp) as ty.Relation<
            ty.InferSchema<{ name: 'string' }>,
            'unbound_relation'
        >
        const rows = ty.memTable(
            [
                { name: 'Ann', age: 30 },
                { name: 'Bo', age: 12 },
            ],
            people.schema,
        )
        expect(db.run(ty.replace(template, [[people, rows]]))).toEqual([{ name: 'Ann' }])
    })
})
