import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ops from './ops.js'
import * as ty from '../index.js'
import { FloatLiteralOp } from './lit.js'

describe('Numeric Operations', () => {
    describe('addition', () => {
        it('should have columnar shape when adding columnar + scalar', () => {
            const col = new ops.ColRefOp('x', 'float64')
            const scalar = new FloatLiteralOp(5)
            const op = new ops.AddOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have columnar shape when adding scalar + columnar', () => {
            const scalar = new FloatLiteralOp(5)
            const col = new ops.ColRefOp('x', 'float64')
            const op = new ops.AddOp(scalar, col)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have scalar shape when adding scalar + scalar', () => {
            const scalar1 = new FloatLiteralOp(5)
            const scalar2 = new FloatLiteralOp(10)
            const op = new ops.AddOp(scalar1, scalar2)
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
        })

        it('should have columnar shape when adding columnar + columnar', () => {
            const col1 = new ops.ColRefOp('x', 'float64')
            const col2 = new ops.ColRefOp('y', 'float64')
            const op = new ops.AddOp(col1, col2)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should result in the correct dtype based on highest precedence', () => {
            const colInt8 = new ops.ColRefOp('i', 'int8')
            const colInt16 = new ops.ColRefOp('j', 'int16')
            const colFloat32 = new ops.ColRefOp('f', 'float32')
            const scalarFloat64 = new FloatLiteralOp(3.14)

            const op1 = new ops.AddOp(colInt8, colInt16)
            expect(op1.dtype()).toEqual({ typecode: 'int', size: 16, nullable: true })
            expectTypeOf(op1.dtype()).toEqualTypeOf<{
                typecode: 'int'
                size: 16
                nullable: boolean
            }>()

            const op2 = new ops.AddOp(colInt16, colFloat32)
            expect(op2.dtype()).toEqual({ typecode: 'float', size: 32, nullable: true })
            expectTypeOf(op2.dtype()).toEqualTypeOf<{
                typecode: 'float'
                size: 32
                nullable: boolean
            }>()

            const op3 = new ops.AddOp(colFloat32, scalarFloat64)
            expect(op3.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op3.dtype()).toEqualTypeOf<{
                typecode: 'float'
                size: 64
                nullable: boolean
            }>()
        })

        it('should work with columnar expressions', () => {
            const table = ty.table('data', {
                a: 'float16',
                b: 'float64',
            })
            const e = table.cols.a.add(ty.lit(5, 'int32'))
            expect(e.dshape()).toBe('columnar')
            expect(e.dtype()).toEqual({ typecode: 'float', size: 16, nullable: true })
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(e.dtype()).toEqualTypeOf<{
                typecode: 'float'
                size: 16
                nullable: boolean
            }>()
        })

        it('should work with scalar expressions', () => {
            const e = ty.lit(2).add(ty.lit(3.5))
            expect(e.dshape()).toBe('scalar')
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
            expectTypeOf(e.dtype()).toEqualTypeOf<{
                typecode: 'float'
                size: 64
                nullable: boolean
            }>()
        })
    })

    describe('subtraction', () => {
        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('x', 'float64')
            const scalar = new FloatLiteralOp(5)
            const op = new ops.SubOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })

    describe('multiplication', () => {
        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('x', 'float64')
            const scalar = new FloatLiteralOp(2)
            const op = new ops.MulOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })

    describe('division', () => {
        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('x', 'float64')
            const scalar = new FloatLiteralOp(2)
            const op = new ops.DivOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })
})

describe('Comparison Operations', () => {
    const table = ty.table('data', {
        f64a: 'float64',
        f64b: 'float64',
        name: 'string',
    })

    describe('equality', () => {
        it('should have basic functionality for eq', () => {
            const q = table.derive(r => ({ is_five: r.f64a.eq(5) }))
            expect(q.cols.is_five.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(q.cols.is_five.dshape()).toEqual('columnar')
            expectTypeOf(q.cols.is_five.dtype()).toEqualTypeOf<{
                typecode: 'boolean'
                nullable: boolean
            }>()
            expectTypeOf(q.cols.is_five.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have columnar shape when comparing columnar == scalar', () => {
            const e = table.cols.f64a.eq(5)
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })
        it('should have columnar shape when comparing scalar == columnar', () => {
            const e = ty.lit(5).eq(table.cols.f64a)
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should have scalar shape when comparing scalar == scalar', () => {
            const e = ty.lit(5).eq(10)
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should have columnar shape when comparing columnar == columnar', () => {
            const e = table.cols.f64a.eq(table.cols.f64b)
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should error when comparing incompatible types', () => {
            // @ts-expect-error
            expect(() => ty.lit(5).eq('hello')).toThrow()
            // @ts-expect-error
            expect(() => table.cols.f64a.eq(table.cols.name)).toThrow()
            // @ts-expect-error
            expect(() => table.cols.f64a.eq('hello')).toThrow()
        })
    })

    describe('greater than', () => {
        it('should have basic functionality for gt', () => {
            const q = table.derive(r => ({ is_greater: r.f64a.gt(5) }))
            expect(q.cols.is_greater.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(q.cols.is_greater.dshape()).toBe('columnar')
            expectTypeOf(q.cols.is_greater.dtype()).toEqualTypeOf<{
                typecode: 'boolean'
                nullable: boolean
            }>()
            expectTypeOf(q.cols.is_greater.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('f64a', 'float64')
            const scalar = new FloatLiteralOp(10)
            const op = new ops.GtOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })

    describe('greater than or equal', () => {
        it('should have basic functionality for ge', () => {
            const q = table.derive(r => ({ is_ge: r.f64a.ge(10) }))
            expect(q.cols.is_ge.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(q.cols.is_ge.dshape()).toBe('columnar')
            expectTypeOf(q.cols.is_ge.dtype()).toEqualTypeOf<{
                typecode: 'boolean'
                nullable: boolean
            }>()
            expectTypeOf(q.cols.is_ge.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('x', 'float64')
            const scalar = new FloatLiteralOp(10)
            const op = new ops.GtOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })

    describe('less than', () => {
        it('should have basic functionality for lt', () => {
            const q = table.derive(r => ({ is_less: r.f64a.lt(20) }))
            expect(q.cols.is_less.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(q.cols.is_less.dshape()).toBe('columnar')
            expectTypeOf(q.cols.is_less.dtype()).toEqualTypeOf<{
                typecode: 'boolean'
                nullable: boolean
            }>()
            expectTypeOf(q.cols.is_less.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('f64a', 'float64')
            const scalar = new FloatLiteralOp(20)
            const op = new ops.LtOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })

    describe('less than or equal', () => {
        it('should have basic functionality for le', () => {
            const q = table.derive(r => ({ is_le: r.f64a.le(20) }))
            expect(q.cols.is_le.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(q.cols.is_le.dshape()).toBe('columnar')
            expectTypeOf(q.cols.is_le.dtype()).toEqualTypeOf<{
                typecode: 'boolean'
                nullable: boolean
            }>()
            expectTypeOf(q.cols.is_le.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have correct shape for mixed shapes', () => {
            const col = new ops.ColRefOp('f64a', 'float64')
            const scalar = new FloatLiteralOp(20)
            const op = new ops.LeOp(col, scalar)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })
    })
})
