import { inferDtypeFromJs, type DataType, type InferrableJsType } from '../datatype.js'
import * as dt from '../datatype.js'
import { defineVOp, type IVOp, type NodeOf } from '../ir.js'
import * as arg from '../args.js'

// ---------------------------------------------------------------------------
// Literals
// ---------------------------------------------------------------------------

type IntoIntLiteralValue = number | `${number}`
function ensureIntLiteralValue(value: IntoIntLiteralValue): number {
    if (typeof value === 'number' && Number.isInteger(value)) {
        return value
    } else if (typeof value === 'string') {
        const parsed = parseInt(value, 10)
        if (!isNaN(parsed)) {
            return parsed
        }
    }
    throw new Error(`Cannot convert ${typeof value} '${value}' to int literal`)
}
export const IntLiteral = defineVOp({
    kind: 'int_literal',
    args: arg.object({ value: arg.int(), dtype: arg.dtype('int') }),
    dtype: a => a.dtype,
    dshape: 'scalar',
})
export type IntLiteralOp = NodeOf<typeof IntLiteral>

type IntoFloatLiteralValue = number | `${number}` | 'NAN' | 'nan' | 'NaN'
function ensureFloatLiteralValue(value: IntoFloatLiteralValue): number {
    if (typeof value === 'number') {
        return value
    }
    if (typeof value === 'string') {
        if (value.toLowerCase() === 'nan') {
            return NaN
        } else {
            const parsed = parseFloat(value)
            if (!isNaN(parsed)) {
                return parsed
            }
        }
    }
    throw new Error(`Cannot convert ${typeof value} '${value}' to float literal`)
}
// NaN and the infinities are floats too, so a float literal's value is any number.
const isNumber = (v: unknown): v is number => typeof v === 'number'
export const FloatLiteral = defineVOp({
    kind: 'float_literal',
    args: arg.object({ value: arg.custom(isNumber, 'a number'), dtype: arg.dtype('float') }),
    dtype: a => a.dtype,
    dshape: 'scalar',
})
export type FloatLiteralOp = NodeOf<typeof FloatLiteral>

/** What `lit(value, decimalDtype)` accepts: the digits as a string, or an integer. */
export type IntoDecimalLiteralValue = string | bigint | number
const DECIMAL_RE = /^([+-]?)(\d*)(?:\.(\d*))?$/

/**
 * The canonical text of a decimal: an optional `-`, the digits before the point with no
 * leading zeros (but at least one digit), and, when `scale > 0`, a point and exactly `scale`
 * digits, eg `-12.50` for scale 2. Zero has no sign.
 *
 * `value` is a string of digits with an optional sign and point, eg `'12.5'` or `'-.5'`, a
 * `bigint`, or a safe integer `number`; a fractional `number` is refused, since most decimal
 * fractions, eg 0.1, have no exact `number`. Throws if `value` has more digits after the point
 * than `scale`, rather than rounding, or more before it than `precision - scale`.
 */
export function decimalLiteralValue(value: IntoDecimalLiteralValue, dtype: dt.DTDecimal): string {
    let text: string
    if (typeof value === 'bigint') {
        text = value.toString()
    } else if (typeof value === 'number') {
        if (!Number.isSafeInteger(value)) {
            throw new Error(
                `A decimal literal from a number must be a safe integer, got ${value}; pass a string such as '${value}' for exact digits`,
            )
        }
        text = String(value)
    } else if (typeof value === 'string') {
        text = value.trim()
    } else {
        throw new Error(`Cannot convert ${typeof value} '${value}' to decimal literal`)
    }
    const m = DECIMAL_RE.exec(text)
    if (!m || (m[2] === '' && (m[3] ?? '') === '')) {
        throw new Error(
            `Invalid decimal: '${text}'. Expected digits with an optional sign and point, eg '-12.50'`,
        )
    }
    const whole = m[2]!.replace(/^0+/, '')
    const frac = (m[3] ?? '').replace(/0+$/, '')
    if (frac.length > dtype.scale) {
        throw new Error(`Decimal '${text}' has more than ${dtype.scale} digits after the point`)
    }
    if (whole.length > dtype.precision - dtype.scale) {
        throw new Error(
            `Decimal '${text}' does not fit DECIMAL(${dtype.precision}, ${dtype.scale}), which holds ${dtype.precision - dtype.scale} digits before the point`,
        )
    }
    const isZero = whole === '' && frac === ''
    const sign = m[1] === '-' && !isZero ? '-' : ''
    const fixed = dtype.scale > 0 ? `.${frac.padEnd(dtype.scale, '0')}` : ''
    return `${sign}${whole || '0'}${fixed}`
}

