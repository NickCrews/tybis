import { describe, it, expect } from 'vitest'
import * as ty from 'tybis'
import { toSql } from './index.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
})

/** The DuckDB and SQLite SQL for `rel`, which differ only in parameter markers here. */
function both(rel: ty.Relation<any, any>) {
    return { duckdb: toSql(rel, 'duckdb').sql, sqlite: toSql(rel, 'sqlite').sql }
}

describe('whole-relation agg()', () => {
    it('emits no GROUP BY', () => {
        const q = orders.agg(r => ({ n: ty.count(), total: r.amount.sum() }))
        expect(both(q)).toMatchInlineSnapshot(`
          {
            "duckdb": "SELECT COUNT(*) AS "n", SUM("amount") AS "total" FROM "orders"",
            "sqlite": "SELECT COUNT(*) AS "n", SUM("amount") AS "total" FROM "orders"",
          }
        `)
    })
})
