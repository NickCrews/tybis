import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'Ops are plain data with every child in `args`, and `childNodes` and `walkVOp` visit them. The core op ' +
        'definitions are not exported and there is no rebuild API, so a pass cannot recompute the type of a rewritten node.',
}

describe('u5: optimizer passes', () => {
    it('exports traversal but nothing to rebuild a tree with', () => {
        const exported = Object.keys(ty)
        expect(exported).toContain('walkVOp')
        expect(exported).toContain('childNodes')
        expect(exported).not.toContain('Filter')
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
