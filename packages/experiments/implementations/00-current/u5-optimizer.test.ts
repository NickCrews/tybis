import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        '`walkVOp`, `childVOps` and `someVOp` visit the value ops below an op, but the op classes are not exported ' +
        'and there is no rebuild API, so code outside the compilers cannot construct a rewritten tree. ' +
        'Ops also keep children in op-specific shapes (fields, arrays of tuples).',
}

describe('u5: optimizer passes', () => {
    it('exports traversal but nothing to rebuild a tree with', () => {
        const exported = Object.keys(ty)
        expect(exported).toContain('walkVOp')
        expect(exported).not.toContain('FilterOp')
        expect(exported).not.toContain('transform')
        expect(exported).not.toContain('mapChildren')
    })

    it('visits the value ops below an op', () => {
        const t = ty.table('orders', { amount: 'float64' })
        const kinds: string[] = []
        ty.walkVOp(t.cols.amount.gt(10).toOp(), op => void kinds.push(op.kind))
        expect(kinds).toContain('gt')
    })
})
