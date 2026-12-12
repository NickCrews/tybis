import type { TableFixture } from '../../harness/index.js'

export const orders = {
    name: 'orders',
    schema: { order_id: 'int', customer: 'string', amount: 'float', is_paid: 'boolean' },
    rows: [
        { order_id: 1, customer: 'alice', amount: 120, is_paid: true },
        { order_id: 2, customer: 'alice', amount: 30, is_paid: true },
        { order_id: 3, customer: 'bob', amount: 75.5, is_paid: false },
        { order_id: 4, customer: 'bob', amount: 200, is_paid: true },
        { order_id: 5, customer: 'Bob', amount: 60, is_paid: true },
        { order_id: 6, customer: 'carol', amount: 51, is_paid: true },
        { order_id: 7, customer: 'carol', amount: 50, is_paid: true },
        { order_id: 8, customer: 'dave', amount: 99, is_paid: false },
    ],
} as const satisfies TableFixture

export const MIN_AMOUNT = 50
export const TAX = 1.1

export const expected = (() => {
    const groups = new Map<string, { customer_upper: string; n: number; total: number }>()
    for (const o of orders.rows) {
        if (!o.is_paid || !(o.amount > MIN_AMOUNT)) continue
        const key = o.customer.toUpperCase()
        const g = groups.get(key) ?? { customer_upper: key, n: 0, total: 0 }
        g.n += 1
        g.total += o.amount * TAX
        groups.set(key, g)
    }
    return [...groups.values()]
})()
