import { describe, expect, it } from 'vitest'
import type { UseCaseMeta } from '../../harness/index.js'
import * as core from './lib/core.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'Not implemented. A join is a class with two children whose type is the pair, so rules match it as they match any tree; ' +
        'a window is a value class with partition and order children. Context checks would be predicates that walk ' +
        'the tree type for an aggregate outside `agg` or `over`, adding to the cost of the walks that already ' +
        'compute dtypes.',
}

describe('u11: joins, subqueries and window functions', () => {
    it('has no join, subquery or window classes', () => {
        expect(Object.keys(core).filter(k => /join|window|subquery|over/i.test(k))).toEqual([])
    })
})
