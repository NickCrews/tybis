import { type DataType, IntoDtype } from '../datatype.js'
import * as dt from '../datatype.js'
import type { DataShape, HighestDataShape, InferDataShape } from '../datashape.js'
import * as ops from './ops.js'
import { IVOp, IVExpr, isVExpr } from './core.js'
import * as cmp from './compare.js'
import { isVOp } from './core.js'
import { AcceptableJsVal, litOp } from './lit.js'

/** Wrap `op` with its static type. The op definitions compute types at runtime; this states them statically. */
function wrap<DT extends DataType, DS extends DataShape>(op: IVOp): VExpr<DT, DS> {
    return vOpToVExpr(op as IVOp<DT, DS>)
}

// ---------------------------------------------------------------------------
// opToExpr — wraps an IVOp in the appropriate Expr subclass
// ---------------------------------------------------------------------------

export type VExpr<DT extends DataType = DataType, DS extends DataShape = DataShape> = DT extends {
    typecode: 'null'
}
    ? NullExpr<DS>
    : DT extends { typecode: 'string' }
      ? StringExpr<DS>
      : DT extends dt.NumericDataType
        ? NumericExpr<DT, DS>
        : DT extends { typecode: 'boolean' }
          ? BooleanExpr<DS>
          : DT extends { typecode: 'date' }
            ? DateExpr<DS>
            : DT extends { typecode: 'time' }
              ? TimeExpr<DS>
              : DT extends { typecode: 'timestamp' }
                ? TimestampExpr<DS>
                : DT extends { typecode: 'uuid' }
                  ? UUIDExpr<DS>
                  : DT extends { typecode: 'interval' }
                    ? IntervalExpr<DS>
                    : never

export function vOpToVExpr<DT extends DataType, DS extends DataShape>(
    op: IVOp<DT, DS>,
): VExpr<DT, DS> {
    const d = op.dtype
    if (d.typecode === 'null') return new NullExpr(op as IVOp<dt.DTNull, DS>) as VExpr<DT, DS>
    if (d.typecode === 'string') return new StringExpr(op as IVOp<dt.DTString, DS>) as VExpr<DT, DS>
    if (d.typecode === 'int')
        return new NumericExpr(op as IVOp<dt.NumericDataType, DS>) as VExpr<DT, DS>
    if (d.typecode === 'float')
        return new NumericExpr(op as IVOp<dt.NumericDataType, DS>) as VExpr<DT, DS>
    if (d.typecode === 'boolean')
        return new BooleanExpr(op as IVOp<dt.DTBoolean, DS>) as VExpr<DT, DS>
    if (d.typecode === 'date') return new DateExpr(op as IVOp<dt.DTDate, DS>) as VExpr<DT, DS>
    if (d.typecode === 'time') return new TimeExpr(op as IVOp<dt.DTTime, DS>) as VExpr<DT, DS>
    if (d.typecode === 'timestamp')
        return new TimestampExpr(op as IVOp<dt.DTTimestamp, DS>) as VExpr<DT, DS>
    if (d.typecode === 'uuid') return new UUIDExpr(op as IVOp<dt.DTUUID, DS>) as VExpr<DT, DS>
    if (d.typecode === 'interval')
        return new IntervalExpr(op as IVOp<dt.DTInterval, DS>) as VExpr<DT, DS>
    if (d.typecode === 'custom') return new GenericVExpr(op) as VExpr<DT, DS>
    throw new Error(`Unsupported dtype in opToExpr: ${d as never satisfies never}`)
}

// ---------------------------------------------------------------------------
// Abstract Expression classes (public-facing API)
// ---------------------------------------------------------------------------

export abstract class BaseVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
> implements IVExpr<DT, DS> {
    constructor(private readonly _op: IVOp<DT, DS>) {}
    dtype(): DT {
        return this._op.dtype
    }
    dshape(): DS {
        return this._op.dshape
    }
    toOp() {
        return this._op
    }
}

export class GenericVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
> extends BaseVExpr<DT, DS> {
    isNotNull() {
        return wrap<dt.DTBoolean, DS>(ops.IsNotNull.make({ operand: this.toOp() }, {}))
    }

    isNull() {
        return wrap<dt.DTBoolean, DS>(ops.IsNull.make({ operand: this.toOp() }, {}))
    }

    eq<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Eq.make({ left: this.toOp(), right: op }, {}),
        )
    }
    gt<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Gt.make({ left: this.toOp(), right: op }, {}),
        )
    }
    ge<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Ge.make({ left: this.toOp(), right: op }, {}),
        )
    }
    lt<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Lt.make({ left: this.toOp(), right: op }, {}),
        )
    }
    le<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Le.make({ left: this.toOp(), right: op }, {}),
        )
    }
    count() {
        return wrap<dt.DTInt<64>, 'scalar'>(ops.Count.make({ operand: this.toOp() }, {}))
    }
    min() {
        return wrap<DT, 'scalar'>(ops.Min.make({ operand: this.toOp() }, {}))
    }
    max() {
        return wrap<DT, 'scalar'>(ops.Max.make({ operand: this.toOp() }, {}))
    }
    desc(opts?: { nulls?: ops.NullsOrder }) {
        return new SortExpr(this, 'desc', opts?.nulls)
    }
    asc(opts?: { nulls?: ops.NullsOrder }) {
        return new SortExpr(this, 'asc', opts?.nulls)
    }
}

