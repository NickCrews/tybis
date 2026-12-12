import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u5-optimizer/fixtures.js'
import {
    Add,
    And,
    Filter,
    isOp,
    kindsIn,
    Lit,
    lit,
    Mul,
    table,
    transform,
    type AnyNode,
    type ReqOf,
} from './lib/core.js'
import { duckdb, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'A rewrite that introduces ops lists them in `adds`; the result type includes them and `transform` checks the list at runtime.',
}

const query = table(orders.name, orders.schema)
    .filter(r => r.is_paid)
    .filter(r => r.amount.gt(lit(25, 'float').add(lit(25, 'float'))))
    .derive(r => ({ amount_with_tax: r.amount.mul(lit(1, 'float').add(lit(0.1, 'float'))) }))

// --- application code: each pass mentions only the ops it changes ---
function foldConstants(n: AnyNode): AnyNode {
    if ((isOp(Add, n) || isOp(Mul, n)) && isOp(Lit, n.args.left) && isOp(Lit, n.args.right)) {
        const [a, b] = [n.args.left.params.value as number, n.args.right.params.value as number]
        return Lit.make({}, { value: n.kind === 'add' ? a + b : a * b, dtype: n.dtype })
    }
    return n
}
function mergeFilters(n: AnyNode): AnyNode {
    if (isOp(Filter, n) && isOp(Filter, n.args.source)) {
        const inner = n.args.source
        return Filter.make(
            {
                source: inner.args.source,
                cond: And.make({ left: inner.args.cond, right: n.args.cond }, {}),
            },
            {},
        )
    }
    return n
}

const optimized = transform(transform(query.node, foldConstants), mergeFilters, ['and'])

describe('u5: optimizer passes', () => {
    it('folds constants and merges filters', () => {
        const kinds = [...kindsIn(optimized)]
        expect(kinds).not.toContain('add')
        expect(kinds.filter(k => k === 'filter')).toHaveLength(1)
        expect(toSql(optimized, duckdb).params).toEqual(expect.arrayContaining([50, 1.1]))
        expect(toSql(optimized, duckdb).params).toHaveLength(2)
    })

    it('keeps the static type truthful', () => {
        type Before = ReqOf<typeof query>
        type After = ReqOf<typeof optimized>
        //   ^?
        // Folding only removes ops, so `add` stays in the summary as an upper bound; `and` was declared.
        expectTypeOf<Exclude<After, Before>>().toEqualTypeOf<'and'>()
    })

    it('rejects a rewrite that introduces an undeclared op', () => {
        expect(() => transform(query.node, mergeFilters)).toThrow(
            'transform introduced undeclared op(s): and',
        )
    })

    it('compiles the rewritten tree with no cast and runs it', async () => {
        expectSameRows(await run('duckdb', [orders], toSql(optimized, duckdb)), expected)
    })
})
