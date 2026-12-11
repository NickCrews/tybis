import { type DataType, IntoDtype } from '../datatype.js'
import * as dt from '../datatype.js'
import type { DataShape, InferDataShape } from '../datashape.js'
import * as ops from './ops.js'
import { IVOp, IVExpr, IsVExprSymbol, isVExpr } from './core.js'
import * as cmp from './compare.js'
import { isVOp } from './core.js'
import { registerVOpToVExpr } from './base-op.js'
import { AcceptableJsVal, litOp } from './lit.js'
import type { IROp } from '../relation/irop.js'
import type { Schema } from '../relation/schema.js'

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
    const d = op.dtype()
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
registerVOpToVExpr(vOpToVExpr)

// ---------------------------------------------------------------------------
// Abstract Expression classes (public-facing API)
// ---------------------------------------------------------------------------

export abstract class BaseVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
> implements IVExpr<DT, DS> {
    constructor(private readonly _op: IVOp<DT, DS>) {}
    [IsVExprSymbol] = true as const
    dtype() {
        return this._op.dtype()
    }
    dshape() {
        return this._op.dshape()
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
        return vOpToVExpr(new ops.IsNotNullOp(this.toOp()))
    }

    isNull() {
        return vOpToVExpr(new ops.IsNullOp(this.toOp()))
    }

    eq<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return vOpToVExpr(new ops.EqOp(this.toOp(), op))
    }
    gt<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return vOpToVExpr(new ops.GtOp(this.toOp(), op))
    }
    ge<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return vOpToVExpr(new ops.GeOp(this.toOp(), op))
    }
    lt<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return vOpToVExpr(new ops.LtOp(this.toOp(), op))
    }
    le<O extends cmp.IntoValueComparableTo<DT>>(other: O) {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return vOpToVExpr(new ops.LeOp(this.toOp(), op))
    }
    count(): AggregateExpr<dt.DTInt<64>> {
        return aggregateExpr(new ops.CountOp(this.toOp()))
    }
    min(): AggregateExpr<DT> {
        return aggregateExpr(new ops.MinOp(this.toOp()))
    }
    max(): AggregateExpr<DT> {
        return aggregateExpr(new ops.MaxOp(this.toOp()))
    }
    /**
     * Whether this value equals any value of `subquery`, a relation with one column of a comparable dtype.
     * Compiles to SQL's `IN (subquery)`, so it is null, not false, when nothing matches and the subquery holds a null;
     * `.not()` of it then drops the row. {@link Relation.antiJoin} has no such case.
     * @example orders.filter(r => r.customer_id.isIn(vips.select({ id: true })))
     */
    isIn<Sub extends SubqueryLike>(
        subquery: Sub & InSubqueryCheck<Sub['schema'], DT>,
    ): BooleanExpr<DS> {
        const sch = subquery.schema
        const names = Object.keys(sch)
        if (names.length !== 1) {
            throw new Error(
                `isIn() needs a relation with exactly one column, got ${names.length}: ${names.join(', ')}`,
            )
        }
        if (!cmp.isComparable(this.dtype(), sch[names[0]!]!)) {
            throw new Error(
                `isIn(): cannot compare ${JSON.stringify(this.dtype())} to ${JSON.stringify(sch[names[0]!])}`,
            )
        }
        return vOpToVExpr(new ops.InSubqueryOp(this.toOp(), subquery._op)) as BooleanExpr<DS>
    }
    desc(opts?: { nulls?: ops.NullsOrder }) {
        return new SortExpr(this, 'desc', opts?.nulls)
    }
    asc(opts?: { nulls?: ops.NullsOrder }) {
        return new SortExpr(this, 'asc', opts?.nulls)
    }
}

/** Anything that holds a relational op and its schema, eg a {@link Relation}. */
export interface SubqueryLike {
    readonly _op: IROp
    readonly schema: Schema
}

/** Whether `S` has exactly one key. */
export type IsOneColumn<S> = [keyof S] extends [never]
    ? false
    : { [K in keyof S]: [Exclude<keyof S, K>] extends [never] ? true : false }[keyof S]

