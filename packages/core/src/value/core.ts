import { isValidDataType, type DataType } from '../datatype.js'
import { isValidDataShape, type DataShape } from '../datashape.js'
import type { IVOp } from '../ir.js'
import type { HasReq } from '../req.js'

export { type IVOp, isVOp } from '../ir.js'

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
