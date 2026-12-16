import { type DataType } from '../datatype.js'
import * as dt from '../datatype.js'
import { defineVOp, makerOf, type FromArgs, type IROp, type IVOp, type NodeOf } from '../ir.js'
import { getOp, opSet, type NodesOf } from '../opset.js'
import type { Schema } from '../schema.js'
import {
    argOf,
    dtypeOf,
    highestDtypeOf,
    intervalOf,
    shapeOf,
    shapeOfEach,
    typed,
    widerIntervalOf,
    type TypeRule,
    type SchemaAt,
    type TypeFn,
} from '../typefn.js'
import { childVOps, someVOp } from '../walk.js'
import * as arg from '../args.js'
import * as at from '../argtypes.js'
import { highestDataShape } from '../datashape.js'

import * as litOps from './lit.js'

type Unary<D extends DataType = DataType> = { operand: IVOp<D> }
type Binary<D extends DataType = DataType> = { left: IVOp<D>; right: IVOp<D> }

const UNARY = arg.object({ operand: arg.vop() })
const BINARY = arg.object({ left: arg.vop(), right: arg.vop() })
const BOOLEAN_UNARY = arg.object({ operand: arg.vop('boolean') })
const BOOLEAN_BINARY = arg.object({ left: arg.vop('boolean'), right: arg.vop('boolean') })
const STRING_UNARY = arg.object({ operand: arg.vop('string') })
const INTERVAL_BINARY = arg.object({ left: arg.vop('interval'), right: arg.vop('interval') })

/** An op on one value: one result per value of `operand`. */
function unary<const K extends string, A extends Unary, const DTS extends FromArgs<DataType, A>>(
    kind: K,
    args: arg.ArgSchema<A>,
    dtype: DTS,
) {
    return defineVOp({ kind, args, dtype, dshape: shapeOf('operand') })
}
/** An op on two values: columnar if either is. */
function binary<const K extends string, A extends Binary, const DTS extends FromArgs<DataType, A>>(
    kind: K,
    args: arg.ArgSchema<A>,
    dtype: DTS,
) {
    return defineVOp({ kind, args, dtype, dshape: shapeOf('left', 'right') })
}
/** An aggregate of one value: one result per group. */
function aggregate<const K extends string, const DTS extends FromArgs<DataType, Unary>>(
    kind: K,
    dtype: DTS,
) {
    return defineVOp({ kind, args: UNARY, dtype, dshape: 'scalar', meta: { aggregate: true } })
}

// ---------------------------------------------------------------------------
// Column reference
// ---------------------------------------------------------------------------

/** Which input of a join a column reference reads. */
export type JoinSide = 'left' | 'right'

/**
 * A column of the relation the expression is evaluated against. `side` is set only inside
 * a join's predicate and outputs, where it says which input the column comes from.
 */
export const ColRef = defineVOp({
    kind: 'col_ref',
    args: arg.object({
        name: arg.string(),
        dtype: arg.dtype(),
        side: arg.optional(arg.literal('left', 'right')),
    }),
    type: a => ({ dtype: at.argOf(a, 'dtype'), dshape: 'columnar' as const }),
})
export type ColRefOp = NodeOf<typeof ColRef>
/** Builds a {@link ColRef} node, typed with the dtype in its args. */
export const colRef = makerOf(ColRef, ColRef.type)

// ---------------------------------------------------------------------------
// Generic operations
// ---------------------------------------------------------------------------

export const IsNotNull = unary('is_not_null', UNARY, dt.DTBoolean())
export type IsNotNullOp = NodeOf<typeof IsNotNull>
export const IsNull = unary('is_null', UNARY, dt.DTBoolean())
export type IsNullOp = NodeOf<typeof IsNull>

/** Counts rows, like SQL's COUNT(*). */
export const CountStar = defineVOp({
    kind: 'count_star',
    args: arg.object({}),
    dtype: dt.DTInt(64),
    dshape: 'scalar',
    meta: { aggregate: true },
})
export type CountStarOp = NodeOf<typeof CountStar>

/** Counts the non-null values of `operand`, like SQL's COUNT(x). */
export const Count = aggregate('count', dt.DTInt(64))
export type CountOp = NodeOf<typeof Count>

// ---------------------------------------------------------------------------
// Comparison ops
// ---------------------------------------------------------------------------

