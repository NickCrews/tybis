import { describe, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from 'tybis'
import { DuckDbSqlCompiler, SqliteSqlCompiler } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, MIN_AMOUNT, orders, TAX } from '../../use-cases/u1-basic-query/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = { status: 'full' }

const src = ty.table(orders.name, tybisSchema(orders.schema))
const query = src
    .filter(r => r.is_paid.and(r.amount.gt(MIN_AMOUNT)))
    .derive(r => ({ customer_upper: r.customer.upper(), amount_with_tax: r.amount.mul(TAX) }))
    .groupBy({ customer_upper: true })
    .agg(r => ({ n: ty.count(), total: r.amount_with_tax.sum() }))

describe('u1: basic query on two dialects', () => {
    it('knows the output schema statically', () => {
        const schema = query.schema
        //    ^?
        expectTypeOf(schema).toEqualTypeOf<{
            customer_upper: ty.DTString
            n: ty.DTInt<64>
            total: ty.DTFloat<64>
        }>()
    })

    it('rejects a row-level expression where an aggregate belongs', () => {
        // @ts-expect-error — `amount` is columnar; agg() needs scalar expressions
        void (() => src.groupBy({ customer: true }).agg(r => ({ total: r.amount })))
    })

    it('runs on DuckDB', async () => {
        expectSameRows(
            await run('duckdb', [orders], query.compile(new DuckDbSqlCompiler())),
            expected,
        )
    })

    it('runs on SQLite', async () => {
        expectSameRows(
            await run('sqlite', [orders], query.compile(new SqliteSqlCompiler())),
            expected,
        )
    })
})
