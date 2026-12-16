import { type IVOp, isVOp } from './ir.js'

export interface DTNull {
    typecode: 'null'
    nullable: boolean
}
export function DTNull(opts?: { nullable?: boolean }): DTNull {
    return { typecode: 'null', nullable: opts?.nullable ?? true }
}
export interface DTString {
    typecode: 'string'
    nullable: boolean
}
export function DTString(opts?: { nullable?: boolean }): DTString {
    return { typecode: 'string', nullable: opts?.nullable ?? true }
}
export interface DTInt<S extends 8 | 16 | 32 | 64 = 8 | 16 | 32 | 64> {
    typecode: 'int'
    size: S
    nullable: boolean
}
export function DTInt<S extends 8 | 16 | 32 | 64 = 8 | 16 | 32 | 64>(
    size: S,
    opts?: { nullable?: boolean },
): DTInt<S> {
    return { typecode: 'int', size, nullable: opts?.nullable ?? true }
}
export interface DTFloat<S extends 8 | 16 | 32 | 64 = 8 | 16 | 32 | 64> {
    typecode: 'float'
    size: S
    nullable: boolean
}
export function DTFloat<S extends 8 | 16 | 32 | 64 = 8 | 16 | 32 | 64>(
    size: S,
    opts?: { nullable?: boolean },
): DTFloat<S> {
    return { typecode: 'float', size, nullable: opts?.nullable ?? true }
}
/** The most digits a decimal holds: DuckDB's limit, and what a 128-bit integer stores exactly. */
export const DECIMAL_MAX_PRECISION = 38

/**
 * An exact number of `precision` digits, `scale` of them after the decimal point, like SQL's
 * `DECIMAL(p, s)` and `NUMERIC(p, s)`: `DTDecimal(5, 2)` holds -999.99 to 999.99. `precision` is
 * 1 to {@link DECIMAL_MAX_PRECISION}, and `scale` is 0 to `precision`.
 */
export interface DTDecimal<P extends number = number, S extends number = number> {
    typecode: 'decimal'
    precision: P
    scale: S
    nullable: boolean
}
export function DTDecimal<P extends number, S extends number>(
    precision: P,
    scale: S,
    opts?: { nullable?: boolean },
): DTDecimal<P, S> {
    if (!isDecimalPrecisionAndScale(precision, scale)) {
        throw new Error(
            `Invalid decimal precision and scale (${precision}, ${scale}): precision must be an integer from 1 to ${DECIMAL_MAX_PRECISION}, and scale an integer from 0 to precision`,
        )
    }
    return { typecode: 'decimal', precision, scale, nullable: opts?.nullable ?? true }
}
function isDecimalPrecisionAndScale(precision: unknown, scale: unknown): boolean {
    return (
        Number.isInteger(precision) &&
        Number.isInteger(scale) &&
        (precision as number) >= 1 &&
        (precision as number) <= DECIMAL_MAX_PRECISION &&
        (scale as number) >= 0 &&
        (scale as number) <= (precision as number)
    )
}
export interface DTBoolean {
    typecode: 'boolean'
    nullable: boolean
}
export function DTBoolean(opts?: { nullable?: boolean }): DTBoolean {
    return { typecode: 'boolean', nullable: opts?.nullable ?? true }
}
export interface DTDate {
    typecode: 'date'
    nullable: boolean
}
export function DTDate(opts?: { nullable?: boolean }): DTDate {
    return { typecode: 'date', nullable: opts?.nullable ?? true }
}
export interface DTTime {
    typecode: 'time'
    nullable: boolean
}
export function DTTime(opts?: { nullable?: boolean }): DTTime {
    return { typecode: 'time', nullable: opts?.nullable ?? true }
}
/** An instant in time (like SQL TIMESTAMPTZ), not a wall-clock date and time. */
export interface DTTimestamp {
    typecode: 'timestamp'
    nullable: boolean
}
export function DTTimestamp(opts?: { nullable?: boolean }): DTTimestamp {
    return { typecode: 'timestamp', nullable: opts?.nullable ?? true }
}
/**
 * Which parts of an interval may be nonzero, from narrowest to widest. An interval value is
 * `{ months, days, micros }` (see {@link IntervalValue}); `fields` is part of the dtype so
 * that the result type of eg `date + interval` is known before the query runs.
 */
