import { orders } from '../u1-basic-query/fixtures.js'

export { orders }

export const expected = orders.rows.filter(o => o.is_paid)
