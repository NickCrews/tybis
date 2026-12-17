import { type DataType, IntoDtype } from '../../ir/datatype.js'
import * as dt from '../../ir/datatype.js'
import type { DataShape, HighestDataShape } from '../../ir/datashape.js'
import * as ops from '../../ir/ops/value.js'
import type { IVOp } from '../../ir/ir.js'
import {
    IVExpr,
    isVExpr,
    toOpValue,
    type InferDataShape,
    type IntoDataShape,
    type ValueDtype,
} from './core.js'
import { REQ, type DtReq, type ReqOf } from '../../ir/req.js'
import type { IROp } from '../../ir/ir.js'
import type { Schema } from '../../ir/schema.js'
import * as cmp from './compare.js'
import { isVOp } from '../../ir/ir.js'
import { rewrite } from '../../ir/replace.js'
import { walkVOp } from '../../ir/walk.js'
import {
    AcceptableJsVal,
    ExplicitOrInferredDtype,
    DecimalLiteral,
    decimalDtypeOf,
    decimalLiteralValue,
    type LiteralValueCoercibleTo,
    IntervalLiteral,
    intervalFieldsOf,
    intervalValueOf,
    litOp,
    NullLiteral,
    type IntervalFieldsOf,
    type IntervalParts,
    type IntoDecimalLiteralValue,
} from '../../ir/ops/lit.js'

// ---------------------------------------------------------------------------
// Requirement tokens of arguments
// ---------------------------------------------------------------------------

/** The kind of the literal op that a JS value of type `DT` becomes. */
type LitKind<DT extends DataType> = DT extends dt.DTInt
    ? 'int_literal'
    : DT extends dt.DTFloat
      ? 'float_literal'
      : DT extends dt.DTDecimal
        ? 'decimal_literal'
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
                  : DT extends dt.DTInterval
                    ? IntervalExpr<DT, DS, R>
                    : DT extends dt.DTList
                      ? ListExpr<DT, DS, R>
                      : DT extends { typecode: 'custom' }
                        ? GenericVExpr<DT, DS, R>
                        : never

/**
 * Wrap an op in the expression class for its data type.
 *
 * The static type comes from the type of `op` and from `R`, the requirement tokens of the
 * op tree. `R` defaults to `string`, unknown, which only the compiler checks, at runtime. To
 * have trees checked statically, an op built outside the dataframe API states its tokens,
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
    if (d.typecode === 'decimal') return new NumericExpr(op as IVOp<dt.NumericDataType, DS>) as Out
    if (d.typecode === 'boolean') return new BooleanExpr(op as IVOp<dt.DTBoolean, DS>) as Out
    if (d.typecode === 'date') return new DateExpr(op as IVOp<dt.DTDate, DS>) as Out
    if (d.typecode === 'time') return new TimeExpr(op as IVOp<dt.DTTime, DS>) as Out
    if (d.typecode === 'timestamp') return new TimestampExpr(op as IVOp<dt.DTTimestamp, DS>) as Out
    if (d.typecode === 'uuid') return new UUIDExpr(op as IVOp<dt.DTUUID, DS>) as Out
    if (d.typecode === 'interval') return new IntervalExpr(op as IVOp<dt.DTInterval, DS>) as Out
    if (d.typecode === 'list') return new ListExpr(op as IVOp<dt.DTList, DS>) as Out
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
// Window functions
// ---------------------------------------------------------------------------

type GroupKey = IVExpr<DataType, 'columnar'>
type SortKeyInput = SortExpr<string> | IVExpr<DataType, 'columnar'>
type OneOrMany<T> = T | readonly T[]

/** The tokens of a window spec's keys. */
type KeysReq<K> = K extends readonly (infer E)[] ? ReqOf<E> : ReqOf<K>

/**
 * The rows a window function sees for each row: those with the same `groupBy` values
 * (every row when omitted), sorted by `sortBy`. `groupBy` is SQL's `PARTITION BY`;
 * `sortBy` is its `ORDER BY`.
 */
export interface WindowSpec<
    P extends OneOrMany<GroupKey> = OneOrMany<GroupKey>,
    O extends OneOrMany<SortKeyInput> = OneOrMany<SortKeyInput>,
> {
    groupBy?: P
    sortBy?: O
}

/** What `.over()` adds to an aggregate. */
export interface Windowable<DT extends DataType, R extends string> {
    /**
     * Evaluate this aggregate over each row's window instead of reducing the rows: one value
     * per row. Without `sortBy` it is the aggregate of the whole group; with `sortBy` it
     * is a running aggregate up to and including the row's peers.
     * @example r.amount.sum().over({ groupBy: r.customer_id })
     * @example r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.placed_at })
     */
    over<P extends OneOrMany<GroupKey> = never, O extends OneOrMany<SortKeyInput> = never>(
        spec?: WindowSpec<P, O>,
    ): VExpr<DT, 'columnar', R | 'window' | KeysReq<P> | KeysReq<O>>
}

