import { type DataType, IntoDtype } from '../datatype.js'
import * as dt from '../datatype.js'
import type { DataShape, HighestDataShape, InferDataShape, IntoDataShape } from '../datashape.js'
import * as ops from './ops.js'
import { IVOp, IVExpr, isVExpr } from './core.js'
import { REQ, type DtReq, type ReqOf } from '../req.js'
import * as cmp from './compare.js'
import { isVOp } from './core.js'
import { AcceptableJsVal, ExplicitOrInferredDtype, litOp } from './lit.js'

// ---------------------------------------------------------------------------
// Requirement tokens of arguments
// ---------------------------------------------------------------------------

/** The kind of the literal op that a JS value of type `DT` becomes. */
type LitKind<DT extends DataType> = DT extends dt.DTInt
    ? 'int_literal'
    : DT extends dt.DTFloat
      ? 'float_literal'
      : DT extends dt.DTString
        ? 'string_literal'
        : DT extends dt.DTBoolean
          ? 'boolean_literal'
          : DT extends dt.DTNull
            ? 'null_literal'
            : DT extends dt.DTTimestamp
              ? 'timestamp_literal'
              : DT extends dt.DTDate
                ? 'date_literal'
                : DT extends dt.DTTime
                  ? 'time_literal'
                  : DT extends dt.DTInterval
                    ? 'interval_literal'
                    : DT extends dt.DTUUID
                      ? 'uuid_literal'
                      : never

/** The tokens of a literal of type `DT`. */
export type LitReq<DT extends DataType> = LitKind<DT> | DtReq<DT>

/** The expression of a literal of type `DT`. */
type LitExpr<DT extends DataType> = VExpr<DT, 'scalar', LitReq<DT>>

/**
 * The tokens of an argument: those of an expression, `string` (unknown) for a bare op,
 * or those of the literal of type `DT` that a JS value becomes.
 */
type ArgReq<O, DT extends DataType> = O extends { toOp(): unknown }
    ? ReqOf<O>
    : O extends IVOp
      ? string
      : LitReq<DT>

// ---------------------------------------------------------------------------
// vOpToVExpr — wraps an IVOp in the appropriate Expr subclass
// ---------------------------------------------------------------------------

/**
 * The expression class for data type `DT`. `R` is the union of requirement tokens of the
 * expression; see {@link ReqOf}.
 */
export type VExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> = DT extends {
    typecode: 'null'
}
    ? NullExpr<DS, R>
    : DT extends { typecode: 'string' }
      ? StringExpr<DS, R>
      : DT extends dt.NumericDataType
        ? NumericExpr<DT, DS, R>
        : DT extends { typecode: 'boolean' }
          ? BooleanExpr<DS, R>
          : DT extends { typecode: 'date' }
            ? DateExpr<DS, R>
            : DT extends { typecode: 'time' }
              ? TimeExpr<DS, R>
              : DT extends { typecode: 'timestamp' }
                ? TimestampExpr<DS, R>
                : DT extends { typecode: 'uuid' }
                  ? UUIDExpr<DS, R>
                  : DT extends { typecode: 'interval' }
                    ? IntervalExpr<DS, R>
                    : DT extends { typecode: 'custom' }
                      ? GenericVExpr<DT, DS, R>
                      : never

/**
 * Wrap an op in the expression class for its data type.
 *
 * The static type comes from the type of `op` and from `R`, the requirement tokens of the
 * op tree. `R` defaults to `string`, unknown, which only the compiler checks, at runtime. To
 * have trees checked statically, an op built outside the expression API states its tokens,
 * eg `vOpToVExpr<DT, DS, '@me/abs' | ReqOf<typeof x>>(op)`.
 */
