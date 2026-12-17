import { type DataType } from '../datatype.js'
import * as dt from '../datatype.js'
import { highestDataShape, type DataShape } from '../datashape.js'
import { defineVOp, type FromArgs, type IVOp, type NodeOf } from '../ir.js'
import { getOp, opSet, type NodesOf } from '../opset.js'
import { childVOps, someVOp } from '../walk.js'
import * as arg from '../args.js'

import * as litOps from './lit.js'

type Unary<D extends DataType = DataType> = { operand: IVOp<D> }
type Binary<D extends DataType = DataType> = { left: IVOp<D>; right: IVOp<D> }

const UNARY = arg.object({ operand: arg.vop() })
const BINARY = arg.object({ left: arg.vop(), right: arg.vop() })
const BOOLEAN_UNARY = arg.object({ operand: arg.vop('boolean') })
const BOOLEAN_BINARY = arg.object({ left: arg.vop('boolean'), right: arg.vop('boolean') })
const STRING_UNARY = arg.object({ operand: arg.vop('string') })
const INTERVAL_BINARY = arg.object({ left: arg.vop('interval'), right: arg.vop('interval') })

const sameShape = (a: Unary) => a.operand.dshape
const binaryShape = (a: Binary) => highestDataShape(a.left.dshape, a.right.dshape)

function unary<const K extends string, A extends Unary>(
    kind: K,
    args: arg.ArgSchema<A>,
    dtype: FromArgs<DataType, A>,
) {
    return defineVOp({ kind, args, dtype, dshape: sameShape })
}
function binary<const K extends string, A extends Binary>(
    kind: K,
    args: arg.ArgSchema<A>,
    dtype: FromArgs<DataType, A>,
) {
    return defineVOp({ kind, args, dtype, dshape: binaryShape })
}
function aggregate<const K extends string>(kind: K, dtype: FromArgs<DataType, Unary>) {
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
    dtype: a => a.dtype,
    dshape: 'columnar',
})
export type ColRefOp = NodeOf<typeof ColRef>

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

/**
 * Counts the distinct non-null values of `operand`, like SQL's COUNT(DISTINCT x).
 *
 * Intervals are rejected: Postgres and DuckDB find 1 month and 30 days the same value under
 * DISTINCT, while `eq` finds them different (see `Eq`).
 */
