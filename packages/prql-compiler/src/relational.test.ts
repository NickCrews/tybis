import { describe, it, expect } from 'vitest'
import * as ty from 'tybis'
import { toPrql } from './index.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
})

describe('whole-relation agg()', () => {
    it('compiles to aggregate', () => {
        const q = orders.agg(r => ({ n: ty.count(), total: r.amount.sum() }))
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from orders
          aggregate {
            n = count this,
            total = sum amount
          }"
        `)
    })
})
