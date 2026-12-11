import { type DataType, type InferDtype, type InferrableJsType } from '../datatype.js'
import * as dt from '../datatype.js'
import type { DataShape, HighestDataShape, InferDataShape } from '../datashape.js'
import { highestDataShape } from '../datashape.js'
import { IVExpr, IVOp, isVExpr, isVOp } from './core.js'

import * as litOps from './lit.js'
import { BaseVOp } from './base-op.js'
import type { IROp } from '../relation/irop.js'
import { childVOps, someVOp } from './walk.js'

type DT<T extends InferrableJsType | dt.IntoDtype> = T extends InferrableJsType
    ? dt.InferDtypeFromJs<T>
    : T extends dt.IntoDtype
      ? InferDtype<T>
      : never
/** Convert an expression, op, or JS value to an Op. */
export function toOpValue<T extends IVExpr | IVOp | InferrableJsType>(
    exprOrJs: T,
): IVOp<DT<T>, InferDataShape<T>> {
    if (isVOp(exprOrJs)) {
        return exprOrJs as any
    } else if (isVExpr(exprOrJs)) {
        return exprOrJs.toOp() as any
    } else {
        return litOps.litOp(exprOrJs as InferrableJsType) as any
    }
}

// ---------------------------------------------------------------------------
// Column reference
// ---------------------------------------------------------------------------

/** Which input of a join a column reference reads from. */
export type JoinSide = 'left' | 'right'

/**
 * A reference to the column `name` of the relation the enclosing relational op reads.
 *
 * Inside a join predicate or a join's outputs, `side` says which of the two inputs
 * the column belongs to. Everywhere else `side` is absent.
 */
export class ColRefOp<
    N extends string = string,
    DT extends dt.IntoDtype = DataType,
> extends BaseVOp<dt.InferDtype<DT>, 'columnar'> {
    readonly kind = 'col_ref' as const
    declare readonly side?: JoinSide
    constructor(
        readonly name: N,
        dtype: DT,
        side?: JoinSide,
    ) {
        super(dt.dtype(dtype), 'columnar')
        if (side !== undefined) this.side = side
    }
    getName(): string {
        return this.name
    }
}

/** The first non-null value of `operands`, like SQL's COALESCE. */
export class CoalesceOp<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
> extends BaseVOp<DT, DS> {
    readonly kind = 'coalesce' as const
    constructor(
        readonly operands: IVOp<DT, DataShape>[],
        dtype: DT,
        dshape: DS,
    ) {
        super(dtype, dshape)
    }
}

// ---------------------------------------------------------------------------
// Generic operations
// ---------------------------------------------------------------------------

export class IsNotNullOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTBoolean, DS> {
    readonly kind = 'is_not_null' as const
    constructor(readonly operand: IVOp<DataType, DS>) {
        super(dt.DTBoolean(), operand.dshape())
    }
}

export class IsNullOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTBoolean, DS> {
    readonly kind = 'is_null' as const
    constructor(readonly operand: IVOp<DataType, DS>) {
        super(dt.DTBoolean(), operand.dshape())
    }
}

/** Counts rows, like SQL's COUNT(*). */
export class CountStarOp extends BaseVOp<dt.DTInt<64>, 'scalar'> {
    readonly kind = 'count_star' as const
    constructor() {
        super(dt.DTInt(64), 'scalar')
    }
}

/** Counts the non-null values of `operand`, like SQL's COUNT(x). */
export class CountOp extends BaseVOp<dt.DTInt<64>, 'scalar'> {
    readonly kind = 'count' as const
    constructor(readonly operand: IVOp<DataType, any>) {
        super(dt.DTInt(64), 'scalar')
    }
}

// ---------------------------------------------------------------------------
// Comparison ops
// ---------------------------------------------------------------------------

