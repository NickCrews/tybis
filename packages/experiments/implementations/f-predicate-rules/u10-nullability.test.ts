import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { run, type UseCaseMeta } from '../../harness/index.js'
import { invoices } from '../../use-cases/u10-nullability/fixtures.js'
import { compile, derive, sub, table } from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'The IR has no notion of null: a schema cannot mark a column nullable, there is no `coalesce`, and ' +
        '`amount - discount` is typed `float`. Nulls flow through at runtime untracked. Since the tree type is the ' +
        'tree, nullability could be computed from it like the dtype, at the cost of another walk.',
}

const query = derive(table(invoices.name, invoices.schema), c => ({
    raw: sub(c.amount, c.discount),
}))
const duckdb = { dialect: 'duckdb' } as const
const sqlite = { dialect: 'sqlite' } as const

describe('u10: nullable columns and null propagation', () => {
    it('types a nullable result as plain float', () => {
        expectTypeOf(query.schema().raw).toEqualTypeOf<'float'>()
        expectTypeOf(query.schema().discount).toEqualTypeOf<'float'>()
    })

    it('lets nulls flow through untracked', async () => {
        const d = await run(
            'duckdb',
            [invoices],
            finalize(compile(query, duckdb, SQL_RULES), duckdb),
        )
        const s = await run(
            'sqlite',
            [invoices],
            finalize(compile(query, sqlite, SQL_RULES), sqlite),
        )
        expect(d.filter(r => r['raw'] === null)).toHaveLength(2)
        expect(s.filter(r => r['raw'] === null)).toHaveLength(2)
    })
})