/**
 * Throw if `dtype` has no order, as for `gt`, `min` and sort keys.
 *
 * Intervals have none. An interval's length depends on the date it is added to: from Jan 1,
 * 1 month is 31 days, longer than 30 days; from Feb 1, 2023 it is 28 days, shorter. Likewise
 * 1 day is 23 or 25 hours across a daylight saving change. So no order agrees with what
 * intervals do:
 * - Postgres and DuckDB order by a length with 30-day months and 24-hour days. That order
 *   finds 1 month equal to 30 days, while `eq` compares each part and finds them different.
 * - Comparing (months, days, micros) as a tuple agrees with `eq` but has no meaning: it
 *   would put 1 month after 1000 days.
 */
function assertOrderable(dtype: DataType, what: string): void {
    if (dtype.typecode === 'interval') {
        throw new Error(`${what}: intervals have no order`)
    }
}
function ordering<const K extends string>(kind: K) {
    return binary(kind, BINARY, a => {
        assertOrderable(a.left.dtype, kind)
        assertOrderable(a.right.dtype, kind)
        return dt.DTBoolean()
    })
}
function extreme<const K extends string>(kind: K) {
    return aggregate(
        kind,
        dtypeOf('operand', a => assertOrderable(a.operand.dtype, kind)),
    )
}

/**
 * Equality. Two intervals are equal when their months, days and micros are each equal.
 *
 * So 1 month is not 30 days, though Postgres and DuckDB find them equal: they compare
 * lengths with 30-day months and 24-hour days. That rule is not what the intervals do. Added
 * to Jan 1, 1 month gives Feb 1 and 30 days gives Jan 31; added to Feb 1, 2023, they give
 * Mar 1 and Mar 3. Two intervals that land on different dates are not the same value, and
 * likewise 1 day is not 24 hours across a daylight saving change.
 */
export const Eq = binary('eq', BINARY, dt.DTBoolean())
export type EqOp = NodeOf<typeof Eq>
export const Gt = ordering('gt')
export type GtOp = NodeOf<typeof Gt>
export const Ge = ordering('ge')
export type GeOp = NodeOf<typeof Ge>
export const Lt = ordering('lt')
export type LtOp = NodeOf<typeof Lt>
export const Le = ordering('le')
export type LeOp = NodeOf<typeof Le>
export const Min = extreme('min')
export type MinOp = NodeOf<typeof Min>
export const Max = extreme('max')
export type MaxOp = NodeOf<typeof Max>

// ---------------------------------------------------------------------------
// Boolean logic ops
// ---------------------------------------------------------------------------

export const LogicalNot = unary('not', BOOLEAN_UNARY, dt.DTBoolean())
export type LogicalNotOp = NodeOf<typeof LogicalNot>
export const LogicalAnd = binary('and', BOOLEAN_BINARY, dt.DTBoolean())
export type LogicalAndOp = NodeOf<typeof LogicalAnd>
export const LogicalOr = binary('or', BOOLEAN_BINARY, dt.DTBoolean())
export type LogicalOrOp = NodeOf<typeof LogicalOr>

// ---------------------------------------------------------------------------
// Arithmetic ops
// ---------------------------------------------------------------------------

export const Add = defineVOp({
    kind: 'add',
    args: BINARY,
    type: a => ({
        dtype: dt.highestDataType(at.dtypeOf(a, 'left'), at.dtypeOf(a, 'right')),
        dshape: highestDataShape(at.dshapeOf(a, 'left'), at.dshapeOf(a, 'right')),
    }),
})
export type AddOp = NodeOf<typeof Add>
/** Builds an {@link Add} node, typed with the dtype and shape of its args. */
export const add = makerOf(Add, Add.type)
export const Sub = binary('sub', BINARY, highestDtypeOf('left', 'right'))
export type SubOp = NodeOf<typeof Sub>
export const Mul = binary('mul', BINARY, highestDtypeOf('left', 'right'))
export type MulOp = NodeOf<typeof Mul>
/** `left / right`. Ints divide to a float64, never truncating. */
export const Div = defineVOp({
    kind: 'div',
    args: BINARY,
    type: a => ({
        dtype: dt.quotientDataType(at.dtypeOf(a, 'left'), at.dtypeOf(a, 'right')),
        dshape: highestDataShape(at.dshapeOf(a, 'left'), at.dshapeOf(a, 'right')),
    }),
})
export type DivOp = NodeOf<typeof Div>
/** Builds a {@link Div} node, typed with the dtype and shape of its args. */
export const div = makerOf(Div, Div.type)
export const Sum = defineVOp({
    kind: 'sum',
    args: UNARY,
    type: a => ({ dtype: at.dtypeOf(a, 'operand'), dshape: 'scalar' as const }),
    meta: { aggregate: true },
})
export type SumOp = NodeOf<typeof Sum>
/** Builds a {@link Sum} node, typed with the dtype of its operand. */
export const sum = makerOf(Sum, Sum.type)
export const Mean = aggregate('mean', dt.DTFloat(64))
export type MeanOp = NodeOf<typeof Mean>