export const CountDistinct = aggregate('count_distinct', a => {
    if (a.operand.dtype.typecode === 'interval') {
        throw new Error('count_distinct: intervals have no distinctness that agrees with eq')
    }
    return dt.DTInt(64)
})
export type CountDistinctOp = NodeOf<typeof CountDistinct>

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
    // Backends order lists differently, eg by length first or element by element.
    if (dtype.typecode === 'list') {
        throw new Error(`${what}: lists have no order`)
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

/**
 * `left + right`. Its dtype is the highest of the two; a decimal sum has one more digit than
 * either, see `arithmeticDataType`.
 */
export const Add = binary('add', BINARY, a =>
    dt.arithmeticDataType('add', a.left.dtype, a.right.dtype),
)
export type AddOp = NodeOf<typeof Add>
/** `left - right`, with the dtype of {@link Add}. */
export const Sub = binary('sub', BINARY, a =>
    dt.arithmeticDataType('sub', a.left.dtype, a.right.dtype),
)
export type SubOp = NodeOf<typeof Sub>
/** `left * right`. A decimal product's scale is the sum of the scales, see `arithmeticDataType`. */
export const Mul = binary('mul', BINARY, a =>
    dt.arithmeticDataType('mul', a.left.dtype, a.right.dtype),
)
export type MulOp = NodeOf<typeof Mul>
/** `left / right`. Ints and decimals divide to a float64, never truncating. */
export const Div = binary('div', BINARY, a => dt.quotientDataType(a.left.dtype, a.right.dtype))
export type DivOp = NodeOf<typeof Div>
/** The sum of `operand`. A decimal sum has the most digits, see `sumDataType`. */
export const Sum = aggregate('sum', a => dt.sumDataType(a.operand.dtype))
export type SumOp = NodeOf<typeof Sum>
export const Mean = aggregate('mean', dt.DTFloat(64))
export type MeanOp = NodeOf<typeof Mean>

// ---------------------------------------------------------------------------
// Casts
// ---------------------------------------------------------------------------

/**
 * `operand` converted to the dtype `to`, like SQL's `CAST(operand AS to)`. Ints, floats,
 * decimals and strings convert to each other; any dtype converts to itself. How a value that
 * does not fit is rounded, or whether it is an error, is up to the backend.
 */
export const Cast = defineVOp({
    kind: 'cast',
    args: arg.object({ operand: arg.vop(), to: arg.dtype() }),
    dtype: a => {
        if (!dt.isCastable(a.operand.dtype, a.to)) {
            throw new Error(
                `cast: cannot cast ${a.operand.dtype.typecode} to ${a.to.typecode}; casts are between int, float, decimal and string`,
            )
        }
        return a.to
    },
    dshape: sameShape,
})
export type CastOp = NodeOf<typeof Cast>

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
        dshape: a => highestDataShape(a.operand.dshape, (a as Record<string, IVOp>)[slot]!.dshape),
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
    dshape: sameShape,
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

function dateShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        args: arg.object({ operand: arg.vop('date'), interval: arg.vop('interval') }),
        dtype: a => {
            const fields = intervalOf(kind, a.interval.dtype).fields
            // The result would be a wall-clock date and time, which tybis has no dtype for.
            if (fields === 'month_day_time') {
                throw new Error(
                    `${kind}: a date can only be shifted by an interval of months and days, not one with fields '${fields}'`,
                )
            }
            return dt.DTDate()
        },
        dshape: a => highestDataShape(a.operand.dshape, a.interval.dshape),
    })
}

function timestampShift<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        args: arg.object({ operand: arg.vop('timestamp'), interval: arg.vop('interval') }),
        dtype: dt.DTTimestamp(),
        dshape: a => highestDataShape(a.operand.dshape, a.interval.dshape),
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
export const IntervalAdd = binary('interval_add', INTERVAL_BINARY, a =>
    intervalPair(a, 'interval_add'),
)
export type IntervalAddOp = NodeOf<typeof IntervalAdd>
/** The difference of two intervals, part by part. */
export const IntervalSub = binary('interval_sub', INTERVAL_BINARY, a =>
    intervalPair(a, 'interval_sub'),
)
export type IntervalSubOp = NodeOf<typeof IntervalSub>
/** An interval times an integer, part by part. */
export const IntervalMul = defineVOp({
    kind: 'interval_mul',
    args: arg.object({ interval: arg.vop('interval'), factor: arg.vop('int') }),
    dtype: a => dt.DTInterval(a.interval.dtype.fields),
    dshape: a => highestDataShape(a.interval.dshape, a.factor.dshape),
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
    dtype: a => {
        assertOrderable(a.operand.dtype, 'sort_key')
        return a.operand.dtype
    },
    dshape: sameShape,
})
export type SortKeyOp = NodeOf<typeof SortKey>

// ---------------------------------------------------------------------------
// Coalesce
// ---------------------------------------------------------------------------

/** The first non-null of `operands`, which share a data type. */
export const Coalesce = defineVOp({
    kind: 'coalesce',
    args: arg.object({ operands: arg.array(arg.vop()), dtype: arg.dtype() }),
    dtype: a => {
        if (a.operands.length === 0) throw new Error('coalesce needs at least one operand')
        return a.dtype
    },
    dshape: a => a.operands.map(o => o.dshape).reduce((x, y) => highestDataShape(x, y)),
})
export type CoalesceOp = NodeOf<typeof Coalesce>

// ---------------------------------------------------------------------------
// Window functions
// ---------------------------------------------------------------------------

