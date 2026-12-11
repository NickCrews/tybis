import { describe, it, expect } from 'vitest'
import * as ty from '../index.js'

const t = ty.table('t', { x: 'int64', s: 'string' })

describe('childVOps()', () => {
    it('returns the direct operands of an op', () => {
        const op = t.cols.x.add(1).toOp()
        expect(ty.childVOps(op).map(o => o.kind)).toEqual(['col_ref', 'float_literal'])
    })

    it('returns nothing for a leaf', () => {
        expect(ty.childVOps(t.cols.x.toOp())).toEqual([])
    })
})

describe('walkVOp()', () => {
    it('visits parents before children', () => {
        const op = t.cols.x.add(1).gt(t.cols.x).toOp()
        const kinds: string[] = []
        ty.walkVOp(op, o => {
            kinds.push(o.kind)
        })
        expect(kinds).toEqual(['gt', 'add', 'col_ref', 'float_literal', 'col_ref'])
    })

    it('skips the children of an op when the visitor returns false', () => {
        const op = t.cols.x.add(1).gt(t.cols.x).toOp()
        const kinds: string[] = []
        ty.walkVOp(op, o => {
            kinds.push(o.kind)
            return o.kind !== 'add'
        })
        expect(kinds).toEqual(['gt', 'add', 'col_ref'])
    })
})

describe('someVOp()', () => {
    it('finds a nested op', () => {
        const op = t.cols.s.upper().eq('A').toOp()
        expect(ty.someVOp(op, o => o.kind === 'upper')).toBe(true)
        expect(ty.someVOp(op, o => o.kind === 'lower')).toBe(false)
    })
})
