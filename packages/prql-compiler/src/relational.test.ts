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

const customers = ty.table('customers', { id: 'int64', name: 'string' })
const shipments = ty.table('shipments', { order_id: 'int64', amount: 'float64' })
const employees = ty.table('employees', { id: 'int64', name: 'string', manager_id: 'int64' })

describe('joins', () => {
    it('inner join with a predicate', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id))
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from l = orders
          join r = customers (l.customer_id == r.id)
          select {
            l.order_id,
            l.customer_id,
            l.amount,
            r.id,
            r.name
          }"
        `)
    })

    it('full join on a shared key', () => {
        const q = orders.join(shipments, 'order_id', { how: 'full' })
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from l = orders
          join side:full r = shipments (l.order_id == r.order_id)
          select {
            order_id = l.order_id ?? r.order_id,
            l.customer_id,
            l.amount,
            amount_right = r.amount
          }"
        `)
    })

    it('cross join', () => {
        expect(toPrql(customers.crossJoin(employees))).toMatchInlineSnapshot(`
          "from l = customers
          join r = employees true
          select {
            l.id,
            l.name,
            id_right = r.id,
            name_right = r.name,
            r.manager_id
          }"
        `)
    })

    it('self-join', () => {
        const q = employees.join(employees, (e, m) => e.manager_id.eq(m.id), {
            how: 'left',
            suffix: '_manager',
        })
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from l = employees
          join side:left r = employees (l.manager_id == r.id)
          select {
            l.id,
            l.name,
            l.manager_id,
            id_manager = r.id,
            name_manager = r.name,
            manager_id_manager = r.manager_id
          }"
        `)
    })

    it('join inputs that are pipelines are parenthesized', () => {
        const q = orders
            .filter(r => r.amount.gt(100))
            .join(customers, (o, c) => o.customer_id.eq(c.id))
            .join(shipments, 'order_id', { how: 'left' })
            .filter(r => r.amount_right.gt(10))
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from l = (
            from l = (
              from orders
              filter amount > 100
            )
            join r = customers (l.customer_id == r.id)
            select {
              l.order_id,
              l.customer_id,
              l.amount,
              r.id,
              r.name
            }
          )
          join side:left r = shipments (l.order_id == r.order_id)
          select {
            l.order_id,
            l.customer_id,
            l.amount,
            l.id,
            l.name,
            amount_right = r.amount
          }
          filter amount_right > 10"
        `)
    })

    it('semi and anti joins are not supported', () => {
        expect(() => toPrql(customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id)))).toThrow(
            'PRQL has no semi join',
        )
        expect(() => toPrql(customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id)))).toThrow(
            'PRQL has no anti join',
        )
    })
})

describe('subqueries', () => {
    it('are not supported', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        expect(() => toPrql(orders.filter(r => r.amount.gt(avg)))).toThrow(
            'PRQL has no scalar subqueries',
        )
        const ids = customers.select({ id: true })
        expect(() => toPrql(orders.filter(r => r.customer_id.isIn(ids)))).toThrow(
            'PRQL has no IN (subquery)',
        )
    })
})
