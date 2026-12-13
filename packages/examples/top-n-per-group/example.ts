import * as ty from '@tybis/core'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed_at: 'timestamp',
})

// Each customer's two largest orders, with the customer's running total.
const topOrders = orders
    .derive(r => ({
        rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
        running_total: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
    }))
    .filter(r => r.rn.le(2))

export default topOrders
