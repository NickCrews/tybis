import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'
import * as dt from '../datatype.js'

describe('lit()', () => {
    describe('null', () => {
        it("lit(null)", () => {
            const e = ty.lit(null)
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTNull, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'null', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })
    })

    describe('string', () => {
        it("lit('hello')", () => {
            const e = ty.lit('hello')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTString, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('hello', 'string')", () => {
            const e = ty.lit('hello', 'string')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTString, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit(54, 'string')", () => {
            const e = ty.lit(54, 'string')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTString, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit(new Date('2024-01-15T00:00:00.000Z'), 'string')", () => {
            const e = ty.lit(new Date('2024-01-15T00:00:00.000Z'), 'string')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTString, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })
    })

    describe('int', () => {
        it('lit(42)', () => {
            const e = ty.lit(42)
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'float', size: 64, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(42, "int32")', () => {
            const e = ty.lit(42, 'int32')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'int', size: 32, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'int', size: 32, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("42", "int32")', () => {
            const e = ty.lit("42", 'int32')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'int', size: 32, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'int', size: 32, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(3.14, "int32")', () => {
            // We can't get type errors here :(
            expect(() => ty.lit(3.14, 'int32')).toThrow('Cannot convert number \'3.14\' to int literal')
        })

        it('lit("bogus", "int32")', () => {
            // @ts-expect-error - should error with non-numeric string
            expect(() => ty.lit("bogus", 'int32')).toThrow('Cannot convert string \'bogus\' to int literal')
        })
    })

    describe('float', () => {
        it('lit(3.14)', () => {
            const e = ty.lit(3.14)
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'float', size: 64, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(42, "float")', () => {
            const e = ty.lit(42, 'float')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'float', size: 64, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("42", "float")', () => {
            const e = ty.lit("42", 'float')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'float', size: 64, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("NaN", "float")', () => {
            const e = ty.lit("NaN", 'float')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<{ typecode: 'float', size: 64, nullable: boolean }, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("bogus", "float")', () => {
            // @ts-expect-error - should error with non-numeric string
            expect(() => ty.lit("bogus", 'float')).toThrow('Cannot convert string \'bogus\' to float literal')
        })
    })

    describe('boolean', () => {
        it('lit(true)', () => {
            const e = ty.lit(true)
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTBoolean, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('true', 'boolean')", () => {
            const e = ty.lit('true', 'boolean')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTBoolean, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit(0, 'boolean')", () => {
            const e = ty.lit(0, 'boolean')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTBoolean, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit(null, 'boolean')", () => {
            const e = ty.lit(null, 'boolean')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTBoolean, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('bogus', 'boolean')", () => {
            // @ts-expect-error - should error with non-boolean string
            expect(() => ty.lit('bogus', 'boolean')).toThrow("Cannot convert string 'bogus' to boolean literal")
        })
    })

    describe('Date', () => {
        it("lit(new Date('2024-01-15T12:34:56.000Z'))", () => {
            const e = ty.lit(new Date('2024-01-15T12:34:56.000Z'))
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTTimestamp, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit(new Date('2024-01-15T12:34:56.000Z'), 'date')", () => {
            const e = ty.lit(new Date('2024-01-15T12:34:56.000Z'), 'date')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTDate, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('2024-01-15', 'date')", () => {
            const e = ty.lit('2024-01-15', 'date')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTDate, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('2024-01-15T12:34:56.000Z', 'timestamp')", () => {
            const e = ty.lit('2024-01-15T12:34:56.000Z', 'timestamp')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTTimestamp, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('bogus', 'date')", () => {
            expect(() => ty.lit('bogus', 'date')).toThrow('Invalid date string: bogus')
        })

        it("lit('bogus', 'timestamp')", () => {
            expect(() => ty.lit('bogus', 'timestamp')).toThrow('Invalid date string: bogus')
        })
    })

    describe('error handling', () => {
        it('throws for unsupported value types', () => {
            // @ts-expect-error - should error with no args
            expect(() => ty.lit()).toThrow()
            // @ts-expect-error - should error with no args
            expect(() => ty.lit(undefined)).toThrow()
            // @ts-expect-error - should error with no args
            expect(() => ty.lit({})).toThrow()
            // @ts-expect-error - should error with no args
            expect(() => ty.lit([])).toThrow()
        })
    })
})
