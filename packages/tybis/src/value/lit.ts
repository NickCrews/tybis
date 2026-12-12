import { inferDtypeFromJs, type DataType, type InferrableJsType } from '../datatype.js'
import * as dt from '../datatype.js'
import { defineVOp, type IVOp, type NodeOf } from '../ir.js'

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
    type: (_args: {}, params: { value: number; dtype: dt.DTInt }) => ({
        dtype: params.dtype,
        dshape: 'scalar',
    }),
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
export const FloatLiteral = defineVOp({
    kind: 'float_literal',
    type: (_args: {}, params: { value: number; dtype: dt.DTFloat }) => ({
        dtype: params.dtype,
        dshape: 'scalar',
    }),
})
export type FloatLiteralOp = NodeOf<typeof FloatLiteral>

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
    type: (_args: {}, _params: { value: string }) => ({ dtype: dt.DTString(), dshape: 'scalar' }),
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
    type: (_args: {}, _params: { value: boolean }) => ({ dtype: dt.DTBoolean(), dshape: 'scalar' }),
})
export type BooleanLiteralOp = NodeOf<typeof BooleanLiteral>

export const NullLiteral = defineVOp({
    kind: 'null_literal',
    type: () => ({ dtype: dt.DTNull(), dshape: 'scalar' }),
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
    type: (_args: {}, _params: { value: string }) => ({
        dtype: dt.DTTimestamp(),
        dshape: 'scalar',
    }),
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
    type: (_args: {}, _params: { value: string }) => ({ dtype: dt.DTDate(), dshape: 'scalar' }),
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
    type: (_args: {}, _params: { value: string }) => ({ dtype: dt.DTTime(), dshape: 'scalar' }),
})
export type TimeLiteralOp = NodeOf<typeof TimeLiteral>

type IntoIntervalLiteralValue = number
function ensureIntervalLiteralValue(value: IntoIntervalLiteralValue): number {
    if (typeof value === 'number') {
        return value
    }
    throw new Error(`Cannot convert ${typeof value} '${value}' to interval literal`)
}
export const IntervalLiteral = defineVOp({
    kind: 'interval_literal',
    type: (_args: {}, _params: { value: number }) => ({ dtype: dt.DTInterval(), dshape: 'scalar' }),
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
    type: (_args: {}, _params: { value: string }) => ({ dtype: dt.DTUUID(), dshape: 'scalar' }),
})
export type UuidLiteralOp = NodeOf<typeof UuidLiteral>

export type LiteralValueCoercibleTo<DT extends DataType> = DT extends dt.DTInt
    ? IntoIntLiteralValue
    : DT extends dt.DTFloat
      ? IntoFloatLiteralValue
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
                  ? IntoIntervalLiteralValue
                  : DT extends dt.DTUUID
                    ? IntoUuidLiteralValue
                    : never

export type AcceptableJsVal<DT extends dt.IntoDtype | undefined = undefined> =
    DT extends dt.IntoDtype ? LiteralValueCoercibleTo<dt.InferDtype<DT>> : InferrableJsType
export type ExplicitOrInferredDtype<
    JS extends InferrableJsType,
    DT extends dt.IntoDtype | undefined,
> = DT extends dt.IntoDtype ? dt.InferDtype<DT> : dt.InferDtypeFromJs<JS>

/** Create a literal Op from a JS value. */
export function litOp<
    JS extends AcceptableJsVal<DT>,
    DT extends dt.IntoDtype | undefined = undefined,
>(value: JS, dtype?: DT): IVOp<ExplicitOrInferredDtype<JS, DT>, 'scalar'> {
    const finalDtype = dtype ? dt.dtype(dtype) : inferDtypeFromJs(value)
    type R = IVOp<ExplicitOrInferredDtype<JS, DT>, 'scalar'>
    const tc = finalDtype.typecode
    switch (tc) {
        case 'null':
            return NullLiteral.make({}, {}) as unknown as R
        case 'string':
            return StringLiteral.make(
                {},
                { value: ensureStringLiteralValue(value as IntoStringLiteralValue) },
            ) as unknown as R
        case 'boolean':
            return BooleanLiteral.make(
                {},
                { value: ensureBooleanLiteralValue(value as IntoBooleanLiteralValue) },
            ) as unknown as R
        case 'int':
            return IntLiteral.make(
                {},
                { value: ensureIntLiteralValue(value as IntoIntLiteralValue), dtype: finalDtype },
            ) as unknown as R
        case 'float':
            return FloatLiteral.make(
                {},
                {
                    value: ensureFloatLiteralValue(value as IntoFloatLiteralValue),
                    dtype: finalDtype,
                },
            ) as unknown as R
        case 'timestamp':
            return TimestampLiteral.make(
                {},
                {
                    value: ensureTimestampLiteralValue(
                        value as IntoTimestampLiteralValue,
                    ).toISOString(),
                },
            ) as unknown as R
        case 'date':
            return DateLiteral.make(
                {},
                { value: ensureDateLiteralValue(value as IntoDateLiteralValue) },
            ) as unknown as R
        case 'time':
            return TimeLiteral.make(
                {},
                { value: ensureTimeLiteralValue(value as IntoTimeLiteralValue) },
            ) as unknown as R
        case 'interval':
            return IntervalLiteral.make(
                {},
                { value: ensureIntervalLiteralValue(value as IntoIntervalLiteralValue) },
            ) as unknown as R
        case 'uuid':
            return UuidLiteral.make(
                {},
                { value: ensureUuidLiteralValue(value as IntoUuidLiteralValue) },
            ) as unknown as R
        case 'custom':
            throw new Error(`Cannot create literal of custom dtype`)
        default:
            throw new Error(`Unsupported JS value type: ${tc satisfies never}`)
    }
}