export class EqOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'eq' as const
    constructor(
        readonly left: IVOp<DataType, DS1>,
        readonly right: IVOp<DataType, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class GtOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'gt' as const
    constructor(
        readonly left: IVOp<DataType, DS1>,
        readonly right: IVOp<DataType, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class GeOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'ge' as const
    constructor(
        readonly left: IVOp<DataType, DS1>,
        readonly right: IVOp<DataType, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class LtOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'lt' as const
    constructor(
        readonly left: IVOp<DataType, DS1>,
        readonly right: IVOp<DataType, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class LeOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'le' as const
    constructor(
        readonly left: IVOp<DataType, DS1>,
        readonly right: IVOp<DataType, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class MinOp<DT extends DataType = DataType> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'min' as const
    constructor(readonly operand: IVOp<DT, any>) {
        super(operand.dtype(), 'scalar')
    }
}

export class MaxOp<DT extends DataType = DataType> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'max' as const
    constructor(readonly operand: IVOp<DT, any>) {
        super(operand.dtype(), 'scalar')
    }
}

// ---------------------------------------------------------------------------
// Boolean logic ops
// ---------------------------------------------------------------------------

export class LogicalNotOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTBoolean, DS> {
    readonly kind = 'not' as const
    constructor(readonly operand: IVOp<dt.DTBoolean, DS>) {
        super(dt.DTBoolean(), operand.dshape())
    }
}

export class LogicalAndOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'and' as const
    constructor(
        readonly left: IVOp<dt.DTBoolean, DS1>,
        readonly right: IVOp<dt.DTBoolean, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

export class LogicalOrOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'or' as const
    constructor(
        readonly left: IVOp<dt.DTBoolean, DS1>,
        readonly right: IVOp<dt.DTBoolean, DS2>,
    ) {
        super(
            dt.DTBoolean(),
            highestDataShape(left.dshape(), right.dshape()) as HighestDataShape<[DS1, DS2]>,
        )
    }
}

// ---------------------------------------------------------------------------
// Arithmetic ops
// ---------------------------------------------------------------------------

export class AddOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
    DT1 extends DataType = DataType,
    DT2 extends DataType = DataType,
> extends BaseVOp<dt.HighestDataType<[DT1, DT2]>, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'add' as const
    constructor(
        readonly left: IVOp<DT1, DS1>,
        readonly right: IVOp<DT2, DS2>,
    ) {
        super(
            dt.highestDataType(left.dtype(), right.dtype()),
            highestDataShape(left.dshape(), right.dshape()),
        )
    }
}

export class SubOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
    DT1 extends DataType = DataType,
    DT2 extends DataType = DataType,
> extends BaseVOp<dt.HighestDataType<[DT1, DT2]>, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'sub' as const
    constructor(
        readonly left: IVOp<DT1, DS1>,
        readonly right: IVOp<DT2, DS2>,
    ) {
        super(
            dt.highestDataType(left.dtype(), right.dtype()),
            highestDataShape(left.dshape(), right.dshape()),
        )
    }
}

export class MulOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
    DT1 extends DataType = DataType,
    DT2 extends DataType = DataType,
> extends BaseVOp<dt.HighestDataType<[DT1, DT2]>, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'mul' as const
    constructor(
        readonly left: IVOp<DT1, DS1>,
        readonly right: IVOp<DT2, DS2>,
    ) {
        super(
            dt.highestDataType(left.dtype(), right.dtype()),
            highestDataShape(left.dshape(), right.dshape()),
        )
    }
}

export class DivOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
    DT1 extends DataType = DataType,
    DT2 extends DataType = DataType,
> extends BaseVOp<dt.HighestDataType<[DT1, DT2]>, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'div' as const
    constructor(
        readonly left: IVOp<DT1, DS1>,
        readonly right: IVOp<DT2, DS2>,
    ) {
        super(
            dt.highestDataType(left.dtype(), right.dtype()),
            highestDataShape(left.dshape(), right.dshape()),
        )
    }
}
export class SumOp<DT extends DataType = DataType> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'sum' as const
    constructor(readonly operand: IVOp<DT, any>) {
        super(operand.dtype(), 'scalar')
    }
}

