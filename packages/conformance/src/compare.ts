import type { DataType, Schema } from '@tybis/core'

/** Floats are equal when they differ by at most this fraction of the larger one. */
export const FLOAT_RELATIVE_TOLERANCE = 1e-9

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
// No trailing zeros in the fraction, as TimeLiteral normalizes it.
const TIME_RE = /^\d{2}:\d{2}:\d{2}(\.\d*[1-9])?$/

/** A decimal's JS value: no leading zeros, no `-0`, and exactly `scale` digits after the point. */
function decimalPattern(scale: number): RegExp {
    const fraction = scale > 0 ? `\\.\\d{${scale}}` : ''
    return new RegExp(`^(-(?=.*[1-9]))?(0|[1-9]\\d*)${fraction}$`)
}

/** Why `value` is not the JS type `JSTypeFromDtype` gives `dtype`, or undefined if it is. */
export function checkJsType(value: unknown, dtype: DataType): string | undefined {
    if (value === null) return undefined
    const bad = (expected: string) =>
        `expected ${expected} for a ${dtype.typecode} column, got ${describe(value)}`
    switch (dtype.typecode) {
        case 'null':
            return bad('null')
        case 'int':
            return Number.isSafeInteger(value) ? undefined : bad('a safe integer number')
        case 'float':
            return typeof value === 'number' ? undefined : bad('a number')
        case 'boolean':
            return typeof value === 'boolean' ? undefined : bad('a boolean')
        case 'string':
            return typeof value === 'string' ? undefined : bad('a string')
        case 'decimal':
            return typeof value === 'string' && decimalPattern(dtype.scale).test(value)
                ? undefined
                : bad(`a string of digits with ${dtype.scale} after the point`)
        case 'interval':
            return isInterval(value) ? undefined : bad('{ months, days, micros } of safe integers')
        case 'uuid':
            return typeof value === 'string' && value === value.toLowerCase()
                ? undefined
                : bad('a lowercase string')
        case 'date':
            return typeof value === 'string' && DATE_RE.test(value) ? undefined : bad('YYYY-MM-DD')
        case 'time':
            return typeof value === 'string' && TIME_RE.test(value)
                ? undefined
                : bad('HH:MM:SS[.f] with no trailing zeros')
        case 'timestamp':
            return value instanceof Date && !Number.isNaN(value.getTime())
                ? undefined
                : bad('a valid Date')
        case 'custom':
            return undefined
    }
}

function isInterval(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false
    const keys = Object.keys(value).sort()
    return (
        keys.join() === 'days,micros,months' &&
        Object.values(value).every(v => Number.isSafeInteger(v))
    )
}

function describe(value: unknown): string {
    if (value instanceof Date) return `Date ${value.toISOString()}`
    if (typeof value === 'string') return JSON.stringify(value)
    if (typeof value === 'bigint') return `${value}n`
    if (typeof value === 'object' && value !== null) return JSON.stringify(value)
    return `${typeof value} ${String(value)}`
}

function valuesEqual(a: unknown, b: unknown, dtype: DataType): boolean {
    if (a === null || b === null) return a === b
    if (dtype.typecode === 'timestamp') return (a as Date).getTime() === (b as Date).getTime()
    if (dtype.typecode === 'interval') {
        const [x, y] = [a as Record<string, number>, b as Record<string, number>]
        return x['months'] === y['months'] && x['days'] === y['days'] && x['micros'] === y['micros']
    }
    if (dtype.typecode === 'float') {
        const x = a as number
        const y = b as number
        if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) && Number.isNaN(y)
        if (x === y) return true
        return Math.abs(x - y) <= FLOAT_RELATIVE_TOLERANCE * Math.max(Math.abs(x), Math.abs(y))
    }
    return a === b
}

/** A key that sorts rows the same way however their floats are rounded within tolerance. */
function sortKey(row: Record<string, unknown>, schema: Schema): string {
    return Object.entries(schema)
        .map(([name, dtype]) => {
            const v = row[name]
            if (v === null || v === undefined) return '\u0000null'
            if (dtype.typecode === 'timestamp') return String((v as Date).getTime())
            if (dtype.typecode === 'float') return (v as number).toPrecision(12)
            if (dtype.typecode === 'interval') {
                const i = v as Record<string, number>
                return `${i['months']},${i['days']},${i['micros']}`
            }
            return JSON.stringify(v)
        })
        .join('\u0001')
}

function showRow(row: Record<string, unknown>): string {
    return `{ ${Object.entries(row)
        .map(([k, v]) => `${k}: ${describe(v)}`)
        .join(', ')} }`
}

/**
 * Why `actual` does not match `expected`, or undefined if it does. Each actual row must have
 * the schema's columns in order, and each value the JS type of its dtype. Floats compare with
 * {@link FLOAT_RELATIVE_TOLERANCE} and timestamps by epoch milliseconds. Unless `ordered`,
 * rows compare as a multiset.
 */
export function compareRows(
    actual: readonly Record<string, unknown>[],
    expected: readonly Record<string, unknown>[],
    schema: Schema,
    ordered: boolean,
): string | undefined {
    const columns = Object.keys(schema)
    for (const [i, row] of actual.entries()) {
        const got = Object.keys(row)
        if (got.length !== columns.length || got.some((c, j) => c !== columns[j])) {
            return `row ${i} has columns [${got.join(', ')}], expected [${columns.join(', ')}]`
        }
        for (const [name, dtype] of Object.entries(schema)) {
            const problem = checkJsType(row[name], dtype)
            if (problem) return `row ${i}, column ${name}: ${problem}`
        }
    }
    if (actual.length !== expected.length) {
        return `got ${actual.length} rows, expected ${expected.length}:\n  got ${actual.map(showRow).join('\n      ')}`
    }
    const sorted = (rows: readonly Record<string, unknown>[]) =>
        ordered
            ? rows
            : [...rows].sort((a, b) => {
                  const [x, y] = [sortKey(a, schema), sortKey(b, schema)]
                  return x < y ? -1 : x > y ? 1 : 0
              })
    const [got, want] = [sorted(actual), sorted(expected)]
    for (let i = 0; i < want.length; i++) {
        for (const [name, dtype] of Object.entries(schema)) {
            if (!valuesEqual(got[i]![name], want[i]![name], dtype)) {
                return (
                    `${ordered ? '' : 'sorted '}row ${i} differs in ${name}:\n` +
                    `  got      ${showRow(got[i]!)}\n  expected ${showRow(want[i]!)}`
                )
            }
        }
    }
    return undefined
}
