import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'
import * as dt from '../datatype.js'

function litValue(e: ty.IVExpr): unknown {
    return (e.toOp() as unknown as { value: unknown }).value
}

describe('lit()', () => {
    describe('null', () => {
        it('lit(null)', () => {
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
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'float'; size: 64; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(42, "int32")', () => {
            const e = ty.lit(42, 'int32')
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'int'; size: 32; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'int', size: 32, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("42", "int32")', () => {
            const e = ty.lit('42', 'int32')
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'int'; size: 32; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'int', size: 32, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(3.14, "int32")', () => {
            // We can't get type errors here :(
            expect(() => ty.lit(3.14, 'int32')).toThrow(
                "Cannot convert number '3.14' to int literal",
            )
        })

        it('lit("bogus", "int32")', () => {
            // @ts-expect-error - should error with non-numeric string
            expect(() => ty.lit('bogus', 'int32')).toThrow(
                "Cannot convert string 'bogus' to int literal",
            )
        })
    })

    describe('float', () => {
        it('lit(3.14)', () => {
            const e = ty.lit(3.14)
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'float'; size: 64; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit(42, "float")', () => {
            const e = ty.lit(42, 'float')
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'float'; size: 64; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("42", "float")', () => {
            const e = ty.lit('42', 'float')
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'float'; size: 64; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("NaN", "float")', () => {
            const e = ty.lit('NaN', 'float')
            expectTypeOf(e).toEqualTypeOf<
                ty.VExpr<{ typecode: 'float'; size: 64; nullable: boolean }, 'scalar'>
            >()
            expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('lit("bogus", "float")', () => {
            // @ts-expect-error - should error with non-numeric string
            expect(() => ty.lit('bogus', 'float')).toThrow(
                "Cannot convert string 'bogus' to float literal",
            )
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
            expect(() => ty.lit('bogus', 'boolean')).toThrow(
                "Cannot convert string 'bogus' to boolean literal",
            )
        })
    })

    describe('date', () => {
        it("lit('2024-01-15', 'date')", () => {
            const e = ty.lit('2024-01-15', 'date')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTDate, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expect(litValue(e)).toBe('2024-01-15')
        })

        it("lit(new Date('2024-01-15T12:34:56.000Z'), 'date')", () => {
            const e = ty.lit(new Date('2024-01-15T12:34:56.000Z'), 'date')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTDate, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it('date values are stored as YYYY-MM-DD strings', () => {
            expect(litValue(ty.lit('0099-03-01', 'date'))).toBe('0099-03-01')
            expect(litValue(ty.lit('2024-02-29', 'date'))).toBe('2024-02-29')
        })

        it('a Date is read as a UTC calendar date', () => {
            expect(litValue(ty.lit(new Date('2024-01-15T23:59:59.999Z'), 'date'))).toBe(
                '2024-01-15',
            )
            expect(litValue(ty.lit(new Date('2024-01-15T00:00:00.000-08:00'), 'date'))).toBe(
                '2024-01-15',
            )
            expect(litValue(ty.lit(new Date('2024-01-15T00:00:00.000+08:00'), 'date'))).toBe(
                '2024-01-14',
            )
        })

        it("lit('bogus', 'date')", () => {
            expect(() => ty.lit('bogus', 'date')).toThrow('Invalid date string: bogus')
        })

        it('rejects malformed or impossible dates', () => {
            for (const s of [
                '2024-1-15',
                '2024-01-15T00:00:00Z',
                '2023-02-29',
                '2024-13-01',
                '2024-04-31',
                '2024-00-10',
            ]) {
                expect(() => ty.lit(s, 'date'), s).toThrow('Invalid date string')
            }
            expect(() => ty.lit(new Date('bogus'), 'date')).toThrow('Invalid Date')
        })
    })

    describe('time', () => {
        it("lit('12:34:56', 'time')", () => {
            const e = ty.lit('12:34:56', 'time')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTTime, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'time', nullable: true })
            expect(e.dshape()).toBe('scalar')
            expect(litValue(e)).toBe('12:34:56')
        })

        it('normalizes to HH:MM:SS with no trailing zeros in the fraction', () => {
            expect(litValue(ty.lit('12:34', 'time'))).toBe('12:34:00')
            expect(litValue(ty.lit('00:00:00.5', 'time'))).toBe('00:00:00.5')
            expect(litValue(ty.lit('23:59:59.123456789', 'time'))).toBe('23:59:59.123456789')
            expect(litValue(ty.lit('12:34:56.500', 'time'))).toBe('12:34:56.5')
            expect(litValue(ty.lit('12:34:56.000', 'time'))).toBe('12:34:56')
            expect(litValue(ty.lit('12:34:56.0', 'time'))).toBe('12:34:56')
            expect(litValue(ty.lit('12:34:50.100', 'time'))).toBe('12:34:50.1')
            expect(litValue(ty.lit('10:00:00.050', 'time'))).toBe('10:00:00.05')
        })

        it('rejects malformed times and timezones', () => {
            for (const s of [
                'bogus',
                '24:00:00',
                '12:60:00',
                '12:00:60',
                '1:00',
                '12:00:00Z',
                '12:00:00+01:00',
                '12:00:00.',
                '12:00:00.1234567890',
            ]) {
                expect(() => ty.lit(s, 'time'), s).toThrow('Invalid time string')
            }
        })

        it('rejects a Date', () => {
            // @ts-expect-error - a Date has no unambiguous wall-clock time
            expect(() => ty.lit(new Date(), 'time')).toThrow('Cannot convert object')
        })
    })

    describe('timestamp', () => {
        it("lit(new Date('2024-01-15T12:34:56.000Z'))", () => {
            const e = ty.lit(new Date('2024-01-15T12:34:56.000Z'))
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTTimestamp, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
            expect(e.dshape()).toBe('scalar')
        })

        it("lit('2024-01-15T12:34:56.000Z', 'timestamp')", () => {
            const e = ty.lit('2024-01-15T12:34:56.000Z', 'timestamp')
            expectTypeOf(e).toEqualTypeOf<ty.VExpr<dt.DTTimestamp, 'scalar'>>()
            expect(e.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
            expect(e.dshape()).toBe('scalar')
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
