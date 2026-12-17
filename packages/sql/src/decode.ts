import type { DataType, Schema } from '@tybis/core'

/**
 * Turns one raw value from a database client into the JS type of `dtype`, as
 * `JSTypeFromDtype` defines it. Each dialect package exports one that accepts every raw form
 * its known clients produce.
 */
export type DecodeValue = (value: unknown, dtype: DataType) => unknown

/**
 * Decode each value of `rows` by its column's dtype in `schema`. Keeps each row's columns in
 * the order the client gave them, so the engine can check them against the schema, and leaves
 * a column that is not in `schema` as it is.
 */
export function decodeRows(
    rows: readonly unknown[],
    schema: Schema,
    decode: DecodeValue,
): Record<string, unknown>[] {
    return rows.map(raw => {
        const row = raw as Record<string, unknown>
        const out: Record<string, unknown> = {}
        for (const name of Object.keys(row)) {
            const dtype = schema[name]
            out[name] = dtype ? decode(row[name], dtype) : row[name]
        }
        return out
    })
}

/** How a client returns a `date` column as a JS `Date`: at midnight UTC, or at local midnight. */
export type DateMidnight = 'utc' | 'local'

/**
 * Decode the raw forms SQL clients commonly return. Every dialect's decoder is built on this:
 *
 * - `null` and `undefined` become `null`.
 * - int: a number, `bigint` or numeric string. Throws if it is not a safe integer, so a 64-bit
 *   ID beyond 2^53 never comes back silently wrong.
 * - float: a number, `bigint` or numeric string, eg Postgres's `numeric` from `AVG`.
 * - boolean: a boolean, or `0`/`1` as a number or `bigint`, which SQLite stores.
 * - date: a `YYYY-MM-DD` string, or a `Date` at midnight in the zone `dates` names.
 * - time: an `HH:MM:SS[.f]` string, or a `bigint` of microseconds since midnight (DuckDB).
 *   Trailing zeros in the fraction are removed, as `TimeLiteral` does.
 * - timestamp: a `Date`, or an ISO 8601 string. A string with no offset is read as UTC.
 * - decimal: a string or `bigint` of digits, written with exactly the dtype's scale, eg `'12.50'`
 *   for DECIMAL(10, 2). Postgres's `numeric` arrives this way. A JS number is refused, since it
 *   may already have lost digits.
 * - uuid: a string, lowercased.
 * - string: a string.
 * - interval: `{ months, days, micros }`, from DuckDB's object of the same parts, `pg`'s object
 *   of years, months, days, hours, minutes, seconds and milliseconds, or the text Postgres and DuckDB write,
 *   eg `1 year 2 mons -3 days 04:05:06.5`.
 */
export function decodeCommon(
    value: unknown,
    dtype: DataType,
    opts: { dates?: DateMidnight } = {},
): unknown {
    if (value === null || value === undefined) return null
    switch (dtype.typecode) {
        case 'null':
            return null
        case 'int':
            return decodeInt(value)
        case 'float':
            return decodeFloat(value)
        case 'decimal':
            return decodeDecimal(value, dtype.scale)
        case 'boolean':
            return decodeBoolean(value)
        case 'string':
            return expectType(value, 'string', dtype)
        case 'interval':
            return decodeInterval(value)
        case 'uuid':
            return (expectType(value, 'string', dtype) as string).toLowerCase()
        case 'date':
            return decodeDate(value, opts.dates ?? 'utc')
        case 'time':
            return decodeTime(value)
        case 'timestamp':
            return decodeTimestamp(value)
        case 'custom':
            return value
    }
}

function expectType(value: unknown, type: string, dtype: DataType): unknown {
    if (typeof value !== type) {
        throw new Error(`Expected a ${type} for a ${dtype.typecode} column, got ${describe(value)}`)
    }
    return value
}

function describe(value: unknown): string {
    if (value instanceof Date) return `Date ${value.toISOString()}`
    if (typeof value === 'object') return `${value?.constructor?.name ?? 'object'} ${String(value)}`
    return `${typeof value} ${String(value)}`
}

function decodeInt(value: unknown): number {
    let n: number
    if (typeof value === 'number') n = value
    else if (typeof value === 'bigint') {
        if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
            throw new Error(`Integer ${value} is outside JS's safe integer range`)
        }
        n = Number(value)
    } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
        n = Number(value)
        if (!Number.isSafeInteger(n)) {
            throw new Error(`Integer ${value} is outside JS's safe integer range`)
        }
    } else throw new Error(`Expected an integer, got ${describe(value)}`)
    if (!Number.isSafeInteger(n)) throw new Error(`Expected a safe integer, got ${n}`)
    return n
}

function decodeFloat(value: unknown): number {
    if (typeof value === 'number') return value
    if (typeof value === 'bigint') return Number(value)
    if (typeof value === 'string') {
        const n = Number(value)
        if (!Number.isNaN(n) || value === 'NaN') return n
    }
    throw new Error(`Expected a number, got ${describe(value)}`)
}

const DECIMAL_TEXT = /^([+-]?)(\d*)(?:\.(\d*))?$/

