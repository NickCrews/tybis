import { type DataType, type InferDtype, type InferrableJsType } from '../datatype.js'
import * as dt from '../datatype.js'
import type { InferDataShape } from '../datashape.js'
import { highestDataShape } from '../datashape.js'
import { defineVOp, type IVOp, type NodeOf } from '../ir.js'
import { type IVExpr, isVExpr, isVOp } from './core.js'

import * as litOps from './lit.js'

/** The data type of a value given as an expression, op or JS value. */
export type ValueDtype<T extends InferrableJsType | dt.IntoDtype> = T extends InferrableJsType
    ? dt.InferDtypeFromJs<T>
    : T extends dt.IntoDtype
      ? InferDtype<T>
      : never
/** Convert an expression, op, or JS value to an Op. */
export function toOpValue<T extends IVExpr | IVOp | InferrableJsType>(
    exprOrJs: T,
): IVOp<ValueDtype<T>, InferDataShape<T>> {
    if (isVOp(exprOrJs)) {
        return exprOrJs as any
    } else if (isVExpr(exprOrJs)) {
        return exprOrJs.toOp() as any
    } else {
        return litOps.litOp(exprOrJs as InferrableJsType) as any
    }
}

type Unary<D extends DataType = DataType> = { operand: IVOp<D> }
type Binary<D extends DataType = DataType> = { left: IVOp<D>; right: IVOp<D> }

const sameShape = (a: Unary) => a.operand.dshape
const binaryShape = (a: Binary) => highestDataShape(a.left.dshape, a.right.dshape)

function unary<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Unary<D>) => DataType,
) {
    return defineVOp({ kind, type: (a: Unary<D>) => ({ dtype: out(a), dshape: sameShape(a) }) })
}
function binary<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Binary<D>) => DataType,
) {
    return defineVOp({ kind, type: (a: Binary<D>) => ({ dtype: out(a), dshape: binaryShape(a) }) })
}
function aggregate<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Unary<D>) => DataType,
) {
    return defineVOp({
        kind,
        type: (a: Unary<D>) => ({ dtype: out(a), dshape: 'scalar' as const }),
    })
}
const boolean = () => dt.DTBoolean()
const highest = (a: Binary) => dt.highestDataType(a.left.dtype, a.right.dtype)

// ---------------------------------------------------------------------------
// Column reference
// ---------------------------------------------------------------------------

/** A column of the relation the expression is evaluated against. */
export const ColRef = defineVOp({
    kind: 'col_ref',
    type: (_args: {}, params: { name: string; dtype: DataType }) => ({
        dtype: params.dtype,
        dshape: 'columnar',
    }),
})
export type ColRefOp = NodeOf<typeof ColRef>

// ---------------------------------------------------------------------------
// Generic operations
// ---------------------------------------------------------------------------

export const IsNotNull = unary('is_not_null', boolean)
export type IsNotNullOp = NodeOf<typeof IsNotNull>
export const IsNull = unary('is_null', boolean)
export type IsNullOp = NodeOf<typeof IsNull>

/** Counts rows, like SQL's COUNT(*). */
export const CountStar = defineVOp({
    kind: 'count_star',
    type: () => ({ dtype: dt.DTInt(64), dshape: 'scalar' }),
})
export type CountStarOp = NodeOf<typeof CountStar>

/** Counts the non-null values of `operand`, like SQL's COUNT(x). */
export const Count = aggregate('count', () => dt.DTInt(64))
export type CountOp = NodeOf<typeof Count>

// ---------------------------------------------------------------------------
// Comparison ops
// ---------------------------------------------------------------------------

export const Eq = binary('eq', boolean)
export type EqOp = NodeOf<typeof Eq>
export const Gt = binary('gt', boolean)
export type GtOp = NodeOf<typeof Gt>
export const Ge = binary('ge', boolean)
export type GeOp = NodeOf<typeof Ge>
export const Lt = binary('lt', boolean)
export type LtOp = NodeOf<typeof Lt>
export const Le = binary('le', boolean)
export type LeOp = NodeOf<typeof Le>
export const Min = aggregate('min', a => a.operand.dtype)
export type MinOp = NodeOf<typeof Min>
export const Max = aggregate('max', a => a.operand.dtype)
export type MaxOp = NodeOf<typeof Max>

// ---------------------------------------------------------------------------
// Boolean logic ops
// ---------------------------------------------------------------------------

