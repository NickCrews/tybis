import {
    isValidDataType,
    type DataType,
    type InferDtype,
    type InferDtypeFromJs,
    type InferrableJsType,
    type IntoDtype,
} from '../../ir/datatype.js'
import { isValidDataShape, type DataShape } from '../../ir/datashape.js'
import { isVOp, type IVOp } from '../../ir/ir.js'
import { litOp, type IntervalParts } from '../../ir/ops/lit.js'
import type { HasReq } from '../../ir/req.js'

/**
 * A value expression: the user-facing wrapper around an {@link IVOp}, with methods such as
 * `.add()` or `.upper()` that depend on its data type.
 */
export interface IVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends HasReq<R> {
    /** The {@link DataType} of this expression. */
    dtype(): DT
    /** The {@link DataShape} of this expression, which can be 'scalar' or 'columnar'. */
    dshape(): DS
    /** The op this expression wraps. */
    toOp(): IVOp<DT, DS>
}

/**
 * Whether `obj` satisfies {@link IVExpr}: `dtype()` returns a valid DataType, `dshape()` returns
 * a valid DataShape, and it has a `toOp()` method.
 */
export function isVExpr(obj: any): obj is IVExpr {
    if (!obj || typeof obj !== 'object') {
        return false
    }
    const hasProperDtype =
        'dtype' in obj && typeof obj.dtype === 'function' && isValidDataType(obj.dtype())
    const hasProperDshape =
        'dshape' in obj && typeof obj.dshape === 'function' && isValidDataShape(obj.dshape())
    const hasToOp = 'toOp' in obj && typeof obj.toOp === 'function'
    return hasProperDtype && hasProperDshape && hasToOp
}

/** Something with a data shape: a shape itself, an expression, an op, or a JS value (a scalar). */
export type IntoDataShape =
    | DataShape
    | IVExpr<any, any>
    | IVOp<any, any>
    | InferrableJsType
    | IntervalParts
    | bigint

export type InferDataShape<T extends IntoDataShape> = T extends DataShape
    ? T
    : T extends IVExpr<any, infer DS>
      ? DS
      : T extends IVOp<any, infer DS>
        ? DS
        : T extends InferrableJsType | IntervalParts | bigint
          ? 'scalar'
          : never

/** The data type of a value given as an expression, op, dtype or JS value. */
export type ValueDtype<T extends InferrableJsType | IVExpr | IntoDtype> = T extends InferrableJsType
    ? InferDtypeFromJs<T>
    : T extends IVExpr<infer D, any>
      ? D
      : T extends IntoDtype
        ? InferDtype<T>
        : never

/** Convert an expression, op, or JS value to an op. */
export function toOpValue<T extends IVExpr | IVOp | InferrableJsType>(
    exprOrJs: T,
): IVOp<ValueDtype<T>, InferDataShape<T>> {
    if (isVOp(exprOrJs)) {
        return exprOrJs as any
    } else if (isVExpr(exprOrJs)) {
        return exprOrJs.toOp() as any
    } else {
        return litOp(exprOrJs as InferrableJsType) as any
    }
}