const ranking = <const K extends string>(kind: K, description: string) =>
    defineVOp({
        kind,
        args: arg.object({}),
        dtype: dt.DTInt(64, { nullable: false }),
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
    dtype: (a, ops) => {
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
        return a.func.dtype
    },
    dshape: 'columnar',
})
export type WindowOp = NodeOf<typeof Window>

// ---------------------------------------------------------------------------
// Subqueries
// ---------------------------------------------------------------------------

/** The value of a relation with one column and at most one row; null when it has no row. */
export const ScalarSubquery = defineVOp({
    kind: 'scalar_subquery',
    args: arg.object({ relation: arg.rop() }),
    dtype: a => {
        const dtypes = Object.values(a.relation.schema)
        if (dtypes.length !== 1) {
            throw new Error(`A scalar subquery needs one column, got ${dtypes.length}`)
        }
        return { ...dtypes[0]!, nullable: true }
    },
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
    dshape: a => a.operand.dshape,
})
export type InSubqueryOp = NodeOf<typeof InSubquery>

// ---------------------------------------------------------------------------
// Membership in a list of values
// ---------------------------------------------------------------------------

const isNumeric = (d: DataType) => d.typecode === 'int' || d.typecode === 'float'

/**
 * Whether `operand` equals one of `values`; SQL's `x IN (a, b, c)`. The values may be any
 * value ops, usually literals. Each must have the operand's typecode, both must be numeric,
 * or the value must have the null dtype, such as a null literal.
 *
 * Values of the null dtype are ignored, so `2 IN (1, null)` is false, not SQL's null. A null
 * operand gives null, also when no values are left; otherwise, with no values, it is false.
 * A value of another dtype that is null at runtime, such as a nullable column, follows SQL:
 * when nothing matches, the result is null.
 */
export const InValues = defineVOp({
    kind: 'in_values',
    args: arg.object({ operand: arg.vop(), values: arg.array(arg.vop()) }),
    dtype: a => {
        const target = a.operand.dtype
        // The backend's IN compares intervals with its own equality, not tybis's.
        if (target.typecode === 'interval') {
            throw new Error('in_values: intervals are not supported')
        }
        for (const v of a.values) {
            const d = v.dtype
            const ok =
                d.typecode === 'null' ||
                d.typecode === target.typecode ||
                (isNumeric(d) && isNumeric(target))
            if (!ok) {
                throw new Error(
                    `in_values: cannot compare ${JSON.stringify(target)} to ${JSON.stringify(d)}`,
                )
            }
        }
        return dt.DTBoolean()
    },
    dshape: a => highestDataShape(a.operand.dshape, ...a.values.map(v => v.dshape)),
})
export type InValuesOp = NodeOf<typeof InValues>

/** The values of an `in_values` that are not ignored: those not of the null dtype. */
export function inValuesCandidates(op: InValuesOp): readonly IVOp[] {
    return op.args.values.filter(v => v.dtype.typecode !== 'null')
}

// ---------------------------------------------------------------------------
// List ops
// ---------------------------------------------------------------------------

function listOf(kind: string, d: DataType): dt.DTList {
    if (d.typecode !== 'list') {
        throw new Error(`${kind}: expected a list, got ${JSON.stringify(d)}`)
    }
    return d
}

/**
 * Whether values of dtypes `a` and `b` can be compared for equality, as list elements are:
 * the same typecode, both numeric, or either the null dtype. Intervals are rejected, since
 * the backends compare them with their own equality, not tybis's.
 */
function assertElementsComparable(kind: string, a: DataType, b: DataType): void {
    if (a.typecode === 'interval' || b.typecode === 'interval') {
        throw new Error(`${kind}: lists of intervals are not supported`)
    }
    if (a.typecode === 'null' || b.typecode === 'null') return
    const numeric = (d: DataType) =>
        d.typecode === 'int' || d.typecode === 'float' || d.typecode === 'decimal'
    if (numeric(a) && numeric(b)) return
    if (a.typecode === 'list' && b.typecode === 'list') {
        return assertElementsComparable(kind, a.element, b.element)
    }
    if (a.typecode !== b.typecode) {
        throw new Error(
            `${kind}: cannot compare elements of dtype ${JSON.stringify(a)} and ${JSON.stringify(b)}`,
        )
    }
}