/**
 * An aggregate, eg `r.amount.sum()`: a scalar (one value per group) in `agg()`, or with
 * `.over(spec)` one value per row.
 */
export type AggregateExpr<DT extends DataType, R extends string> = VExpr<DT, 'scalar', R> &
    Windowable<DT, R>

function windowOp(func: IVOp, spec: WindowSpec = {}): ops.WindowOp {
    const list = <T>(x: OneOrMany<T> | undefined): readonly T[] =>
        x === undefined ? [] : Array.isArray(x) ? (x as readonly T[]) : [x as T]
    return ops.Window.make({
        func,
        groupBy: list(spec.groupBy).map(e => e.toOp()),
        sortBy: list(spec.sortBy).map(k =>
            k instanceof SortExpr
                ? k.toOp()
                : ops.SortKey.make({ operand: k.toOp(), direction: 'asc' }),
        ),
    })
}

/** Wrap an aggregate op in its expression class, with `over()`. */
function aggregate<T>(op: IVOp): T {
    const expr = vOpToVExpr(op) as BaseVExpr & { over?: unknown }
    expr.over = (spec?: WindowSpec) => vOpToVExpr(windowOp(op, spec))
    return expr as T
}

type NonNullInt64 = { typecode: 'int'; size: 64; nullable: false }

/** A ranking function. It has a value only over a window, which must have an `sortBy`. */
export interface RankingFunction<K extends string> {
    over<P extends OneOrMany<GroupKey> = never, O extends OneOrMany<SortKeyInput> = never>(
        spec: WindowSpec<P, O> & { sortBy: O },
    ): NumericExpr<NonNullInt64, 'columnar', K | 'window' | 'dtype:int' | KeysReq<P> | KeysReq<O>>
}

function rankingFunction<K extends string>(def: { make(args: {}): IVOp }): RankingFunction<K> {
    return { over: spec => wrap(windowOp(def.make({}), spec)) }
}

/**
 * The row's position in its window, from 1. Ties are numbered in an unspecified order.
 * @example ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.placed_at.desc() })
 */
export function rowNumber(): RankingFunction<'row_number'> {
    return rankingFunction(ops.RowNumber)
}

/**
 * The row's rank in its window: ties share a rank, and the next rank skips (1, 1, 3).
 * @example ty.rank().over({ sortBy: r.amount.desc() })
 */
export function rank(): RankingFunction<'rank'> {
    return rankingFunction(ops.Rank)
}

/** Like {@link rank}, without gaps (1, 1, 2). */
export function denseRank(): RankingFunction<'dense_rank'> {
    return rankingFunction(ops.DenseRank)
}

// ---------------------------------------------------------------------------
// Subqueries
// ---------------------------------------------------------------------------

/** Anything that holds a relational op and its schema, eg a `Relation`. */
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

/**
 * What `isIn([...])` accepts in its list: what `.eq()` does, and `null`. Intervals have no
 * `isIn`, since the backend's `IN` compares them with its own equality, not tybis's.
 */
type InValuesItem<DT extends DataType> = DT extends dt.DTInterval
    ? never
    : cmp.IntoValueComparableTo<DT> | null