// ---------------------------------------------------------------------------
// String ops
// ---------------------------------------------------------------------------

export const Upper = unary('upper', STRING_UNARY, dt.DTString())
export type UpperOp = NodeOf<typeof Upper>
export const Lower = unary('lower', STRING_UNARY, dt.DTString())
export type LowerOp = NodeOf<typeof Lower>

type StringPair<Slot extends string> = { operand: IVOp<dt.DTString> } & {
    [K in Slot]: IVOp<dt.DTString>
}
function stringTest<const K extends string, const Slot extends string>(kind: K, slot: Slot) {
    const args = arg.object({
        operand: arg.vop('string'),
        [slot]: arg.vop('string'),
    }) as arg.ArgSchema<StringPair<Slot>>
    return defineVOp({
        kind,
        args,
        dtype: dt.DTBoolean(),
        dshape: shapeOf('operand', slot),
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

export const TemporalToString = defineVOp({
    kind: 'temporal_to_string',
    args: arg.object({ operand: arg.vop('date', 'time', 'timestamp'), format: arg.string() }),
    dtype: dt.DTString(),
    dshape: shapeOf('operand'),
})
export type TemporalToStringOp = NodeOf<typeof TemporalToString>

// ---------------------------------------------------------------------------
// Interval ops
// ---------------------------------------------------------------------------

function asInterval(kind: string, d: DataType): dt.DTInterval {
    if (d.typecode !== 'interval') {
        throw new Error(`${kind}: expected an interval, got ${JSON.stringify(d)}`)
    }
    return d
}

function dateShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        args: arg.object({ operand: arg.vop('date'), interval: arg.vop('interval') }),
        dtype: a => {
            const fields = asInterval(kind, a.interval.dtype).fields
            // The result would be a wall-clock date and time, which tybis has no dtype for.
            if (fields === 'month_day_time') {
                throw new Error(
                    `${kind}: a date can only be shifted by an interval of months and days, not one with fields '${fields}'`,
                )
            }
            return dt.DTDate()
        },
        dshape: shapeOf('operand', 'interval'),
    })
}

function timestampShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        args: arg.object({ operand: arg.vop('timestamp'), interval: arg.vop('interval') }),
        dtype: dt.DTTimestamp(),
        dshape: shapeOf('operand', 'interval'),
    })
}

/**
 * A date plus an interval of months and days: the months first, then the days. Adding months
 * keeps the day of the month, clamped to the month's last day: Jan 31 plus 1 month is Feb 28
 * or 29. No time zone is involved.
 */
export const DateAdd = dateShift('date_add')
export type DateAddOp = NodeOf<typeof DateAdd>
/** A date minus an interval of months and days: {@link DateAdd} of the negated interval. */
export const DateSub = dateShift('date_sub')
export type DateSubOp = NodeOf<typeof DateSub>

/**
 * A timestamp plus an interval: the months first, then the days, then the micros. Months are
 * added as for {@link DateAdd}. Months and days keep the wall-clock time in the backend's
 * session time zone, so 1 day may be 23 or 25 hours across a daylight saving change; micros
 * add exact time.
 */
export const TimestampAdd = timestampShift('timestamp_add')
export type TimestampAddOp = NodeOf<typeof TimestampAdd>
/** A timestamp minus an interval: {@link TimestampAdd} of the negated interval. */
export const TimestampSub = timestampShift('timestamp_sub')
export type TimestampSubOp = NodeOf<typeof TimestampSub>

