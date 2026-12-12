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

    it('rejects semi and anti joins, statically and at runtime', () => {
        const semi = customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
        const anti = customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))
        // @ts-expect-error cannot compile: semi_join
        expect(() => toPrql(semi)).toThrow('prql cannot compile: semi_join')
        // @ts-expect-error cannot compile: anti_join
        expect(() => toPrql(anti)).toThrow('prql cannot compile: anti_join')
    })
})

describe('subqueries', () => {
    it('are rejected, statically and at runtime', () => {
        const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
        const above = orders.filter(r => r.amount.gt(avg))
        // @ts-expect-error cannot compile: scalar_subquery
        expect(() => toPrql(above)).toThrow('prql cannot compile: scalar_subquery')
        const ids = customers.select({ id: true })
        const known = orders.filter(r => r.customer_id.isIn(ids))
        // @ts-expect-error cannot compile: in_subquery
        expect(() => toPrql(known)).toThrow('prql cannot compile: in_subquery')
    })
})

describe('window functions', () => {
    const events = ty.table('events', {
        customer_id: 'int64',
        amount: 'float64',
        placed_at: 'timestamp',
    })

    it('one step per windowed derivation', () => {
        const q = events.derive(r => ({
            rn: ty.rowNumber().over({ partitionBy: r.customer_id, orderBy: r.placed_at }),
            rk: ty.rank().over({ orderBy: r.amount.desc() }),
            total: r.amount.sum().over({ partitionBy: r.customer_id }),
            running: r.amount.sum().over({ partitionBy: r.customer_id, orderBy: r.placed_at }),
            n: ty.count().over(),
            doubled: r.amount.mul(2),
        }))
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from events
          group {customer_id} (sort {placed_at} | derive {rn = row_number this})
          group {} (sort {-amount} | derive {rk = rank 0})
          group {customer_id} (derive {total = sum amount})
          group {customer_id} (sort {placed_at} | window range:..0 (derive {running = sum amount}))
          derive {n = count this}
          derive {doubled = amount * 2}"
        `)
    })

    it('top N per group', () => {
        const q = events
            .derive(r => ({
                rn: ty.rowNumber().over({ partitionBy: r.customer_id, orderBy: r.amount.desc() }),
            }))
            .filter(r => r.rn.le(2))
        expect(toPrql(q)).toMatchInlineSnapshot(`
          "from events
          group {customer_id} (sort {-amount} | derive {rn = row_number this})
          filter rn <= 2"
        `)
    })

    it('rejects a window inside an expression', () => {
        const q = events.derive(r => ({
            rn: ty.rowNumber().over({ orderBy: r.amount }),
            share: r.amount.div(r.amount.sum().over()),
        }))
        expect(() => toPrql(q)).toThrow(
            'PRQL has window functions only as a whole column of derive()',
        )
        const s = events.select(r => ({ share: r.amount.div(r.amount.sum().over()) }))
        expect(() => toPrql(s)).toThrow(
            'PRQL has window functions only as a whole column of derive()',
        )
    })

    it('rejects a derivation that reads a column replaced earlier in the same derive', () => {
        const q = events.derive(r => ({
            amount: r.amount.mul(2),
            total: r.amount.sum().over(),
        }))
        expect(() => toPrql(q)).toThrow(
            "derivation 'total' reads a column that an earlier derivation",
        )
    })
})