/** A short description of an unexpected argument, for an error message. */
function describeArg(x: unknown): string {
    if (x === null || x === undefined) return String(x)
    if (typeof x !== 'object') return `${typeof x} ${JSON.stringify(x)}`
    return x.constructor?.name ?? 'object'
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
        return wrap(ops.IsNotNull.make({ operand: this.toOp() }))
    }

    isNull(): Bool<DS, R | 'is_null'> {
        return wrap(ops.IsNull.make({ operand: this.toOp() }))
    }

    eq<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'eq' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Eq.make({ left: this.toOp(), right: op }))
    }
    gt<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'gt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Gt.make({ left: this.toOp(), right: op }))
    }
    ge<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'ge' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Ge.make({ left: this.toOp(), right: op }))
    }
    lt<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'lt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Lt.make({ left: this.toOp(), right: op }))
    }
    le<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<DS, O>, R | 'le' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Le.make({ left: this.toOp(), right: op }))
    }
    count(): AggregateExpr<dt.DTInt<64>, R | 'count' | DtReq<dt.DTInt>> {
        return aggregate(ops.Count.make({ operand: this.toOp() }))
    }
    /** The number of distinct non-null values, like SQL's COUNT(DISTINCT x). Not for intervals. */
    countDistinct(
        this: IVExpr<cmp.OrderableDataType>,
    ): AggregateExpr<dt.DTInt<64>, R | 'count_distinct' | DtReq<dt.DTInt>> {
        return aggregate(ops.CountDistinct.make({ operand: this.toOp() }))
    }
    min(this: IVExpr<cmp.OrderableDataType>): AggregateExpr<DT, R | 'min'> {
        return aggregate(ops.Min.make({ operand: this.toOp() }))
    }
    max(this: IVExpr<cmp.OrderableDataType>): AggregateExpr<DT, R | 'max'> {
        return aggregate(ops.Max.make({ operand: this.toOp() }))
    }
    /**
     * The values in each group as a list, in no particular order; SQL's `array_agg`. Nulls are
     * kept, so a group of only nulls gives `[null, ...]`. With no rows it is null, not `[]`, as
     * in `agg()` over an empty relation.
     * @example orders.groupBy({ customer_id: true }).agg(r => ({ skus: r.sku.collect() }))
     */
    collect(): AggregateExpr<dt.DTList<DT>, R | 'collect' | 'dtype:list'> {
        return aggregate(ops.Collect.make({ operand: this.toOp() }))
    }
    /**
     * Whether this value equals one of `values`: JS values, which become literals of this
     * value's dtype, or expressions of a comparable dtype. It compiles to SQL's
     * `x IN (a, b, c)`.
     *
     * A null in `values` matches nothing and is left out, so `2` in `[1, null]` is false. When
     * this value is null the result is null, for any list. An expression in `values` that is
     * null at runtime follows SQL: when nothing matches, the result is null. To keep rows where
     * this value is null, use `x.isIn([1]).or(x.isNull())`.
     * @example orders.filter(r => r.status.isIn(['shipped', 'delivered']))
     * @example orders.filter(r => r.status.isIn(['shipped', 'delivered']).not())
     */
    isIn<const V extends readonly InValuesItem<DT>[]>(
        values: V,
    ): Bool<
        Shape2<DS, Exclude<V[number], null>>,
        | R
        | 'in_values'
        | ArgReq<Exclude<V[number], null>, DT>
        | (null extends V[number] ? 'null_literal' | 'dtype:null' : never)
    >
    /**
     * Whether this value equals a value of `subquery`, a relation with one column of a
     * comparable dtype. It compiles to SQL's `IN (subquery)`, so it is null, not false, when
     * nothing matches and the subquery holds a null, and `.not()` of it then drops the row;
     * `Relation.antiJoin` has no such case.
     * @example orders.filter(r => r.customer_id.isIn(vips.select({ id: true })))
     */
    isIn<Sub extends SubqueryLike>(
        subquery: Sub & InSubqueryCheck<Sub['schema'], DT>,
    ): Bool<DS, R | 'in_subquery' | ReqOf<Sub>>
    isIn(arg: SubqueryLike | readonly InValuesItem<DT>[]): BooleanExpr {
        if (Array.isArray(arg)) {
            const target = this.dtype()
            const values = (arg as readonly unknown[]).map((v, i) => {
                if (v === null) return NullLiteral.make({})
                if (v === undefined) throw new Error(`isIn(): values[${i}] is undefined`)
                return cmp.coerceToComparable(target, v as cmp.IntoValueComparableTo<DT>)
            })
            return wrap(ops.InValues.make({ operand: this.toOp(), values }))
        }
        if (typeof arg !== 'object' || arg === null || !('_op' in arg) || !('schema' in arg)) {
            throw new Error(
                `isIn() takes an array of values or a relation with one column, got ${describeArg(arg)}`,
            )
        }
        const subquery = arg as SubqueryLike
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
        return wrap(ops.InSubquery.make({ operand: this.toOp(), relation: subquery._op }))
    }
    desc(
        this: BaseVExpr<cmp.OrderableDataType>,
        opts?: { nulls?: ops.NullsOrder },
    ): SortExpr<R | 'sort_key'> {
        return new SortExpr(this, 'desc', opts?.nulls)
    }
    asc(
        this: BaseVExpr<cmp.OrderableDataType>,
        opts?: { nulls?: ops.NullsOrder },
    ): SortExpr<R | 'sort_key'> {
        return new SortExpr(this, 'asc', opts?.nulls)
    }
}

export class NullExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTNull, DS, R> {}

// ---------------------------------------------------------------------------
// Casts
// ---------------------------------------------------------------------------

/** The dtypes `cast()` converts to: ints, floats, decimals and strings. */
export type CastTarget =
    | dt.NumericDataType
    | dt.DTString
    | 'int'
    | 'int8'
    | 'int16'
    | 'int32'
    | 'int64'
    | 'float'
    | 'float32'
    | 'float64'
    | 'decimal'
    | 'string'

/**
 * `expr` converted to the dtype `to`, like SQL's `CAST`: ints, floats, decimals and strings
 * convert to each other. How a value that does not fit is rounded, or whether it is an error,
 * is up to the backend, and so is a string that is not a number.
 * @example ty.cast(r.price, 'float64')
 * @example ty.cast(r.amount_text, ty.DTDecimal(10, 2))
 */
export function cast<
    E extends IVExpr<dt.NumericDataType | dt.DTString>,
    const T extends CastTarget,