/** The sum of two intervals, part by part. */
export const IntervalAdd = binary('interval_add', INTERVAL_BINARY, widerIntervalOf('left', 'right'))
export type IntervalAddOp = NodeOf<typeof IntervalAdd>
/** The difference of two intervals, part by part. */
export const IntervalSub = binary('interval_sub', INTERVAL_BINARY, widerIntervalOf('left', 'right'))
export type IntervalSubOp = NodeOf<typeof IntervalSub>
/** An interval times an integer, part by part. */
export const IntervalMul = defineVOp({
    kind: 'interval_mul',
    args: arg.object({ interval: arg.vop('interval'), factor: arg.vop('int') }),
    dtype: intervalOf('interval'),
    dshape: shapeOf('interval', 'factor'),
})
export type IntervalMulOp = NodeOf<typeof IntervalMul>

// ---------------------------------------------------------------------------
// Sort keys
// ---------------------------------------------------------------------------

export type NullsOrder = 'first' | 'last'

/**
 * A sort key: `operand` in a direction. Only valid as a key of a sort. Without `nulls`, nulls
 * sort last in either direction, as in DuckDB.
 */
export const SortKey = defineVOp({
    kind: 'sort_key',
    args: arg.object({
        operand: arg.vop(),
        direction: arg.literal('asc', 'desc'),
        nulls: arg.optional(arg.literal('first', 'last')),
    }),
    dtype: dtypeOf('operand', a => assertOrderable(a.operand.dtype, 'sort_key')),
    dshape: shapeOf('operand'),
})
export type SortKeyOp = NodeOf<typeof SortKey>

// ---------------------------------------------------------------------------
// Coalesce
// ---------------------------------------------------------------------------

/** The first non-null of `operands`, which share a data type. */
export const Coalesce = defineVOp({
    kind: 'coalesce',
    args: arg.object({ operands: arg.array(arg.vop()), dtype: arg.dtype() }),
    dtype: argOf('dtype', (a: { operands: readonly IVOp[]; dtype: DataType }) => {
        if (a.operands.length === 0) throw new Error('coalesce needs at least one operand')
    }),
    dshape: shapeOfEach('operands'),
})
export type CoalesceOp = NodeOf<typeof Coalesce>

// ---------------------------------------------------------------------------
// Window functions
// ---------------------------------------------------------------------------

/** A non-nullable int64: a ranking is never null. */
export type NonNullInt64 = { typecode: 'int'; size: 64; nullable: false }

const ranking = <const K extends string>(kind: K, description: string) =>
    defineVOp({
        kind,
        args: arg.object({}),
        dtype: dt.DTInt(64, { nullable: false }) as NonNullInt64,
        dshape: 'scalar',
        meta: { ranking: true, description },
    })
/** The row's position in its window, from 1. */
export const RowNumber = ranking('row_number', "The row's position in its window, from 1")
export type RowNumberOp = NodeOf<typeof RowNumber>
/** The row's rank in its window; ties share a rank and the next rank skips. */
export const Rank = ranking('rank', "The row's rank in its window, with gaps after ties")
export type RankOp = NodeOf<typeof Rank>
/** The row's rank in its window; ties share a rank and the next rank does not skip. */
export const DenseRank = ranking('dense_rank', "The row's rank in its window, without gaps")
export type DenseRankOp = NodeOf<typeof DenseRank>

type WindowArgs = { func: IVOp; groupBy: readonly IVOp[]; sortBy: readonly SortKeyOp[] }

/**
 * `func`, an aggregate or a ranking op, evaluated for each row over the rows with the same
 * `groupBy` values, sorted by `sortBy` (`sort_key` ops). One value per row.
 */
