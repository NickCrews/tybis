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

export type NumericDataType = DTInt | DTFloat

export type DataType =
    | DTNull
    | DTString
    | DTInt
    | DTFloat
    | DTBoolean
    | DTDate
    | DTTime
    | DTTimestamp
    | DTInterval
    | DTUUID
    | DTCustom

/** The `typecode` of a {@link DataType}. */
export type Typecode = DataType['typecode']

/** Every typecode. */
export const ALL_TYPECODES = [
    'null',
    'string',
    'int',
    'float',
    'boolean',
    'date',
    'time',
    'timestamp',
    'interval',
    'uuid',
    'custom',
] as const satisfies readonly Typecode[]

type DTypeShorthands =
    | Exclude<DataType['typecode'], 'custom'>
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
        case 'custom':
            return 'meta' in datatype
        default: {
            const _exhaustiveCheck = typecode satisfies never
            return false
        }
    }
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
    if (isValidDataType(thing)) {
        if ('nullable' in thing) return thing as InferDtype<T>
        return Object.assign({}, thing as object, { nullable: true }) as InferDtype<T>
    }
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
type AnyIs<U, T> = true extends MatchesIgnoringNullable<U, T> ? true : false

/**
 * The widest numeric dtype of `DTs`, eg `[DTInt<32>, DTFloat<64>]` gives `DTFloat<64>`. An input
 * typed only as `DataType` could be any numeric dtype, so it gives `NumericDataType`.
 */
export type HighestDataType<DTs extends DataType[]> = DTs extends []
    ? never
    : HighestOf<DTs[number]>

/**
 * {@link HighestDataType} of the union `U` of dtypes. It is its own alias so that a declaration
 * file names it, eg `HighestOf<DtypeAt<X, 'left'> | DtypeAt<X, 'right'>>`, rather than spelling
 * out every branch.
 */
export type HighestOf<U> = DataType extends U
    ? NumericDataType
    : AnyIs<U, { typecode: 'float'; size: 64 }> extends true
      ? DTFloat<64>
      : AnyIs<U, { typecode: 'float'; size: 32 }> extends true
        ? DTFloat<32>
        : AnyIs<U, { typecode: 'float'; size: 16 }> extends true
          ? DTFloat<16>
          : AnyIs<U, { typecode: 'float'; size: 8 }> extends true
            ? DTFloat<8>
            : AnyIs<U, { typecode: 'int'; size: 64 }> extends true
              ? DTInt<64>
              : AnyIs<U, { typecode: 'int'; size: 32 }> extends true
                ? DTInt<32>
                : AnyIs<U, { typecode: 'int'; size: 16 }> extends true
                  ? DTInt<16>
                  : AnyIs<U, { typecode: 'int'; size: 8 }> extends true
                    ? DTInt<8>
                    : never

/**
 * `T`, which is numeric. Wrapping a computed dtype in this makes `NumericDataType` its bound, so
 * checking that a type built from it, eg `T & { nullable: true }`, is a `DataType` does not expand
 * every branch of the conditional type that computes `T`.
 */
export type AsNumeric<T> = [T] extends [infer H extends NumericDataType] ? H : NumericDataType

export function highestDataType<First extends DataType, Rest extends DataType[]>(
    dtype1: First,
    ...rest: Rest
): AsNumeric<HighestDataType<[First, ...Rest]>> {
    if (rest.length === 0) {
        if (isValidDataType(dtype1)) {
            return dtype1 as AsNumeric<HighestDataType<[First, ...Rest]>>
        } else {
            throw new Error(`Invalid DataType: ${dtype1}`)
        }
    }
    const nonNumeric = [dtype1, ...rest].filter(
        dt => dt.typecode !== 'int' && dt.typecode !== 'float',
    )
    if (nonNumeric.length > 0) {
        throw new Error(
            `Cannot determine highest type for non-numeric types: ${nonNumeric.map(dt => JSON.stringify(dt)).join(', ')}`,
        )
    }
    const floats = [dtype1, ...rest].filter(dt => dt.typecode === 'float') as Extract<
        DataType,
        { typecode: 'float' }
    >[]
    const ints = [dtype1, ...rest].filter(dt => dt.typecode === 'int') as Extract<
        DataType,
        { typecode: 'int' }
    >[]
    const highestFloatSize = floats.reduce((max, dt) => Math.max(max, dt.size), 0)
    const highestIntSize = ints.reduce((max, dt) => Math.max(max, dt.size), 0)
    const floatsPresent = floats.length > 0
    const intsPresent = ints.length > 0

    if (floatsPresent) {
        return DTFloat(highestFloatSize as 8 | 16 | 32 | 64) as AsNumeric<
            HighestDataType<[First, ...Rest]>
        >
    }
    if (intsPresent) {
        return DTInt(highestIntSize as 8 | 16 | 32 | 64) as AsNumeric<
            HighestDataType<[First, ...Rest]>
        >
    }

    throw new Error(`Cannot determine highest type for non-numeric types`)
}

/** The dtype of `a / b`: the highest of the two, except that dividing ints gives a float64. */
export type QuotientDataType<DTs extends DataType[]> = [HighestDataType<DTs>] extends [never]
    ? never
    : HighestDataType<DTs> extends DTInt
      ? DTFloat<64>
      : HighestDataType<DTs>

export function quotientDataType<A extends DataType, B extends DataType>(
    a: A,
    b: B,
): AsNumeric<QuotientDataType<[A, B]>> {
    const highest: DataType = highestDataType(a, b)
    return (highest.typecode === 'int' ? DTFloat(64) : highest) as AsNumeric<
        QuotientDataType<[A, B]>
    >
}

/** `dtype`, made nullable. Its type keeps the type of `dtype`, eg a `DTFloat<32>`. */
export function asNullable<D extends DataType>(dtype: D): D & { nullable: true } {
    return { ...dtype, nullable: true }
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
    return true
}
