// Each test builds an op and checks that the static type its rule gives and the value its
// runtime spec computes agree on the same expected dtype, shape or schema.
import { describe, expect, expectTypeOf, it } from 'vitest'
import * as dt from './datatype.js'
import type { DataShape } from './datashape.js'
import type { DataType } from './datatype.js'
import type { IVOp } from './ir.js'
import { IntLiteral, FloatLiteral } from './ops/lit.js'
import { Derive, Filter, From, Group, Join, Select } from './ops/relation.js'
import { Add, Coalesce, ColRef, Div, Eq, type Nullable, ScalarSubquery, Sum } from './ops/value.js'

const i32 = ColRef.make({ name: 'i', dtype: dt.DTInt(32) })
const f64 = ColRef.make({ name: 'f', dtype: dt.DTFloat(64) })
const s = ColRef.make({ name: 's', dtype: dt.DTString() })
const one = IntLiteral.make({ value: 1, dtype: dt.DTInt(64) })
const half = FloatLiteral.make({ value: 0.5, dtype: dt.DTFloat(32) })
const t = From.make({ path: ['t'], schema: { i: dt.DTInt(32), s: dt.DTString() } })

describe('dtypes', () => {
    it('argOf: a column reference has the dtype in its args', () => {
        expectTypeOf(i32.dtype).toEqualTypeOf<dt.DTInt<32>>()
        expect(i32.dtype).toEqual(dt.DTInt(32))
    })

    it('highestDtypeOf: int32 + float64 is a float64', () => {
        const op = Add.make({ left: i32, right: f64 })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.DTFloat<64>>()
        expect(op.dtype).toMatchObject({ typecode: 'float', size: 64 })
    })

    it('highestDtypeOf: an input of unknown dtype gives the numeric dtypes', () => {
        const wide = ColRef.make({ name: 'x', dtype: dt.DTInt(32) as DataType })
        const op = Add.make({ left: wide, right: f64 })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.NumericDataType>()
        expect(op.dtype).toMatchObject({ typecode: 'float', size: 64 })
    })

    it('quotientDtypeOf: ints divide to a float64', () => {
        const op = Div.make({ left: i32, right: one })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.DTFloat<64>>()
        expect(op.dtype).toMatchObject({ typecode: 'float', size: 64 })
    })

    it('quotientDtypeOf: a float divides to the highest float', () => {
        const op = Div.make({ left: i32, right: half })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.DTFloat<32>>()
        expect(op.dtype).toMatchObject({ typecode: 'float', size: 32 })
    })

    it('dtypeOf: a sum has the dtype of its operand', () => {
        const op = Sum.make({ operand: i32 })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.DTInt<32>>()
        expect(op.dtype).toEqual(dt.DTInt(32))
    })

    it('a constant dtype', () => {
        const op = Eq.make({ left: i32, right: one })
        expectTypeOf(op.dtype).toEqualTypeOf<dt.DTBoolean>()
        expect(op.dtype).toEqual(dt.DTBoolean())
    })

    it('NullableColumnOf: a scalar subquery has its column dtype, made nullable', () => {
        const rel = Select.make({
            source: t,
            exprs: { i: ColRef.make({ name: 'i', dtype: dt.DTInt(32, { nullable: false }) }) },
        })
        const op = ScalarSubquery.make({ relation: rel })
        expectTypeOf(op.dtype).toEqualTypeOf<Nullable<dt.DTInt<32>>>()
        expect(op.dtype).toEqual({ typecode: 'int', size: 32, nullable: true })
    })
})

describe('shapes', () => {
    it('shapeOf: columnar if any input is columnar', () => {
        const op = Add.make({ left: i32, right: one })
        expectTypeOf(op.dshape).toEqualTypeOf<'columnar'>()
        expect(op.dshape).toBe('columnar')
    })

    it('shapeOf: scalar if every input is scalar', () => {
        const op = Add.make({ left: one, right: half })
        expectTypeOf(op.dshape).toEqualTypeOf<'scalar'>()
        expect(op.dshape).toBe('scalar')
    })

    it('shapeOf: columnar if an input shape is not known statically', () => {
        const wide = IntLiteral.make({ value: 1, dtype: dt.DTInt(64) }) as IVOp<
            dt.DTInt<64>,
            DataShape
        >
        const op = Add.make({ left: wide, right: one })
        expectTypeOf(op.dshape).toEqualTypeOf<'columnar'>()
        expect(op.dshape).toBe('scalar')
    })

    it('shapeOfEach: columnar if any operand is columnar', () => {
        const op = Coalesce.make({ operands: [one, i32], dtype: dt.DTInt(64) })
        expectTypeOf(op.dshape).toEqualTypeOf<'columnar'>()
        expect(op.dshape).toBe('columnar')
    })

    it('a constant shape', () => {
        const op = Sum.make({ operand: i32 })
        expectTypeOf(op.dshape).toEqualTypeOf<'scalar'>()
        expect(op.dshape).toBe('scalar')
    })
})

describe('schemas', () => {
    it('schemaArgOf: a table has the schema in its args', () => {
        expectTypeOf(t.schema).toEqualTypeOf<{ i: dt.DTInt<32>; s: dt.DTString }>()
        expect(t.schema).toEqual({ i: dt.DTInt(32), s: dt.DTString() })
    })

    it('schemaOf: a filter keeps the schema of its source', () => {
        const op = Filter.make({ source: t, condition: Eq.make({ left: i32, right: one }) })
        expectTypeOf(op.schema).toEqualTypeOf<{ i: dt.DTInt<32>; s: dt.DTString }>()
        expect(op.schema).toEqual(t.schema)
    })

    it('extendSchemaOf: a derive adds columns and replaces those of the same name', () => {
        const op = Derive.make({ source: t, exprs: { s: one, f: f64 } })
        expectTypeOf(op.schema).toEqualTypeOf<{
            i: dt.DTInt<32>
            s: dt.DTInt<64>
            f: dt.DTFloat<64>
        }>()
        expect(op.schema).toEqual({ i: dt.DTInt(32), s: dt.DTInt(64), f: dt.DTFloat(64) })
    })

    it('exprSchemaOf: a select has the columns of its expressions', () => {
        const op = Select.make({ source: t, exprs: { x: i32 } })
        expectTypeOf(op.schema).toEqualTypeOf<{ x: dt.DTInt<32> }>()
        expect(op.schema).toEqual({ x: dt.DTInt(32) })
    })

    it('exprSchemaOf: a group has its keys, then its aggregations', () => {
        const op = Group.make({
            source: t,
            keys: { s },
            aggs: { total: Sum.make({ operand: i32 }) },
        })
        expectTypeOf(op.schema).toEqualTypeOf<{ s: dt.DTString; total: dt.DTInt<32> }>()
        expect(op.schema).toEqual({ s: dt.DTString(), total: dt.DTInt(32) })
        expect(Object.keys(op.schema)).toEqual(['s', 'total'])
    })

    it('withCheck: a join runs its check and keeps the rule of its outputs', () => {
        const args = { left: t, right: t, outputs: { i: i32 }, how: 'cross' } as const
        const op = Join.make(args)
        expectTypeOf(op.schema).toEqualTypeOf<{ i: dt.DTInt<32> }>()
        expect(op.schema).toEqual({ i: dt.DTInt(32) })
        expect(() => Join.make({ ...args, how: 'inner' })).toThrow(/cross join/)
    })
})