export function vOpToVExpr<DT extends DataType, DS extends DataShape, R extends string = string>(
    op: IVOp<DT, DS>,
): VExpr<DT, DS, R> {
    type Out = VExpr<DT, DS, R>
    const d = op.dtype
    if (d.typecode === 'null') return new NullExpr(op as IVOp<dt.DTNull, DS>) as Out
    if (d.typecode === 'string') return new StringExpr(op as IVOp<dt.DTString, DS>) as Out
    if (d.typecode === 'int') return new NumericExpr(op as IVOp<dt.NumericDataType, DS>) as Out
    if (d.typecode === 'float') return new NumericExpr(op as IVOp<dt.NumericDataType, DS>) as Out
    if (d.typecode === 'boolean') return new BooleanExpr(op as IVOp<dt.DTBoolean, DS>) as Out
    if (d.typecode === 'date') return new DateExpr(op as IVOp<dt.DTDate, DS>) as Out
    if (d.typecode === 'time') return new TimeExpr(op as IVOp<dt.DTTime, DS>) as Out
    if (d.typecode === 'timestamp') return new TimestampExpr(op as IVOp<dt.DTTimestamp, DS>) as Out
    if (d.typecode === 'uuid') return new UUIDExpr(op as IVOp<dt.DTUUID, DS>) as Out
    if (d.typecode === 'interval') return new IntervalExpr(op as IVOp<dt.DTInterval, DS>) as Out
    if (d.typecode === 'custom') return new GenericVExpr(op) as Out
    throw new Error(`Unsupported dtype in vOpToVExpr: ${d as never satisfies never}`)
}

/**
 * Wrap `op` in its expression class, typed as the caller's declared return type. The op
 * definitions compute the runtime type; the builder signatures state the static one.
 */
function wrap<T>(op: IVOp): T {
    return vOpToVExpr(op) as T
}

// ---------------------------------------------------------------------------
// Abstract Expression classes (public-facing API)
// ---------------------------------------------------------------------------

export abstract class BaseVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> implements IVExpr<DT, DS, R> {
    declare readonly [REQ]?: R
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

type Bool<DS extends DataShape, R extends string> = BooleanExpr<DS, R | DtReq<dt.DTBoolean>>
type Shape2<DS extends DataShape, O extends IntoDataShape> = HighestDataShape<
    [DS, InferDataShape<O>]
>

export class GenericVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends BaseVExpr<DT, DS, R> {
    isNotNull(): Bool<DS, R | 'is_not_null'> {
        return wrap(ops.IsNotNull.make({ operand: this.toOp() }, {}))
    }

    isNull(): Bool<DS, R | 'is_null'> {
        return wrap(ops.IsNull.make({ operand: this.toOp() }, {}))
    }

    eq<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'eq' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Eq.make({ left: this.toOp(), right: op }, {}))
    }
    gt<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'gt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Gt.make({ left: this.toOp(), right: op }, {}))
    }
    ge<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'ge' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Ge.make({ left: this.toOp(), right: op }, {}))
    }
    lt<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'lt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Lt.make({ left: this.toOp(), right: op }, {}))
    }
    le<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'le' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Le.make({ left: this.toOp(), right: op }, {}))
    }
    count(): NumericExpr<dt.DTInt<64>, 'scalar', R | 'count' | DtReq<dt.DTInt>> {
        return wrap(ops.Count.make({ operand: this.toOp() }, {}))
    }
    min(): VExpr<DT, 'scalar', R | 'min'> {
        return wrap(ops.Min.make({ operand: this.toOp() }, {}))
    }
    max(): VExpr<DT, 'scalar', R | 'max'> {
        return wrap(ops.Max.make({ operand: this.toOp() }, {}))
    }
    desc(opts?: { nulls?: ops.NullsOrder }): SortExpr<R | 'sort_key'> {
        return new SortExpr(this, 'desc', opts?.nulls)
    }
    asc(opts?: { nulls?: ops.NullsOrder }): SortExpr<R | 'sort_key'> {
        return new SortExpr(this, 'asc', opts?.nulls)
    }
}