/** A list of the values of `elements`, in order, of list dtype `dtype`, eg SQL's `ARRAY[1, 2]`. */
export const ListValue = defineVOp({
    kind: 'list_value',
    args: arg.object({ elements: arg.array(arg.vop()), dtype: arg.dtype('list') }),
    dtype: a => {
        for (const e of a.elements) assertElementsComparable('list_value', a.dtype.element, e.dtype)
        return a.dtype
    },
    dshape: a => a.elements.reduce<DataShape>((s, e) => highestDataShape(s, e.dshape), 'scalar'),
})
export type ListValueOp = NodeOf<typeof ListValue>

const LIST_UNARY = arg.object({ operand: arg.vop('list') })
const LIST_BINARY = arg.object({ operand: arg.vop('list'), values: arg.vop('list') })

/**
 * The number of elements of `operand`. Null elements count, so `[null]` has length 1; an empty
 * list has length 0, and a null list has a null length.
 */
export const ListLength = unary('list_length', LIST_UNARY, dt.DTInt(64))
export type ListLengthOp = NodeOf<typeof ListLength>

function listTest<const K extends string>(kind: K) {
    return defineVOp({
        kind,
        args: LIST_BINARY,
        dtype: a => {
            assertElementsComparable(
                kind,
                listOf(kind, a.operand.dtype).element,
                listOf(kind, a.values.dtype).element,
            )
            return dt.DTBoolean()
        },
        dshape: a => highestDataShape(a.operand.dshape, a.values.dshape),
    })
}
/**
 * Whether some non-null element of `operand` equals some non-null element of `values`. Null
 * elements never match, so `[1, null]` has any of `[null]` is false. False when either list
 * is empty or has only nulls; null when either list is null. Duplicates make no difference.
 */
export const ListHasAny = listTest('list_has_any')
export type ListHasAnyOp = NodeOf<typeof ListHasAny>
/**
 * Whether each non-null element of `values` equals some element of `operand`. Null elements of
 * `values` are ignored, so `values` of `[]` or `[null]` give true, even for an empty `operand`;
 * null elements of `operand` match nothing. Null when either list is null. Duplicates make no
 * difference: `[1]` has all of `[1, 1]`.
 */
export const ListHasAll = listTest('list_has_all')
export type ListHasAllOp = NodeOf<typeof ListHasAll>

/**
 * The values of `operand` in each group, as a list, in no particular order. Null values are
 * kept, so a group whose values are all null gives a list of nulls, not null or `[]`. With no
 * rows the result is null, not `[]`: `agg()` over an empty relation, or a window that holds no
 * rows. Under a window with `sortBy`, each row gets the values of the rows up to its peers.
 */
export const Collect = aggregate('collect', a => dt.DTList(a.operand.dtype))
export type CollectOp = NodeOf<typeof Collect>

/**
 * The element of a list that a lambda of {@link ListFilter} or {@link ListMap} is evaluated
 * for. `name` binds it to the lambda whose `element` arg is the same node; the dataframe API
 * names it `e<n>`, where n is one more than the largest n of the lambdas nested inside, so a
 * nested lambda never hides an outer one. It is a scalar: one value per element of each row.
 */
export const ListElement = defineVOp({
    kind: 'list_element',
    args: arg.object({ name: arg.string(), dtype: arg.dtype() }),
    dtype: a => a.dtype,
    dshape: 'scalar',
})
export type ListElementOp = NodeOf<typeof ListElement>