export class NullExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTNull, DS> {
    // no methods yet, but could add null-specific things here if desired
}

// ---------------------------------------------------------------------------
// Numeric expressions (int32, int64, float32, float64)
// ---------------------------------------------------------------------------

export class NumericExpr<
    DT extends dt.NumericDataType = dt.NumericDataType,
    DS extends DataShape = DataShape,
> extends GenericVExpr<DT, DS> {
    add<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return wrap<
            dt.HighestDataType<[DT, ops.ValueDtype<O>]>,
            HighestDataShape<[DS, InferDataShape<O>]>
        >(ops.Add.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    sub<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return wrap<
            dt.HighestDataType<[DT, ops.ValueDtype<O>]>,
            HighestDataShape<[DS, InferDataShape<O>]>
        >(ops.Sub.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    mul<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return wrap<
            dt.HighestDataType<[DT, ops.ValueDtype<O>]>,
            HighestDataShape<[DS, InferDataShape<O>]>
        >(ops.Mul.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    div<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return wrap<
            dt.HighestDataType<[DT, ops.ValueDtype<O>]>,
            HighestDataShape<[DS, InferDataShape<O>]>
        >(ops.Div.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    sum() {
        return wrap<DT, 'scalar'>(ops.Sum.make({ operand: this.toOp() }, {}))
    }
    mean() {
        return wrap<dt.DTFloat<64>, 'scalar'>(ops.Mean.make({ operand: this.toOp() }, {}))
    }
}

// ---------------------------------------------------------------------------
// String expressions
// ---------------------------------------------------------------------------

export class StringExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTString, DS> {
    upper() {
        return wrap<dt.DTString, DS>(ops.Upper.make({ operand: this.toOp() }, {}))
    }
    lower() {
        return wrap<dt.DTString, DS>(ops.Lower.make({ operand: this.toOp() }, {}))
    }
    contains<O extends IntoValueOfType<'string', any>>(pattern: O) {
        const op = intoValueOfType(pattern, dt.DTString())
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.Contains.make({ operand: this.toOp(), pattern: op }, {}),
        )
    }
    startsWith<O extends IntoValueOfType<'string', any>>(prefix: O) {
        const op = intoValueOfType(prefix, dt.DTString())
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.StartsWith.make({ operand: this.toOp(), prefix: op }, {}),
        )
    }
    endsWith<O extends IntoValueOfType<'string', any>>(suffix: O) {
        const op = intoValueOfType(suffix, dt.DTString())
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.EndsWith.make({ operand: this.toOp(), suffix: op }, {}),
        )
    }
}
type IntoValueOfType<DT extends dt.IntoDtype, DS extends DataShape = DataShape> =
    | AcceptableJsVal<DT>
    | IVExpr<dt.InferDtype<DT>, DS>
    | IVOp<dt.InferDtype<DT>, DS, any>

function intoValueOfType<TargetDT extends dt.IntoDtype, T extends IntoValueOfType<TargetDT, any>>(
    value: T,
    targetDtype: TargetDT,
): IVOp<dt.InferDtype<TargetDT>, InferDataShape<T>> {
    const target = dt.dtype(targetDtype)
    let vop: IVOp<any, any>
    if (isVOp(value)) {
        vop = value
    } else if (isVExpr(value)) {
        vop = value.toOp()
    } else {
        vop = litOp(value as any, targetDtype)
    }
    const vtype = vop.dtype
    if (dt.eq(vtype, target)) {
        return vop as IVOp<dt.InferDtype<TargetDT>, InferDataShape<T>>
    } else {
        throw new Error(
            `Expected a value of type ${JSON.stringify(targetDtype)}, but got an IVOp with dtype ${JSON.stringify(vtype)}`,
        )
    }
}

// ---------------------------------------------------------------------------
// Boolean expressions
// ---------------------------------------------------------------------------

export class BooleanExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTBoolean, DS> {
    and<O extends boolean | IVExpr<dt.DTBoolean, any>>(other: O) {
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.LogicalAnd.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}),
        )
    }
    or<O extends boolean | IVExpr<dt.DTBoolean, any>>(other: O) {
        return wrap<dt.DTBoolean, HighestDataShape<[DS, InferDataShape<O>]>>(
            ops.LogicalOr.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}),
        )
    }
    not() {
        return wrap<dt.DTBoolean, DS>(ops.LogicalNot.make({ operand: this.toOp() }, {}))
    }
}