export const Window = defineVOp({
    kind: 'window',
    args: arg.object({
        func: arg.vop(),
        groupBy: arg.array(arg.vop()),
        sortBy: arg.array(arg.nodeOf(SortKey)),
    }),
    dtype: dtypeOf('func', (a: WindowArgs, ops) => {
        const meta = getOp(ops, a.func.kind)?.meta
        if (!meta?.aggregate && !meta?.ranking) {
            throw new Error(
                `A window function must be an aggregate or a ranking function, got: ${a.func.kind}`,
            )
        }
        if (meta.ranking && a.sortBy.length === 0) {
            throw new Error(`${a.func.kind}() needs an sortBy`)
        }
        const spec = [...a.groupBy, ...a.sortBy]
        for (const op of [...childVOps(a.func), ...spec]) {
            if (someVOp(op, o => o.kind === 'window')) {
                throw new Error('A window function cannot contain another window function')
            }
        }
        for (const op of spec) {
            if (someVOp(op, o => Boolean(getOp(ops, o.kind)?.meta.aggregate))) {
                throw new Error('groupBy and sortBy cannot contain an aggregate')
            }
        }
    }),
    dshape: 'columnar',
})
export type WindowOp = NodeOf<typeof Window>

// ---------------------------------------------------------------------------
// Subqueries
// ---------------------------------------------------------------------------

/** `D` with `nullable: true`. */
export type Nullable<D> = { [P in keyof D]: P extends 'nullable' ? true : D[P] }

/** The {@link TypeFn} of a scalar subquery's dtype: its one column's, made nullable. */
/**
 * The core of a scalar subquery's dtype rule: the one column of the input schema, made
 * nullable, since the subquery may have no row.
 */
export interface NullableColumnOf extends TypeFn<DataType> {
    readonly out: this['args'] extends infer S extends Schema ? NullableColumn<S> : DataType
}

/** The dtype of the one column of schema `S`, made nullable. */
export type NullableColumn<S extends Schema> = string extends keyof S
    ? DataType
    : Nullable<S[keyof S]> extends infer D extends DataType
      ? D
      : DataType

/** The value of a relation with one column and at most one row; null when it has no row. */
export const ScalarSubquery = defineVOp({
    kind: 'scalar_subquery',
    args: arg.object({ relation: arg.rop() }),
    dtype: typed<TypeRule<DataType, SchemaAt<'relation'>, NullableColumnOf>>()(
        (a: { relation: IROp }) => {
            const dtypes = Object.values(a.relation.schema)
            if (dtypes.length !== 1) {
                throw new Error(`A scalar subquery needs one column, got ${dtypes.length}`)
            }
            return { ...dtypes[0]!, nullable: true } as DataType
        },
    ),
    dshape: 'scalar',
})
export type ScalarSubqueryOp = NodeOf<typeof ScalarSubquery>

/** Whether `operand` equals a value of `relation`, a relation with one column; SQL's `IN (subquery)`. */
export const InSubquery = defineVOp({
    kind: 'in_subquery',
    args: arg.object({ operand: arg.vop(), relation: arg.rop() }),
    dtype: a => {
        // The backend's IN compares intervals with its own equality, not tybis's.
        if (a.operand.dtype.typecode === 'interval') {
            throw new Error('in_subquery: intervals are not supported')
        }
        return dt.DTBoolean()
    },
    dshape: shapeOf('operand'),
})
export type InSubqueryOp = NodeOf<typeof InSubquery>

// ---------------------------------------------------------------------------
// The core value ops
// ---------------------------------------------------------------------------

/** The value ops defined by the core. */
export const CORE_VOPS = opSet(
    litOps.IntLiteral,
    litOps.FloatLiteral,
    litOps.StringLiteral,
    litOps.BooleanLiteral,
    litOps.NullLiteral,
    litOps.TimestampLiteral,
    litOps.DateLiteral,
    litOps.TimeLiteral,
    litOps.IntervalLiteral,
    litOps.UuidLiteral,
    ColRef,
    IsNotNull,
    IsNull,
    CountStar,
    Count,
    Eq,
    Gt,
    Ge,
    Lt,
    Le,
    Min,
    Max,
    LogicalNot,
    LogicalAnd,
    LogicalOr,
    Add,
    Sub,
    Mul,
    Div,
    Sum,
    Mean,
    Upper,
    Lower,
    Contains,
    StartsWith,
    EndsWith,
    TemporalToString,
    DateAdd,
    DateSub,
    TimestampAdd,
    TimestampSub,
    IntervalAdd,
    IntervalSub,
    IntervalMul,
    SortKey,
    Coalesce,
    Window,
    RowNumber,
    Rank,
    DenseRank,
    ScalarSubquery,
    InSubquery,
)

/** A node of a core value op: a union to `switch` on by `kind`. */
export type BuiltinVOp = NodesOf<typeof CORE_VOPS>
