import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import { intervalValueOf } from '../../ir/ops/lit.js'

const t = ty.table('t', {
    d: 'date',
    ts: 'timestamp',
    i: 'interval',
    im: { typecode: 'interval', fields: 'month', nullable: true },
    n: 'int64',
    x: 'float64',
})
const r = t.cols

describe('intervalValueOf', () => {
    it('folds years into months, weeks into days, and time parts into micros', () => {
        expect(
            intervalValueOf({
                years: 1,
                months: 2,
                weeks: 1,
                days: 3,
                hours: 1,
                minutes: 2,
                seconds: 3,
                milliseconds: 4,
                microseconds: 5,
            }),
        ).toEqual({ months: 14, days: 10, micros: 3_723_004_005 })
    })

    it('keeps negative parts and mixed signs', () => {
        expect(intervalValueOf({ months: -3, days: 4 })).toEqual({ months: -3, days: 4, micros: 0 })
    })

    it('never converts months to days or days to time', () => {
        expect(intervalValueOf({ days: 31, hours: 48 })).toEqual({
            months: 0,
            days: 31,
            micros: 172_800_000_000,
        })
    })

    it('normalizes -0 to 0', () => {
        expect(Object.is(intervalValueOf({ months: -0 }).months, 0)).toBe(true)
    })

    it('rejects fractional parts, unknown parts, and values out of range', () => {
        expect(() => intervalValueOf({ months: 1.5 })).toThrow('must be an integer')
        expect(() => intervalValueOf({ fortnights: 1 } as never)).toThrow(
            'Unknown interval part: fortnights',
        )
        expect(() => intervalValueOf({ months: 2 ** 31 })).toThrow('months must be an integer')
        expect(() => intervalValueOf({ hours: 3_000_000 })).toThrow('safe integer')
    })
})

describe('ty.interval()', () => {
    it('takes the narrowest fields that hold the parts it names', () => {
        const m = ty.interval({ years: 1, months: 3 })
        expect(m.dtype()).toEqual({ typecode: 'interval', fields: 'month', nullable: true })
        expectTypeOf(m.dtype()).toEqualTypeOf<ty.DTInterval<'month'>>()

        const md = ty.interval({ months: 3, days: 4 })
        expect(md.dtype().fields).toBe('month_day')
        expectTypeOf(md.dtype()).toEqualTypeOf<ty.DTInterval<'month_day'>>()

        const mdt = ty.interval({ hours: 36 })
        expect(mdt.dtype().fields).toBe('month_day_time')
        expectTypeOf(mdt.dtype()).toEqualTypeOf<ty.DTInterval<'month_day_time'>>()
    })

    it('decides fields by the parts named, not their values', () => {
        expect(ty.interval({ months: 1, hours: 0 }).dtype().fields).toBe('month_day_time')
    })

    it('builds a JSON-serializable interval_literal', () => {
        const op = ty.interval({ months: 3, days: 4 }).toOp()
        expect(op).toEqual({
            kind: 'interval_literal',
            dtype: { typecode: 'interval', fields: 'month_day', nullable: true },
            dshape: 'scalar',
            args: {
                months: 3,
                days: 4,
                micros: 0,
                dtype: { typecode: 'interval', fields: 'month_day', nullable: true },
            },
        })
        expect(JSON.parse(JSON.stringify(op))).toEqual(op)
    })
})

describe('ty.lit() of an interval', () => {
    it("takes the dtype's fields", () => {
        expect(ty.lit({ days: 4 }, 'interval').dtype().fields).toBe('month_day_time')
        const md = ty.lit(
            { days: 4 },
            { typecode: 'interval', fields: 'month_day', nullable: true },
        )
        expect(md.dtype().fields).toBe('month_day')
    })

    it('rejects a value that does not fit the fields', () => {
        expect(() =>
            ty.lit({ days: 4 }, { typecode: 'interval', fields: 'month', nullable: true }),
        ).toThrow("does not fit fields 'month'")
    })
})

