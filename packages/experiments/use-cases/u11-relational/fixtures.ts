import type { TableFixture } from '../../harness/index.js'

export const orders = {
    name: 'orders',
    schema: { order_id: 'int', customer_id: 'int', amount: 'float', day: 'int' },
    rows: [
        { order_id: 1, customer_id: 1, amount: 100, day: 1 },
        { order_id: 2, customer_id: 1, amount: 40, day: 2 },
        { order_id: 3, customer_id: 2, amount: 75, day: 1 },
        { order_id: 4, customer_id: 9, amount: 10, day: 3 },
        { order_id: 5, customer_id: 2, amount: 75, day: 4 },
    ],
} as const satisfies TableFixture

export const customers = {
    name: 'customers',
    schema: { id: 'int', name: 'string' },
    rows: [
        { id: 1, name: 'alice' },
        { id: 2, name: 'bob' },
        { id: 3, name: 'carol' },
    ],
} as const satisfies TableFixture

export const shipments = {
    name: 'shipments',
    schema: { order_id: 'int', carrier: 'string' },
    rows: [
        { order_id: 1, carrier: 'ups' },
        { order_id: 3, carrier: 'fedex' },
        { order_id: 7, carrier: 'dhl' },
    ],
} as const satisfies TableFixture

/** `manager_id` is nullable. */
export const employees = {
    name: 'employees',
    schema: { id: 'int', name: 'string', manager_id: 'int' },
    rows: [
        { id: 1, name: 'ann', manager_id: null },
        { id: 2, name: 'ben', manager_id: 1 },
        { id: 3, name: 'cy', manager_id: 2 },
    ],
} as const satisfies TableFixture

export const events = {
    name: 'events',
    schema: { id: 'int', at: 'timestamp' },
    rows: [{ id: 1, at: '2026-01-02 00:00:00' }],
} as const satisfies TableFixture

type Order = (typeof orders.rows)[number]
type Customer = (typeof customers.rows)[number]

export const expected = {
    leftJoin: orders.rows.map(o => {
        const c = customers.rows.find(c => c.id === o.customer_id)
        return { ...o, id: c?.id ?? null, name: c?.name ?? null }
    }),
    fullOnKey: [
        ...orders.rows.map(o => ({
            ...o,
            carrier: shipments.rows.find(s => s.order_id === o.order_id)?.carrier ?? null,
        })),
        ...shipments.rows
            .filter(s => !orders.rows.some(o => o.order_id === s.order_id))
            .map(s => ({
                order_id: s.order_id,
                customer_id: null,
                amount: null,
                day: null,
                carrier: s.carrier,
            })),
    ],
    selfJoin: employees.rows.map(e => {
        const m = employees.rows.find(m => m.id === e.manager_id)
        return {
            ...e,
            id_manager: m?.id ?? null,
            name_manager: m?.name ?? null,
            manager_id_manager: m?.manager_id ?? null,
        }
    }),
    semi: customers.rows.filter(c => orders.rows.some(o => o.customer_id === c.id)),
    anti: customers.rows.filter(c => !orders.rows.some(o => o.customer_id === c.id)),
    aboveAverage: (() => {
        const avg = orders.rows.reduce((s, o) => s + o.amount, 0) / orders.rows.length
        return orders.rows.filter(o => o.amount > avg)
    })(),
    inCustomers: orders.rows.filter(o => customers.rows.some(c => c.id === o.customer_id)),
    windows: orders.rows.map(o => {
        const mine = orders.rows.filter(x => x.customer_id === o.customer_id)
        const sorted = [...mine].sort((a, b) => b.amount - a.amount || a.order_id - b.order_id)
        return {
            ...o,
            customer_total: mine.reduce((s, x) => s + x.amount, 0),
            running_total: mine.filter(x => x.day <= o.day).reduce((s, x) => s + x.amount, 0),
            rnk: 1 + mine.filter(x => x.amount > o.amount).length,
            pos: sorted.indexOf(o) + 1,
        }
    }),
} satisfies Record<string, readonly Record<string, unknown>[]>

export type { Customer, Order }
