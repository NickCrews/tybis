import { describe, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, MIN_AMOUNT, orders, TAX } from '../../use-cases/u1-basic-query/fixtures.js'
import {
    and,
    compile,
    count,
    derive,
    filter,
    groupAgg,
    gt,
    lit,
    mul,
    sum,
    table,
    upper,
} from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

const src = table(orders.name, orders.schema)
const paid = filter(src, c => and(c.is_paid, gt(c.amount, lit(MIN_AMOUNT, 'float'))))
const withTax = derive(paid, c => ({
    customer_upper: upper(c.customer),
    amount_with_tax: mul(c.amount, lit(TAX, 'float')),
}))
const query = groupAgg(withTax, ['customer_upper'], c => ({
    n: count(),
    total: sum(c.amount_with_tax),
}))

describe('u1: basic query on two dialects', () => {
    it('knows the output schema statically', () => {
        const schema = query.schema()
        //    ^?
        expectTypeOf(schema).toEqualTypeOf<{ customer_upper: 'string'; n: 'int'; total: 'float' }>()
    })

    it('rejects a row-level expression where an aggregate belongs', () => {
        // @ts-expect-error — `amount` is columnar; groupAgg() needs scalar expressions
        groupAgg(src, ['customer'], c => ({ total: c.amount }))
    })

    it('runs on DuckDB', async () => {
        const target = { dialect: 'duckdb' } as const
        expectSameRows(
            await run('duckdb', [orders], finalize(compile(query, target, SQL_RULES), target)),
            expected,
        )
    })

    it('runs on SQLite', async () => {
        const target = { dialect: 'sqlite' } as const
        expectSameRows(
            await run('sqlite', [orders], finalize(compile(query, target, SQL_RULES), target)),
            expected,
        )
    })
})
