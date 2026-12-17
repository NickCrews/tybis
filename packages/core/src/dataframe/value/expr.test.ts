import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import * as dt from '../../ir/datatype.js'
import * as vals from './index.js'
import { litOp } from '../../ir/ops/lit.js'

describe('isNotNull()', () => {
    it('produces a boolean columnar expr from a columnar column', () => {
        const table = ty.table('data', { name: 'string', x: 'float64' })
        const e = table.cols.name.isNotNull()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
    })

    it('produces a boolean scalar expr from a scalar literal', () => {
        const e = ty.lit('hello').isNotNull()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })
})

describe('isNull()', () => {
    it('produces a boolean columnar expr from a columnar column', () => {
        const table = ty.table('data', { name: 'string', x: 'float64' })
        const e = table.cols.name.isNull()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
    })

    it('produces a boolean scalar expr from a scalar literal', () => {
        const e = ty.lit('hello').isNull()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })
})

describe('min() and max()', () => {
    it('min() returns a scalar expr with same dtype', () => {
        const table = ty.table('data', { score: 'float64' })
        const e = table.cols.score.min()
        expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTFloat<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('max() returns a scalar expr with same dtype', () => {
        const table = ty.table('data', { score: 'float64' })
        const e = table.cols.score.max()
        expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTFloat<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('min() on a string column preserves string dtype', () => {
        const table = ty.table('data', { name: 'string' })
        const e = table.cols.name.min()
        expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTString>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })
})

describe('BooleanExpr.not()', () => {
    it('produces a boolean expr with same shape', () => {
        const table = ty.table('data', { active: 'boolean' })
        const e = table.cols.active.not()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'columnar'>()
    })

    it('preserves scalar shape', () => {
        const e = ty.lit(true).not()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })
})

describe('count() factory function', () => {
    it('returns an int64 scalar expr', () => {
        const e = ty.count()
        expect(e.dtype()).toEqual({ typecode: 'int', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTInt<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })
})

describe('standalone aggregate functions', () => {
    const table = ty.table('data', { score: 'float64', n: 'int32', name: 'string' })

    it('sum() matches the sum() method and keeps the dtype', () => {
        const e = ty.sum(table.cols.n)
        expect(e.toOp()).toEqual(table.cols.n.sum().toOp())
        expect(e.dtype()).toEqual({ typecode: 'int', size: 32, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTInt<32>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('mean() matches the mean() method and returns float64', () => {
        const e = ty.mean(table.cols.n)
        expect(e.toOp()).toEqual(table.cols.n.mean().toOp())
        expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTFloat<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('min() matches the min() method and keeps the dtype', () => {
        const e = ty.min(table.cols.name)
        expect(e.toOp()).toEqual(table.cols.name.min().toOp())
        expect(e.dtype()).toEqual({ typecode: 'string', nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTString>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('max() matches the max() method and keeps the dtype', () => {
        const e = ty.max(table.cols.score)
        expect(e.toOp()).toEqual(table.cols.score.max().toOp())
        expect(e.dtype()).toEqual({ typecode: 'float', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTFloat<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('count(expr) matches the count() method and returns int64', () => {
        const e = ty.count(table.cols.name)
        expect(e.toOp()).toEqual(table.cols.name.count().toOp())
        expect(e.toOp().kind).toBe('count')
        expect(ty.count().toOp().kind).toBe('count_star')
        expect(e.dtype()).toEqual({ typecode: 'int', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTInt<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('countDistinct(expr) matches the countDistinct() method and returns int64', () => {
        const e = ty.countDistinct(table.cols.name)
        expect(e.toOp()).toEqual(table.cols.name.countDistinct().toOp())
        expect(e.toOp().kind).toBe('count_distinct')
        expect(e.dtype()).toEqual({ typecode: 'int', size: 64, nullable: true })
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e.dtype()).toEqualTypeOf<dt.DTInt<64>>()
        expectTypeOf(e.dshape()).toEqualTypeOf<'scalar'>()
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            'count_distinct' | 'col_ref' | 'dtype:string' | 'dtype:int'
        >()
    })

    it('countDistinct() rejects intervals', () => {
        const t = ty.table('t', { i: 'interval' })
        // @ts-expect-error - intervals have no distinctness that agrees with eq
        expect(() => t.cols.i.countDistinct()).toThrow('intervals')
        // @ts-expect-error - intervals have no distinctness that agrees with eq
        expect(() => ty.countDistinct(t.cols.i)).toThrow('intervals')
    })

    it('sum() and mean() reject non-numeric expressions', () => {
        // @ts-expect-error - string is not numeric
        ty.sum(table.cols.name)
        // @ts-expect-error - string is not numeric
        ty.mean(table.cols.name)
    })

    it('can be used in agg()', () => {
        const result = table.groupBy({ name: true }).agg(r => ({
            total: ty.sum(r.n),
            avg: ty.mean(r.score),
            lo: ty.min(r.score),
            hi: ty.max(r.score),
        }))
        const expectedSchema = ty.schema({
            name: 'string',
            total: 'int32',
            avg: 'float64',
            lo: 'float64',
            hi: 'float64',
        })
        expectTypeOf(result.schema).toMatchTypeOf(expectedSchema)
        expect(result.schema).toEqual(expectedSchema)
    })
})

describe('opToExpr()', () => {
    it('wraps a null literal op in a NullExpr', () => {
        const op = litOp(null)
        const expr = vals.vOpToVExpr(op)
        expect(expr.dtype()).toEqual({ typecode: 'null', nullable: true })
        expect(expr.dshape()).toBe('scalar')
        expectTypeOf(expr.dtype()).toEqualTypeOf<dt.DTNull>()
        expectTypeOf(expr.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('wraps an interval literal op in an IntervalExpr', () => {
        const op = litOp({ days: 5 }, 'interval')
        const expr = vals.vOpToVExpr(op)
        expect(expr).toBeInstanceOf(vals.IntervalExpr)
        expect(expr.dtype()).toEqual({
            typecode: 'interval',
            fields: 'month_day_time',
            nullable: true,
        })
        expect(expr.dshape()).toBe('scalar')
        expectTypeOf(expr.dtype()).toEqualTypeOf<dt.DTInterval<'month_day_time'>>()
        expectTypeOf(expr.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('wraps a uuid literal op in a UUIDExpr', () => {
        const op = litOp('550e8400-e29b-41d4-a716-446655440000', 'uuid')
        const expr = vals.vOpToVExpr(op)
        expect(expr.dtype()).toEqual({ typecode: 'uuid', nullable: true })
        expect(expr.dshape()).toBe('scalar')
        expectTypeOf(expr.dtype()).toEqualTypeOf<dt.DTUUID>()
        expectTypeOf(expr.dshape()).toEqualTypeOf<'scalar'>()
    })

    it('wraps a boolean literal op in a BooleanExpr', () => {
        const op = litOp(true)
        const expr = vals.vOpToVExpr(op)
        expect(expr.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(expr.dshape()).toBe('scalar')
        expectTypeOf(expr.dtype()).toEqualTypeOf<dt.DTBoolean>()
        expectTypeOf(expr.dshape()).toEqualTypeOf<'scalar'>()
    })
})
