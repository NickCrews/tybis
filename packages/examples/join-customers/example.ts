import * as ty from '@tybis/core'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
})
const customers = ty.table('customers', {
    id: 'int64',
    name: 'string',
})

// Spending per customer. A customer with no orders is kept, with null totals.
const spending = customers
    .join(orders, (c, o) => c.id.eq(o.customer_id), { how: 'left' })
    .groupBy({ id: true, name: true })
    .agg(r => ({
        largest_order: r.amount.max(),
        total_spent: r.amount.sum(),
    }))
    .sort({ total_spent: 'desc' })

export default spending
