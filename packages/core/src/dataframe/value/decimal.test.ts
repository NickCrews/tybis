import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import { type DTDecimal, type DTFloat, type DTString, type ReqOf } from '../../index.js'
import { isValidDataType } from '../../ir/datatype.js'
import { CORE_OPS } from '../../ir/ops/core.js'

const dec = (precision: number, scale: number) => ty.DTDecimal(precision, scale)

const t = ty.table('t', {
    price: { typecode: 'decimal', precision: 10, scale: 2, nullable: true },
    rate: ty.DTDecimal(5, 4),
    qty: 'int32',
    n: 'int64',
    x: 'float64',
    f: 'float32',
    s: 'string',
    d: 'date',
})
const r = t.cols

describe('the decimal dtype', () => {
    it('has a precision from 1 to 38 and a scale from 0 to the precision', () => {
        expect(ty.DTDecimal(38, 0)).toEqual({
            typecode: 'decimal',
            precision: 38,
            scale: 0,
            nullable: true,
        })
        expect(ty.DTDecimal(5, 5, { nullable: false }).nullable).toBe(false)
        expect(() => ty.DTDecimal(0, 0)).toThrow(/precision must be an integer from 1 to 38/)
        expect(() => ty.DTDecimal(39, 2)).toThrow(/precision/)
        expect(() => ty.DTDecimal(5, 6)).toThrow(/scale/)
        expect(() => ty.DTDecimal(5.5, 1)).toThrow(/precision/)
        expect(isValidDataType({ typecode: 'decimal', precision: 10, scale: 11 })).toBe(false)
        expect(isValidDataType({ typecode: 'decimal', precision: 10 })).toBe(false)
    })

    it("'decimal' is DuckDB's default DECIMAL(18, 3)", () => {
        expect(ty.dtype('decimal')).toEqual(dec(18, 3))
        expectTypeOf(ty.dtype('decimal')).toEqualTypeOf<DTDecimal<18, 3>>()
    })

    it('keeps the precision and scale of DTDecimal() in the static type', () => {
        expect(r.price.dtype()).toEqual(dec(10, 2))
        expect(r.rate.dtype()).toEqual(dec(5, 4))
        expectTypeOf(r.rate.dtype()).toEqualTypeOf<DTDecimal<5, 4>>()
        // An object literal's numbers widen to `number`.
        expectTypeOf(r.price.dtype()).toEqualTypeOf<{
            typecode: 'decimal'
            precision: number
            scale: number
            nullable: true
        }>()
        expectTypeOf<ReqOf<typeof r.price>>().toEqualTypeOf<'col_ref' | 'dtype:decimal'>()
    })
})