const AGGREGATE_KINDS = new Set(['count_star', 'count', 'sum', 'mean', 'min', 'max'])

/**
 * Whether `op` reduces many rows to one value, eg `sum`.
 * Aggregates may appear only in `agg()` or under a window (`.over()`).
 */
export function isAggregateOp(op: IVOp): boolean {
    return AGGREGATE_KINDS.has(op.kind)
}

export class MeanOp extends BaseVOp<dt.DTFloat<64>, 'scalar'> {
    readonly kind = 'mean' as const
    constructor(readonly operand: IVOp<any, any>) {
        super(dt.DTFloat(64), 'scalar')
    }
}

// ---------------------------------------------------------------------------
// String ops
// ---------------------------------------------------------------------------

export class UpperOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTString, DS> {
    readonly kind = 'upper' as const
    constructor(readonly operand: IVOp<dt.DTString, DS>) {
        super(dt.DTString(), operand.dshape())
    }
}

export class LowerOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTString, DS> {
    readonly kind = 'lower' as const
    constructor(readonly operand: IVOp<dt.DTString, DS>) {
        super(dt.DTString(), operand.dshape())
    }
}

export class ContainsOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'contains' as const
    constructor(
        readonly operand: IVOp<dt.DTString, DS1>,
        readonly pattern: IVOp<dt.DTString, DS2>,
    ) {
        super(dt.DTBoolean(), highestDataShape(operand.dshape(), pattern.dshape()))
    }
}

export class StartsWithOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'starts_with' as const
    constructor(
        readonly operand: IVOp<dt.DTString, DS1>,
        readonly prefix: IVOp<dt.DTString, DS2>,
    ) {
        super(dt.DTBoolean(), highestDataShape(operand.dshape(), prefix.dshape()))
    }
}

export class EndsWithOp<
    DS1 extends DataShape = DataShape,
    DS2 extends DataShape = DataShape,
> extends BaseVOp<dt.DTBoolean, HighestDataShape<[DS1, DS2]>> {
    readonly kind = 'ends_with' as const
    constructor(
        readonly operand: IVOp<dt.DTString, DS1>,
        readonly suffix: IVOp<dt.DTString, DS2>,
    ) {
        super(dt.DTBoolean(), highestDataShape(operand.dshape(), suffix.dshape()))
    }
}

// ---------------------------------------------------------------------------
// Date ops
// ---------------------------------------------------------------------------

type TemporalDataType =
    | { typecode: 'date'; nullable: boolean }
    | { typecode: 'time'; nullable: boolean }
    | { typecode: 'timestamp'; nullable: boolean }

export class TemporalToStringOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTString, DS> {
    readonly kind = 'temporal_to_string' as const
    constructor(
        readonly operand: IVOp<TemporalDataType, DS>,
        readonly format: string,
    ) {
        super(dt.DTString(), operand.dshape())
    }
}

// ---------------------------------------------------------------------------
// Window functions
// ---------------------------------------------------------------------------

/** The row's position in its partition, from 1, in the window's order. Valid only as the `func` of a {@link WindowOp}. */
export class RowNumberOp extends BaseVOp<dt.DTInt<64>, 'scalar'> {
    readonly kind = 'row_number' as const
    constructor() {
        super(dt.DTInt(64, { nullable: false }), 'scalar')
    }
}

/** 1 plus the number of rows that come before this row's peers; ties share a rank and leave gaps. Valid only under a {@link WindowOp}. */
export class RankOp extends BaseVOp<dt.DTInt<64>, 'scalar'> {
    readonly kind = 'rank' as const
    constructor() {
        super(dt.DTInt(64, { nullable: false }), 'scalar')
    }
}