export type IntervalFields = 'month' | 'month_day' | 'month_day_time'

/** Every {@link IntervalFields}, from narrowest to widest. */
export const INTERVAL_FIELDS = [
    'month',
    'month_day',
    'month_day_time',
] as const satisfies readonly IntervalFields[]

/** The wider of two {@link IntervalFields}; the widest when either is not known statically. */
export type WiderIntervalFields<
    A extends IntervalFields,
    B extends IntervalFields,
> = 'month_day_time' extends A | B
    ? 'month_day_time'
    : 'month_day' extends A | B
      ? 'month_day'
      : 'month'

/** The wider of two {@link IntervalFields}. */
export function widerIntervalFields<A extends IntervalFields, B extends IntervalFields>(
    a: A,
    b: B,
): WiderIntervalFields<A, B> {
    const i = Math.max(INTERVAL_FIELDS.indexOf(a), INTERVAL_FIELDS.indexOf(b))
    return INTERVAL_FIELDS[i] as WiderIntervalFields<A, B>
}

/**
 * A span of calendar time, like Postgres's and DuckDB's `INTERVAL`: a number of months, a
 * number of days, and a number of microseconds, kept apart because a month is 28 to 31 days
 * and a day is 23 to 25 hours across a daylight saving change. `fields` says which of the
 * three may be nonzero.
 */
export interface DTInterval<F extends IntervalFields = IntervalFields> {
    typecode: 'interval'
    fields: F
    nullable: boolean
}
export function DTInterval<F extends IntervalFields>(
    fields: F,
    opts?: { nullable?: boolean },
): DTInterval<F> {
    return { typecode: 'interval', fields, nullable: opts?.nullable ?? true }
}

/**
 * The JS value of an interval. Each part is an integer and may be negative. `micros` is a
 * safe integer, so the time part, which is never carried into days, is exact up to about 285
 * years.
 */
export type IntervalValue = {
    months: number
    days: number
    micros: number
}
export interface DTUUID {
    typecode: 'uuid'
    nullable: boolean
}
export function DTUUID(opts?: { nullable?: boolean }): DTUUID {
    return { typecode: 'uuid', nullable: opts?.nullable ?? true }
}
export interface DTCustom {
    typecode: 'custom'
    meta: unknown
    nullable: boolean
}
export function DTCustom(meta: unknown, opts?: { nullable?: boolean }): DTCustom {
    return { typecode: 'custom', meta, nullable: opts?.nullable ?? true }
}
/**
 * A variable-length list whose elements all have dtype `element`, like Postgres's `T[]` and
 * DuckDB's `LIST`. The list itself and each element may be null.
 */
export interface DTList<E extends DataType = DataType> {
    typecode: 'list'
    element: E
    nullable: boolean
}
/** A list of `element`, a dtype or a shorthand, eg `DTList('string')`. */
export function DTList<const E extends IntoDtype>(
    element: E,
    opts?: { nullable?: boolean },
): DTList<InferDtype<E>> {
    return { typecode: 'list', element: dtype(element), nullable: opts?.nullable ?? true }
}

export type NumericDataType = DTInt | DTFloat | DTDecimal

export type DataType =
    | DTNull
    | DTString
    | DTInt
    | DTFloat
    | DTDecimal
    | DTBoolean
    | DTDate
    | DTTime
    | DTTimestamp
    | DTInterval
    | DTUUID
    | DTCustom
    | DTList

/** The `typecode` of a {@link DataType}. */
export type Typecode = DataType['typecode']

/** Every typecode. */
export const ALL_TYPECODES = [
    'null',
    'string',
    'int',
    'float',
    'decimal',
    'boolean',
    'date',
    'time',
    'timestamp',
    'interval',
    'uuid',
    'custom',
    'list',
] as const satisfies readonly Typecode[]

type DTypeShorthands =
    | Exclude<DataType['typecode'], 'custom' | 'list'>
    | 'int8'
    | 'int16'
    | 'int32'
    | 'int64'
    | 'float8'
    | 'float16'
    | 'float32'
    | 'float64'

