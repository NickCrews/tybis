import { ops, type IntervalValue, type IVOp } from '@tybis/core'
import { f, type Sql } from './types.js'

/**
 * The value of `op` if it is a constant interval: a literal, or sums, differences and integer
 * multiples of them. Backends with no interval values, such as SQLite and MySQL, can only
 * shift a date or timestamp by such a constant.
 */
export function foldInterval(op: IVOp): IntervalValue | undefined {
    const a = op.args as Record<string, unknown>
    switch (op.kind) {
        case ops.IntervalLiteral.kind:
            return {
                months: a.months as number,
                days: a.days as number,
                micros: a.micros as number,
            }
        case ops.IntervalAdd.kind:
        case ops.IntervalSub.kind: {
            const l = foldInterval(a.left as IVOp)
            const r = foldInterval(a.right as IVOp)
            if (!l || !r) return undefined
            const s = op.kind === ops.IntervalAdd.kind ? 1 : -1
            return {
                months: l.months + s * r.months,
                days: l.days + s * r.days,
                micros: l.micros + s * r.micros,
            }
        }
        case ops.IntervalMul.kind: {
            const v = foldInterval(a.interval as IVOp)
            const factor = a.factor as IVOp
            if (!v || factor.kind !== ops.IntLiteral.kind) return undefined
            const n = factor.args['value'] as number
            return { months: v.months * n, days: v.days * n, micros: v.micros * n }
        }
        default:
            return undefined
    }
}

/** The constant interval `op`, or an error naming `dialect`, which has no interval values. */
export function constantInterval(op: IVOp, dialect: string): IntervalValue {
    const v = foldInterval(op)
    if (!v) {
        throw new Error(
            `${dialect} cannot compile: an interval that is not a constant. ${dialect} has no interval values, so a date or timestamp can only be shifted by an interval literal, or sums and integer multiples of them`,
        )
    }
    for (const [k, n] of Object.entries(v)) {
        if (!Number.isSafeInteger(n)) throw new Error(`Interval ${k} out of range: ${n}`)
    }
    return v
}

/** `v` negated, part by part. */
export function negateInterval(v: IntervalValue): IntervalValue {
    return { months: -v.months + 0, days: -v.days + 0, micros: -v.micros + 0 }
}

const TIME_UNITS = [
    ['hours', 3_600_000_000],
    ['minutes', 60_000_000],
    ['seconds', 1_000_000],
    ['microseconds', 1],
] as const

/** A Postgres and DuckDB interval literal, eg `INTERVAL '3 months 4 days'`. */
export function intervalLiteralSql(v: IntervalValue): Sql {
    const parts: string[] = []
    if (v.months !== 0) parts.push(`${v.months} months`)
    if (v.days !== 0) parts.push(`${v.days} days`)
    // The time as hours, minutes, seconds and microseconds, each with the sign of the whole.
    let rest = Math.abs(v.micros)
    const sign = v.micros < 0 ? '-' : ''
    for (const [unit, size] of TIME_UNITS) {
        const n = Math.floor(rest / size)
        rest -= n * size
        if (n !== 0) parts.push(`${sign}${n} ${unit}`)
    }
    return [`INTERVAL '${parts.length === 0 ? '0 days' : parts.join(' ')}'`]
}

/**
 * Whether the intervals `a` and `b` are equal part by part, for Postgres and DuckDB. Their own
 * `=` treats a month as 30 days and a day as 24 hours, so it would find 1 month equal to 30
 * days, though the two land on different dates; see the `eq` op. `EXTRACT` reads the stored parts: the years and months of the months, the days, and
 * the hours, minutes and microseconds (including seconds) of the time.
 */
export function intervalEqSql(a: Sql, b: Sql): Sql {
    const months = (x: Sql): Sql => f`(EXTRACT(YEAR FROM ${x}) * 12 + EXTRACT(MONTH FROM ${x}))`
    const days = (x: Sql): Sql => f`EXTRACT(DAY FROM ${x})`
    const micros = (x: Sql): Sql =>
        f`(EXTRACT(HOUR FROM ${x}) * 3600000000 + EXTRACT(MINUTE FROM ${x}) * 60000000 + EXTRACT(MICROSECONDS FROM ${x}))`
    return f`(${months(a)} = ${months(b)} AND ${days(a)} = ${days(b)} AND ${micros(a)} = ${micros(b)})`
}

/** Whether `op` is an `eq` of two intervals. */
export const isIntervalEq = (op: { readonly args: { readonly left: IVOp } }): boolean =>
    op.args.left.dtype.typecode === 'interval'
