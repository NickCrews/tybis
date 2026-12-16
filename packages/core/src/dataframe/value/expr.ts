import { type DataType, IntoDtype } from '../../ir/datatype.js'
import * as dt from '../../ir/datatype.js'
import type { DataShape } from '../../ir/datashape.js'
import type { RuleOut, StaticRule } from '../../ir/typefn.js'
import * as ops from '../../ir/ops/value.js'
import type { IVOp, VType } from '../../ir/ir.js'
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
import {
    AcceptableJsVal,
    ExplicitOrInferredDtype,
    IntervalLiteral,
    intervalFieldsOf,
    intervalValueOf,
    litOp,
    type IntervalFieldsOf,
    type IntervalParts,
} from '../../ir/ops/lit.js'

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
                  : DT extends dt.DTInterval
                    ? IntervalExpr<DT, DS, R>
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
    ): VExpr<DT, ShapeBy<typeof ops.Window, 'scalar'>, R | 'window' | KeysReq<P> | KeysReq<O>>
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

type NonNullInt64 = ops.NonNullInt64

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

/** A value op's definition, read only for its kind and static rules. */
type ValueOpDef = {
    readonly kind: string
    readonly '~rules'?: {
        readonly dtype: StaticRule<DataType>
        readonly dshape: StaticRule<DataShape>
    }
}

/** The dtype op `D`'s rule gives for input dtypes `In`, a union. */
type DtypeBy<D extends ValueOpDef, In> = RuleOut<D, 'dtype', In>
/** The shape op `D`'s rule gives for input shapes `In`, a union. */
type ShapeBy<D extends ValueOpDef, In> = RuleOut<D, 'dshape', In>

type Bool<DS extends DataShape, R extends string> = BooleanExpr<DS, R | DtReq<dt.DTBoolean>>
/** The shape of op `D` on this value, of shape `DS`, and `O`. */
type Shape2<D extends ValueOpDef, DS extends DataShape, O extends IntoDataShape> = ShapeBy<
    D,
    DS | InferDataShape<O>
>

export class GenericVExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends BaseVExpr<DT, DS, R> {
    isNotNull(): Bool<ShapeBy<typeof ops.IsNotNull, DS>, R | 'is_not_null'> {
        return wrap(ops.IsNotNull.make({ operand: this.toOp() }))
    }

    isNull(): Bool<ShapeBy<typeof ops.IsNull, DS>, R | 'is_null'> {
        return wrap(ops.IsNull.make({ operand: this.toOp() }))
    }

