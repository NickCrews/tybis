import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from 'tybis'
import { DuckDbSqlCompiler, SqliteSqlCompiler } from 'tybis-sql-compiler'
import { run, type UseCaseMeta } from '../../harness/index.js'
import { invoices } from '../../use-cases/u10-nullability/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'Every data type has a `nullable` field, typed `boolean`, so the static type never says whether a value ' +
        'can be null. Schema shorthands make every column nullable, and there is no `coalesce`. ' +
        '`isNull()` exists. Nulls flow through at runtime untracked.',
}

const src = ty.table(invoices.name, tybisSchema(invoices.schema))
const query = src.derive(r => ({
    raw: r.amount.sub(r.discount),
    discount_missing: r.discount.isNull(),
}))

describe('u10: nullable columns and null propagation', () => {
    it('has a nullable field, typed boolean', () => {
        expectTypeOf(src.cols.discount.dtype().nullable).toEqualTypeOf<boolean>()
        expect(src.cols.amount.dtype().nullable).toBe(true)
        expect(src.cols.discount.dtype().nullable).toBe(true)
    })

    it('lets nulls flow through untracked', async () => {
        for (const [dialect, c] of [
            ['duckdb', new DuckDbSqlCompiler()],
            ['sqlite', new SqliteSqlCompiler()],
        ] as const) {
            const rows = await run(dialect, [invoices], query.compile(c))
            expect(rows.filter(r => r['raw'] === null)).toHaveLength(2)
            expect(
                rows.filter(r => r['discount_missing'] === true || r['discount_missing'] === 1),
            ).toHaveLength(2)
        }
    })
})
