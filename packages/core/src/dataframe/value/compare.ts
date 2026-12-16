import * as dt from '../../ir/datatype.js'
import { isVOp, type IVOp } from '../../ir/ir.js'
import * as core from './core.js'
import { AcceptableJsVal, LiteralValueCoercibleTo, litOp } from '../../ir/ops/lit.js'

/** Given a datatype, what are the datatypes that are comparable to it eg with .eq() */
export type DtypesComparableTo<DT extends dt.DataType> = DT extends dt.DTString
    ? dt.DTString
    : DT extends dt.NumericDataType
      ? dt.NumericDataType
      : DT extends dt.DTBoolean
        ? dt.DTBoolean
        : DT extends dt.DTDate
          ? dt.DTDate
          : DT extends dt.DTTime
            ? dt.DTTime
            : DT extends dt.DTTimestamp
              ? dt.DTTimestamp
              : DT extends dt.DTUUID
                ? dt.DTUUID
                : DT extends dt.DTInterval
                  ? dt.DTInterval
                  : never

export type IsComparable<DT1 extends dt.DataType, DT2 extends dt.DataType> =
    DtypesComparableTo<DT1> extends DT2 ? true : DtypesComparableTo<DT2> extends DT1 ? true : false

export function isComparable<DT1 extends dt.DataType, DT2 extends dt.DataType>(
    dtypeA: DT1,
    dtypeB: DT2,
): IsComparable<DT1, DT2> {
    if (dtypeA.typecode === dtypeB.typecode) {
        return true as IsComparable<DT1, DT2>
    }
    const numeric = ['int', 'float', 'decimal']
    const aIsNumeric = numeric.includes(dtypeA.typecode)
    const bIsNumeric = numeric.includes(dtypeB.typecode)
    if (aIsNumeric && bIsNumeric) {
        return true as IsComparable<DT1, DT2>
    }
    return false as IsComparable<DT1, DT2>
}

/**
 * The datatypes that have an order, eg for `.gt()`, `.min()` and sorting. Intervals have none,
 * since how long one is depends on the date it is added to: 1 month may be longer or shorter
 * than 30 days. Lists have none, since backends order them differently.
 */
export type OrderableDataType = Exclude<dt.DataType, dt.DTInterval | dt.DTList>

/** What `.gt()` and the like accept: what `.eq()` does, or `never` for a type with no order. */
export type IntoValueOrderableTo<TargetDT extends dt.DataType> = TargetDT extends
    | dt.DTInterval
    | dt.DTList
    ? never
    : IntoValueComparableTo<TargetDT>

export type IntoValueComparableTo<TargetDT extends dt.DataType> =
    | LiteralValueCoercibleTo<TargetDT>
    | core.IVExpr<DtypesComparableTo<TargetDT>, any>
    | IVOp<DtypesComparableTo<TargetDT>, any>

/** Given a target dtype and an IntoValue, coerce the value into a type that is comparable to the dtype */
export function coerceToComparable<
    TargetDT extends dt.DataType,
    Value extends IntoValueComparableTo<TargetDT>,
>(target: TargetDT, value: Value): IVOp<DtypesComparableTo<TargetDT>, core.InferDataShape<Value>> {
    if (core.isVExpr(value)) {
        const valueDtype = value.dtype()
        if (isComparable(target, valueDtype)) {
            return value.toOp() as IVOp<DtypesComparableTo<TargetDT>, any>
        } else {
            throw new Error(
                `Cannot compare value of type ${JSON.stringify(valueDtype)} to target type ${JSON.stringify(target)}`,
            )
        }
    }
    if (isVOp(value)) {
        const valueDtype = value.dtype
        if (isComparable(target, valueDtype)) {
            return value as IVOp<DtypesComparableTo<TargetDT>, any>
        } else {
            throw new Error(
                `Cannot compare value of type ${JSON.stringify(valueDtype)} to target type ${JSON.stringify(target)}`,
            )
        }
    }
    return litOp(value as unknown as AcceptableJsVal<TargetDT>, target) as unknown as IVOp<
        DtypesComparableTo<TargetDT>,
        core.InferDataShape<Value>
    >
}