/**
 * Check if a value is a valid DataType, eg {typecode: 'string'}, {typecode: 'int', size: 32}, etc.
 */
export function isValidDataType(datatype: any): datatype is DataType {
    if (!datatype || typeof datatype !== 'object' || typeof datatype.typecode !== 'string') {
        return false
    }
    const typecode = datatype.typecode as DataType['typecode']
    switch (typecode) {
        case 'null':
        case 'string':
        case 'boolean':
        case 'date':
        case 'time':
        case 'timestamp':
        case 'uuid':
            return true
        case 'interval':
            return (INTERVAL_FIELDS as readonly unknown[]).includes(datatype.fields)
        case 'int':
            return (
                datatype.size === 8 ||
                datatype.size === 16 ||
                datatype.size === 32 ||
                datatype.size === 64
            )
        case 'float':
            return (
                datatype.size === 8 ||
                datatype.size === 16 ||
                datatype.size === 32 ||
                datatype.size === 64
            )
        case 'decimal':
            return isDecimalPrecisionAndScale(datatype.precision, datatype.scale)
        case 'custom':
            return 'meta' in datatype
        case 'list':
            return isValidDataType(datatype.element)
        default: {
            const _exhaustiveCheck = typecode satisfies never
            return false
        }
    }
}

/** `d`, with `nullable: true` wherever it, or a list's element, does not say. */
function withNullable(d: DataType): DataType {
    const element = d.typecode === 'list' ? withNullable(d.element) : undefined
    if ('nullable' in d && (element === undefined || element === (d as DTList).element)) return d
    return {
        ...d,
        ...(element && { element }),
        nullable: 'nullable' in d ? d.nullable : true,
    } as DataType
}

/** Whether `d` and, for a list, its element say whether they are nullable. */
export function hasNullability(d: DataType): boolean {
    if (typeof d.nullable !== 'boolean') return false
    return d.typecode === 'list' ? hasNullability(d.element) : true
}

/** The dtype of each shorthand. */
// A lookup rather than a chain of conditionals, so that `InferDtypeFromShorthand<S>` of a
// generic `S` is cheap to check against `DataType`.
interface ShorthandDtypes {
    null: DTNull
    string: DTString
    int: DTInt<64>
    int8: DTInt<8>
    int16: DTInt<16>
    int32: DTInt<32>
    int64: DTInt<64>
    float: DTFloat<64>
    float8: DTFloat<8>
    float16: DTFloat<16>
    float32: DTFloat<32>
    float64: DTFloat<64>
    /** DuckDB's default for a bare `DECIMAL`. */
    decimal: DTDecimal<18, 3>
    boolean: DTBoolean
    date: DTDate
    time: DTTime
    timestamp: DTTimestamp
    interval: DTInterval<'month_day_time'>
    uuid: DTUUID
}

// `extends infer D extends DataType` states that the result is a DataType, which TypeScript
// does not work out for an indexed access inside the branch of a conditional type.
type InferDtypeFromShorthand<S extends DTypeShorthands> = ShorthandDtypes[S] extends infer D extends
    DataType
    ? D
    : never

