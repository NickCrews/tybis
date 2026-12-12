import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import type { UseCaseMeta } from '../../harness/index.js'
import { orders } from '../../use-cases/u11-relational/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'A relation has one source, a column is a name looked up in the enclosing relation, and nothing tracks ' +
        'where an op is valid, so there is no join, subquery or window. The `claude/relational-joins` branch adds ' +
        'them by giving relations a second child, resolving columns by side, and checking contexts in the builders.',
}

const src = ty.table(orders.name, tybisSchema(orders.schema))

describe('u11: joins, subqueries and window functions', () => {
    it('has no join, subquery or window builders', () => {
        expect('join' in src).toBe(false)
        expect('asScalar' in src).toBe(false)
        expect('over' in src.cols.amount.sum()).toBe(false)
    })
})