export class NullExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTNull, DS, R> {}

// ---------------------------------------------------------------------------
// Numeric expressions (int32, int64, float32, float64)
// ---------------------------------------------------------------------------

type NumArg = number | IVExpr<dt.NumericDataType, any>
type Arith<
    DT extends dt.NumericDataType,
    DS extends DataShape,
    R extends string,
    K extends string,
    O extends NumArg,
> = NumericExpr<
    dt.HighestDataType<[DT, ops.ValueDtype<O>]>,
    HighestDataShape<[DS, InferDataShape<O>]>,
    R | K | ArgReq<O, ops.ValueDtype<O>> | DtReq<dt.HighestDataType<[DT, ops.ValueDtype<O>]>>
>

export class NumericExpr<
    DT extends dt.NumericDataType = dt.NumericDataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<DT, DS, R> {
    add<O extends NumArg>(other: O): Arith<DT, DS, R, 'add', O> {
        return wrap(ops.Add.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    sub<O extends NumArg>(other: O): Arith<DT, DS, R, 'sub', O> {
        return wrap(ops.Sub.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    mul<O extends NumArg>(other: O): Arith<DT, DS, R, 'mul', O> {
        return wrap(ops.Mul.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    div<O extends NumArg>(other: O): Arith<DT, DS, R, 'div', O> {
        return wrap(ops.Div.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    sum(): NumericExpr<DT, 'scalar', R | 'sum'> {
        return wrap(ops.Sum.make({ operand: this.toOp() }, {}))
    }
    mean(): NumericExpr<dt.DTFloat<64>, 'scalar', R | 'mean' | DtReq<dt.DTFloat>> {
        return wrap(ops.Mean.make({ operand: this.toOp() }, {}))
    }
}

// ---------------------------------------------------------------------------
// String expressions
// ---------------------------------------------------------------------------

type StrTest<
    DS extends DataShape,
    R extends string,
    K extends string,
    O extends IntoDataShape,
> = Bool<HighestDataShape<[DS, InferDataShape<O>]>, R | K | ArgReq<O, dt.DTString>>

export class StringExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTString, DS, R> {
    upper(): StringExpr<DS, R | 'upper'> {
        return wrap(ops.Upper.make({ operand: this.toOp() }, {}))
    }
    lower(): StringExpr<DS, R | 'lower'> {
        return wrap(ops.Lower.make({ operand: this.toOp() }, {}))
    }
    contains<O extends IntoValueOfType<'string', any>>(pattern: O): StrTest<DS, R, 'contains', O> {
        const op = intoValueOfType(pattern, dt.DTString())
        return wrap(ops.Contains.make({ operand: this.toOp(), pattern: op }, {}))
    }
    startsWith<O extends IntoValueOfType<'string', any>>(
        prefix: O,
    ): StrTest<DS, R, 'starts_with', O> {
        const op = intoValueOfType(prefix, dt.DTString())
        return wrap(ops.StartsWith.make({ operand: this.toOp(), prefix: op }, {}))
    }
    endsWith<O extends IntoValueOfType<'string', any>>(suffix: O): StrTest<DS, R, 'ends_with', O> {
        const op = intoValueOfType(suffix, dt.DTString())
        return wrap(ops.EndsWith.make({ operand: this.toOp(), suffix: op }, {}))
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

type BoolArg = boolean | IVExpr<dt.DTBoolean, any>

export class BooleanExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTBoolean, DS, R> {
    and<O extends BoolArg>(
        other: O,
    ): Bool<HighestDataShape<[DS, InferDataShape<O>]>, R | 'and' | ArgReq<O, dt.DTBoolean>> {
        return wrap(ops.LogicalAnd.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    or<O extends BoolArg>(
        other: O,
    ): Bool<HighestDataShape<[DS, InferDataShape<O>]>, R | 'or' | ArgReq<O, dt.DTBoolean>> {
        return wrap(ops.LogicalOr.make({ left: this.toOp(), right: ops.toOpValue(other) }, {}))
    }
    not(): Bool<DS, R | 'not'> {
        return wrap(ops.LogicalNot.make({ operand: this.toOp() }, {}))
    }
}

// ---------------------------------------------------------------------------
// Temporal expressions
// ---------------------------------------------------------------------------

type ToString<DS extends DataShape, R extends string> = StringExpr<
    DS,
    R | 'temporal_to_string' | DtReq<dt.DTString>
>

export class DateExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTDate, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp() }, { format }))
    }
}

export class TimeExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTTime, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp() }, { format }))
    }
}

export class TimestampExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTTimestamp, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp() }, { format }))
    }
}