function dtypeFromShorthand<T extends DTypeShorthands>(typecode: T): InferDtypeFromShorthand<T> {
    switch (typecode) {
        case 'int':
            return { typecode: 'int', size: 64, nullable: true } as InferDtypeFromShorthand<T>
        case 'int8':
            return { typecode: 'int', size: 8, nullable: true } as InferDtypeFromShorthand<T>
        case 'int16':
            return { typecode: 'int', size: 16, nullable: true } as InferDtypeFromShorthand<T>
        case 'int32':
            return { typecode: 'int', size: 32, nullable: true } as InferDtypeFromShorthand<T>
        case 'int64':
            return { typecode: 'int', size: 64, nullable: true } as InferDtypeFromShorthand<T>

        case 'float':
            return { typecode: 'float', size: 64, nullable: true } as InferDtypeFromShorthand<T>
        case 'float8':
            return { typecode: 'float', size: 8, nullable: true } as InferDtypeFromShorthand<T>
        case 'float16':
            return { typecode: 'float', size: 16, nullable: true } as InferDtypeFromShorthand<T>
        case 'float32':
            return { typecode: 'float', size: 32, nullable: true } as InferDtypeFromShorthand<T>
        case 'float64':
            return { typecode: 'float', size: 64, nullable: true } as InferDtypeFromShorthand<T>

        case 'decimal':
            return {
                typecode: 'decimal',
                precision: 18,
                scale: 3,
                nullable: true,
            } as InferDtypeFromShorthand<T>
        case 'null':
            return { typecode: 'null', nullable: true } as InferDtypeFromShorthand<T>
        case 'string':
            return { typecode: 'string', nullable: true } as InferDtypeFromShorthand<T>
        case 'boolean':
            return { typecode: 'boolean', nullable: true } as InferDtypeFromShorthand<T>
        case 'date':
            return { typecode: 'date', nullable: true } as InferDtypeFromShorthand<T>
        case 'time':
            return { typecode: 'time', nullable: true } as InferDtypeFromShorthand<T>
        case 'timestamp':
            return { typecode: 'timestamp', nullable: true } as InferDtypeFromShorthand<T>
        case 'interval':
            return {
                typecode: 'interval',
                fields: 'month_day_time',
                nullable: true,
            } as InferDtypeFromShorthand<T>
        case 'uuid':
            return { typecode: 'uuid', nullable: true } as InferDtypeFromShorthand<T>
        default:
            throw new Error(
                `Unsupported typecode in dtypeFromShorthand: ${typecode satisfies never}`,
            )
    }
}

export type JSTypeFromDtype<DT extends DataType> = DT extends { nullable: false }
    ? NonNullableJSTypeFromDtype<DT>
    : NonNullableJSTypeFromDtype<DT> | null

type NonNullableJSTypeFromDtype<DT extends DataType> = DT extends DTString
    ? string
    : DT extends DTDecimal
      ? string // the digits, eg `-12.50`
      : DT extends DTInt
        ? number
        : DT extends DTFloat
          ? number
          : DT extends DTBoolean
            ? boolean
            : DT extends DTDate
              ? string // ISO 8601 `YYYY-MM-DD`
              : DT extends DTTime
                ? string // ISO 8601 `HH:MM:SS[.fffffffff]`, no timezone
                : DT extends DTTimestamp
                  ? Date
                  : DT extends DTInterval
                    ? IntervalValue
                    : DT extends DTUUID
                      ? string
                      : DT extends DTNull
                        ? null
                        : DT extends DTCustom
                          ? unknown
                          : DT extends DTList<infer E>
                            ? JSTypeFromDtype<E>[]
                            : never

export type InferrableJsType = string | number | boolean | Date | null

/** Given a JS type, what DataType will be inferred? */
export type InferDtypeFromJs<JS extends InferrableJsType> = JS extends string
    ? DTString
    : JS extends number
      ? DTFloat<64>
      : JS extends boolean
        ? DTBoolean
        : JS extends Date
          ? DTTimestamp
          : JS extends null
            ? DTNull
            : never

/** Given a JS value, infer the DataType of it */
export function inferDtypeFromJs<JS extends InferrableJsType>(value: JS): InferDtypeFromJs<JS> {
    if (value === null) return { typecode: 'null', nullable: true } as InferDtypeFromJs<JS>
    if (typeof value === 'string')
        return { typecode: 'string', nullable: true } as InferDtypeFromJs<JS>
    if (typeof value === 'boolean')
        return { typecode: 'boolean', nullable: true } as InferDtypeFromJs<JS>
    if (typeof value === 'number')
        return { typecode: 'float', size: 64, nullable: true } as InferDtypeFromJs<JS>
    if (value instanceof Date)
        return { typecode: 'timestamp', nullable: true } as InferDtypeFromJs<JS>
    throw new Error(`Cannot infer dtype for value: ${value}`)
}

export type IntoDtype = DataType | DTypeShorthands | IVOp<DataType, any, any>
export type InferDtype<DT extends IntoDtype> = DT extends DataType
    ? DT
    : DT extends DTypeShorthands
      ? InferDtypeFromShorthand<DT>
      : DT extends IVOp<infer D, any, any>
        ? D
        : never