// ---------------------------------------------------------------------------
// Date expressions
// ---------------------------------------------------------------------------

export class DateExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTDate, DS> {
    toString(format: string) {
        return wrap<dt.DTString, DS>(
            ops.TemporalToString.make({ operand: this.toOp() }, { format }),
        )
    }
}

// ---------------------------------------------------------------------------
// Time expressions
// ---------------------------------------------------------------------------

export class TimeExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTTime, DS> {
    toString(format: string) {
        return wrap<dt.DTString, DS>(
            ops.TemporalToString.make({ operand: this.toOp() }, { format }),
        )
    }
}

export class TimestampExpr<DS extends DataShape = DataShape> extends GenericVExpr<
    dt.DTTimestamp,
    DS
> {
    toString(format: string) {
        return wrap<dt.DTString, DS>(
            ops.TemporalToString.make({ operand: this.toOp() }, { format }),
        )
    }
}

export class IntervalExpr<DS extends DataShape = DataShape> extends GenericVExpr<
    dt.DTInterval,
    DS
> {
    // could add interval-specific methods here, e.g. to extract components like years, months, etc.
}

// ---------------------------------------------------------------------------
// UUID expressions
// ---------------------------------------------------------------------------

export class UUIDExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTUUID, DS> {
    // no methods yet, but could add things like uuidv4(), etc.
}

export function col<N extends string, DT extends IntoDtype>(name: N, dtype: DT) {
    return wrap<dt.InferDtype<DT>, 'columnar'>(
        ops.ColRef.make({}, { name, dtype: dt.dtype(dtype) }),
    )
}

// ---------------------------------------------------------------------------
// SortExpr — sort key with direction (public-facing)
// ---------------------------------------------------------------------------

export class SortExpr {
    constructor(
        readonly expr: BaseVExpr,
        readonly direction: 'asc' | 'desc',
        readonly nulls?: ops.NullsOrder,
    ) {}
    /** The `sort_key` op for this key. */
    toOp(): ops.SortKeyOp {
        return ops.SortKey.make(
            { operand: this.expr.toOp() },
            this.nulls === undefined
                ? { direction: this.direction }
                : { direction: this.direction, nulls: this.nulls },
        )
    }
}

// ---------------------------------------------------------------------------
// Factory functions
// ---------------------------------------------------------------------------

/**
 * With no argument, counts the number of rows, analogous to SQL's COUNT(*).
 * With an expression, counts its non-null values, analogous to SQL's COUNT(x). Equivalent to `expr.count()`.
 * Returns an int64 scalar expression.
 */
export function count(expr?: IVExpr) {
    if (expr === undefined) return wrap<dt.DTInt<64>, 'scalar'>(ops.CountStar.make({}, {}))
    return wrap<dt.DTInt<64>, 'scalar'>(ops.Count.make({ operand: expr.toOp() }, {}))
}

/**
 * Sums a numeric expression. Analogous to SQL's SUM(x). Equivalent to `expr.sum()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function sum<DT extends dt.NumericDataType>(expr: IVExpr<DT>) {
    return wrap<DT, 'scalar'>(ops.Sum.make({ operand: expr.toOp() }, {}))
}

/**
 * Averages a numeric expression. Analogous to SQL's AVG(x). Equivalent to `expr.mean()`.
 * Returns a float64 scalar expression.
 */
export function mean(expr: IVExpr<dt.NumericDataType>) {
    return wrap<dt.DTFloat<64>, 'scalar'>(ops.Mean.make({ operand: expr.toOp() }, {}))
}

/**
 * The minimum value of an expression. Analogous to SQL's MIN(x). Equivalent to `expr.min()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function min<DT extends DataType>(expr: IVExpr<DT>) {
    return wrap<DT, 'scalar'>(ops.Min.make({ operand: expr.toOp() }, {}))
}

/**
 * The maximum value of an expression. Analogous to SQL's MAX(x). Equivalent to `expr.max()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function max<DT extends DataType>(expr: IVExpr<DT>) {
    return wrap<DT, 'scalar'>(ops.Max.make({ operand: expr.toOp() }, {}))
}

/**
 * Create a scalar value expression that represents a single literal value, eg `ty.lit(42)` or `ty.lit("hello")`.
 *
 * The dtype can be inferred from the value, or explicitly provided if needed.
 *
 * Note how `ty.lit("name")` represents a string literal value, which is different from `myrelation.cols.name`, which represents a reference to a column named "name".
 *
 * @param value The literal value to use.
 * @param dtype The optional data type of the literal. If not provided, it will be inferred from the value.
 * @returns A VExpr representing the literal value.
 */
export function lit<
    JS extends AcceptableJsVal<DT>,
    DT extends dt.IntoDtype | undefined = undefined,
>(value: JS, dtype?: DT) {
    const op = litOp(value, dtype)
    return vOpToVExpr(op)
}
