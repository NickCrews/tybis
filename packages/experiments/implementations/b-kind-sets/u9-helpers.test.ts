import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { events } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { expected, orders, TAX } from '../../use-cases/u9-helpers/fixtures.js'
import {
    Col,
    derive,
    eq,
    filter,
    gt,
    lit,
    mul,
    table,
    upper,
    type Expr,
    type Rel,
} from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes:
        "The plain parameter type takes the kind set as its first type argument, `Expr<string, 'float'>`. " +
        'A relation helper with only the schema as type parameter returns a kind set of `string`, so every ' +
        'query built on it is checked at runtime only.',
}

// --- end-user helpers ---------------------------------------------------------

/** The obvious way: a plain parameter type. */
function withTax(amount: Expr<string, 'float'>) {
    return mul(amount, lit(TAX, 'float'))
}
/** One type parameter, for the schema. */
function paidOnly<S extends { is_paid: 'boolean' }>(rel: Rel<string, S>) {
    return filter(rel, c => c.is_paid)
}
/** Generic: the argument's kind set passes through to the result. */
function recent<E extends Expr<string, 'timestamp'>>(at: E) {
    return gt(at, lit('2026-01-01', 'timestamp'))
}
/** Plain: the result's kind set is unknown. */
function recentPlain(at: Expr<string, 'timestamp'>) {
    return gt(at, lit('2026-01-01', 'timestamp'))
}

const query = derive(
    filter(paidOnly(table(orders.name, orders.schema)), c => gt(c.amount, lit(50, 'float'))),
    c => ({ amount_with_tax: withTax(c.amount) }),
)

describe('u9: helper functions written by users', () => {
    it('compiles a query built with plain helpers', async () => {
        expectSameRows(await run('duckdb', [orders], toSql(query, duckdb)), expected)
    })

    it('keeps the schema through a relation helper', () => {
        const paid = paidOnly(table(orders.name, orders.schema))
        expect(Object.keys(paid.schema())).toEqual(['order_id', 'customer', 'amount', 'is_paid'])
        filter(paid, c => eq(upper(c.customer), lit('ALICE', 'string')))
    })

    it('keeps the static check through a generic helper', () => {
        const pred = recent(new Col('at', 'timestamp'))
        expect(toSql(pred, duckdb).sql).toContain('>')
        // @ts-expect-error — SQLite has no handler for the timestamp kinds
        expect(() => toSql(pred, sqlite)).toThrow(/no handler for kind '(col|lit):timestamp'/)
    })

    it('checks a plain helper at runtime', async () => {
        const pred = recentPlain(new Col('at', 'timestamp'))
        const q = filter(table(events.name, events.schema), () => pred)
        expect(() => toSql(q, sqlite)).toThrow(/no handler for kind '(col|lit):timestamp'/)
        expect(await run('duckdb', [events], toSql(q, duckdb))).toHaveLength(3)
    })
})
