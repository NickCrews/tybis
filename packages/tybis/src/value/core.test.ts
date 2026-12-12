import { describe, it, expect } from 'vitest'
import { isVOp, isVExpr } from './core.js'
import * as ty from '../index.js'

const node = (extra: object) => ({ kind: 'fake_op', args: {}, params: {}, ...extra })

describe('isVOp()', () => {
    it('returns true for a node with kind, args, params, a valid dtype and a valid dshape', () => {
        expect(
            isVOp(node({ dtype: { typecode: 'string', nullable: true }, dshape: 'scalar' })),
        ).toBe(true)
    })

    it('returns false when kind is missing', () => {
        const { kind: _, ...obj } = node({
            dtype: { typecode: 'string', nullable: true },
            dshape: 'scalar',
        })
        expect(isVOp(obj)).toBe(false)
    })

    it('returns false when args or params is missing', () => {
        const { args: _, ...noArgs } = node({
            dtype: { typecode: 'string', nullable: true },
            dshape: 'scalar',
        })
        expect(isVOp(noArgs)).toBe(false)
        const { params: __, ...noParams } = node({
            dtype: { typecode: 'string', nullable: true },
            dshape: 'scalar',
        })
        expect(isVOp(noParams)).toBe(false)
    })

    it('returns false when dtype is an invalid datatype', () => {
        expect(isVOp(node({ dtype: { typecode: 'unknown_type' }, dshape: 'scalar' }))).toBe(false)
    })

    it('returns false when dshape is an invalid shape', () => {
        expect(
            isVOp(node({ dtype: { typecode: 'string', nullable: true }, dshape: 'invalid_shape' })),
        ).toBe(false)
    })

    it('returns false for null, primitives and empty objects', () => {
        expect(isVOp(null)).toBe(false)
        expect(isVOp(42)).toBe(false)
        expect(isVOp('hello')).toBe(false)
        expect(isVOp(undefined)).toBe(false)
        expect(isVOp({})).toBe(false)
    })

    it('recognizes real ops', () => {
        expect(isVOp(ty.col('name', 'string').toOp())).toBe(true)
        expect(isVOp(ty.lit(10, 'int64').toOp())).toBe(true)
        expect(isVOp(ty.lit('hello').toOp())).toBe(true)
    })

    it('recognizes an op after a JSON round trip', () => {
        const op = ty.col('x', 'float64').add(1).toOp()
        expect(isVOp(JSON.parse(JSON.stringify(op)))).toBe(true)
    })

    it('does not recognize an Expr as an Op', () => {
        expect(isVOp(ty.lit(42))).toBe(false)
    })

    it('does not recognize a relational op as a value op', () => {
        expect(isVOp(ty.table('t', { a: 'int64' })._op)).toBe(false)
    })
})

describe('isExpr()', () => {
    describe('duck-type detection', () => {
        it('returns false for objects with valid dtype() and valid dshape() but missing toOp()', () => {
            const obj = {
                dtype: () => ({ typecode: 'boolean', nullable: true }),
                dshape: () => 'columnar',
            }
            expect(isVExpr(obj)).toBe(false)
        })

        it('returns true for objects with valid dtype(), valid dshape(), and toOp()', () => {
            const obj = {
                dtype: () => ({ typecode: 'string', nullable: true }),
                dshape: () => 'columnar',
                toOp: () => ty.lit('test').toOp(),
            }
            expect(isVExpr(obj)).toBe(true)
        })

        it('returns false when dtype() returns an invalid datatype', () => {
            const obj = {
                dtype: () => ({ typecode: 'not_a_real_type' }),
                dshape: () => 'scalar',
            }
            expect(isVExpr(obj)).toBe(false)
        })

        it('returns false when dshape() returns an invalid shape', () => {
            const obj = {
                dtype: () => ({ typecode: 'string', nullable: true }),
                dshape: () => 'wrong',
            }
            expect(isVExpr(obj)).toBe(false)
        })

        it('returns false for null', () => {
            expect(isVExpr(null)).toBe(false)
        })

        it('returns false for primitives', () => {
            expect(isVExpr(42)).toBe(false)
            expect(isVExpr('hello')).toBe(false)
        })

        it('returns false for plain objects missing required methods', () => {
            expect(isVExpr({})).toBe(false)
        })
    })

    describe('with real expressions', () => {
        it('recognizes lit() result', () => {
            expect(isVExpr(ty.lit(42))).toBe(true)
        })

        it('recognizes col() result', () => {
            expect(isVExpr(ty.col('name', 'string'))).toBe(true)
        })

        it('does not recognize an Op as an Expr', () => {
            const op = ty.lit(42).toOp()
            const result = isVExpr(op)
            expect(result).toBe(false)
        })
    })
})