describe('date and timestamp plus an interval', () => {
    it('a date plus months and days is a date', () => {
        const e = r.d.add({ months: 3, days: 4 })
        expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expect(e.toOp().kind).toBe('date_add')
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTDate>()
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            'col_ref' | 'dtype:date' | 'date_add' | 'interval_literal' | 'dtype:interval'
        >()
    })

    it('a date minus an interval column of months is a date', () => {
        const e = r.d.sub(r.im)
        expect(e.dtype()).toEqual({ typecode: 'date', nullable: true })
        expect(e.toOp().kind).toBe('date_sub')
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTDate>()
    })

    it('a date cannot be shifted by an interval with a time part', () => {
        // @ts-expect-error a date can only be shifted by months and days
        expect(() => r.d.add({ hours: 1 })).toThrow('a date can only be shifted')
        // @ts-expect-error the column may hold a time part
        expect(() => r.d.sub(r.i)).toThrow('a date can only be shifted')
    })

    it('a timestamp plus any interval is a timestamp', () => {
        const e = r.ts.add({ days: 1, hours: 2 })
        expect(e.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
        expect(e.toOp().kind).toBe('timestamp_add')
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTTimestamp>()
        const f = r.ts.sub(r.i)
        expect(f.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
        expect(f.toOp().kind).toBe('timestamp_sub')
    })

    it('date ops take a date and timestamp ops a timestamp', () => {
        const i = ty.interval({ days: 1 }).toOp()
        expect(() => ty.ops.DateAdd.make({ operand: r.ts.toOp() as never, interval: i })).toThrow(
            "args.operand: expected a value op of dtype 'date'",
        )
        expect(() =>
            ty.ops.TimestampSub.make({ operand: r.d.toOp() as never, interval: i }),
        ).toThrow("args.operand: expected a value op of dtype 'timestamp'")
    })

    it('rejects a non-interval', () => {
        // @ts-expect-error not an interval
        expect(() => r.ts.add(r.n)).toThrow('Expected an interval')
    })
})

describe('interval arithmetic', () => {
    it('adding intervals widens the fields', () => {
        const e = r.im.add({ days: 1 })
        expect(e.dtype().fields).toBe('month_day')
        expect(e.toOp().kind).toBe('interval_add')
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTInterval<'month_day'>>()

        const f = ty.interval({ months: 1 }).sub(r.i)
        expect(f.dtype().fields).toBe('month_day_time')
        expect(f.dshape()).toBe('columnar')
        expectTypeOf(f.dtype()).toEqualTypeOf<ty.DTInterval<'month_day_time'>>()
    })

    it('a sum of month and day intervals still shifts a date to a date', () => {
        const e = r.d.add(ty.interval({ months: 1 }).add({ days: 2 }))
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTDate>()
        expect(e.dtype().typecode).toBe('date')
    })

    it('multiplies by an integer', () => {
        const e = r.im.mul(3)
        expect(e.dtype().fields).toBe('month')
        expect(e.toOp().kind).toBe('interval_mul')
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTInterval<'month'>>()
        expect(r.im.mul(r.n).dshape()).toBe('columnar')
    })

    it('does not multiply by a float', () => {
        expect(() => r.im.mul(1.5)).toThrow('int literal')
        // @ts-expect-error the factor must be an int
        expect(() => r.im.mul(r.x)).toThrow("args.factor: expected a value op of dtype 'int'")
    })
})

describe('interval comparison', () => {
    it('has equality', () => {
        const e = r.i.eq({ months: 1 })
        expect(e.dtype().typecode).toBe('boolean')
        expect(r.i.eq(r.im).toOp().kind).toBe('eq')
    })

    it('has no order', () => {
        // @ts-expect-error intervals have no order
        expect(() => r.i.gt({ days: 30 })).toThrow('intervals have no order')
        // @ts-expect-error intervals have no order
        expect(() => r.i.le(r.im)).toThrow('intervals have no order')
        // @ts-expect-error intervals have no order
        expect(() => r.i.min()).toThrow('intervals have no order')
        // @ts-expect-error intervals have no order
        expect(() => r.i.max()).toThrow('intervals have no order')
        // @ts-expect-error intervals have no order
        expect(() => r.i.asc().toOp()).toThrow('intervals have no order')
        expect(() => t.sort({ i: 'asc' })).toThrow('intervals have no order')
    })

    it('has no isIn(), whose backend equality differs', () => {
        const sub = t.select({ i: true })
        expect(() => r.i.isIn(sub)).toThrow('in_subquery: intervals are not supported')
        // @ts-expect-error - isIn([...]) takes no intervals
        expect(() => r.i.isIn([ty.interval({ days: 1 })])).toThrow(
            'in_values: intervals are not supported',
        )
    })
})