export function dtype<T extends IntoDtype>(thing: T): InferDtype<T> {
    if (isValidDataType(thing)) return withNullable(thing) as InferDtype<T>
    if (typeof thing === 'string')
        return dtypeFromShorthand(thing as DTypeShorthands) as InferDtype<T>
    if (isVOp(thing)) return thing.dtype as InferDtype<T>
    throw new Error(`Cannot determine dtype of: ${thing}`)
}

// Whether a dtype in `E` has the typecode and size of `T`, whatever its nullability.
type MatchesIgnoringNullable<E, T> = E extends unknown
    ? T extends Pick<E, keyof T & keyof E>
        ? true
        : false
    : never
type AnyIs<DTs extends DataType[], T> =
    true extends MatchesIgnoringNullable<DTs[number], T> ? true : false

export type HighestDataType<DTs extends DataType[]> = DTs extends []
    ? never
    : AnyIs<DTs, { typecode: 'float'; size: 64 }> extends true
      ? DTFloat<64>
      : AnyIs<DTs, { typecode: 'float'; size: 32 }> extends true
        ? DTFloat<32>
        : AnyIs<DTs, { typecode: 'float'; size: 16 }> extends true
          ? DTFloat<16>
          : AnyIs<DTs, { typecode: 'float'; size: 8 }> extends true
            ? DTFloat<8>
            : AnyIs<DTs, { typecode: 'decimal' }> extends true
              ? DTDecimal
              : AnyIs<DTs, { typecode: 'int'; size: 64 }> extends true
                ? DTInt<64>
                : AnyIs<DTs, { typecode: 'int'; size: 32 }> extends true
                  ? DTInt<32>
                  : AnyIs<DTs, { typecode: 'int'; size: 16 }> extends true
                    ? DTInt<16>
                    : AnyIs<DTs, { typecode: 'int'; size: 8 }> extends true
                      ? DTInt<8>
                      : never

/**
 * The dtype that each of `dtypes` converts to, eg for `a + b`: a float if any is a float (the
 * widest), else a decimal if any is a decimal, else the widest int. For decimals, see
 * {@link commonDecimal}.
 */
export function highestDataType<First extends DataType, Rest extends DataType[]>(
    dtype1: First,
    ...rest: Rest
): HighestDataType<[First, ...Rest]> {
    type Out = HighestDataType<[First, ...Rest]>
    const all: DataType[] = [dtype1, ...rest]
    for (const d of all) {
        if (!isValidDataType(d)) throw new Error(`Invalid DataType: ${JSON.stringify(d)}`)
    }
    if (rest.length === 0) return dtype1 as unknown as Out
    const nonNumeric = all.filter(d => !isNumeric(d))
    if (nonNumeric.length > 0) {
        throw new Error(
            `Cannot determine highest type for non-numeric types: ${nonNumeric.map(d => JSON.stringify(d)).join(', ')}`,
        )
    }
    const floats = all.filter(d => d.typecode === 'float')
    if (floats.length > 0) {
        return DTFloat(Math.max(...floats.map(d => d.size)) as 8 | 16 | 32 | 64) as Out
    }
    if (all.some(d => d.typecode === 'decimal')) {
        return (all as (DTInt | DTDecimal)[]).map(asDecimal).reduce(commonDecimal) as Out
    }
    const ints = all as DTInt[]
    return DTInt(Math.max(...ints.map(d => d.size)) as 8 | 16 | 32 | 64) as Out
}

function isNumeric(d: DataType): d is NumericDataType {
    return d.typecode === 'int' || d.typecode === 'float' || d.typecode === 'decimal'
}

/**
 * The decimal that holds every value of an int or decimal dtype. An int has as many digits
 * as its largest value: 3 for int8, 5 for int16, 10 for int32 and 19 for int64, as in DuckDB.
 */
export function asDecimal(d: DTInt | DTDecimal): DTDecimal {
    if (d.typecode === 'decimal') return d
    return DTDecimal({ 8: 3, 16: 5, 32: 10, 64: 19 }[d.size], 0)
}

/**
 * The decimal that both `a` and `b` convert to, as in DuckDB: the larger scale, and room for
 * the larger number of digits before the point, at most {@link DECIMAL_MAX_PRECISION} digits
 * in all.
 */
