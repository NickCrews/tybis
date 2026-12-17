import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'

const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    status: 'string',
    placed: 'date',
})
const r = orders.cols

describe('isIn([...values])', () => {
    it('builds an in_values op with the JS values as literals of the operand dtype', () => {
        const e = r.status.isIn(['shipped', 'delivered'])
        const op = e.toOp()
        expect(op.kind).toBe('in_values')
        expect(op.args['values']).toEqual([
            ty.ops.StringLiteral.make({ value: 'shipped' }),
            ty.ops.StringLiteral.make({ value: 'delivered' }),
        ])
        expect(e.dtype().typecode).toBe('boolean')
        expect(e.dshape()).toBe('columnar')
    })

    it('makes int literals of the int operand dtype', () => {
        const op = r.customer_id.isIn([1, 2]).toOp()
        expect(op.args['values']).toEqual([
            ty.ops.IntLiteral.make({ value: 1, dtype: ty.dtype('int64') }),
            ty.ops.IntLiteral.make({ value: 2, dtype: ty.dtype('int64') }),
        ])
    })

    it('accepts expressions of a comparable dtype, and takes the highest shape', () => {
        const e = r.amount.isIn([r.customer_id, 3.5])
        expect(e.dshape()).toBe('columnar')
        const s = ty.lit(1).isIn([1, 2])
        expect(s.dshape()).toBe('scalar')
        expectTypeOf(s.dshape()).toEqualTypeOf<'scalar'>()
        const c = ty.lit(1).isIn([r.customer_id])
        expectTypeOf(c.dshape()).toEqualTypeOf<'columnar'>()
    })

    it('accepts an empty list', () => {
        const e = r.status.isIn([])
        expect(e.toOp().args['values']).toEqual([])
        expect(e.dtype().typecode).toBe('boolean')
    })

    it('states its requirement tokens', () => {
        const e = r.status.isIn(['a', 'b'])
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            'col_ref' | 'dtype:string' | 'in_values' | 'string_literal' | 'dtype:boolean'
        >()
        const n = r.amount.isIn([r.customer_id])
        expectTypeOf<ty.ReqOf<typeof n>>().toEqualTypeOf<
            'col_ref' | 'dtype:float' | 'dtype:int' | 'in_values' | 'dtype:boolean'
        >()
    })

    it('rejects a value of an incomparable dtype, statically and at runtime', () => {
        // @ts-expect-error - a date is not comparable to an int
        expect(() => r.customer_id.isIn([r.placed])).toThrow('Cannot compare')
        // @ts-expect-error - a date is not comparable to a string
        expect(() => r.status.isIn(['a', r.placed])).toThrow('Cannot compare')
    })

    it('rejects an op of an incomparable dtype built outside the dataframe API', () => {
        const date = ty.ops.DateLiteral.make({ value: '2024-01-01' })
        expect(() =>
            ty.ops.InValues.make({ operand: r.customer_id.toOp(), values: [date] }),
        ).toThrow('in_values: cannot compare')
    })

    it('accepts a readonly array and JS dates', () => {
        const statuses = ['a', 'b'] as const
        expect(r.status.isIn(statuses).toOp().kind).toBe('in_values')
        const e = r.placed.isIn([new Date('2024-01-02T00:00:00Z'), '2024-01-03'])
        expect(e.toOp().args['values']).toEqual([
            ty.ops.DateLiteral.make({ value: '2024-01-02' }),
            ty.ops.DateLiteral.make({ value: '2024-01-03' }),
        ])
    })

    it('keeps a JS null as a null literal, for any dtype', () => {
        const e = r.status.isIn(['a', null])
        expect(e.toOp().args['values']).toEqual([
            ty.ops.StringLiteral.make({ value: 'a' }),
            ty.ops.NullLiteral.make({}),
        ])
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            | 'col_ref'
            | 'dtype:string'
            | 'in_values'
            | 'string_literal'
            | 'null_literal'
            | 'dtype:null'
            | 'dtype:boolean'
        >()
        const n = r.customer_id.isIn([null])
        expect(n.toOp().args['values']).toEqual([ty.ops.NullLiteral.make({})])
        expectTypeOf(n.dshape()).toEqualTypeOf<'columnar'>()
    })

    it('rejects undefined, statically and at runtime', () => {
        // @ts-expect-error - no undefined in the list
        expect(() => r.status.isIn([undefined])).toThrow('values[0] is undefined')
    })

    it('rejects an argument that is neither an array nor a relation', () => {
        // @ts-expect-error - a Set is not an array
        expect(() => r.status.isIn(new Set(['a']))).toThrow(
            'isIn() takes an array of values or a relation with one column, got Set',
        )
        // @ts-expect-error - a bare value is not a list
        expect(() => r.status.isIn('a')).toThrow('got string "a"')
        // @ts-expect-error - undefined
        expect(() => r.status.isIn(undefined)).toThrow('got undefined')
    })

    it('negates with .not()', () => {
        const e = r.status.isIn(['a']).not()
        expect(e.toOp().kind).toBe('not')
    })
})