/** The narrowest decimal dtype that holds `value` exactly, eg DECIMAL(4, 2) for `'12.50'`. */
export function decimalDtypeOf(value: IntoDecimalLiteralValue): dt.DTDecimal {
    // Read the value with the widest scale that leaves room for its digits.
    const text = typeof value === 'string' ? value.trim() : String(value)
    const m = DECIMAL_RE.exec(text)
    if (!m)
        throw new Error(
            `Invalid decimal: '${text}'. Expected digits with an optional sign and point, eg '-12.50'`,
        )
    const whole = Math.max(m[2]!.replace(/^0+/, '').length, 1)
    const scale = (m[3] ?? '').length
    if (whole + scale > dt.DECIMAL_MAX_PRECISION) {
        throw new Error(`Decimal '${text}' has more than ${dt.DECIMAL_MAX_PRECISION} digits`)
    }
    const d = dt.DTDecimal(whole + scale, scale)
    decimalLiteralValue(value, d)
    return d
}

/**
 * A decimal. `value` is its canonical text (see {@link decimalLiteralValue}), which keeps every
 * digit and survives `JSON.stringify`, where a `number` would round and a `bigint` would not
 * serialize.
 */
export const DecimalLiteral = defineVOp({
    kind: 'decimal_literal',
    args: arg.object({ value: arg.string(), dtype: arg.dtype('decimal') }),
    dtype: a => {
        const canonical = decimalLiteralValue(a.value, a.dtype)
        if (canonical !== a.value) {
            throw new Error(`Decimal literal '${a.value}' is not in canonical form '${canonical}'`)
        }
        return a.dtype
    },
    dshape: 'scalar',
})
export type DecimalLiteralOp = NodeOf<typeof DecimalLiteral>

type IntoStringLiteralValue = string | boolean | number | null | Date
function ensureStringLiteralValue(value: IntoStringLiteralValue): string {
    if (typeof value === 'string') {
        return value
    } else if (typeof value === 'boolean' || typeof value === 'number') {
        return String(value)
    } else if (value === null) {
        return 'null'
    } else if (value instanceof Date) {
        return value.toISOString()
    } else {
        throw new Error(`Cannot convert ${typeof value} ${value} to string literal`)
    }
}
export const StringLiteral = defineVOp({
    kind: 'string_literal',
    args: arg.object({ value: arg.string() }),
    dtype: dt.DTString(),
    dshape: 'scalar',
})
export type StringLiteralOp = NodeOf<typeof StringLiteral>

type IntoBooleanLiteralValue = boolean | number | null | 'true' | 'false'
function ensureBooleanLiteralValue(value: IntoBooleanLiteralValue): boolean {
    if (typeof value === 'boolean') {
        return value
    } else if (typeof value === 'number') {
        return value !== 0
    } else if (value === 'true') {
        return true
    } else if (value === 'false') {
        return false
    } else if (value === null) {
        return false
    } else {
        throw new Error(`Cannot convert ${typeof value} '${value}' to boolean literal`)
    }
}
export const BooleanLiteral = defineVOp({
    kind: 'boolean_literal',
    args: arg.object({ value: arg.boolean() }),
    dtype: dt.DTBoolean(),
    dshape: 'scalar',
})
export type BooleanLiteralOp = NodeOf<typeof BooleanLiteral>

export const NullLiteral = defineVOp({
    kind: 'null_literal',
    args: arg.object({}),
    dtype: dt.DTNull(),
    dshape: 'scalar',
})
export type NullLiteralOp = NodeOf<typeof NullLiteral>

