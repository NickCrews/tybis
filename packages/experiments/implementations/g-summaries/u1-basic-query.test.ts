import { describe, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, MIN_AMOUNT, orders, TAX } from '../../use-cases/u1-basic-query/fixtures.js'
import { count, lit, table } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

const query = table(orders.name, orders.schema)
    .filter(r => r.is_paid.and(r.amount.gt(lit(MIN_AMOUNT, 'float'))))
    .derive(r => ({
        customer_upper: r.customer.upper(),
        amount_with_tax: r.amount.mul(lit(TAX, 'float')),
    }))
    .groupBy('customer_upper')
    .agg(r => ({ n: count(), total: r.amount_with_tax.sum() }))

describe('u1: basic query on two dialects', () => {
    it('knows the output schema statically', () => {
        const schema = query.node.schema
        //    ^?
        expectTypeOf(schema).toEqualTypeOf<{ customer_upper: 'string'; n: 'int'; total: 'float' }>()
    })

    it('rejects a row-level expression where an aggregate belongs', () => {
        table(orders.name, orders.schema)
            .groupBy('customer')
            // @ts-expect-error — `amount` is columnar; agg() needs scalar expressions
            .agg(r => ({ total: r.amount }))
    })

    it('runs on DuckDB', async () => {
        expectSameRows(await run('duckdb', [orders], toSql(query, duckdb)), expected)
    })

    it('runs on SQLite', async () => {
        expectSameRows(await run('sqlite', [orders], toSql(query, sqlite)), expected)
    })
})
