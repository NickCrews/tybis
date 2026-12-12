import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { events } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { expected, orders, TAX } from '../../use-cases/u9-helpers/fixtures.js'
import { col, lit, table, type AnyExpr, type Expr, type Relation } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes:
        'A relation helper with only the schema as type parameter returns requirements of `string`, so every ' +
        'query built on it is checked at runtime only.',
}

// --- end-user helpers ---------------------------------------------------------

/** The obvious way: a plain parameter type. */
function withTax(amount: Expr<'float'>) {
    return amount.mul(lit(TAX, 'float'))
}
/** One type parameter, for the schema. */
function paidOnly<S extends { is_paid: 'boolean' }>(rel: Relation<S>) {
    return rel.filter(r => r.is_paid)
}
/** Generic: the argument's requirements pass through to the result. */
function recent<E extends AnyExpr<'timestamp'>>(at: E) {
    return at.gt(lit('2026-01-01', 'timestamp'))
}
/** Plain: the result's requirements are unknown. */
function recentPlain(at: Expr<'timestamp'>) {
    return at.gt(lit('2026-01-01', 'timestamp'))
}

const query = paidOnly(table(orders.name, orders.schema))
    .filter(r => r.amount.gt(lit(50, 'float')))
    .derive(r => ({ amount_with_tax: withTax(r.amount) }))

describe('u9: helper functions written by users', () => {
    it('compiles a query built with plain helpers', async () => {
        expectSameRows(await run('duckdb', [orders], toSql(query, duckdb)), expected)
    })

    it('keeps the schema through a relation helper', () => {
        const paid = paidOnly(table(orders.name, orders.schema))
        expect(Object.keys(paid.cols)).toEqual(['order_id', 'customer', 'amount', 'is_paid'])
        paid.filter(r => r.customer.upper().eq(lit('ALICE', 'string')))
    })

    it('keeps the static check through a generic helper', () => {
        const pred = recent(col('at', 'timestamp'))
        expect(toSql(pred, duckdb).sql).toContain('>')
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        expect(() => toSql(pred, sqlite)).toThrow('sqlite cannot compile: dtype:timestamp')
    })

    it('checks a plain helper at runtime', async () => {
        const pred = recentPlain(col('at', 'timestamp'))
        const q = table(events.name, events.schema).filter(() => pred)
        expect(() => toSql(q, sqlite)).toThrow('sqlite cannot compile: dtype:timestamp')
        expect(await run('duckdb', [events], toSql(q, duckdb))).toHaveLength(3)
    })
})
