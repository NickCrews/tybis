import { type DataType } from '../datatype.js'
import * as dt from '../datatype.js'
import { highestDataShape } from '../datashape.js'
import { defineVOp, type IROp, type IVOp, type NodeOf } from '../ir.js'
import { getOp, opSet, type NodesOf } from '../opset.js'
import { childVOps, someVOp } from '../walk.js'

import * as litOps from './lit.js'

type Unary<D extends DataType = DataType> = { operand: IVOp<D> }
type Binary<D extends DataType = DataType> = { left: IVOp<D>; right: IVOp<D> }

const sameShape = (a: Unary) => a.operand.dshape
const binaryShape = (a: Binary) => highestDataShape(a.left.dshape, a.right.dshape)

function unary<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Unary<D>) => DataType,
) {
    return defineVOp({ kind, type: (a: Unary<D>) => ({ dtype: out(a), dshape: sameShape(a) }) })
}
function binary<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Binary<D>) => DataType,
) {
    return defineVOp({ kind, type: (a: Binary<D>) => ({ dtype: out(a), dshape: binaryShape(a) }) })
}
function aggregate<const K extends string, D extends DataType>(
    kind: K,
    out: (a: Unary<D>) => DataType,
) {
    return defineVOp({
        kind,
        type: (a: Unary<D>) => ({ dtype: out(a), dshape: 'scalar' as const }),
        meta: { aggregate: true },
    })
}
const boolean = () => dt.DTBoolean()
const highest = (a: Binary) => dt.highestDataType(a.left.dtype, a.right.dtype)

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
    type: (a: { name: string; dtype: DataType; side?: JoinSide }) => ({
        dtype: a.dtype,
        dshape: 'columnar',
    }),
})
export type ColRefOp = NodeOf<typeof ColRef>

// ---------------------------------------------------------------------------
// Generic operations
// ---------------------------------------------------------------------------

export const IsNotNull = unary('is_not_null', boolean)
export type IsNotNullOp = NodeOf<typeof IsNotNull>
export const IsNull = unary('is_null', boolean)
export type IsNullOp = NodeOf<typeof IsNull>

/** Counts rows, like SQL's COUNT(*). */
export const CountStar = defineVOp({
    kind: 'count_star',
    type: () => ({ dtype: dt.DTInt(64), dshape: 'scalar' }),
    meta: { aggregate: true },
})
export type CountStarOp = NodeOf<typeof CountStar>

