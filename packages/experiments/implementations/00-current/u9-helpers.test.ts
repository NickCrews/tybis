import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { DuckDbSqlCompiler, SqliteSqlCompiler } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { events } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { expected, orders, TAX } from '../../use-cases/u9-helpers/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'The expression type with methods, `VExpr`, is not exported, so a plain helper takes `IVExpr`, ' +
        'which has no methods, and converts it with `vOpToVExpr(x.toOp())`. In a relation helper generic over the ' +
        'schema, the column expressions do not resolve, so the body needs a suppression. Compilers declare no capabilities, ' +
        'so neither form of `recent` is rejected for SQLite.',
}

// --- end-user helpers ---------------------------------------------------------

/** The obvious way: a plain parameter type. */
function withTax(amount: ty.IVExpr<ty.DTFloat<64>>) {
    return ty.vOpToVExpr(amount.toOp()).mul(TAX)
}
/** One type parameter, for the schema. */
function paidOnly<S extends { is_paid: ty.DTBoolean } & ty.Schema>(rel: ty.Relation<S>) {
    // @ts-expect-error — on a generic schema, `r.is_paid` resolves to every expression type or undefined
    return rel.filter(r => r.is_paid)
}
/** Plain: there is no capability check to keep or lose. */
function recent(at: ty.IVExpr<ty.DTTimestamp>) {
    return ty.vOpToVExpr(at.toOp()).gt(new Date('2026-01-01T00:00:00Z'))
}

const query = paidOnly(ty.table(orders.name, tybisSchema(orders.schema)))
    .filter(r => r.amount.gt(50))
    .derive(r => ({ amount_with_tax: withTax(r.amount) }))

describe('u9: helper functions written by users', () => {
    it('compiles a query built with plain helpers', async () => {
        expectSameRows(
            await run('duckdb', [orders], query.compile(new DuckDbSqlCompiler())),
            expected,
        )
    })

    it('keeps the schema through a relation helper', () => {
        const paid = paidOnly(ty.table(orders.name, tybisSchema(orders.schema)))
        expect(Object.keys(paid.schema)).toEqual(['order_id', 'customer', 'amount', 'is_paid'])
        paid.filter(r => r.customer.upper().eq('ALICE'))
    })

    it('compiles the timestamp helper for SQLite without complaint', () => {
        const q = ty.table(events.name, tybisSchema(events.schema)).filter(r => recent(r.at))
        expect(q.compile(new SqliteSqlCompiler()).params).toContain('2026-01-01T00:00:00.000Z')
    })
})