export class IntervalExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTInterval, DS, R> {}

// ---------------------------------------------------------------------------
// UUID expressions
// ---------------------------------------------------------------------------

export class UUIDExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTUUID, DS, R> {}

/** A reference to the column `name` of type `dtype`, outside any relation. */
export function col<N extends string, DT extends IntoDtype>(
    name: N,
    dtype: DT,
): VExpr<dt.InferDtype<DT>, 'columnar', 'col_ref' | DtReq<dt.InferDtype<DT>>> {
    return wrap(ops.ColRef.make({}, { name, dtype: dt.dtype(dtype) }))
}

// ---------------------------------------------------------------------------
// SortExpr — sort key with direction (public-facing)
// ---------------------------------------------------------------------------

export class SortExpr<R extends string = string> {
    declare readonly [REQ]?: R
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

type Int64Scalar<R extends string> = NumericExpr<dt.DTInt<64>, 'scalar', R | DtReq<dt.DTInt>>

/**
 * With no argument, counts the number of rows, analogous to SQL's COUNT(*).
 * With an expression, counts its non-null values, analogous to SQL's COUNT(x). Equivalent to `expr.count()`.
 * Returns an int64 scalar expression.
 */
export function count(): Int64Scalar<'count_star'>
export function count<E extends IVExpr>(expr: E): Int64Scalar<'count' | ReqOf<E>>
export function count(expr?: IVExpr): Int64Scalar<string> {
    if (expr === undefined) return wrap(ops.CountStar.make({}, {}))
    return wrap(ops.Count.make({ operand: expr.toOp() }, {}))
}

/**
 * Sums a numeric expression. Analogous to SQL's SUM(x). Equivalent to `expr.sum()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function sum<DT extends dt.NumericDataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): NumericExpr<DT, 'scalar', 'sum' | ReqOf<E>> {
    return wrap(ops.Sum.make({ operand: expr.toOp() }, {}))
}

/**
 * Averages a numeric expression. Analogous to SQL's AVG(x). Equivalent to `expr.mean()`.
 * Returns a float64 scalar expression.
 */
export function mean<E extends IVExpr<dt.NumericDataType>>(
    expr: E,
): NumericExpr<dt.DTFloat<64>, 'scalar', 'mean' | ReqOf<E> | DtReq<dt.DTFloat>> {
    return wrap(ops.Mean.make({ operand: expr.toOp() }, {}))
}

/**
 * The minimum value of an expression. Analogous to SQL's MIN(x). Equivalent to `expr.min()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function min<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): VExpr<DT, 'scalar', 'min' | ReqOf<E>> {
    return wrap(ops.Min.make({ operand: expr.toOp() }, {}))
}

/**
 * The maximum value of an expression. Analogous to SQL's MAX(x). Equivalent to `expr.max()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function max<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): VExpr<DT, 'scalar', 'max' | ReqOf<E>> {
    return wrap(ops.Max.make({ operand: expr.toOp() }, {}))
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
>(value: JS, dtype?: DT): LitExpr<ExplicitOrInferredDtype<JS, NoInfer<DT>>> {
    return wrap(litOp(value, dtype))
}
