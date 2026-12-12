import { describe, expect, it } from 'vitest'
import type { UseCaseMeta } from '../../harness/index.js'
import * as core from './lib/core.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'Not implemented. A join is a relation class with two children and a kind set that is the union of both; ' +
        'a window is a value class with partition and order children. Contexts would be more kinds, such as ' +
        '`ctx:aggregate`, removed by the class that provides the context. Each new class adds type parameters, ' +
        'and side-scoped columns need a fifth one on `Col`.',
}

describe('u11: joins, subqueries and window functions', () => {
    it('has no join, subquery or window classes', () => {
        expect(Object.keys(core).filter(k => /join|window|subquery|over/i.test(k))).toEqual([])
    })
})
