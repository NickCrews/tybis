import { inferDtypeFromJs, type DataType, type InferrableJsType } from '../datatype.js'
import * as dt from '../datatype.js'
import { type IVOp } from './core.js'
import { BaseVOp } from './base-op.js'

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
export class IntLiteralOp<DT extends dt.DTInt = dt.DTInt> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'int_literal' as const
    readonly value: number
    constructor(
        readonly raw: IntoIntLiteralValue,
        dtype: DT = dt.DTInt(64) as DT,
    ) {
        super(dtype, 'scalar')
        this.value = ensureIntLiteralValue(raw)
    }
}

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
export class FloatLiteralOp<DT extends dt.DTFloat = dt.DTFloat> extends BaseVOp<DT, 'scalar'> {
    readonly kind = 'float_literal' as const
    readonly value: number
    constructor(
        readonly raw: IntoFloatLiteralValue,
        dtype: DT = dt.DTFloat(64) as DT,
    ) {
        super(dtype, 'scalar')
        this.value = ensureFloatLiteralValue(raw)
    }
}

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
export class StringLiteralOp extends BaseVOp<dt.DTString, 'scalar'> {
    readonly kind = 'string_literal' as const
    readonly value: string
    constructor(readonly raw: IntoStringLiteralValue) {
        super(dt.DTString(), 'scalar')
        this.value = ensureStringLiteralValue(raw)
    }
}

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
export class BooleanLiteralOp extends BaseVOp<dt.DTBoolean, 'scalar'> {
    readonly kind = 'boolean_literal' as const
    readonly value: boolean
    constructor(readonly raw: IntoBooleanLiteralValue) {
        super(dt.DTBoolean(), 'scalar')
        this.value = ensureBooleanLiteralValue(raw)
    }
}

export class NullLiteralOp extends BaseVOp<dt.DTNull, 'scalar'> {
    readonly kind = 'null_literal' as const
    constructor() {
        super(dt.DTNull(), 'scalar')
    }
}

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
export class TimestampLiteralOp extends BaseVOp<dt.DTTimestamp, 'scalar'> {
    readonly kind = 'timestamp_literal' as const
    readonly value: Date
    constructor(readonly raw: IntoTimestampLiteralValue) {
        super(dt.DTTimestamp(), 'scalar')
        this.value = ensureTimestampLiteralValue(raw)
    }
}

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
export class DateLiteralOp extends BaseVOp<dt.DTDate, 'scalar'> {
    readonly kind = 'date_literal' as const
    /** ISO 8601 calendar date, `YYYY-MM-DD`. */
    readonly value: string
    constructor(readonly raw: IntoDateLiteralValue) {
        super(dt.DTDate(), 'scalar')
        this.value = ensureDateLiteralValue(raw)
    }
}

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
export class TimeLiteralOp extends BaseVOp<dt.DTTime, 'scalar'> {
    readonly kind = 'time_literal' as const
    /** ISO 8601 wall-clock time, `HH:MM:SS[.fffffffff]`, with no timezone and no trailing zeros in the fraction. */
    readonly value: string
    constructor(readonly raw: IntoTimeLiteralValue) {
        super(dt.DTTime(), 'scalar')
        this.value = ensureTimeLiteralValue(raw)
    }
}

type IntoIntervalLiteralValue = number
function ensureIntervalLiteralValue(value: IntoIntervalLiteralValue): number {
    if (typeof value === 'number') {
        return value
    }
    throw new Error(`Cannot convert ${typeof value} '${value}' to interval literal`)
}
export class IntervalLiteralOp extends BaseVOp<dt.DTInterval, 'scalar'> {
    readonly kind = 'interval_literal' as const
    readonly value: number
    constructor(readonly raw: IntoIntervalLiteralValue) {
        super(dt.DTInterval(), 'scalar')
        this.value = ensureIntervalLiteralValue(raw)
    }
}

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
export class UuidLiteralOp extends BaseVOp<dt.DTUUID, 'scalar'> {
    readonly kind = 'uuid_literal' as const
    readonly value: string
    constructor(readonly raw: IntoUuidLiteralValue) {
        super(dt.DTUUID(), 'scalar')
        this.value = ensureUuidLiteralValue(raw)
    }
}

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
            return new NullLiteralOp() as unknown as R
        case 'string':
            return new StringLiteralOp(value as IntoStringLiteralValue) as unknown as R
        case 'boolean':
            return new BooleanLiteralOp(value as IntoBooleanLiteralValue) as unknown as R
        case 'int':
            return new IntLiteralOp(value as IntoIntLiteralValue, finalDtype) as unknown as R
        case 'float':
            return new FloatLiteralOp(value as IntoFloatLiteralValue, finalDtype) as unknown as R
        case 'timestamp':
            return new TimestampLiteralOp(value as IntoTimestampLiteralValue) as unknown as R
        case 'date':
            return new DateLiteralOp(value as IntoDateLiteralValue) as unknown as R
        case 'time':
            return new TimeLiteralOp(value as IntoTimeLiteralValue) as unknown as R
        case 'interval':
            return new IntervalLiteralOp(value as IntoIntervalLiteralValue) as unknown as R
        case 'uuid':
            return new UuidLiteralOp(value as IntoUuidLiteralValue) as unknown as R
        case 'custom':
            throw new Error(`Cannot create literal of custom dtype`)
        default:
            throw new Error(`Unsupported JS value type: ${tc satisfies never}`)
    }
}