/** `unknown` when `S` is one column comparable to `DT`; otherwise a type that names the problem. */
type InSubqueryCheck<S extends Schema, DT extends DataType> =
    IsOneColumn<S> extends true
        ? S[keyof S] extends cmp.DtypesComparableTo<DT>
            ? unknown
            : { 'isIn(): the subquery column is not comparable to this value': never }
        : { 'isIn() needs a relation with exactly one column': never }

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
        return vOpToVExpr(new ops.AddOp(this.toOp(), ops.toOpValue(other)))
    }
    sub<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return vOpToVExpr(new ops.SubOp(this.toOp(), ops.toOpValue(other)))
    }
    mul<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return vOpToVExpr(new ops.MulOp(this.toOp(), ops.toOpValue(other)))
    }
    div<O extends number | IVExpr<dt.NumericDataType, any>>(other: O) {
        return vOpToVExpr(new ops.DivOp(this.toOp(), ops.toOpValue(other)))
    }
    sum(): AggregateExpr<DT> {
        return aggregateExpr(new ops.SumOp(this.toOp()))
    }
    mean(): AggregateExpr<dt.DTFloat<64>> {
        return aggregateExpr(new ops.MeanOp(this.toOp()))
    }
}

// ---------------------------------------------------------------------------
// String expressions
// ---------------------------------------------------------------------------

export class StringExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTString, DS> {
    upper() {
        return vOpToVExpr(new ops.UpperOp(this.toOp()))
    }
    lower() {
        return vOpToVExpr(new ops.LowerOp(this.toOp()))
    }
    contains<O extends IntoValueOfType<'string', any>>(pattern: O) {
        const op = intoValueOfType(pattern, dt.DTString())
        return vOpToVExpr(new ops.ContainsOp(this.toOp(), op))
    }
    startsWith<O extends IntoValueOfType<'string', any>>(prefix: O) {
        const op = intoValueOfType(prefix, dt.DTString())
        return vOpToVExpr(new ops.StartsWithOp(this.toOp(), op))
    }
    endsWith<O extends IntoValueOfType<'string', any>>(suffix: O) {
        const op = intoValueOfType(suffix, dt.DTString())
        return vOpToVExpr(new ops.EndsWithOp(this.toOp(), op))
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
    const vtype = vop.dtype()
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
        return vOpToVExpr(new ops.LogicalAndOp(this.toOp(), ops.toOpValue(other)))
    }
    or<O extends boolean | IVExpr<dt.DTBoolean, any>>(other: O) {
        return vOpToVExpr(new ops.LogicalOrOp(this.toOp(), ops.toOpValue(other)))
    }
    not() {
        return vOpToVExpr(new ops.LogicalNotOp(this.toOp()))
    }
}

// ---------------------------------------------------------------------------
// Date expressions
// ---------------------------------------------------------------------------

export class DateExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTDate, DS> {
    toString(format: string) {
        return vOpToVExpr(new ops.TemporalToStringOp(this.toOp(), format))
    }
}

// ---------------------------------------------------------------------------
// Time expressions
// ---------------------------------------------------------------------------

export class TimeExpr<DS extends DataShape = DataShape> extends GenericVExpr<dt.DTTime, DS> {
    toString(format: string) {
        return vOpToVExpr(new ops.TemporalToStringOp(this.toOp(), format))
    }
}

export class TimestampExpr<DS extends DataShape = DataShape> extends GenericVExpr<
    dt.DTTimestamp,
    DS