/** Like {@link RankOp}, without gaps. Valid only under a {@link WindowOp}. */
export class DenseRankOp extends BaseVOp<dt.DTInt<64>, 'scalar'> {
    readonly kind = 'dense_rank' as const
    constructor() {
        super(dt.DTInt(64, { nullable: false }), 'scalar')
    }
}

/** Ops that are only meaningful as the `func` of a {@link WindowOp}. */
export type RankingOp = RowNumberOp | RankOp | DenseRankOp

/**
 * Evaluate `func`, an aggregate or a ranking function, once per row over that row's window:
 * the rows with the same `partitionBy` values (all rows when empty), ordered by `orderBy`.
 *
 * The frame is SQL's default. Without `orderBy` an aggregate sees the whole partition;
 * with `orderBy` it sees the partition's rows up to and including this row's peers
 * (a running aggregate).
 *
 * The result has one value per row, so its shape is `columnar`.
 */
export class WindowOp<DT extends DataType = DataType> extends BaseVOp<DT, 'columnar'> {
    readonly kind = 'window' as const
    constructor(
        readonly func: IVOp<DT, 'scalar'>,
        readonly partitionBy: IVOp[],
        readonly orderBy: SortSpec[],
    ) {
        super(func.dtype(), 'columnar')
        if (!isAggregateOp(func) && !isRankingOp(func)) {
            throw new Error(
                `A window function must be an aggregate or a ranking function, got '${func.kind}'`,
            )
        }
        if (isRankingOp(func) && orderBy.length === 0) {
            throw new Error(`${func.kind}() needs an orderBy`)
        }
        const spec = [...partitionBy, ...orderBy.map(s => s.op)]
        for (const op of [...childVOps(func), ...spec]) {
            if (someVOp(op, o => o.kind === 'window')) {
                throw new Error('A window function cannot contain another window function')
            }
        }
        for (const op of spec) {
            if (someVOp(op, isAggregateOp)) {
                throw new Error('partitionBy and orderBy cannot contain an aggregate')
            }
        }
    }
}

export function isRankingOp(op: IVOp): op is RankingOp {
    return op.kind === 'row_number' || op.kind === 'rank' || op.kind === 'dense_rank'
}

// ---------------------------------------------------------------------------
// Subqueries
// ---------------------------------------------------------------------------

/**
 * The single value of a relation with one column and at most one row.
 * It is null when the relation has no rows.
 *
 * The relation is evaluated on its own: its column references never read the enclosing relation.
 */
export class ScalarSubqueryOp<DT extends DataType = DataType> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'scalar_subquery' as const
    constructor(
        readonly relation: IROp,
        dtype: DT,
    ) {
        super(dtype, 'scalar')
    }
}

/**
 * Whether `operand` equals any value of the one-column `relation`, like SQL's `IN (subquery)`.
 * With SQL semantics, it is null rather than false when there is no match and `relation` holds a null.
 */
export class InSubqueryOp<DS extends DataShape = DataShape> extends BaseVOp<dt.DTBoolean, DS> {
    readonly kind = 'in_subquery' as const
    constructor(
        readonly operand: IVOp<DataType, DS>,
        readonly relation: IROp,
    ) {
        super(dt.DTBoolean(), operand.dshape())
    }
}

// ---------------------------------------------------------------------------
// Sort specification
// ---------------------------------------------------------------------------

export type NullsOrder = 'first' | 'last'

export class SortSpec {
    constructor(
        readonly op: IVOp<any, any>,
        readonly direction: 'asc' | 'desc',
        readonly nulls?: NullsOrder,
    ) {}
}

// ---------------------------------------------------------------------------
// BuiltinOp — discriminated union for exhaustive compiler type-checking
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
    | CoalesceOp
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
    // window functions
    | WindowOp
    | RowNumberOp
    | RankOp
    | DenseRankOp
    // subqueries
    | ScalarSubqueryOp
    | InSubqueryOp