/** Counts the non-null values of `operand`, like SQL's COUNT(x). */
export const Count = aggregate('count', () => dt.DTInt(64))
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
    return binary(kind, a => {
        assertOrderable(a.left.dtype, kind)
        assertOrderable(a.right.dtype, kind)
        return dt.DTBoolean()
    })
}
function extreme<const K extends string>(kind: K) {
    return aggregate(kind, a => {
        assertOrderable(a.operand.dtype, kind)
        return a.operand.dtype
    })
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
export const Eq = binary('eq', boolean)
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

export const LogicalNot = unary<'not', dt.DTBoolean>('not', boolean)
export type LogicalNotOp = NodeOf<typeof LogicalNot>
export const LogicalAnd = binary<'and', dt.DTBoolean>('and', boolean)
export type LogicalAndOp = NodeOf<typeof LogicalAnd>
export const LogicalOr = binary<'or', dt.DTBoolean>('or', boolean)
export type LogicalOrOp = NodeOf<typeof LogicalOr>

// ---------------------------------------------------------------------------
// Arithmetic ops
// ---------------------------------------------------------------------------

export const Add = binary('add', highest)
export type AddOp = NodeOf<typeof Add>
export const Sub = binary('sub', highest)
export type SubOp = NodeOf<typeof Sub>
export const Mul = binary('mul', highest)
export type MulOp = NodeOf<typeof Mul>
/** `left / right`. Ints divide to a float64, never truncating. */
export const Div = binary('div', (a: Binary) => dt.quotientDataType(a.left.dtype, a.right.dtype))
export type DivOp = NodeOf<typeof Div>
export const Sum = aggregate('sum', a => a.operand.dtype)
export type SumOp = NodeOf<typeof Sum>
export const Mean = aggregate('mean', () => dt.DTFloat(64))
export type MeanOp = NodeOf<typeof Mean>

// ---------------------------------------------------------------------------
// String ops
// ---------------------------------------------------------------------------

export const Upper = unary<'upper', dt.DTString>('upper', () => dt.DTString())
export type UpperOp = NodeOf<typeof Upper>
export const Lower = unary<'lower', dt.DTString>('lower', () => dt.DTString())
export type LowerOp = NodeOf<typeof Lower>

type StringPair<Slot extends string> = { operand: IVOp<dt.DTString> } & {
    [K in Slot]: IVOp<dt.DTString>
}
function stringTest<const K extends string, const Slot extends string>(kind: K, slot: Slot) {
    return defineVOp({
        kind,
        type: (a: StringPair<Slot>) => ({
            dtype: dt.DTBoolean(),
            dshape: highestDataShape(a.operand.dshape, (a as Record<string, IVOp>)[slot]!.dshape),
        }),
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

type TemporalDataType = dt.DTDate | dt.DTTime | dt.DTTimestamp

export const TemporalToString = defineVOp({
    kind: 'temporal_to_string',
    type: (a: Unary<TemporalDataType> & { format: string }) => ({
        dtype: dt.DTString(),
        dshape: sameShape(a),
    }),
})
export type TemporalToStringOp = NodeOf<typeof TemporalToString>

// ---------------------------------------------------------------------------
// Interval ops
// ---------------------------------------------------------------------------

function intervalOf(kind: string, d: DataType): dt.DTInterval {
    if (d.typecode !== 'interval') {
        throw new Error(`${kind}: expected an interval, got ${JSON.stringify(d)}`)
    }
    return d
}

type DateShift = { operand: IVOp<dt.DTDate>; interval: IVOp<dt.DTInterval<'month' | 'month_day'>> }
function dateShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        type: (a: DateShift) => {
            if (a.operand.dtype.typecode !== 'date') {
                throw new Error(`${kind}: expected a date, got ${JSON.stringify(a.operand.dtype)}`)
            }
            const fields = intervalOf(kind, a.interval.dtype).fields
            // The result would be a wall-clock date and time, which tybis has no dtype for.
            if (fields === 'month_day_time') {
                throw new Error(
                    `${kind}: a date can only be shifted by an interval of months and days, not one with fields '${fields}'`,
                )
            }
            return {
                dtype: dt.DTDate(),
                dshape: highestDataShape(a.operand.dshape, a.interval.dshape),
            }
        },
    })
}

type TimestampShift = { operand: IVOp<dt.DTTimestamp>; interval: IVOp<dt.DTInterval> }
function timestampShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        type: (a: TimestampShift) => {
            if (a.operand.dtype.typecode !== 'timestamp') {
                throw new Error(
                    `${kind}: expected a timestamp, got ${JSON.stringify(a.operand.dtype)}`,
                )
            }
            intervalOf(kind, a.interval.dtype)
            return {
                dtype: dt.DTTimestamp(),
                dshape: highestDataShape(a.operand.dshape, a.interval.dshape),
            }
        },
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

const intervalPair = (a: Binary<dt.DTInterval>, kind: string) =>
    dt.DTInterval(
        dt.widerIntervalFields(
            intervalOf(kind, a.left.dtype).fields,
            intervalOf(kind, a.right.dtype).fields,
        ),
    )

/** The sum of two intervals, part by part. */
export const IntervalAdd = binary<'interval_add', dt.DTInterval>('interval_add', a =>
    intervalPair(a, 'interval_add'),
)
export type IntervalAddOp = NodeOf<typeof IntervalAdd>
/** The difference of two intervals, part by part. */
export const IntervalSub = binary<'interval_sub', dt.DTInterval>('interval_sub', a =>
    intervalPair(a, 'interval_sub'),
)
export type IntervalSubOp = NodeOf<typeof IntervalSub>
/** An interval times an integer, part by part. */
export const IntervalMul = defineVOp({
    kind: 'interval_mul',
    type: (a: { interval: IVOp<dt.DTInterval>; factor: IVOp<dt.DTInt> }) => {
        if (a.factor.dtype.typecode !== 'int') {
            throw new Error(
                `interval_mul: the factor must be an int, got ${JSON.stringify(a.factor.dtype)}`,
            )
        }
        return {
            dtype: dt.DTInterval(intervalOf('interval_mul', a.interval.dtype).fields),
            dshape: highestDataShape(a.interval.dshape, a.factor.dshape),
        }
    },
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
    type: (a: Unary & { direction: 'asc' | 'desc'; nulls?: NullsOrder }) => {
        assertOrderable(a.operand.dtype, 'sort_key')
        return { dtype: a.operand.dtype, dshape: sameShape(a) }
    },
})
export type SortKeyOp = NodeOf<typeof SortKey>

// ---------------------------------------------------------------------------
// Coalesce
// ---------------------------------------------------------------------------

/** The first non-null of `operands`, which share a data type. */
export const Coalesce = defineVOp({
    kind: 'coalesce',
    type: (a: { operands: readonly IVOp[]; dtype: DataType }) => {
        if (a.operands.length === 0) throw new Error('coalesce needs at least one operand')
        return {
            dtype: a.dtype,
            dshape: a.operands.map(o => o.dshape).reduce((x, y) => highestDataShape(x, y)),
        }
    },
})
export type CoalesceOp = NodeOf<typeof Coalesce>

// ---------------------------------------------------------------------------
// Window functions
// ---------------------------------------------------------------------------

const ranking = <const K extends string>(kind: K, description: string) =>
    defineVOp({
        kind,
        type: () => ({ dtype: dt.DTInt(64, { nullable: false }), dshape: 'scalar' as const }),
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

/**
 * `func`, an aggregate or a ranking op, evaluated for each row over the rows with the same
 * `groupBy` values, sorted by `sortBy` (`sort_key` ops). One value per row.
 */
export const Window = defineVOp({
    kind: 'window',
    type: (a: { func: IVOp; groupBy: readonly IVOp[]; sortBy: readonly IVOp[] }, ops) => {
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
        return { dtype: a.func.dtype, dshape: 'columnar' as const }
    },
})
export type WindowOp = NodeOf<typeof Window>

// ---------------------------------------------------------------------------
// Subqueries
// ---------------------------------------------------------------------------

/** The value of a relation with one column and at most one row; null when it has no row. */
export const ScalarSubquery = defineVOp({
    kind: 'scalar_subquery',
    type: (a: { relation: IROp }) => {
        const dtypes = Object.values(a.relation.schema)
        if (dtypes.length !== 1) {
            throw new Error(`A scalar subquery needs one column, got ${dtypes.length}`)
        }
        return { dtype: { ...dtypes[0]!, nullable: true }, dshape: 'scalar' as const }
    },
})
export type ScalarSubqueryOp = NodeOf<typeof ScalarSubquery>

/** Whether `operand` equals a value of `relation`, a relation with one column; SQL's `IN (subquery)`. */
export const InSubquery = defineVOp({
    kind: 'in_subquery',
    type: (a: { operand: IVOp; relation: IROp }) => {
        // The backend's IN compares intervals with its own equality, not tybis's.
        if (a.operand.dtype.typecode === 'interval') {
            throw new Error('in_subquery: intervals are not supported')
        }
        return { dtype: dt.DTBoolean(), dshape: a.operand.dshape }
    },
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