/** The shared checks of a lambda: its element's dtype, and no aggregate or window in `body`. */
function checkLambda(
    kind: string,
    a: { operand: IVOp<dt.DTList>; element: ListElementOp; body: IVOp },
    ops: Parameters<typeof getOp>[0],
): void {
    const element = listOf(kind, a.operand.dtype).element
    if (!dt.eq(element, a.element.dtype) || element.nullable !== a.element.dtype.nullable) {
        throw new Error(
            `${kind}: the element has dtype ${JSON.stringify(a.element.dtype)}, but the list's elements are ${JSON.stringify(element)}`,
        )
    }
    if (someVOp(a.body, o => o.kind === 'window' || Boolean(getOp(ops, o.kind)?.meta.aggregate))) {
        throw new Error(`${kind}: the lambda cannot contain an aggregate or a window function`)
    }
}

/**
 * The elements of `operand` for which `predicate` is true, in their order. An element for which
 * it is false or null is dropped, as in a WHERE clause. An empty or no-match result is `[]`;
 * a null list gives null.
 */
export const ListFilter = defineVOp({
    kind: 'list_filter',
    args: arg.object({
        operand: arg.vop('list'),
        element: arg.nodeOf(ListElement),
        predicate: arg.vop('boolean'),
    }),
    dtype: (a, ops) => {
        checkLambda('list_filter', { ...a, body: a.predicate }, ops)
        return a.operand.dtype
    },
    dshape: a => highestDataShape(a.operand.dshape, a.predicate.dshape),
})
export type ListFilterOp = NodeOf<typeof ListFilter>

/**
 * `body` evaluated for each element of `operand`, in order: a list of the same length. Null
 * elements are passed to `body` like any other. An empty list gives `[]`; a null list gives null.
 */
export const ListMap = defineVOp({
    kind: 'list_map',
    args: arg.object({
        operand: arg.vop('list'),
        element: arg.nodeOf(ListElement),
        body: arg.vop(),
    }),
    dtype: (a, ops) => {
        checkLambda('list_map', a, ops)
        return dt.DTList(a.body.dtype)
    },
    dshape: a => highestDataShape(a.operand.dshape, a.body.dshape),
})
export type ListMapOp = NodeOf<typeof ListMap>

/**
 * The elements of `operand`, sorted, duplicates kept. Without `nulls`, null elements sort last
 * in either direction, as for a sort key. An empty list gives `[]`; a null list gives null.
 */
export const ListSort = defineVOp({
    kind: 'list_sort',
    args: arg.object({
        operand: arg.vop('list'),
        direction: arg.literal('asc', 'desc'),
        nulls: arg.optional(arg.literal('first', 'last')),
    }),
    dtype: a => {
        assertOrderable(listOf('list_sort', a.operand.dtype).element, 'list_sort')
        return a.operand.dtype
    },
    dshape: sameShape,
})
export type ListSortOp = NodeOf<typeof ListSort>

// ---------------------------------------------------------------------------
// The core value ops
// ---------------------------------------------------------------------------

/** The value ops defined by the core. */
export const CORE_VOPS = opSet(
    litOps.IntLiteral,
    litOps.FloatLiteral,
    litOps.DecimalLiteral,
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
    CountDistinct,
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
    Cast,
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
    InValues,
    ListValue,
    ListLength,
    ListHasAny,
    ListHasAll,
    Collect,
    ListElement,
    ListFilter,
    ListMap,
    ListSort,
)

/** The kinds of the list ops, which only dialects with a list type compile. */
export const LIST_KINDS = [
    ListValue.kind,
    ListLength.kind,
    ListHasAny.kind,
    ListHasAll.kind,
    Collect.kind,
    ListElement.kind,
    ListFilter.kind,
    ListMap.kind,
    ListSort.kind,
] as const
export type ListKind = (typeof LIST_KINDS)[number]

/** A node of a core value op: a union to `switch` on by `kind`. */
export type BuiltinVOp = NodesOf<typeof CORE_VOPS>