type IntoTimestampLiteralValue = Date | string
function ensureTimestampLiteralValue(value: IntoTimestampLiteralValue): Date {
    if (value instanceof Date) {
        return value
    } else if (typeof value === 'string') {
        const date = new Date(value)
        if (isNaN(date.getTime())) {
            throw new Error(`Invalid date string: ${value}`)
        }
        return date
    } else {
        throw new Error(`Cannot convert ${typeof value} '${value}' to timestamp literal`)
    }
}
/** `value` is an ISO 8601 instant in UTC, as `Date.prototype.toISOString` gives it. */
export const TimestampLiteral = defineVOp({
    kind: 'timestamp_literal',
    args: arg.object({ value: arg.string() }),
    dtype: dt.DTTimestamp(),
    dshape: 'scalar',
})
export type TimestampLiteralOp = NodeOf<typeof TimestampLiteral>

type IntoDateLiteralValue = Date | string
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
/**
 * Normalize to an ISO 8601 calendar date, `YYYY-MM-DD`.
 *
 * A string must already be in that form. A `Date` is read in UTC.
 */
function ensureDateLiteralValue(value: IntoDateLiteralValue): string {
    if (value instanceof Date) {
        if (isNaN(value.getTime())) {
            throw new Error(`Invalid Date: ${value}`)
        }
        return value.toISOString().slice(0, 10)
    } else if (typeof value === 'string') {
        const m = DATE_RE.exec(value)
        if (m) {
            const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
            const probe = new Date(Date.UTC(y, mo - 1, d))
            probe.setUTCFullYear(y)
            if (
                probe.getUTCFullYear() === y &&
                probe.getUTCMonth() === mo - 1 &&
                probe.getUTCDate() === d
            ) {
                return value
            }
        }
        throw new Error(`Invalid date string: ${value}. Expected YYYY-MM-DD`)
    } else {
        throw new Error(`Cannot convert ${typeof value} '${value}' to date literal`)
    }
}
/** `value` is an ISO 8601 calendar date, `YYYY-MM-DD`. */
export const DateLiteral = defineVOp({
    kind: 'date_literal',
    args: arg.object({ value: arg.string() }),
    dtype: dt.DTDate(),
    dshape: 'scalar',
})
export type DateLiteralOp = NodeOf<typeof DateLiteral>

type IntoTimeLiteralValue = string
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(\.\d{1,9})?)?$/
/**
 * Normalize to an ISO 8601 wall-clock time, `HH:MM:SS[.fffffffff]`, with no timezone.
 *
 * Accepts `HH:MM`, `HH:MM:SS`, or `HH:MM:SS.f` with 1-9 fractional digits.
 * Missing seconds become `:00`. Trailing zeros in the fractional part are removed,
 * along with the `.` if no digits remain, so each time has exactly one representation.
 */
function ensureTimeLiteralValue(value: IntoTimeLiteralValue): string {
    if (typeof value === 'string') {
        const m = TIME_RE.exec(value)
        if (m) {
            const frac = (m[4] ?? '').replace(/\.?0+$/, '')
            return `${m[1]}:${m[2]}:${m[3] ?? '00'}${frac}`
        }
        throw new Error(`Invalid time string: ${value}. Expected HH:MM[:SS[.fff]]`)
    } else {
        throw new Error(`Cannot convert ${typeof value} '${value}' to time literal`)
    }
}
/** `value` is an ISO 8601 wall-clock time, `HH:MM:SS[.fffffffff]`, with no timezone and no trailing zeros in the fraction. */
export const TimeLiteral = defineVOp({
    kind: 'time_literal',
    args: arg.object({ value: arg.string() }),
    dtype: dt.DTTime(),
    dshape: 'scalar',
})
export type TimeLiteralOp = NodeOf<typeof TimeLiteral>

/**
 * An interval as a sum of parts, eg `{ months: 3, days: 4 }`. Each part is an integer and may
 * be negative. Years become months and weeks become days; months are never converted to
 * days, nor days to hours.
 */
export interface IntervalParts {
    years?: number
    months?: number
    weeks?: number
    days?: number
    hours?: number
    minutes?: number
    seconds?: number
    milliseconds?: number
    microseconds?: number
}
const MONTH_PARTS = ['years', 'months'] as const
const DAY_PARTS = ['weeks', 'days'] as const
const TIME_PARTS = ['hours', 'minutes', 'seconds', 'milliseconds', 'microseconds'] as const
const MICROS_PER = {
    hours: 3_600_000_000,
    minutes: 60_000_000,
    seconds: 1_000_000,
    milliseconds: 1_000,
    microseconds: 1,
} as const
const INT32_MAX = 2 ** 31 - 1

