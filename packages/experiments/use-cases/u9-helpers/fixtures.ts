import { orders } from '../u1-basic-query/fixtures.js'

export { orders }

export const TAX = 1.1

export const expected = orders.rows
    .filter(o => o.is_paid && o.amount > 50)
    .map(o => ({ ...o, amount_with_tax: o.amount * TAX }))