export const LogicalNot = unary<'not', dt.DTBoolean>('not', boolean)
export type LogicalNotOp = NodeOf<typeof LogicalNot>
export const LogicalAnd = binary<'and', dt.DTBoolean>('and', boolean)
export type LogicalAndOp = NodeOf<typeof LogicalAnd>
export const LogicalOr = binary<'or', dt.DTBoolean>('or', boolean)
export type LogicalOrOp = NodeOf<typeof LogicalOr>

// ---------------------------------------------------------------------------
// Arithmetic ops
// ---------------------------------------------------------------------------

export const Add = binary('add', highest)
export type AddOp = NodeOf<typeof Add>
export const Sub = binary('sub', highest)
export type SubOp = NodeOf<typeof Sub>
export const Mul = binary('mul', highest)
export type MulOp = NodeOf<typeof Mul>
export const Div = binary('div', highest)
export type DivOp = NodeOf<typeof Div>
export const Sum = aggregate('sum', a => a.operand.dtype)
export type SumOp = NodeOf<typeof Sum>
export const Mean = aggregate('mean', () => dt.DTFloat(64))
export type MeanOp = NodeOf<typeof Mean>

// ---------------------------------------------------------------------------
// String ops
// ---------------------------------------------------------------------------

export const Upper = unary<'upper', dt.DTString>('upper', () => dt.DTString())
export type UpperOp = NodeOf<typeof Upper>
export const Lower = unary<'lower', dt.DTString>('lower', () => dt.DTString())
export type LowerOp = NodeOf<typeof Lower>

type StringPair<Slot extends string> = { operand: IVOp<dt.DTString> } & {
    [K in Slot]: IVOp<dt.DTString>
}
function stringTest<const K extends string, const Slot extends string>(kind: K, slot: Slot) {
    return defineVOp({
        kind,
        type: (a: StringPair<Slot>) => ({
            dtype: dt.DTBoolean(),
            dshape: highestDataShape(a.operand.dshape, (a as Record<string, IVOp>)[slot]!.dshape),
        }),
    })
}
export const Contains = stringTest('contains', 'pattern')
export type ContainsOp = NodeOf<typeof Contains>
export const StartsWith = stringTest('starts_with', 'prefix')
export type StartsWithOp = NodeOf<typeof StartsWith>
export const EndsWith = stringTest('ends_with', 'suffix')
export type EndsWithOp = NodeOf<typeof EndsWith>

// ---------------------------------------------------------------------------
// Temporal ops
// ---------------------------------------------------------------------------

type TemporalDataType = dt.DTDate | dt.DTTime | dt.DTTimestamp

export const TemporalToString = defineVOp({
    kind: 'temporal_to_string',
    type: (a: Unary<TemporalDataType>, _params: { format: string }) => ({
        dtype: dt.DTString(),
        dshape: sameShape(a),
    }),
})
export type TemporalToStringOp = NodeOf<typeof TemporalToString>

// ---------------------------------------------------------------------------
// Sort keys
// ---------------------------------------------------------------------------

export type NullsOrder = 'first' | 'last'

/** A sort key: `operand` in a direction. Only valid as a key of a sort. */
export const SortKey = defineVOp({
    kind: 'sort_key',
    type: (a: Unary, _params: { direction: 'asc' | 'desc'; nulls?: NullsOrder }) => ({
        dtype: a.operand.dtype,
        dshape: sameShape(a),
    }),
})
export type SortKeyOp = NodeOf<typeof SortKey>

// ---------------------------------------------------------------------------
// BuiltinVOp — discriminated union for exhaustive compiler type-checking
// ---------------------------------------------------------------------------

export type BuiltinVOp =
    | litOps.IntLiteralOp
    | litOps.FloatLiteralOp
    | litOps.StringLiteralOp
    | litOps.BooleanLiteralOp
    | litOps.NullLiteralOp
    | litOps.TimestampLiteralOp
    | litOps.DateLiteralOp
    | litOps.TimeLiteralOp
    | litOps.IntervalLiteralOp
    | litOps.UuidLiteralOp
    // column reference
    | ColRefOp
    // generic
    | IsNotNullOp
    | IsNullOp
    | CountStarOp
    | CountOp
    // comparison ops
    | EqOp
    | GtOp
    | GeOp
    | LtOp
    | LeOp
    | MinOp
    | MaxOp
    // boolean logic ops
    | LogicalNotOp
    | LogicalAndOp
    | LogicalOrOp
    // arithmetic ops
    | AddOp
    | SubOp
    | MulOp
    | DivOp
    | SumOp
    | MeanOp
    // string ops
    | UpperOp
    | LowerOp
    | ContainsOp
    | StartsWithOp
    | EndsWithOp
    // temporal ops
    | TemporalToStringOp
    // sort keys
    | SortKeyOp
