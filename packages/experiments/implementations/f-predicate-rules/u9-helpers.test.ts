import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { events } from '../../use-cases/u2-dialect-gating/fixtures.js'
import { expected, orders, TAX } from '../../use-cases/u9-helpers/fixtures.js'
import {
    Col,
    compile,
    derive,
    eq,
    filter,
    gt,
    Lit,
    lit,
    mul,
    table,
    upper,
    type IROp,
    type IVOp,
} from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        "A plain parameter type puts `IVOp & { dtype(): 'float' }` in the tree type, and no rule names it, " +
        'so a query using a plain helper is a type error for every compiler, DuckDB included. In a generic helper, ' +
        '`gt(at, lit(...))` is a type error, because the comparable-type check cannot resolve on a type parameter; the helper needs a suppression and explicit type arguments. ' +
        'A relation helper takes the whole source type as its type parameter: `From<S>` would accept only a bare table.',
}

// --- end-user helpers ---------------------------------------------------------

type FloatOp = IVOp & { dtype(): 'float' }
type TimestampOp = IVOp & { dtype(): 'timestamp' }

/** The obvious way: a plain parameter type. */
function withTax(amount: FloatOp) {
    return mul(amount, lit(TAX, 'float'))
}
/** One type parameter, for the whole source tree. */
function paidOnly<Src extends IROp & { schema(): { is_paid: 'boolean' } }>(rel: Src) {
    return filter(rel, c => c.is_paid)
}
/** Generic: the argument's type is part of the result's. */
function recent<E extends TimestampOp>(at: E) {
    // @ts-expect-error — `CmpWith<E>` does not resolve while `E` is a type parameter
    return gt<E, Lit<'timestamp'>>(at, lit('2026-01-01', 'timestamp'))
}
/** Plain: the result holds `TimestampOp`, which no rule names. */
function recentPlain(at: TimestampOp) {
    return gt(at, lit('2026-01-01', 'timestamp'))
}

const duckdb = { dialect: 'duckdb' } as const
const sqlite = { dialect: 'sqlite' } as const

const query = derive(
    filter(paidOnly(table(orders.name, orders.schema)), c => gt(c.amount, lit(50, 'float'))),
    c => ({ amount_with_tax: withTax(c.amount) }),
)

describe('u9: helper functions written by users', () => {
    it('rejects a query built with plain helpers statically, for every compiler', async () => {
        // @ts-expect-error — No compilation rule for op(s): IVOp & { dtype(): 'float' }
        const compiled = compile(query, duckdb, SQL_RULES)
        expectSameRows(await run('duckdb', [orders], finalize(compiled, duckdb)), expected)
    })

    it('keeps the schema through a relation helper', () => {
        const paid = paidOnly(table(orders.name, orders.schema))
        expect(Object.keys(paid.schema())).toEqual(['order_id', 'customer', 'amount', 'is_paid'])
        filter(paid, c => eq(upper(c.customer), lit('ALICE', 'string')))
    })

    it('keeps the static check through a generic helper', () => {
        const pred = recent(new Col('at', 'timestamp'))
        expect(finalize(compile(pred, duckdb, SQL_RULES), duckdb).sql).toContain('>')
        // @ts-expect-error — SQLite has no rule for a timestamp comparison
        expect(() => compile(pred, sqlite, SQL_RULES)).toThrow('No compilation rule handles op: gt')
    })

    it('checks a plain helper at runtime', async () => {
        const pred = recentPlain(new Col('at', 'timestamp'))
        const q = filter(table(events.name, events.schema), () => pred)
        // @ts-expect-error — No compilation rule for op(s): IVOp & { dtype(): 'timestamp' }
        expect(() => compile(q, sqlite, SQL_RULES)).toThrow('No compilation rule handles op')
        // @ts-expect-error — the same error for DuckDB
        const compiled = compile(q, duckdb, SQL_RULES)
        expect(await run('duckdb', [events], finalize(compiled, duckdb))).toHaveLength(3)
    })
})