> {
    toString(format: string) {
        return vOpToVExpr(new ops.TemporalToStringOp(this.toOp(), format))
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
    const op = new ops.ColRefOp(name, dtype)
    return vOpToVExpr(op)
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
    toSortSpec() {
        return new ops.SortSpec(this.expr.toOp(), this.direction, this.nulls)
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
export function count(expr?: IVExpr): AggregateExpr<dt.DTInt<64>> {
    if (expr === undefined) return aggregateExpr(new ops.CountStarOp())
    return aggregateExpr(new ops.CountOp(expr.toOp()))
}

/**
 * Sums a numeric expression. Analogous to SQL's SUM(x). Equivalent to `expr.sum()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function sum<DT extends dt.NumericDataType>(expr: IVExpr<DT>): AggregateExpr<DT> {
    return aggregateExpr(new ops.SumOp(expr.toOp()))
}

/**
 * Averages a numeric expression. Analogous to SQL's AVG(x). Equivalent to `expr.mean()`.
 * Returns a float64 scalar expression.
 */
export function mean(expr: IVExpr<dt.NumericDataType>): AggregateExpr<dt.DTFloat<64>> {
    return aggregateExpr(new ops.MeanOp(expr.toOp()))
}

/**
 * The minimum value of an expression. Analogous to SQL's MIN(x). Equivalent to `expr.min()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function min<DT extends DataType>(expr: IVExpr<DT>): AggregateExpr<DT> {
    return aggregateExpr(new ops.MinOp(expr.toOp()))
}

/**
 * The maximum value of an expression. Analogous to SQL's MAX(x). Equivalent to `expr.max()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function max<DT extends DataType>(expr: IVExpr<DT>): AggregateExpr<DT> {
    return aggregateExpr(new ops.MaxOp(expr.toOp()))
}

// ---------------------------------------------------------------------------
// Window functions
// ---------------------------------------------------------------------------

type SortKey = SortExpr | IVExpr<any, 'columnar'>

/**
 * The rows a window function sees for each row: the rows with the same `partitionBy` values
 * (all rows when omitted), ordered by `orderBy`.
 */
export interface WindowSpec {
    partitionBy?: IVExpr<any, 'columnar'> | IVExpr<any, 'columnar'>[]
    orderBy?: SortKey | SortKey[]
}

function toWindowOp<DT extends DataType>(
    func: IVOp<DT, 'scalar'>,
    spec: WindowSpec = {},
): ops.WindowOp<DT> {
    const partitionBy =
        spec.partitionBy === undefined
            ? []
            : Array.isArray(spec.partitionBy)
              ? spec.partitionBy
              : [spec.partitionBy]
    const orderBy =
        spec.orderBy === undefined
            ? []
            : Array.isArray(spec.orderBy)
              ? spec.orderBy
              : [spec.orderBy]
    return new ops.WindowOp(
        func,
        partitionBy.map(e => e.toOp()),
        orderBy.map(k =>
            k instanceof SortExpr ? k.toSortSpec() : new ops.SortSpec(k.toOp(), 'asc'),
        ),
    )
}

/**
 * An aggregate, eg `r.amount.sum()`. It is a scalar (one value per group) in `agg()`;
 * `.over(spec)` instead evaluates it over a window, giving one value per row.
 */
export type AggregateExpr<DT extends DataType> = VExpr<DT, 'scalar'> & {
    /**
     * Evaluate this aggregate over each row's window instead of reducing the rows.
     * Without `orderBy` it is the aggregate of the whole partition;
     * with `orderBy` it is a running aggregate up to and including the row's peers.
     * @example r.amount.sum().over({ partitionBy: r.customer_id })
     * @example r.amount.sum().over({ partitionBy: r.customer_id, orderBy: r.placed_at })
     */
    over(spec?: WindowSpec): VExpr<DT, 'columnar'>
}

function aggregateExpr<DT extends DataType>(op: IVOp<DT, 'scalar'>): AggregateExpr<DT> {
    const expr = vOpToVExpr(op) as AggregateExpr<DT>
    expr.over = (spec?: WindowSpec) => vOpToVExpr(toWindowOp(op, spec)) as VExpr<DT, 'columnar'>
    return expr
}

/** A ranking function. It has no value until it is given a window with `.over()`, which must include an `orderBy`. */
export interface RankingFunction {
    over(spec: WindowSpec & { orderBy: SortKey | SortKey[] }): VExpr<NonNullInt64, 'columnar'>
}

type NonNullInt64 = { typecode: 'int'; size: 64; nullable: false }

function rankingFunction(make: () => ops.RankingOp): RankingFunction {
    return { over: spec => vOpToVExpr(toWindowOp(make(), spec)) as VExpr<NonNullInt64, 'columnar'> }
}

/**
 * The row's position in its partition, from 1, in the window's order. Ties are numbered in an unspecified order.
 * @example ty.rowNumber().over({ partitionBy: r.customer_id, orderBy: r.placed_at.desc() })
 */
export function rowNumber(): RankingFunction {
    return rankingFunction(() => new ops.RowNumberOp())
}

/**
 * The row's rank in its partition: ties share a rank, and the next rank skips (1, 1, 3).
 * @example ty.rank().over({ orderBy: r.amount.desc() })
 */
export function rank(): RankingFunction {
    return rankingFunction(() => new ops.RankOp())
}

/** Like {@link rank}, without gaps (1, 1, 2). */
export function denseRank(): RankingFunction {
    return rankingFunction(() => new ops.DenseRankOp())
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