export function commonDecimal(a: DTDecimal, b: DTDecimal): DTDecimal {
    const scale = Math.max(a.scale, b.scale)
    const whole = Math.max(a.precision - a.scale, b.precision - b.scale)
    return DTDecimal(Math.min(whole + scale, DECIMAL_MAX_PRECISION), scale)
}

/**
 * The dtype of `a + b`, `a - b` or `a * b`: {@link highestDataType}, except that a decimal
 * result has room for the result's digits, as in DuckDB:
 * - `add` and `sub`: the larger scale, and one more digit than {@link commonDecimal}.
 * - `mul`: the sum of the scales and the sum of the precisions.
 *
 * The precision is at most {@link DECIMAL_MAX_PRECISION}; a value that needs more is an error
 * when the query runs. A `mul` whose scales add up to more than that is an error here.
 */
export function arithmeticDataType<A extends DataType, B extends DataType>(
    kind: 'add' | 'sub' | 'mul',
    a: A,
    b: B,
): HighestDataType<[A, B]> {
    const highest: DataType = highestDataType(a, b)
    if (highest.typecode !== 'decimal') return highest as HighestDataType<[A, B]>
    const x = asDecimal(a as unknown as DTInt | DTDecimal)
    const y = asDecimal(b as unknown as DTInt | DTDecimal)
    let precision: number
    let scale: number
    if (kind === 'mul') {
        scale = x.scale + y.scale
        if (scale > DECIMAL_MAX_PRECISION) {
            throw new Error(
                `mul: the product of decimals with scales ${x.scale} and ${y.scale} needs scale ${scale}, more than ${DECIMAL_MAX_PRECISION}`,
            )
        }
        precision = x.precision + y.precision
    } else {
        scale = Math.max(x.scale, y.scale)
        precision = Math.max(x.precision - x.scale, y.precision - y.scale) + scale + 1
    }
    return DTDecimal(Math.min(precision, DECIMAL_MAX_PRECISION), scale) as HighestDataType<[A, B]>
}

/**
 * The dtype of `a / b`: the highest of the two, except that dividing ints or decimals gives a
 * float64. A decimal quotient such as 1/3 has no exact value, and the backends disagree on its
 * scale, so it is a float as in DuckDB.
 */
export type QuotientDataType<DTs extends DataType[]> = [HighestDataType<DTs>] extends [never]
    ? never
    : HighestDataType<DTs> extends DTInt | DTDecimal
      ? DTFloat<64>
      : HighestDataType<DTs>

export function quotientDataType<A extends DataType, B extends DataType>(
    a: A,
    b: B,
): QuotientDataType<[A, B]> {
    const highest: DataType = highestDataType(a, b)
    return (highest.typecode === 'float' ? highest : DTFloat(64)) as QuotientDataType<[A, B]>
}

/**
 * The dtype of `sum(x)`: that of `x`, except that a decimal sum has the most digits, as in
 * DuckDB, since a sum of many values has more digits than any one of them.
 */
export type SumDataType<DT extends DataType> = DT extends DTDecimal ? DTDecimal : DT

export function sumDataType<DT extends DataType>(d: DT): SumDataType<DT> {
    if (d.typecode !== 'decimal') return d as SumDataType<DT>
    return DTDecimal(DECIMAL_MAX_PRECISION, d.scale) as SumDataType<DT>
}

/** Whether a value of dtype `from` can be cast to `to`: between ints, floats, decimals and strings. */
export function isCastable(from: DataType, to: DataType): boolean {
    if (from.typecode === to.typecode) return true
    const castable = (d: DataType) => isNumeric(d) || d.typecode === 'string'
    return castable(from) && castable(to)
}

export function eq(a: DataType, b: DataType): boolean {
    if (a.typecode !== b.typecode) {
        return false
    }
    if (a.typecode === 'int' && b.typecode === 'int') {
        return a.size === b.size
    }
    if (a.typecode === 'float' && b.typecode === 'float') {
        return a.size === b.size
    }
    if (a.typecode === 'interval' && b.typecode === 'interval') {
        return a.fields === b.fields
    }
    if (a.typecode === 'decimal' && b.typecode === 'decimal') {
        return a.precision === b.precision && a.scale === b.scale
    }
    if (a.typecode === 'list' && b.typecode === 'list') {
        return eq(a.element, b.element)
    }
    return true
}
