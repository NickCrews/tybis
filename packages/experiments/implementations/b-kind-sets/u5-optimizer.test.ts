import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u5-optimizer/fixtures.js'
import {
    Add,
    add,
    And,
    derive,
    filter,
    Filter,
    gt,
    kindsIn,
    Lit,
    lit,
    Mul,
    mul,
    table,
    transform,
    type KindsOf,
    type Node,
} from './lib/core.js'
import { duckdb, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes:
        'The generic traversal rebuilds class instances by copying their fields onto a new object with the same prototype, ' +
        'so it relies on ops keeping their state in plain public fields.',
}

const query = derive(
    filter(
        filter(table(orders.name, orders.schema), c => c.is_paid),
        c => gt(c.amount, add(lit(25, 'float'), lit(25, 'float'))),
    ),
    c => ({ amount_with_tax: mul(c.amount, add(lit(1, 'float'), lit(0.1, 'float'))) }),
)

// --- application code: each pass mentions only the ops it changes ---
function foldConstants(n: Node): Node {
    if ((n instanceof Add || n instanceof Mul) && n.left instanceof Lit && n.right instanceof Lit) {
        const [a, b] = [n.left.value as number, n.right.value as number]
        return new Lit(n instanceof Add ? a + b : a * b, n.dtype())
    }
    return n
}
function mergeFilters(n: Node): Node {
    if (n instanceof Filter && n.source instanceof Filter) {
        return new Filter(n.source.source, new And(n.source.cond, n.cond))
    }
    return n
}

const optimized = transform(transform(query, foldConstants), mergeFilters, ['and'])

describe('u5: optimizer passes', () => {
    it('folds constants and merges filters', () => {
        const kinds = kindsIn(optimized)
        expect(kinds).not.toContain('add')
        const filters: Node[] = []
        transform(optimized, n => {
            if (n instanceof Filter) filters.push(n)
            return n
        })
        expect(filters).toHaveLength(1)
        expect(toSql(optimized, duckdb).params).toEqual(expect.arrayContaining([50, 1.1]))
    })

    it('keeps the static type truthful', () => {
        type After = KindsOf<typeof optimized>
        //   ^?
        expectTypeOf<Exclude<After, KindsOf<typeof query>>>().toEqualTypeOf<'and'>()
    })

    it('rejects a rewrite that introduces an undeclared op', () => {
        expect(() => transform(query, mergeFilters)).toThrow(
            'transform introduced undeclared op(s): and',
        )
    })

    it('compiles the rewritten tree with no cast and runs it', async () => {
        expectSameRows(await run('duckdb', [orders], toSql(optimized, duckdb)), expected)
    })
})
