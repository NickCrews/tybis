import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import * as dt from '../../ir/datatype.js'

describe('String Operations', () => {
    describe('upper', () => {
        it('should preserve shape from operand', () => {
            const col = ty.col('name', 'string')
            const op = col.upper()
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'string', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
        })

        it('should work with scalar strings', () => {
            const scalar = ty.lit('hello')
            const op = scalar.upper()
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'string', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
        })

        it('on a relation column produces a columnar string expr', () => {
            const r = ty.table('t', { name: 'string' })
            const e = r.cols.name.upper()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('on a literal produces a scalar string expr', () => {
            const e = ty.lit('hello').upper()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        })
    })

    describe('lower', () => {
        it('should preserve shape from operand', () => {
            const col = ty.col('name', 'string')
            const op = col.lower()
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'string', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
        })

        it('should work with scalar strings', () => {
            const scalar = ty.lit('HELLO')
            const op = scalar.lower()
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'string', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
        })

        it('on a relation column produces a columnar string expr', () => {
            const r = ty.table('t', { name: 'string' })
            const e = r.cols.name.lower()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('on a literal produces a scalar string expr', () => {
            const e = ty.lit('HELLO').lower()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'string'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        })
    })

    describe('contains', () => {
        it('should have columnar shape when operand is columnar', () => {
            const col = ty.col('email', 'string')
            const pattern = ty.lit('gmail')
            const op = col.contains(pattern)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('should have scalar shape when operand is scalar', () => {
            const str = ty.lit('hello@gmail.com')
            const pattern = ty.lit('gmail')
            const op = str.contains(pattern)
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
        })

        it('on a relation column produces a columnar boolean expr', () => {
            const r = ty.table('t', { name: 'string', other: 'string' })
            const e = r.cols.name.contains('x')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()

            const e2 = r.cols.name.contains(r.cols.other)
            expect(e2.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e2.dshape()).toBe('columnar')
            expectTypeOf(e2.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            expectTypeOf(e2.dshape()).toEqualTypeOf<'columnar'>()
        })

        it('correctly handles highest shape in type system', () => {
            const r = ty.table('t', { name: 'string' })
            const scalar = ty.lit('x')
            const col = r.cols.name

            const e1 = scalar.contains(col)
            expectTypeOf(e1.dshape()).toEqualTypeOf<'columnar'>()

            const e2 = col.contains(scalar)
            expectTypeOf(e2.dshape()).toEqualTypeOf<'columnar'>()

            const e3 = scalar.contains('y')
            expectTypeOf(e3.dshape()).toEqualTypeOf<'scalar'>()
        })

        it('on a literal produces a scalar boolean expr', () => {
            const e = ty.lit('hello').contains('ell')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        })

        it('should work with a non-literal pattern', () => {
            const col = ty.col('email', 'string')
            const pattern = ty.col('domain', 'string')
            const op = col.contains(pattern)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })
    })

    describe('startsWith', () => {
        it('should have columnar shape when operand is columnar', () => {
            const col = ty.col('name', 'string')
            const prefix = ty.lit('Dr.')
            const op = col.startsWith(prefix)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should have scalar shape when operand is scalar', () => {
            const str = ty.lit('Dr. Smith')
            const prefix = ty.lit('Dr.')
            const op = str.startsWith(prefix)
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should work with a non-literal prefix', () => {
            const col = ty.col('name', 'string')
            const prefix = ty.col('title', 'string')
            const op = col.startsWith(prefix)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('on a relation column produces a columnar boolean expr', () => {
            const r = ty.table('t', { name: 'string', title: 'string' })
            const e = r.cols.name.startsWith('Dr.')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e).toMatchTypeOf<ty.IVExpr<dt.DTBoolean, 'columnar'>>()
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            const e2 = r.cols.name.startsWith(r.cols.title)
            expect(e2.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e2.dshape()).toBe('columnar')
            expectTypeOf(e2).toMatchTypeOf<ty.IVExpr<dt.DTBoolean, 'columnar'>>()
            expectTypeOf(e2.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('on a literal produces a scalar boolean expr', () => {
            const e = ty.lit('Dr. Smith').startsWith('Dr.')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        })
    })

    describe('endsWith', () => {
        it('should have columnar shape when operand is columnar', () => {
            const col = ty.col('name', 'string')
            const suffix = ty.lit('Jr.')
            const op = col.endsWith(suffix)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should have scalar shape when operand is scalar', () => {
            const str = ty.lit('John Smith Jr.')
            const suffix = ty.lit('Jr.')
            const op = str.endsWith(suffix)
            expect(op.dshape()).toBe('scalar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'scalar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('should work with a non-literal suffix', () => {
            const col = ty.col('name', 'string')
            const suffix = ty.col('suffix', 'string')
            const op = col.endsWith(suffix)
            expect(op.dshape()).toBe('columnar')
            expect(op.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expectTypeOf(op.dshape()).toEqualTypeOf<'columnar'>()
            expectTypeOf(op.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('on a relation column produces a columnar boolean expr', () => {
            const r = ty.table('t', { name: 'string', suffix: 'string' })
            const e = r.cols.name.endsWith('Jr.')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('columnar')
            expectTypeOf(e).toMatchTypeOf<ty.IVExpr<dt.DTBoolean, 'columnar'>>()
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            const e2 = r.cols.name.endsWith(r.cols.suffix)
            expect(e2.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e2.dshape()).toBe('columnar')
            expectTypeOf(e2).toMatchTypeOf<ty.IVExpr<dt.DTBoolean, 'columnar'>>()
            expectTypeOf(e2.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
        })

        it('on a literal produces a scalar boolean expr', () => {
            const e = ty.lit('John Smith Jr.').endsWith('Jr.')
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expectTypeOf(e.dtype()).toEqualTypeOf<{ typecode: 'boolean'; nullable: boolean }>()
            expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        })
    })
})
