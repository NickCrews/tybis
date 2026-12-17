import {
    count,
    denseRank,
    memTable,
    rank,
    relation,
    replace,
    rowNumber,
    Relation,
    type IROp,
    type InferSchema,
} from '@tybis/core'
import { defineCase, type Case } from '../case.js'
import { customers, employees, events, nums, orders, people, repeats } from '../fixtures.js'

const byOrder = { order_id: 'asc' } as const

/** Where SQL needs a new SELECT level, and reading values across one. */
const levelCases: Case<any>[] = [
    defineCase({
        id: 'relation/take-then-filter',
        query: nums
            .sort({ x: 'asc' })
            .take(2)
            .filter(r => r.x.gt(1)),
        expected: [{ x: 2 }],
        ordered: false,
    }),
    defineCase({
        id: 'relation/derive-reads-previous-derive',
        query: nums
            .derive(r => ({ a: r.x.add(1) }))
            .derive(r => ({ b: r.a.add(1) }))
            .sort({ x: 'asc' }),
        expected: [
            { x: 1, a: 2, b: 3 },
            { x: 2, a: 3, b: 4 },
            { x: 3, a: 4, b: 5 },
            { x: 4, a: 5, b: 6 },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/filter-on-shadowed-column',
        query: nums
            .derive(r => ({ x: r.x.mul(10) }))
            .filter(r => r.x.gt(25))
            .sort({ x: 'asc' }),
        expected: [{ x: 30 }, { x: 40 }],
        ordered: true,
    }),
    defineCase({
        id: 'relation/select-renames',
        query: orders
            .select(r => ({ id: r.order_id, doubled: r.amount.mul(2) }))
            .sort({ id: 'asc' }),
        expected: [
            { id: 1, doubled: 20 },
            { id: 2, doubled: 40 },
            { id: 3, doubled: 60 },
            { id: 4, doubled: 80 },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/take',
        query: nums.sort({ x: 'desc' }).take(2),
        expected: [{ x: 4 }, { x: 3 }],
        ordered: true,
    }),
]

const aggregateCases: Case<any>[] = [
    defineCase({
        id: 'relation/agg-whole-relation',
        query: nums.agg(r => ({ n: count(), total: r.x.sum() })),
        expected: [{ n: 4, total: 10 }],
        ordered: true,
    }),
    defineCase({
        id: 'relation/group-by',
        query: orders
            .groupBy({ customer_id: true })
            .agg(r => ({ n: count(), total: r.amount.sum() })),
        expected: [
            { customer_id: 1, n: 2, total: 30 },
            { customer_id: 2, n: 1, total: 30 },
            { customer_id: 9, n: 1, total: 40 },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'relation/filter-after-group-by',
        query: orders
            .groupBy({ customer_id: true })
            .agg(r => ({ total: r.amount.sum() }))
            .filter(r => r.total.gt(30)),
        expected: [{ customer_id: 9, total: 40 }],
        ordered: false,
    }),
    defineCase({
        id: 'relation/group-by-null-key',
        query: people.groupBy({ active: true }).agg({ n: count() }),
        expected: [
            { active: true, n: 2 },
            { active: false, n: 2 },
            { active: null, n: 1 },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'relation/group/count-distinct',
        query: repeats.groupBy({ g: true }).agg(r => ({ n: r.x.countDistinct(), rows: count() })),
        expected: [
            { g: 'a', n: 2, rows: 4 },
            { g: 'b', n: 1, rows: 2 },
        ],
        ordered: false,
    }),
]

/** Nulls sort last in both directions unless a sort key says otherwise. */
const sortCases: Case<any>[] = [
    defineCase({
        id: 'relation/sort/default-nulls-last',
        query: people.select({ id: true, age: true }).sort({ age: 'asc' }),
        expected: [
            { id: 3, age: -7 },
            { id: 2, age: 0 },
            { id: 4, age: 7 },
            { id: 1, age: 34 },
            { id: 5, age: null },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/sort/default-desc-nulls-last',
        query: people.select({ id: true, age: true }).sort({ age: 'desc' }),
        expected: [
            { id: 1, age: 34 },
            { id: 4, age: 7 },
            { id: 2, age: 0 },
            { id: 3, age: -7 },
            { id: 5, age: null },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/sort/nulls-last',
        query: people.select({ id: true, age: true }).sort({ age: { dir: 'asc', nulls: 'last' } }),
        expected: [
            { id: 3, age: -7 },
            { id: 2, age: 0 },
            { id: 4, age: 7 },
            { id: 1, age: 34 },
            { id: 5, age: null },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/sort/desc-nulls-first',
        query: people
            .select({ id: true, age: true })
            .sort({ age: { dir: 'desc', nulls: 'first' } }),
        expected: [
            { id: 5, age: null },
            { id: 1, age: 34 },
            { id: 4, age: 7 },
            { id: 2, age: 0 },
            { id: 3, age: -7 },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'relation/sort/ties-broken-by-second-key',
        query: orders.sort({ customer_id: 'asc', order_id: 'desc' }).select({ order_id: true }),
        expected: [{ order_id: 2 }, { order_id: 1 }, { order_id: 3 }, { order_id: 4 }],
        ordered: true,
    }),
]

const joinCases: Case<any>[] = [
    defineCase({
        id: 'join/inner',
        query: orders.join(customers, (o, c) => o.customer_id.eq(c.id)).sort(byOrder),
        expected: [
            { order_id: 1, customer_id: 1, amount: 10, id: 1, name: 'Ann' },
            { order_id: 2, customer_id: 1, amount: 20, id: 1, name: 'Ann' },
            { order_id: 3, customer_id: 2, amount: 30, id: 2, name: 'Bo' },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'join/left-unmatched-nulls',
        query: orders
            .join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
            .sort(byOrder),
        expected: [
            { order_id: 1, customer_id: 1, amount: 10, id: 1, name: 'Ann' },
            { order_id: 2, customer_id: 1, amount: 20, id: 1, name: 'Ann' },
            { order_id: 3, customer_id: 2, amount: 30, id: 2, name: 'Bo' },
            { order_id: 4, customer_id: 9, amount: 40, id: null, name: null },
        ],
        ordered: true,
    }),
    defineCase({
        id: 'join/right-unmatched-nulls',
        query: orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'right' }),
        expected: [
            { order_id: 1, customer_id: 1, amount: 10, id: 1, name: 'Ann' },
            { order_id: 2, customer_id: 1, amount: 20, id: 1, name: 'Ann' },
            { order_id: 3, customer_id: 2, amount: 30, id: 2, name: 'Bo' },
            { order_id: null, customer_id: null, amount: null, id: 3, name: 'Cy' },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'join/full-on-shared-key-coalesces-it',
        query: orders.select({ customer_id: true, amount: true }).join(
            customers.select(r => ({ customer_id: r.id, name: r.name })),
            'customer_id',
            { how: 'full' },
        ),
        expected: [
            { customer_id: 1, amount: 10, name: 'Ann' },
            { customer_id: 1, amount: 20, name: 'Ann' },
            { customer_id: 2, amount: 30, name: 'Bo' },
            { customer_id: 3, amount: null, name: 'Cy' },
            { customer_id: 9, amount: 40, name: null },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'join/cross',
        query: customers.select({ id: true }).crossJoin(customers.select({ id: true })),
        expected: [1, 2, 3].flatMap(id => [1, 2, 3].map(id_right => ({ id, id_right }))),
        ordered: false,
    }),
    defineCase({
        id: 'join/self',
        query: employees
            .join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
            .select({ name: true, name_manager: true }),
        expected: [
            { name: 'Boss', name_manager: null },
            { name: 'Mid', name_manager: 'Boss' },
            { name: 'Low', name_manager: 'Mid' },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'join/semi-keeps-each-match-once',
        query: customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id)),
        expected: [
            { id: 1, name: 'Ann' },
            { id: 2, name: 'Bo' },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'join/anti',
        query: customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id)),
        expected: [{ id: 3, name: 'Cy' }],
        ordered: false,
    }),
    defineCase({
        id: 'join/then-filter-and-group',
        query: orders
            .join(customers, (o, c) => o.customer_id.eq(c.id))
            .filter(r => r.amount.gt(15))
            .groupBy({ name: true })
            .agg(r => ({ total: r.amount.sum() })),
        expected: [
            { name: 'Ann', total: 20 },
            { name: 'Bo', total: 30 },
        ],
        ordered: false,
    }),
]

const subqueryCases: Case<any>[] = [
    (() => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        return defineCase({
            id: 'subquery/scalar',
            query: orders
                .filter(r => r.amount.gt(avg))
                .derive(r => ({ above: r.amount.sub(avg) }))
                .select({ order_id: true, above: true }),
            expected: [
                { order_id: 3, above: 5 },
                { order_id: 4, above: 15 },
            ],
            ordered: false,
        })
    })(),
    (() => {
        const none = orders
            .filter(r => r.amount.gt(1000))
            .sort({ amount: 'asc' })
            .take(1)
            .select({ amount: true })
            .asScalar()
        return defineCase({
            id: 'subquery/scalar-over-no-rows-is-null',
            query: orders.agg({ n: count() }).derive({ v: none }),
            expected: [{ n: 4, v: null }],
            ordered: true,
        })
    })(),
    (() => {
        const ann = customers.filter(c => c.name.eq('Ann')).select({ id: true })
        return defineCase({
            id: 'subquery/in',
            query: orders.filter(r => r.customer_id.isIn(ann)).select({ order_id: true }),
            expected: [{ order_id: 1 }, { order_id: 2 }],
            ordered: false,
        })
    })(),
]

const windowCases: Case<any>[] = [
    defineCase({
        id: 'window/rank-and-aggregate-per-group',
        query: events.derive(r => ({
            rk: rank().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
            dr: denseRank().over({ sortBy: r.amount.desc() }),
            total: r.amount.sum().over({ groupBy: r.customer_id }),
            running: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.id }),
        })),
        expected: [
            { id: 1, customer_id: 1, amount: 10, rk: 3, dr: 2, total: 70, running: 10 },
            { id: 2, customer_id: 1, amount: 30, rk: 1, dr: 1, total: 70, running: 40 },
            { id: 3, customer_id: 1, amount: 30, rk: 1, dr: 1, total: 70, running: 70 },
            { id: 4, customer_id: 2, amount: 5, rk: 1, dr: 3, total: 5, running: 5 },
        ],
        ordered: false,
    }),
    defineCase({
        id: 'window/top-n-per-group',
        query: events
            .derive(r => ({
                rn: rowNumber().over({ groupBy: r.customer_id, sortBy: [r.amount.desc(), r.id] }),
            }))
            .filter(r => r.rn.le(1))
            .select({ id: true }),
        expected: [{ id: 2 }, { id: 4 }],
        ordered: false,
    }),
    defineCase({
        id: 'window/filter-after-window-sees-all-rows',
        query: events
            .derive({ n: count().over() })
            .filter(r => r.amount.gt(20))
            .select({ id: true, n: true }),
        expected: [
            { id: 2, n: 4 },
            { id: 3, n: 4 },
        ],
        ordered: false,
    }),
]

const sourceCases: Case<any>[] = [
    defineCase({
        id: 'source/empty-mem-table',
        query: memTable([], { a: 'int32', b: 'string' }),
        expected: [],
        ordered: false,
    }),
    (() => {
        const a = relation({ id: 'int32', name: 'string' })
        const b = relation({ id: 'int32', name: 'string' })
        const query = replace(
            a.join(b, (l, r) => l.id.eq(r.id)),
            [
                [
                    a,
                    memTable(
                        [
                            { id: 1, name: 'x' },
                            { id: 2, name: 'y' },
                        ],
                        a.schema,
                    ),
                ],
                [
                    b,
                    memTable(
                        [
                            { id: 1, name: 'z' },
                            { id: 2, name: 'z' },
                            { id: 3, name: 'w' },
                        ],
                        b.schema,
                    ),
                ],
            ],
        )
        return defineCase({
            id: 'source/replaced-placeholders',
            query,
            expected: [
                { id: 1, name: 'x', id_right: 1, name_right: 'z' },
                { id: 2, name: 'y', id_right: 2, name_right: 'z' },
            ],
            ordered: false,
        })
    })(),
    (() => {
        const people = relation({ name: 'string', age: 'int32' })
        const stored = JSON.stringify(people.filter(r => r.age.ge(18)).select({ name: true })._op)
        const template = new Relation(JSON.parse(stored) as IROp) as Relation<
            InferSchema<{ name: 'string' }>,
            'unbound_relation'
        >
        const rows = memTable(
            [
                { name: 'Ann', age: 30 },
                { name: 'Bo', age: 12 },
            ],
            people.schema,
        )
        return defineCase({
            id: 'source/template-from-json-filled-by-id',
            query: replace(template, [[people, rows]]),
            expected: [{ name: 'Ann' }],
            ordered: false,
        })
    })(),
]

/** Whole queries: the planner, joins, windows, subqueries and level boundaries. */
export const relationCases: readonly Case[] = [
    ...levelCases,
    ...aggregateCases,
    ...sortCases,
    ...joinCases,
    ...subqueryCases,
    ...windowCases,
    ...sourceCases,
] as readonly Case[]
