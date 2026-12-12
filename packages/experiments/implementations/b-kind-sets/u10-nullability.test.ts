import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { run, type UseCaseMeta } from '../../harness/index.js'
import { invoices } from '../../use-cases/u10-nullability/fixtures.js'
import { derive, sub, table } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'The IR has no notion of null: a schema cannot mark a column nullable, there is no `coalesce`, and ' +
        '`amount - discount` is typed `float`. Nulls flow through at runtime untracked. Adding it means a fourth ' +
        'type parameter on every op class, next to the kind set, dtype and shape.',
}

const query = derive(table(invoices.name, invoices.schema), c => ({
    raw: sub(c.amount, c.discount),
}))

describe('u10: nullable columns and null propagation', () => {
    it('types a nullable result as plain float', () => {
        expectTypeOf(query.schema().raw).toEqualTypeOf<'float'>()
        expectTypeOf(query.schema().discount).toEqualTypeOf<'float'>()
    })

    it('lets nulls flow through untracked', async () => {
        expect(
            (await run('duckdb', [invoices], toSql(query, duckdb))).filter(r => r['raw'] === null),
        ).toHaveLength(2)
        expect(
            (await run('sqlite', [invoices], toSql(query, sqlite))).filter(r => r['raw'] === null),
        ).toHaveLength(2)
    })
})