describe('decimal literals', () => {
    it('ty.decimal() takes the narrowest precision and scale for the digits as written', () => {
        const e = ty.decimal('12.50')
        expect(e.dtype()).toEqual(dec(4, 2))
        expect(e.toOp().args).toEqual({ value: '12.50', dtype: dec(4, 2) })
        expect(ty.decimal('-0.005').dtype()).toEqual(dec(4, 3))
        expect(ty.decimal(42).dtype()).toEqual(dec(2, 0))
        expect(ty.decimal(12345678901234567890n).dtype()).toEqual(dec(20, 0))
        expectTypeOf<ReqOf<typeof e>>().toEqualTypeOf<'decimal_literal' | 'dtype:decimal'>()
    })

    it('stores canonical text: no leading zeros, exactly `scale` digits, no negative zero', () => {
        const value = (v: ty.IntoDecimalLiteralValue, d = dec(10, 2)) =>
            ty.lit(v, d).toOp().args['value']
        expect(value('5')).toBe('5.00')
        expect(value('+007.5')).toBe('7.50')
        expect(value('.5')).toBe('0.50')
        expect(value('-0.00')).toBe('0.00')
        expect(value(-3)).toBe('-3.00')
        expect(value(10n ** 7n)).toBe('10000000.00')
        expect(value('12', dec(2, 0))).toBe('12')
    })

    it('keeps every digit, where a number would round', () => {
        const digits = '12345678901234567890.123456789012345678'
        const e = ty.decimal(digits)
        expect(e.dtype()).toEqual(dec(38, 18))
        expect(e.toOp().args['value']).toBe(digits)
    })

    it('refuses digits that do not fit, rather than rounding', () => {
        expect(() => ty.lit('1.234', dec(10, 2))).toThrow(/more than 2 digits after the point/)
        expect(() => ty.lit('123456789', dec(10, 2))).toThrow(/holds 8 digits before the point/)
        expect(() => ty.decimal('1'.repeat(39))).toThrow(/more than 38 digits/)
    })

    it('refuses a fractional number, and text that is not digits', () => {
        expect(() => ty.decimal(0.1)).toThrow(/safe integer/)
        expect(() => ty.lit(0.1, dec(10, 2))).toThrow(/safe integer/)
        expect(() => ty.decimal('1e3')).toThrow(/Invalid decimal/)
        expect(() => ty.decimal('.')).toThrow(/Invalid decimal/)
        expect(() => ty.decimal('')).toThrow(/Invalid decimal/)
        expect(() => ty.decimal('NaN')).toThrow(/Invalid decimal/)
    })

    it('rejects a literal op whose value is not canonical', () => {
        expect(() => ty.ops.DecimalLiteral.make({ value: '1.5', dtype: dec(10, 2) })).toThrow(
            /not in canonical form '1.50'/,
        )
    })

    it('a comparison converts a JS value to the column’s decimal dtype', () => {
        const e = r.price.gt('9.99')
        expect(e.toOp().args['right']).toEqual(
            ty.ops.DecimalLiteral.make({ value: '9.99', dtype: dec(10, 2) }),
        )
        expectTypeOf<ReqOf<typeof e>>().toEqualTypeOf<
            'col_ref' | 'dtype:decimal' | 'gt' | 'dtype:boolean' | 'decimal_literal'
        >()
    })
})

describe('decimal arithmetic', () => {
    it('add and sub: the larger scale, and one more digit than either has before the point', () => {
        expect(r.price.add(r.rate).dtype()).toEqual(dec(13, 4))
        expect(r.price.sub(r.price).dtype()).toEqual(dec(11, 2))
    })

    it('an int is a decimal with as many digits as its largest value', () => {
        // int32 is DECIMAL(10, 0); int64 is DECIMAL(19, 0).
        expect(r.price.add(r.qty).dtype()).toEqual(dec(13, 2))
        expect(r.n.add(r.price).dtype()).toEqual(dec(22, 2))
        expect(r.price.mul(r.qty).dtype()).toEqual(dec(20, 2))
    })

    it('mul: the sum of the scales and of the precisions', () => {
        expect(r.price.mul(r.rate).dtype()).toEqual(dec(15, 6))
    })

    it('caps the precision at 38', () => {
        const big = ty.col('big', dec(38, 2))
        expect(big.add(big).dtype()).toEqual(dec(38, 2))
        expect(big.mul(r.price).dtype()).toEqual(dec(38, 4))
    })

    it('a product whose scale would pass 38 is an error', () => {
        const fine = ty.col('fine', dec(30, 20))
        expect(() => fine.mul(fine)).toThrow(/needs scale 40, more than 38/)
    })

    it('with a float, the result is the float', () => {
        expect(r.price.add(r.x).dtype()).toEqual(ty.dtype('float64'))
        expect(r.price.mul(r.f).dtype()).toEqual(ty.dtype('float32'))
        // A JS number is a float64.
        expect(r.price.mul(2).dtype()).toEqual(ty.dtype('float64'))
    })

    it('div is a float64', () => {
        expect(r.price.div(r.rate).dtype()).toEqual(ty.dtype('float64'))
        expect(r.price.div(r.qty).dtype()).toEqual(ty.dtype('float64'))
    })

    it('sum has 38 digits and the same scale; mean is a float64; min and max keep the dtype', () => {
        expect(r.price.sum().dtype()).toEqual(dec(38, 2))
        expect(ty.sum(r.rate).dtype()).toEqual(dec(38, 4))
        expect(r.price.mean().dtype()).toEqual(ty.dtype('float64'))
        expect(r.price.max().dtype()).toEqual(dec(10, 2))
    })

    it('has static types: a decimal, or the float, or a float64 for div', () => {
        expectTypeOf(r.price.add(r.qty).dtype()).toEqualTypeOf<DTDecimal>()
        expectTypeOf(r.price.mul(r.rate).dtype()).toEqualTypeOf<DTDecimal>()
        expectTypeOf(r.price.add(r.f).dtype()).toEqualTypeOf<DTFloat<32>>()
        expectTypeOf(r.price.div(r.qty).dtype()).toEqualTypeOf<DTFloat<64>>()
        expectTypeOf(r.price.sum().dtype()).toEqualTypeOf<DTDecimal>()
        expectTypeOf(r.qty.sum().dtype()).toEqualTypeOf<ty.DTInt<32>>()
        expectTypeOf(r.price.mean().dtype()).toEqualTypeOf<DTFloat<64>>()
    })

    it('compares with ints, floats and decimals', () => {
        expect(r.price.eq(r.qty).dtype()).toEqual(ty.dtype('boolean'))
        expect(r.price.lt(r.x).dtype()).toEqual(ty.dtype('boolean'))
        expect(r.qty.ge(r.price).dtype()).toEqual(ty.dtype('boolean'))
        expect(r.price.asc().toOp().args.operand).toEqual(r.price.toOp())
    })
})