/** The narrowest {@link dt.IntervalFields} that holds every part named in `P`, whatever its value. */
export type IntervalFieldsOf<P extends IntervalParts> = [
    Extract<keyof P, (typeof TIME_PARTS)[number]>,
] extends [never]
    ? [Extract<keyof P, (typeof DAY_PARTS)[number]>] extends [never]
        ? 'month'
        : 'month_day'
    : 'month_day_time'

/** The narrowest fields that hold every part named in `parts`, whatever its value. */
export function intervalFieldsOf<P extends IntervalParts>(parts: P): IntervalFieldsOf<P> {
    const has = (names: readonly string[]) =>
        names.some(n => (parts as Record<string, unknown>)[n] !== undefined)
    if (has(TIME_PARTS)) return 'month_day_time' as IntervalFieldsOf<P>
    if (has(DAY_PARTS)) return 'month_day' as IntervalFieldsOf<P>
    return 'month' as IntervalFieldsOf<P>
}

/** Normalize `parts` to `{ months, days, micros }`. */
export function intervalValueOf(parts: IntervalParts): dt.IntervalValue {
    if (typeof parts !== 'object' || parts === null) {
        throw new Error(`Cannot convert ${typeof parts} '${parts}' to interval literal`)
    }
    const known = new Set<string>([...MONTH_PARTS, ...DAY_PARTS, ...TIME_PARTS])
    for (const [k, v] of Object.entries(parts)) {
        if (!known.has(k)) throw new Error(`Unknown interval part: ${k}`)
        if (v !== undefined && !Number.isSafeInteger(v)) {
            throw new Error(`Interval part ${k} must be an integer, got ${v}`)
        }
    }
    const months = (parts.years ?? 0) * 12 + (parts.months ?? 0)
    const days = (parts.weeks ?? 0) * 7 + (parts.days ?? 0)
    let micros = 0
    for (const unit of TIME_PARTS) micros += (parts[unit] ?? 0) * MICROS_PER[unit]
    checkIntervalValue({ months, days, micros })
    // `+ 0` turns -0 into 0, so equal intervals are equal objects.
    return { months: months + 0, days: days + 0, micros: micros + 0 }
}

function checkIntervalValue(v: dt.IntervalValue): void {
    if (!Number.isInteger(v.months) || Math.abs(v.months) > INT32_MAX) {
        throw new Error(`Interval months must be an integer within ±${INT32_MAX}, got ${v.months}`)
    }
    if (!Number.isInteger(v.days) || Math.abs(v.days) > INT32_MAX) {
        throw new Error(`Interval days must be an integer within ±${INT32_MAX}, got ${v.days}`)
    }
    if (!Number.isSafeInteger(v.micros)) {
        throw new Error(`Interval micros must be a safe integer, got ${v.micros}`)
    }
}

/** Whether `fields` can hold `value`: every part outside `fields` is zero. */
export function intervalFits(value: dt.IntervalValue, fields: dt.IntervalFields): boolean {
    if (fields === 'month') return value.days === 0 && value.micros === 0
    if (fields === 'month_day') return value.micros === 0
    return true
}

/** An interval of `months`, `days` and `micros`; `dtype.fields` must hold every nonzero part. */
export const IntervalLiteral = defineVOp({
    kind: 'interval_literal',
    args: arg.object({
        months: arg.int(),
        days: arg.int(),
        micros: arg.int(),
        dtype: arg.dtype('interval'),
    }),
    dtype: a => {
        checkIntervalValue(a)
        if (!intervalFits(a, a.dtype.fields)) {
            throw new Error(
                `Interval {months: ${a.months}, days: ${a.days}, micros: ${a.micros}} does not fit fields '${a.dtype.fields}'`,
            )
        }
        return a.dtype
    },
    dshape: 'scalar',
})
export type IntervalLiteralOp = NodeOf<typeof IntervalLiteral>

type IntoUuidLiteralValue = string
function ensureUuidLiteralValue(value: IntoUuidLiteralValue): string {
    if (typeof value === 'string') {
        // Simple regex check for UUID format (not fully RFC compliant, but good enough for basic validation)
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        if (uuidRegex.test(value)) {
            return value
        } else {
            throw new Error(`Invalid UUID string: ${value}`)
        }
    }
    throw new Error(`Cannot convert ${typeof value} '${value}' to UUID literal`)
}
export const UuidLiteral = defineVOp({
    kind: 'uuid_literal',
    args: arg.object({ value: arg.string() }),
    dtype: dt.DTUUID(),
    dshape: 'scalar',
})
export type UuidLiteralOp = NodeOf<typeof UuidLiteral>