/**
 * `value`'s digits as a decimal's JS value: an optional `-`, the digits before the point without
 * leading zeros, and exactly `scale` after it. Extra digits after the point must be zeros: a
 * value is never rounded.
 */
function decodeDecimal(value: unknown, scale: number): string {
    const text = typeof value === 'bigint' ? String(value) : value
    const match = typeof text === 'string' ? DECIMAL_TEXT.exec(text) : null
    if (match === null || (match[2] === '' && (match[3] ?? '') === '')) {
        throw new Error(`Expected a decimal's digits as a string, got ${describe(value)}`)
    }
    const [, sign, whole, fraction = ''] = match
    if (/[1-9]/.test(fraction.slice(scale))) {
        throw new Error(`Decimal ${text} has more than ${scale} digits after the point`)
    }
    const digits = (whole!.replace(/^0+/, '') || '0') + (scale > 0 ? '.' : '')
    const out = digits + fraction.slice(0, scale).padEnd(scale, '0')
    return sign === '-' && /[1-9]/.test(out) ? `-${out}` : out
}

function decodeBoolean(value: unknown): boolean {
    if (typeof value === 'boolean') return value
    if (value === 0 || value === 0n) return false
    if (value === 1 || value === 1n) return true
    throw new Error(`Expected a boolean, got ${describe(value)}`)
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

function decodeDate(value: unknown, dates: DateMidnight): string {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
    if (value instanceof Date) {
        const [y, m, d] =
            dates === 'utc'
                ? [value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()]
                : [value.getFullYear(), value.getMonth(), value.getDate()]
        return `${pad(y, 4)}-${pad(m + 1)}-${pad(d)}`
    }
    throw new Error(`Expected a date, got ${describe(value)}`)
}

const TIME_RE = /^(\d{2}):(\d{2}):(\d{2})(\.\d+)?$/

function decodeTime(value: unknown): string {
    if (typeof value === 'bigint') {
        const micros = Number(value)
        const secs = Math.floor(micros / 1e6)
        const frac = String(micros % 1e6)
            .padStart(6, '0')
            .replace(/0+$/, '')
        const hms = `${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`
        return frac ? `${hms}.${frac}` : hms
    }
    if (typeof value === 'string') {
        const m = TIME_RE.exec(value)
        if (m) return `${m[1]}:${m[2]}:${m[3]}${(m[4] ?? '').replace(/\.?0+$/, '')}`
    }
    throw new Error(`Expected a time, got ${describe(value)}`)
}

// `YYYY-MM-DD[ T]HH:MM[:SS[.f]]`, then an optional `Z` or `±HH[:MM]` offset.
const TIMESTAMP_RE =
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/

function decodeTimestamp(value: unknown): Date {
    if (value instanceof Date) return value
    if (typeof value === 'string') {
        const m = TIMESTAMP_RE.exec(value)
        if (m) {
            let offset = m[3] ?? 'Z'
            if (offset !== 'Z') {
                const digits = offset.slice(1).replace(':', '')
                offset = `${offset[0]}${digits.slice(0, 2)}:${digits.slice(2) || '00'}`
            }
            const date = new Date(`${m[1]}T${m[2]}${offset}`)
            if (!Number.isNaN(date.getTime())) return date
        }
    }
    throw new Error(`Expected a timestamp, got ${describe(value)}`)
}

/**
 * Interval text as Postgres and DuckDB write it: unit parts such as `2 mons` (Postgres) or
 * `2 months` (DuckDB), then an optional `[-]HH:MM:SS[.f]`.
 */
const PG_INTERVAL_PART = /(-?\d+) (years?|mons?|days?)/g
const PG_INTERVAL_TIME = /(-)?(\d+):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/

function decodeInterval(value: unknown): { months: number; days: number; micros: number } {
    const result = (months: number, days: number, micros: number) => ({
        months: months + 0,
        days: days + 0,
        micros: micros + 0,
    })
    if (typeof value === 'string') {
        const parts = [...value.matchAll(PG_INTERVAL_PART)]
        let months = 0
        let days = 0
        for (const [, n, unit] of parts) {
            if (unit!.startsWith('year')) months += 12 * Number(n)
            else if (unit!.startsWith('mon')) months += Number(n)
            else days += Number(n)
        }
        let micros = 0
        const t = PG_INTERVAL_TIME.exec(value)
        if (t) {
            const secs = Number(t[2]) * 3600 + Number(t[3]) * 60 + Number(t[4])
            micros = secs * 1e6 + Number((t[5] ?? '').padEnd(6, '0'))
            if (t[1]) micros = -micros
        }
        if (parts.length > 0 || t) return result(months, days, micros)
    } else if (typeof value === 'object' && value !== null) {
        const v = value as Record<string, unknown>
        const num = (k: string) => Number(v[k] ?? 0)
        if ('micros' in v) return result(num('months'), num('days'), num('micros'))
        // pg's postgres-interval object: each part signed on its own.
        const secs = num('hours') * 3600 + num('minutes') * 60 + num('seconds')
        return result(
            num('years') * 12 + num('months'),
            num('days'),
            secs * 1e6 + Math.round(num('milliseconds') * 1000),
        )
    }
    throw new Error(`Expected an interval, got ${describe(value)}`)
}