    eq<O extends cmp.IntoValueComparableTo<DT>>(
        other: O,
    ): Bool<Shape2<typeof ops.Eq, DS, O>, R | 'eq' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Eq.make({ left: this.toOp(), right: op }))
    }
    gt<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<typeof ops.Gt, DS, O>, R | 'gt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Gt.make({ left: this.toOp(), right: op }))
    }
    ge<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<typeof ops.Ge, DS, O>, R | 'ge' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Ge.make({ left: this.toOp(), right: op }))
    }
    lt<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<typeof ops.Lt, DS, O>, R | 'lt' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Lt.make({ left: this.toOp(), right: op }))
    }
    le<O extends cmp.IntoValueOrderableTo<DT>>(
        other: O,
    ): Bool<Shape2<typeof ops.Le, DS, O>, R | 'le' | ArgReq<O, DT>> {
        const op = cmp.coerceToComparable(this.dtype(), other)
        return wrap(ops.Le.make({ left: this.toOp(), right: op }))
    }
    count(): AggregateExpr<DtypeBy<typeof ops.Count, DT>, R | 'count' | DtReq<dt.DTInt>> {
        return aggregate(ops.Count.make({ operand: this.toOp() }))
    }
    min(
        this: IVExpr<cmp.OrderableDataType>,
    ): AggregateExpr<DtypeBy<typeof ops.Min, DT>, R | 'min'> {
        return aggregate(ops.Min.make({ operand: this.toOp() }))
    }
    max(
        this: IVExpr<cmp.OrderableDataType>,
    ): AggregateExpr<DtypeBy<typeof ops.Max, DT>, R | 'max'> {
        return aggregate(ops.Max.make({ operand: this.toOp() }))
    }
    /**
     * Whether this value equals a value of `subquery`, a relation with one column of a
     * comparable dtype. It compiles to SQL's `IN (subquery)`, so it is null, not false, when
     * nothing matches and the subquery holds a null, and `.not()` of it then drops the row;
     * `Relation.antiJoin` has no such case.
     * @example orders.filter(r => r.customer_id.isIn(vips.select({ id: true })))
     */
    isIn<Sub extends SubqueryLike>(
        subquery: Sub & InSubqueryCheck<Sub['schema'], DT>,
    ): Bool<ShapeBy<typeof ops.InSubquery, DS>, R | 'in_subquery' | ReqOf<Sub>> {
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
// Numeric expressions (int32, int64, float32, float64)
// ---------------------------------------------------------------------------

type NumArg = number | IVExpr<dt.NumericDataType, any>
/** The expression of arithmetic op `D` on this value and `O`. */
type Arith<
    D extends ValueOpDef,
    DT extends dt.NumericDataType,
    DS extends DataShape,
    R extends string,
    O extends NumArg,
> = NumericExpr<
    NumericDtypeBy<D, DT | ValueDtype<O>>,
    ShapeBy<D, DS | InferDataShape<O>>,
    R | D['kind'] | ArgReq<O, ValueDtype<O>> | DtReq<NumericDtypeBy<D, DT | ValueDtype<O>>>
>

/** A value op with the dtype and shape of `O`, a number or an expression. */
type OpOf<O extends NumArg> = IVOp<
    Extract<ValueDtype<O>, DataType>,
    Extract<InferDataShape<O>, DataShape>
>
/** The args of a binary op on a value of dtype `DT` and shape `DS`, and `O`. */
type BinArgs<DT extends DataType, DS extends DataShape, O extends NumArg> = {
    left: IVOp<DT, DS>
    right: OpOf<O>
}
/** The expression of arithmetic op `K` whose node has the dtype and shape `T`. */
type ArithOf<K extends string, T extends VType, R extends string, O extends NumArg> = NumericExpr<
    Extract<T['dtype'], dt.NumericDataType>,
    T['dshape'],
    R | K | ArgReq<O, ValueDtype<O>> | DtReq<Extract<T['dtype'], dt.NumericDataType>>
>
type AddType<DT extends DataType, DS extends DataShape, O extends NumArg> = ReturnType<
    typeof ops.Add.type<BinArgs<DT, DS, O>>
>
type DivType<DT extends DataType, DS extends DataShape, O extends NumArg> = ReturnType<
    typeof ops.Div.type<BinArgs<DT, DS, O>>
>
type SumDtype<DT extends DataType> = ReturnType<typeof ops.Sum.type<{ operand: IVOp<DT> }>>['dtype']

/** {@link DtypeBy} for an op whose dtype is numeric. */
type NumericDtypeBy<D extends ValueOpDef, In> = Extract<DtypeBy<D, In>, dt.NumericDataType>

export class NumericExpr<
    DT extends dt.NumericDataType = dt.NumericDataType,
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<DT, DS, R> {
    add<O extends NumArg>(other: O): ArithOf<'add', AddType<DT, DS, O>, R, O> {
        return wrap(ops.Add.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    sub<O extends NumArg>(other: O): Arith<typeof ops.Sub, DT, DS, R, O> {
        return wrap(ops.Sub.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    mul<O extends NumArg>(other: O): Arith<typeof ops.Mul, DT, DS, R, O> {
        return wrap(ops.Mul.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    /** `this / other`. Ints divide to a float64, never truncating. */
    div<O extends NumArg>(other: O): ArithOf<'div', DivType<DT, DS, O>, R, O> {
        return wrap(ops.Div.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    sum(): AggregateExpr<SumDtype<DT>, R | 'sum'> {
        return aggregate(ops.Sum.make({ operand: this.toOp() }))
    }
    mean(): AggregateExpr<DtypeBy<typeof ops.Mean, DT>, R | 'mean' | DtReq<dt.DTFloat>> {
        return aggregate(ops.Mean.make({ operand: this.toOp() }))
    }
}

// ---------------------------------------------------------------------------
// String expressions
// ---------------------------------------------------------------------------

/** The expression of string test `D` on this value and `O`. */
type StrTest<
    D extends ValueOpDef,
    DS extends DataShape,
    R extends string,
    O extends IntoDataShape,
> = Bool<Shape2<D, DS, O>, R | D['kind'] | ArgReq<O, dt.DTString>>

export class StringExpr<
    DS extends DataShape = DataShape,
    R extends string = string,
> extends GenericVExpr<dt.DTString, DS, R> {
    upper(): StringExpr<ShapeBy<typeof ops.Upper, DS>, R | 'upper'> {
        return wrap(ops.Upper.make({ operand: this.toOp() }))
    }
    lower(): StringExpr<ShapeBy<typeof ops.Lower, DS>, R | 'lower'> {
        return wrap(ops.Lower.make({ operand: this.toOp() }))
    }
    contains<O extends IntoValueOfType<'string', any>>(
        pattern: O,
    ): StrTest<typeof ops.Contains, DS, R, O> {
        const op = intoValueOfType(pattern, dt.DTString())
        return wrap(ops.Contains.make({ operand: this.toOp(), pattern: op }))
    }
    startsWith<O extends IntoValueOfType<'string', any>>(
        prefix: O,
    ): StrTest<typeof ops.StartsWith, DS, R, O> {
        const op = intoValueOfType(prefix, dt.DTString())
        return wrap(ops.StartsWith.make({ operand: this.toOp(), prefix: op }))
    }
    endsWith<O extends IntoValueOfType<'string', any>>(
        suffix: O,
    ): StrTest<typeof ops.EndsWith, DS, R, O> {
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
    ): Bool<Shape2<typeof ops.LogicalAnd, DS, O>, R | 'and' | ArgReq<O, dt.DTBoolean>> {
        return wrap(ops.LogicalAnd.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    or<O extends BoolArg>(
        other: O,
    ): Bool<Shape2<typeof ops.LogicalOr, DS, O>, R | 'or' | ArgReq<O, dt.DTBoolean>> {
        return wrap(ops.LogicalOr.make({ left: this.toOp(), right: toOpValue(other) }))
    }
    not(): Bool<ShapeBy<typeof ops.LogicalNot, DS>, R | 'not'> {
        return wrap(ops.LogicalNot.make({ operand: this.toOp() }))
    }
}

// ---------------------------------------------------------------------------
// Temporal expressions
// ---------------------------------------------------------------------------

type ToString<DS extends DataShape, R extends string> = StringExpr<
    ShapeBy<typeof ops.TemporalToString, DS>,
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

/**
 * The expression of date or timestamp shift `D` on this value and interval `O`. The op keeps
 * the dtype of its operand, `DT`, which is used directly to pick the expression class.
 */
type Shifted<
    D extends ValueOpDef,
    DT extends dt.DTDate | dt.DTTimestamp,
    DS extends DataShape,
    R extends string,
    O extends IntervalArg,
> = VExpr<DT, ShapeBy<D, DS | IntervalArgShape<O>>, R | D['kind'] | IntervalArgReq<O> | DtReq<DT>>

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
    ): Shifted<typeof ops.DateAdd, dt.DTDate, DS, R, O> {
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
    ): Shifted<typeof ops.DateSub, dt.DTDate, DS, R, O> {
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
    add<O extends IntervalArg>(
        interval: O,
    ): Shifted<typeof ops.TimestampAdd, dt.DTTimestamp, DS, R, O> {
        return wrap(
            ops.TimestampAdd.make({ operand: this.toOp(), interval: intervalArgOp(interval) }),
        )
    }
    /** This timestamp minus an interval. */
    sub<O extends IntervalArg>(
        interval: O,
    ): Shifted<typeof ops.TimestampSub, dt.DTTimestamp, DS, R, O> {
        return wrap(
            ops.TimestampSub.make({ operand: this.toOp(), interval: intervalArgOp(interval) }),
        )
    }
}

/** The expression of interval op `D` on this value and interval `O`. */
type IntervalArith<
    D extends ValueOpDef,
    DT extends dt.DTInterval,
    DS extends DataShape,
    R extends string,
    O extends IntervalArg,
> = IntervalExpr<
    IntervalDtypeBy<D, DT | IntervalArgDtype<O>>,
    ShapeBy<D, DS | IntervalArgShape<O>>,
    R | D['kind'] | IntervalArgReq<O>
>

/** {@link DtypeBy} for an op whose dtype is an interval. */
type IntervalDtypeBy<D extends ValueOpDef, In> = Extract<DtypeBy<D, In>, dt.DTInterval>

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
    add<O extends IntervalArg>(other: O): IntervalArith<typeof ops.IntervalAdd, DT, DS, R, O> {
        return wrap(ops.IntervalAdd.make({ left: this.toOp(), right: intervalArgOp(other) }))
    }
    /** The difference of two intervals, part by part. */
    sub<O extends IntervalArg>(other: O): IntervalArith<typeof ops.IntervalSub, DT, DS, R, O> {
        return wrap(ops.IntervalSub.make({ left: this.toOp(), right: intervalArgOp(other) }))
    }
    /** This interval times an integer, part by part. */
    mul<O extends number | IVExpr<dt.DTInt, any>>(
        factor: O,
    ): IntervalExpr<
        IntervalDtypeBy<typeof ops.IntervalMul, DT>,
        ShapeBy<typeof ops.IntervalMul, DS | InferDataShape<O>>,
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

type Int64Scalar<R extends string> = AggregateExpr<
    DtypeBy<typeof ops.Count, never>,
    R | DtReq<dt.DTInt>
>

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
 * Sums a numeric expression. Analogous to SQL's SUM(x). Equivalent to `expr.sum()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function sum<DT extends dt.NumericDataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<SumDtype<DT>, 'sum' | ReqOf<E>> {
    return aggregate(ops.Sum.make({ operand: expr.toOp() }))
}

/**
 * Averages a numeric expression. Analogous to SQL's AVG(x). Equivalent to `expr.mean()`.
 * Returns a float64 scalar expression.
 */
export function mean<E extends IVExpr<dt.NumericDataType>>(
    expr: E,
): AggregateExpr<DtypeBy<typeof ops.Mean, never>, 'mean' | ReqOf<E> | DtReq<dt.DTFloat>> {
    return aggregate(ops.Mean.make({ operand: expr.toOp() }))
}

/**
 * The minimum value of an expression. Analogous to SQL's MIN(x). Equivalent to `expr.min()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function min<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<DtypeBy<typeof ops.Min, DT>, 'min' | ReqOf<E>> {
    return aggregate(ops.Min.make({ operand: expr.toOp() }))
}

/**
 * The maximum value of an expression. Analogous to SQL's MAX(x). Equivalent to `expr.max()`.
 * Returns a scalar expression with the same dtype as the input.
 */
export function max<DT extends DataType, E extends IVExpr<DT>>(
    expr: E & IVExpr<DT>,
): AggregateExpr<DtypeBy<typeof ops.Max, DT>, 'max' | ReqOf<E>> {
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