describe('cast()', () => {
    it('converts between ints, floats, decimals and strings', () => {
        expect(ty.cast(r.price, 'float64').dtype()).toEqual(ty.dtype('float64'))
        expect(ty.cast(r.qty, dec(12, 2)).dtype()).toEqual(dec(12, 2))
        expect(ty.cast(r.x, 'decimal').dtype()).toEqual(dec(18, 3))
        expect(ty.cast(r.price, 'string').dtype()).toEqual(ty.dtype('string'))
        expect(ty.cast(r.s, dec(10, 2)).dtype()).toEqual(dec(10, 2))
        expect(ty.cast(r.s, 'int32').toOp()).toEqual(
            ty.ops.Cast.make({ operand: r.s.toOp(), to: ty.dtype('int32') }),
        )
    })

    it('has the static type of its target, and the cast token', () => {
        const e = ty.cast(r.price, 'string')
        expectTypeOf(e.dtype()).toEqualTypeOf<DTString>()
        expectTypeOf<ReqOf<typeof e>>().toEqualTypeOf<
            'col_ref' | 'dtype:decimal' | 'cast' | 'dtype:string'
        >()
        expectTypeOf(ty.cast(r.s, dec(10, 2)).dtype()).toEqualTypeOf<DTDecimal>()
        // @ts-expect-error a number cannot be cast to a date
        expect(() => ty.cast(r.price, 'date')).toThrow(/cannot cast decimal to date/)
        // @ts-expect-error only numbers and strings are cast
        expect(() => ty.cast(r.d, 'string')).toThrow(/cannot cast date to string/)
    })

    it('rejects other casts in the op', () => {
        expect(() => ty.ops.Cast.make({ operand: r.d.toOp(), to: ty.dtype('int64') })).toThrow(
            /cannot cast date to int/,
        )
        expect(ty.ops.Cast.make({ operand: r.d.toOp(), to: ty.dtype('date') }).dtype).toEqual(
            ty.dtype('date'),
        )
    })
})

describe('decimals in trees', () => {
    it('round-trip through JSON and parse()', () => {
        const q = t
            .filter(r => r.price.gt(ty.decimal('9.99')))
            .derive(r => ({ total: ty.cast(r.price.mul(r.qty), dec(20, 2)) }))
        const tree = q._op
        expect(ty.parse(JSON.parse(JSON.stringify(tree)), CORE_OPS)).toEqual(tree)
    })

    it('parse() rejects a decimal dtype with a scale above its precision', () => {
        const lit = JSON.parse(JSON.stringify(ty.decimal('1.5').toOp()))
        lit.args.dtype.scale = 9
        expect(() => ty.parse(lit, CORE_OPS)).toThrow(/dtype/)
    })

    it('a memTable takes a decimal column as strings', () => {
        const m = ty.memTable([{ price: '1.5' }, { price: null }], { price: dec(10, 2) })
        const rows = m._op.args['rows'] as ty.IVOp[][]
        expect(rows[0]![0]!.args['value']).toBe('1.50')
        // @ts-expect-error a decimal's JS value is a string
        expect(() => ty.memTable([{ price: 1.5 }], { price: dec(10, 2) })).toThrow(
            /must be a string of digits/,
        )
    })
})
