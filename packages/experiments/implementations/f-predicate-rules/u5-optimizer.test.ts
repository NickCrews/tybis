import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u5-optimizer/fixtures.js'
import {
    Add,
    add,
    And,
    compile,
    derive,
    filter,
    Filter,
    gt,
    Lit,
    lit,
    Mul,
    mul,
    table,
    transform,
    type IROp,
    type IVOp,
    type Op,
} from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'The static type of a tree is the tree itself, so a rewritten tree has no static type beyond `Op`. ' +
        'Compiling it needs an unchecked cast, and the dialect check is gone.',
}

const query = derive(
    filter(
        filter(table(orders.name, orders.schema), c => c.is_paid),
        c => gt(c.amount, add(lit(25, 'float'), lit(25, 'float'))),
    ),
    c => ({ amount_with_tax: mul(c.amount, add(lit(1, 'float'), lit(0.1, 'float'))) }),
)

// --- application code: each pass mentions only the ops it changes ---
function foldConstants(o: Op): Op {
    if ((o instanceof Add || o instanceof Mul) && o.left instanceof Lit && o.right instanceof Lit) {
        const [a, b] = [o.left.value as number, o.right.value as number]
        return new Lit(o instanceof Add ? a + b : a * b, o.dtype())
    }
    return o
}
function mergeFilters(o: Op): Op {
    if (o instanceof Filter && o.source instanceof Filter) {
        return new Filter(
            (o.source as Filter<IROp, IVOp>).source,
            new And(o.source.cond as IVOp, o.cond as IVOp),
        )
    }
    return o
}

const optimized = transform(transform(query, foldConstants), mergeFilters)
//    ^?
const duckdb = { dialect: 'duckdb' } as const

describe('u5: optimizer passes', () => {
    it('folds constants and merges filters', () => {
        const kinds: string[] = []
        transform(optimized, o => {
            kinds.push(o.kind)
            return o
        })
        expect(kinds).not.toContain('add')
        expect(kinds.filter(k => k === 'filter')).toHaveLength(1)
    })

    it('loses the static type: compiling needs a cast', async () => {
        // @ts-expect-error — `Op` matches no rule
        void (() => compile(optimized, duckdb, SQL_RULES))
        const sql = finalize(compile(optimized as never, duckdb, SQL_RULES), duckdb)
        expect(sql.params).toEqual(expect.arrayContaining([50, 1.1]))
        expectSameRows(await run('duckdb', [orders], sql), expected)
    })
})