export type LiteralValueCoercibleTo<DT extends DataType> = DT extends dt.DTInt
    ? IntoIntLiteralValue
    : DT extends dt.DTFloat
      ? IntoFloatLiteralValue
      : DT extends dt.DTDecimal
        ? IntoDecimalLiteralValue
        : DT extends dt.DTString
          ? IntoStringLiteralValue
          : DT extends dt.DTBoolean
            ? IntoBooleanLiteralValue
            : DT extends dt.DTTimestamp
              ? IntoTimestampLiteralValue
              : DT extends dt.DTDate
                ? IntoDateLiteralValue
                : DT extends dt.DTTime
                  ? IntoTimeLiteralValue
                  : DT extends dt.DTInterval
                    ? IntervalParts
                    : DT extends dt.DTUUID
                      ? IntoUuidLiteralValue
                      : never

export type AcceptableJsVal<DT extends dt.IntoDtype | undefined = undefined> =
    DT extends dt.IntoDtype ? LiteralValueCoercibleTo<dt.InferDtype<DT>> : InferrableJsType
export type ExplicitOrInferredDtype<
    JS,
    DT extends dt.IntoDtype | undefined,
> = DT extends dt.IntoDtype
    ? dt.InferDtype<DT>
    : JS extends InferrableJsType
      ? dt.InferDtypeFromJs<JS>
      : never

/** Create a literal Op from a JS value. */
export function litOp<
    JS extends AcceptableJsVal<DT>,
    DT extends dt.IntoDtype | undefined = undefined,
>(value: JS, dtype?: DT): IVOp<ExplicitOrInferredDtype<JS, DT>, 'scalar'> {
    const finalDtype = dtype ? dt.dtype(dtype) : inferDtypeFromJs(value as InferrableJsType)
    type R = IVOp<ExplicitOrInferredDtype<JS, DT>, 'scalar'>
    const tc = finalDtype.typecode
    switch (tc) {
        case 'null':
            return NullLiteral.make({}) as unknown as R
        case 'string':
            return StringLiteral.make({
                value: ensureStringLiteralValue(value as IntoStringLiteralValue),
            }) as unknown as R
        case 'boolean':
            return BooleanLiteral.make({
                value: ensureBooleanLiteralValue(value as IntoBooleanLiteralValue),
            }) as unknown as R
        case 'int':
            return IntLiteral.make({
                value: ensureIntLiteralValue(value as IntoIntLiteralValue),
                dtype: finalDtype,
            }) as unknown as R
        case 'float':
            return FloatLiteral.make({
                value: ensureFloatLiteralValue(value as IntoFloatLiteralValue),
                dtype: finalDtype,
            }) as unknown as R
        case 'decimal':
            return DecimalLiteral.make({
                value: decimalLiteralValue(value as IntoDecimalLiteralValue, finalDtype),
                dtype: finalDtype,
            }) as unknown as R
        case 'timestamp':
            return TimestampLiteral.make({
                value: ensureTimestampLiteralValue(
                    value as IntoTimestampLiteralValue,
                ).toISOString(),
            }) as unknown as R
        case 'date':
            return DateLiteral.make({
                value: ensureDateLiteralValue(value as IntoDateLiteralValue),
            }) as unknown as R
        case 'time':
            return TimeLiteral.make({
                value: ensureTimeLiteralValue(value as IntoTimeLiteralValue),
            }) as unknown as R
        case 'interval':
            return IntervalLiteral.make({
                ...intervalValueOf(value as IntervalParts),
                dtype: finalDtype,
            }) as unknown as R
        case 'uuid':
            return UuidLiteral.make({
                value: ensureUuidLiteralValue(value as IntoUuidLiteralValue),
            }) as unknown as R
        case 'custom':
            throw new Error(`Cannot create literal of custom dtype`)
        case 'list':
            throw new Error(`Cannot create a literal of list dtype; use ty.list()`)
        default:
            throw new Error(`Unsupported JS value type: ${tc satisfies never}`)
    }
}
