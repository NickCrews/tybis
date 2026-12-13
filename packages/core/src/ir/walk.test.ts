import { describe, it, expect } from 'vitest'
import { DTInt, DTString } from './datatype.js'
import type { IVOp } from './ir.js'
import { litOp } from './ops/lit.js'
import { Add, ColRef, Eq, Gt, Upper } from './ops/value.js'
import { childVOps, someVOp, walkVOp } from './walk.js'

const x = ColRef.make({ name: 'x', dtype: DTInt(64) })
const s = ColRef.make({ name: 's', dtype: DTString() }) as IVOp<DTString>
const xPlus1 = Add.make({ left: x, right: litOp(1) })

describe('childVOps()', () => {
    it('returns the direct operands of an op', () => {
        expect(childVOps(xPlus1).map(o => o.kind)).toEqual(['col_ref', 'float_literal'])
    })

    it('returns nothing for a leaf', () => {
        expect(childVOps(x)).toEqual([])
    })
})

describe('walkVOp()', () => {
    const op = Gt.make({ left: xPlus1, right: x })

    it('visits parents before children', () => {
        const kinds: string[] = []
        walkVOp(op, o => {
            kinds.push(o.kind)
        })
        expect(kinds).toEqual(['gt', 'add', 'col_ref', 'float_literal', 'col_ref'])
    })

    it('skips the children of an op when the visitor returns false', () => {
        const kinds: string[] = []
        walkVOp(op, o => {
            kinds.push(o.kind)
            return o.kind !== 'add'
        })
        expect(kinds).toEqual(['gt', 'add', 'col_ref'])
    })
})

describe('someVOp()', () => {
    it('finds a nested op', () => {
        const op = Eq.make({ left: Upper.make({ operand: s }), right: litOp('A') })
        expect(someVOp(op, o => o.kind === 'upper')).toBe(true)
        expect(someVOp(op, o => o.kind === 'lower')).toBe(false)
    })
})
