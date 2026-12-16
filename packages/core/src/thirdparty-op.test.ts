// A third-party op, written as an op outside this package would be: from the public exports
// only. Its `type` function gives the runtime dtype and shape of a node and, through its return
// type, the static ones, for `makerOf` and for a dataframe-style builder.
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
    arg,
    argtypes as at,
    asNullable,
    defineVOp,
    highestDataShape,
    makerOf,
    quotientDataType,
    type DataShape,
    type DataType,
    type DTFloat,
    type IVOp,
} from './index.js'
import { colRef } from './ir/ops/value.js'
import { FloatLiteral, IntLiteral } from './ir/ops/lit.js'
import * as dt from './ir/datatype.js'

/** `left / right`, null where `right` is zero. */
const SafeDiv = defineVOp({
    kind: 'test_safe_div',
    args: arg.object({ left: arg.vop('int', 'float'), right: arg.vop('int', 'float') }),
    type: a => ({
        dtype: asNullable(quotientDataType(at.dtypeOf(a, 'left'), at.dtypeOf(a, 'right'))),
        dshape: highestDataShape(at.dshapeOf(a, 'left'), at.dshapeOf(a, 'right')),
    }),
})
const safeDiv = makerOf(SafeDiv, SafeDiv.type)

/** A builder over plain value ops, typed from `SafeDiv.type` as the dataframe builders are. */
function safeDivOf<L extends IVOp<dt.NumericDataType>, R extends IVOp<dt.NumericDataType>>(
    left: L,
    right: R,
): IVOp<
    ReturnType<typeof SafeDiv.type<{ left: L; right: R }>>['dtype'],
    ReturnType<typeof SafeDiv.type<{ left: L; right: R }>>['dshape']
> {
    return SafeDiv.make({ left, right }) as any
}

const i32 = colRef({ name: 'i', dtype: dt.DTInt(32) })
const f32 = FloatLiteral.make({ value: 0.5, dtype: dt.DTFloat(32) })
const one = IntLiteral.make({ value: 1, dtype: dt.DTInt(64) })

describe('a third-party op defined by a type function', () => {
    it('makerOf: an int column over an int literal is a nullable float64 column', () => {
        const op = safeDiv({ left: i32, right: one })
        expectTypeOf(op.dtype).toEqualTypeOf<DTFloat<64> & { nullable: true }>()
        expectTypeOf(op.dshape).toEqualTypeOf<'columnar'>()
        expect(op.dtype).toEqual({ typecode: 'float', size: 64, nullable: true })
        expect(op.dshape).toBe('columnar')
    })

    it('makerOf: a float32 over an int is a nullable float32 of their shape', () => {
        const op = safeDiv({ left: f32, right: one })
        expectTypeOf(op.dtype).toEqualTypeOf<DTFloat<32> & { nullable: true }>()
        expectTypeOf(op.dshape).toEqualTypeOf<'scalar'>()
        expect(op.dtype).toEqual({ typecode: 'float', size: 32, nullable: true })
        expect(op.dshape).toBe('scalar')
    })

    it('make: typed with the wide dtype and shape', () => {
        const op = SafeDiv.make({ left: i32, right: one })
        expectTypeOf(op.dtype).toEqualTypeOf<DataType>()
        expectTypeOf(op.dshape).toEqualTypeOf<DataShape>()
    })

    it('a builder typed from the type function', () => {
        const op = safeDivOf(i32, f32)
        expectTypeOf(op.dtype).toEqualTypeOf<DTFloat<32> & { nullable: true }>()
        expectTypeOf(op.dshape).toEqualTypeOf<'columnar'>()
        expect(op.dtype).toEqual({ typecode: 'float', size: 32, nullable: true })
    })

    it('rejects args the schema rejects', () => {
        // @ts-expect-error `right` is required
        expect(() => safeDiv({ left: i32 })).toThrow(/right/)
        const s = colRef({ name: 's', dtype: dt.DTString() })
        // @ts-expect-error a string is not numeric
        expect(() => safeDiv({ left: s, right: one })).toThrow(/int or float|value op/)
    })
})