>(
    expr: E,
    to: T,
): VExpr<dt.InferDtype<T>, InferDataShape<E>, ReqOf<E> | 'cast' | DtReq<dt.InferDtype<T>>> {
    return wrap(ops.Cast.make({ operand: expr.toOp(), to: dt.dtype(to) }))
}

// ---------------------------------------------------------------------------
// Numeric expressions (ints, floats and decimals)
// ---------------------------------------------------------------------------

type NumArg = number | IVExpr<dt.NumericDataType, any>
type Arith<
    DT extends dt.NumericDataType,
    DS extends DataShape,
    R extends string,
    K extends string,
    O extends NumArg,
> = NumericExpr<
    dt.HighestDataType<[DT, ValueDtype<O>]>,
    HighestDataShape<[DS, InferDataShape<O>]>,
    R | K | ArgReq<O, ValueDtype<O>> | DtReq<dt.HighestDataType<[DT, ValueDtype<O>]>>
>

export class NumericExpr<
    DT extends dt.NumericDataType = dt.NumericDataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<DT, DS, R> {
    add<O extends NumArg>(other: O): Arith<DT, DS, R, 'add', O> {
        return wrap(ops.Add.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    sub<O extends NumArg>(other: O): Arith<DT, DS, R, 'sub', O> {
        return wrap(ops.Sub.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    mul<O extends NumArg>(other: O): Arith<DT, DS, R, 'mul', O> {
        return wrap(ops.Mul.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    /** `this / other`. Ints divide to a float64, never truncating. */
    div<O extends NumArg>(
        other: O,
    ): NumericExpr<
        dt.QuotientDataType<[DT, ValueDtype<O>]>,
        HighestDataShape<[DS, InferDataShape<O>]>,
        R | 'div' | ArgReq<O, ValueDtype<O>> | DtReq<dt.QuotientDataType<[DT, ValueDtype<O>]>>
    > {
        return wrap(ops.Div.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    /** The sum. A decimal sum has the most digits, {@link dt.DECIMAL_MAX_PRECISION}, and the same scale. */
    sum(): AggregateExpr<dt.SumDataType<DT>, R | 'sum'> {
        return aggregate(ops.Sum.make({ operand: this.toOp() }))
    }
    mean(): AggregateExpr<dt.DTFloat<64>, R | 'mean' | DtReq<dt.DTFloat>> {
        return aggregate(ops.Mean.make({ operand: this.toOp() }))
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
        return wrap(ops.Upper.make({ operand: this.toOp() }))
    }
    lower(): StringExpr<DS, R | 'lower'> {
        return wrap(ops.Lower.make({ operand: this.toOp() }))
    }
    contains<O extends IntoValueOfType<'string', any>>(pattern: O): StrTest<DS, R, 'contains', O> {
        const op = intoValueOfType(pattern, dt.DTString())
        return wrap(ops.Contains.make({ operand: this.toOp(), pattern: op }))
    }
    startsWith<O extends IntoValueOfType<'string', any>>(
        prefix: O,
    ): StrTest<DS, R, 'starts_with', O> {
        const op = intoValueOfType(prefix, dt.DTString())
        return wrap(ops.StartsWith.make({ operand: this.toOp(), prefix: op }))
    }
    endsWith<O extends IntoValueOfType<'string', any>>(suffix: O): StrTest<DS, R, 'ends_with', O> {
        const op = intoValueOfType(suffix, dt.DTString())
        return wrap(ops.EndsWith.make({ operand: this.toOp(), suffix: op }))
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
        return wrap(ops.LogicalAnd.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    or<O extends BoolArg>(
        other: O,
    ): Bool<HighestDataShape<[DS, InferDataShape<O>]>, R | 'or' | ArgReq<O, dt.DTBoolean>> {
        return wrap(ops.LogicalOr.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    not(): Bool<DS, R | 'not'> {
        return wrap(ops.LogicalNot.make({ operand: this.toOp() }))
    }
}

// ---------------------------------------------------------------------------
// Temporal expressions
// ---------------------------------------------------------------------------

type ToString<DS extends DataShape, R extends string> = StringExpr<
    DS,
    R | 'temporal_to_string' | DtReq<dt.DTString>
>

/** An interval: an expression, or its parts as a JS object, eg `{ months: 3, days: 4 }`. */
type IntervalArg = IntervalParts | IVExpr<dt.DTInterval, any>
/** The dtype of an {@link IntervalArg}. */
type IntervalArgDtype<O> =
    O extends IVExpr<infer D extends dt.DTInterval, any>
        ? D
        : O extends IntervalParts
          ? dt.DTInterval<IntervalFieldsOf<O>>
          : never
type IntervalArgShape<O> = O extends IVExpr<any, infer S> ? S : 'scalar'
type IntervalArgReq<O> = O extends IVExpr<any, any> ? ReqOf<O> : LitReq<dt.DTInterval>

function intervalArgOp(o: IntervalArg): IVOp<dt.DTInterval> {
    if (isVExpr(o)) {
        const d = o.dtype()
        if (d.typecode !== 'interval') {
            throw new Error(`Expected an interval, got ${JSON.stringify(d)}`)
        }
        return o.toOp() as IVOp<dt.DTInterval>
    }
    return intervalLitOp(o as IntervalParts)
}

function intervalLitOp<P extends IntervalParts>(
    parts: P,
): IVOp<dt.DTInterval<IntervalFieldsOf<P>>, 'scalar'> {
    return IntervalLiteral.make({
        ...intervalValueOf(parts),
        dtype: dt.DTInterval(intervalFieldsOf(parts)),
    }) as unknown as IVOp<dt.DTInterval<IntervalFieldsOf<P>>, 'scalar'>
}

/** `unknown` when a date can be shifted by an interval `O`; otherwise a type that names the problem. */
type DateShiftCheck<O> = 'month_day_time' extends IntervalArgDtype<O>['fields']
    ? { 'a date can only be shifted by an interval of months and days': never }
    : unknown

type Shifted<
    DT extends dt.DTDate | dt.DTTimestamp,
    DS extends DataShape,
    R extends string,
    K extends string,
    O extends IntervalArg,
> = VExpr<DT, HighestDataShape<[DS, IntervalArgShape<O>]>, R | K | IntervalArgReq<O> | DtReq<DT>>

export class DateExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTDate, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp(), format }))
    }
    /**
     * This date plus an interval of months and days: months first, then days. Adding months
     * keeps the day of the month, clamped to the month's last day.
     * @example r.signup_date.add({ months: 3, days: 4 })
     */
    add<O extends IntervalArg>(
        interval: O & DateShiftCheck<O>,
    ): Shifted<dt.DTDate, DS, R, 'date_add', O> {
        return wrap(
            ops.DateAdd.make({
                operand: this.toOp(),
                // A time part is rejected statically by DateShiftCheck, and by the op at runtime.
                interval: intervalArgOp(interval) as IVOp<dt.DTInterval<'month' | 'month_day'>>,
            }),
        )
    }
    /** This date minus an interval of months and days. */
    sub<O extends IntervalArg>(
        interval: O & DateShiftCheck<O>,
    ): Shifted<dt.DTDate, DS, R, 'date_sub', O> {
        return wrap(
            ops.DateSub.make({
                operand: this.toOp(),
                // A time part is rejected statically by DateShiftCheck, and by the op at runtime.
                interval: intervalArgOp(interval) as IVOp<dt.DTInterval<'month' | 'month_day'>>,
            }),
        )
    }
}

export class TimeExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTTime, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp(), format }))
    }
}

export class TimestampExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTTimestamp, DS, R> {
    toString(format: string): ToString<DS, R> {
        return wrap(ops.TemporalToString.make({ operand: this.toOp(), format }))
    }
    /**
     * This timestamp plus an interval: months first, then days, then micros. Months and days
     * keep the wall-clock time in the backend's session time zone; micros add exact time.
     * @example r.created_at.add({ days: 1, hours: 2 })
     */
    add<O extends IntervalArg>(interval: O): Shifted<dt.DTTimestamp, DS, R, 'timestamp_add', O> {
        return wrap(
            ops.TimestampAdd.make({ operand: this.toOp(), interval: intervalArgOp(interval) }),
        )
    }
    /** This timestamp minus an interval. */
    sub<O extends IntervalArg>(interval: O): Shifted<dt.DTTimestamp, DS, R, 'timestamp_sub', O> {
        return wrap(
            ops.TimestampSub.make({ operand: this.toOp(), interval: intervalArgOp(interval) }),
        )
    }
}

type IntervalArith<
    DT extends dt.DTInterval,
    DS extends DataShape,
    R extends string,
    K extends string,
    O extends IntervalArg,
> = IntervalExpr<
    dt.DTInterval<dt.WiderIntervalFields<DT['fields'], IntervalArgDtype<O>['fields']>>,
    HighestDataShape<[DS, IntervalArgShape<O>]>,
    R | K | IntervalArgReq<O>
>

/**
 * An interval: months, days and micros, each kept apart. Two intervals are equal when each
 * part is equal, so 1 month is not 30 days. Intervals have no order, since how long one is
 * depends on the date it is added to: from Jan 1, 1 month is longer than 30 days; from Feb 1,
 * shorter.
 */
export class IntervalExpr<
    DT extends dt.DTInterval = dt.DTInterval,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<DT, DS, R> {
    /** The sum of two intervals, part by part. */
    add<O extends IntervalArg>(other: O): IntervalArith<DT, DS, R, 'interval_add', O> {
        return wrap(ops.IntervalAdd.make({ left: this.toOp(), right: intervalArgOp(other) }))
    }
    /** The difference of two intervals, part by part. */
    sub<O extends IntervalArg>(other: O): IntervalArith<DT, DS, R, 'interval_sub', O> {
        return wrap(ops.IntervalSub.make({ left: this.toOp(), right: intervalArgOp(other) }))
    }
    /** This interval times an integer, part by part. */
    mul<O extends number | IVExpr<dt.DTInt, any>>(
        factor: O,
    ): IntervalExpr<
        dt.DTInterval<DT['fields']>,
        HighestDataShape<[DS, InferDataShape<O>]>,
        R | 'interval_mul' | ArgReq<O, dt.DTInt<64>>
    > {
        const f = isVExpr(factor) ? factor.toOp() : litOp(factor as number, 'int64')
        return wrap(ops.IntervalMul.make({ interval: this.toOp(), factor: f as IVOp<dt.DTInt> }))
    }
}

/**
 * An interval literal from its parts. Its fields are the narrowest that hold every part
 * named, whatever its value: `{ months: 3, days: 4 }` has fields `month_day`, so a date plus it
 * is a date.
 * @example ty.interval({ months: 3, days: 4 })
 * @example ty.interval({ hours: 36 })
 */
export function interval<const P extends IntervalParts>(
    parts: P,
): IntervalExpr<dt.DTInterval<IntervalFieldsOf<P>>, 'scalar', LitReq<dt.DTInterval>> {
    return wrap(intervalLitOp(parts))
}

// ---------------------------------------------------------------------------
// Decimal literals
// ---------------------------------------------------------------------------

/**
 * A decimal literal. Without `dtype`, its precision and scale are the narrowest that hold the
 * digits as written, so `'12.50'` is DECIMAL(4, 2). `value` is a string of digits, a `bigint`
 * or a safe integer; a fractional `number` is refused, since most decimal fractions, eg 0.1,
 * have no exact `number`.
 * @example ty.decimal('19.99')
 * @example ty.decimal('5', { typecode: 'decimal', precision: 10, scale: 2, nullable: true }) // 5.00
 */
export function decimal<const D extends dt.DTDecimal = dt.DTDecimal>(
    value: IntoDecimalLiteralValue,
    dtype?: D,
): NumericExpr<D, 'scalar', LitReq<dt.DTDecimal>> {
    const d = dtype ? (dt.dtype(dtype) as dt.DTDecimal) : decimalDtypeOf(value)
    return wrap(DecimalLiteral.make({ value: decimalLiteralValue(value, d), dtype: d }))
}

// ---------------------------------------------------------------------------
// UUID expressions
// ---------------------------------------------------------------------------

export class UUIDExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTUUID, DS, R> {}

// ---------------------------------------------------------------------------
// List expressions
// ---------------------------------------------------------------------------

/** A JS value for a list element of dtype `E`, or null. */
type ElementValue<E extends DataType> = LiteralValueCoercibleTo<E> | null

/** A list to test against: JS values of the element dtype, or a list expression. */
type ListArg<E extends DataType> = readonly ElementValue<E>[] | IVExpr<dt.DTList, any>
type ListArgShape<O> = O extends IVExpr<any, infer S> ? S : 'scalar'
type ListArgReq<O, E extends DataType> = O extends IVExpr<any, any> ? ReqOf<O> : ListLitReq<E>
/** The tokens of a list of JS values with element dtype `E`. */
type ListLitReq<E extends DataType> = 'list_value' | DtReq<dt.DTList<E>> | LitReq<E>

type ListTest<
    DS extends DataShape,
    R extends string,
    K extends string,
    E extends DataType,
    O,
> = Bool<HighestDataShape<[DS, ListArgShape<O>]>, R | K | ListArgReq<O, E>>

/** A `list_value` op of JS values, each converted to `element`, or a null literal. */
function listLitOp(values: readonly unknown[], element: DataType): ops.ListValueOp {
    return ops.ListValue.make({
        elements: values.map(v => (v === null ? litOp(null) : litOp(v as never, element))),
        dtype: dt.DTList(element),
    })
}

/** The expression a lambda over a list of `DT` gets for each element. */
export type ListElementExpr<DT extends dt.DTList> = VExpr<
    DT['element'],
    'scalar',
    'list_element' | DtReq<DT['element']>
>

/**
 * Call `fn` with the element of a list of `element` and return the element op and the body,
 * with the element named `e<n>`, n one more than the largest n of the lambdas inside the body.
 * So a lambda inside the body never has the same name as this one, and the name depends only
 * on the shape of the body, keeping the tree's JSON deterministic.
 */
function lambdaOf(
    element: DataType,
    fn: (e: never) => IVExpr,
): { element: ops.ListElementOp; body: IVOp } {
    // Named e0 until the body is built; the inner lambdas of `fn` name theirs e1 and up.
    const pending = ops.ListElement.make({ name: 'e0', dtype: element })
    const body = fn(vOpToVExpr(pending) as never)
    if (!isVExpr(body)) {
        throw new Error(`A list lambda must return an expression, got ${String(body)}`)
    }
    let inner = 0
    walkVOp(body.toOp(), o => {
        if (o.kind === ops.ListElement.kind) {
            inner = Math.max(inner, Number((o.args['name'] as string).slice(1)))
        }
    })
    const named = ops.ListElement.make({ name: `e${inner + 1}`, dtype: element })
    const bound = rewrite(body.toOp(), n => (n === pending ? named : undefined)) as IVOp
    return { element: named, body: bound }
}

function listArgOp(values: ListArg<DataType>, element: DataType): IVOp {
    return Array.isArray(values) ? listLitOp(values, element) : (values as IVExpr<dt.DTList>).toOp()
}

/**
 * A list: Postgres's `T[]`, DuckDB's `LIST`. Only dialects with a list type compile list
 * expressions; for the others, such as SQLite, they are a type error.
 */
export class ListExpr<
    DT extends dt.DTList = dt.DTList,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<DT, DS, R> {
    /**
     * The number of elements. Null elements count, so `[null]` has length 1; an empty list has
     * length 0, and a null list a null length.
     */
    length(): NumericExpr<dt.DTInt<64>, DS, R | 'list_length' | 'dtype:int'> {
        return wrap(ops.ListLength.make({ operand: this.toOp() }))
    }
    /**
     * Whether some non-null element of this list equals some non-null element of `values`.
     * Null elements never match, so `[1, null].hasAny([null])` is false. False when either
     * list is empty or holds only nulls; null when either list is null.
     * @example people.filter(r => r.tags.hasAny(['volunteer', 'donor']))
     */
    hasAny<const O extends ListArg<DT['element']>>(
        values: O,
    ): ListTest<DS, R, 'list_has_any', DT['element'], O> {
        const op = listArgOp(values as ListArg<DataType>, this.dtype().element)
        return wrap(ops.ListHasAny.make({ operand: this.toOp(), values: op as IVOp<dt.DTList> }))
    }
    /**
     * Whether each non-null element of `values` equals some element of this list. Null values
     * are ignored, so `hasAll([])` and `hasAll([null])` are true, even for an empty list; null
     * elements of this list match nothing. Null when either list is null.
     * @example people.filter(r => r.tags.hasAll(['volunteer', 'donor']))
     */
    hasAll<const O extends ListArg<DT['element']>>(
        values: O,
    ): ListTest<DS, R, 'list_has_all', DT['element'], O> {
        const op = listArgOp(values as ListArg<DataType>, this.dtype().element)
        return wrap(ops.ListHasAll.make({ operand: this.toOp(), values: op as IVOp<dt.DTList> }))
    }
    /**
     * The elements for which `predicate` is true, in their order. An element for which it is
     * false or null is dropped, as in `.filter()` of a relation, so null elements are dropped
     * unless the predicate handles them, eg with `isNull()`. No match gives `[]`; a null list
     * gives null. `predicate` may read the row's columns, but not aggregate.
     * @example r.tags.filter(t => t.startsWith('vol'))
     */
    filter<B extends IVExpr<dt.DTBoolean, any>>(
        predicate: (element: ListElementExpr<DT>) => B,
    ): ListExpr<DT, HighestDataShape<[DS, InferDataShape<B>]>, R | 'list_filter' | ReqOf<B>> {
        const { element, body } = lambdaOf(this.dtype().element, predicate as never)
        return wrap(
            ops.ListFilter.make({
                operand: this.toOp(),
                element,
                predicate: body as IVOp<dt.DTBoolean>,
            }),
        )
    }
    /**
     * `fn` of each element, in order: a list of the same length. Null elements are passed to
     * `fn` like any other, so `[1, null].map(x => x.mul(2))` is `[2, null]`. An empty list gives
     * `[]`; a null list gives null. `fn` may read the row's columns, but not aggregate.
     * @example r.scores.map(s => s.mul(100))
     */
    map<B extends IVExpr>(
        fn: (element: ListElementExpr<DT>) => B,
    ): ListExpr<
        dt.DTList<B extends IVExpr<infer D, any> ? D : never>,
        HighestDataShape<[DS, InferDataShape<B>]>,
        R | 'list_map' | 'dtype:list' | ReqOf<B>
    > {
        const { element, body } = lambdaOf(this.dtype().element, fn as never)
        return wrap(ops.ListMap.make({ operand: this.toOp(), element, body }))
    }
    /**
     * The elements in ascending (the default) or descending order, duplicates kept. Null
     * elements go last in either direction unless `nulls` says otherwise, as in `.sort()` of a
     * relation. An empty list gives `[]`; a null list gives null.
     * @example r.tags.sort()
     * @example r.scores.sort('desc', { nulls: 'first' })
     */
    sort(
        this: ListExpr<dt.DTList<cmp.OrderableDataType>, DS, R>,
        direction: 'asc' | 'desc' = 'asc',
        opts?: { nulls?: ops.NullsOrder },
    ): ListExpr<DT, DS, R | 'list_sort'> {
        return wrap(
            ops.ListSort.make({
                operand: this.toOp(),
                direction,
                ...(opts?.nulls === undefined ? {} : { nulls: opts.nulls }),
            }),
        )
    }
}

/**
 * A list literal of JS values, each converted to the element dtype `element`.
 * @example ty.list(['volunteer', 'donor'], 'string')
 */
export function list<const E extends dt.IntoDtype>(
    values: readonly NoInfer<ElementValue<dt.InferDtype<E>>>[],
    element: E,
): ListExpr<dt.DTList<dt.InferDtype<E>>, 'scalar', ListLitReq<dt.InferDtype<E>>> {
    return wrap(listLitOp(values, dt.dtype(element)))
}

/**
 * The values of an expression in each group as a list, in no particular order; SQL's
 * `array_agg`. Nulls are kept, and with no rows it is null, not `[]`. Equivalent to
 * `expr.collect()`.
 */
export function collect<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<dt.DTList<DT>, 'collect' | 'dtype:list' | ReqOf<E>> {
    return aggregate(ops.Collect.make({ operand: expr.toOp() }))
}

/** A reference to the column `name` of type `dtype`, outside any relation. */
export function col<N extends string, DT extends IntoDtype>(
    name: N,
    dtype: DT,
): VExpr<dt.InferDtype<DT>, 'columnar', 'col_ref' | DtReq<dt.InferDtype<DT>>> {
    return wrap(ops.ColRef.make({ name, dtype: dt.dtype(dtype) }))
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
        return ops.SortKey.make({
            ...{ operand: this.expr.toOp() },
            ...(this.nulls === undefined
                ? { direction: this.direction }
                : { direction: this.direction, nulls: this.nulls }),
        })
    }
}

// ---------------------------------------------------------------------------
// Factory functions
// ---------------------------------------------------------------------------

type Int64Scalar<R extends string> = AggregateExpr<dt.DTInt<64>, R | DtReq<dt.DTInt>>

/**
 * With no argument, counts the number of rows, analogous to SQL's COUNT(*).
 * With an expression, counts its non-null values, analogous to SQL's COUNT(x). Equivalent to `expr.count()`.
 * Returns an int64 scalar expression.
 */
export function count(): Int64Scalar<'count_star'>
export function count<E extends IVExpr>(expr: E): Int64Scalar<'count' | ReqOf<E>>
export function count(expr?: IVExpr): Int64Scalar<string> {
    if (expr === undefined) return aggregate(ops.CountStar.make({}))
    return aggregate(ops.Count.make({ operand: expr.toOp() }))
}

/**
 * Counts the distinct non-null values of an expression, analogous to SQL's COUNT(DISTINCT x).
 * Equivalent to `expr.countDistinct()`. Returns an int64 scalar expression. Intervals are
 * rejected, since SQL's DISTINCT finds 1 month and 30 days equal and `eq` does not.
 * @example orders.groupBy({ region: true }).agg(r => ({ customers: ty.countDistinct(r.customer_id) }))
 */
export function countDistinct<E extends IVExpr<cmp.OrderableDataType>>(
    expr: E,
): Int64Scalar<'count_distinct' | ReqOf<E>> {
    return aggregate(ops.CountDistinct.make({ operand: expr.toOp() }))
}

/**
 * Sums a numeric expression. Analogous to SQL's SUM(x). Equivalent to `expr.sum()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function sum<DT extends dt.NumericDataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<dt.SumDataType<DT>, 'sum' | ReqOf<E>> {
    return aggregate(ops.Sum.make({ operand: expr.toOp() }))
}

/**
 * Averages a numeric expression. Analogous to SQL's AVG(x). Equivalent to `expr.mean()`.
 * Returns a float64 scalar expression.
 */
export function mean<E extends IVExpr<dt.NumericDataType>>(
    expr: E,
): AggregateExpr<dt.DTFloat<64>, 'mean' | ReqOf<E> | DtReq<dt.DTFloat>> {
    return aggregate(ops.Mean.make({ operand: expr.toOp() }))
}

/**
 * The minimum value of an expression. Analogous to SQL's MIN(x). Equivalent to `expr.min()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function min<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<DT, 'min' | ReqOf<E>> {
    return aggregate(ops.Min.make({ operand: expr.toOp() }))
}

/**
 * The maximum value of an expression. Analogous to SQL's MAX(x). Equivalent to `expr.max()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function max<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<DT, 'max' | ReqOf<E>> {
    return aggregate(ops.Max.make({ operand: expr.toOp() }))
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
>(
    value: JS,
    dtype?: DT,
    // `NoInfer`: `JS` and `DT` come from the arguments only. Inferring them also from the type
    // the result is passed to, eg a `VExpr<any, any>` parameter, which is a union of every
    // expression class, costs the type checker over 100ms per call.
): NoInfer<LitExpr<ExplicitOrInferredDtype<JS, DT>>> {
    return wrap(litOp(value, dtype))
}
