import { ops } from '@tybis/core'
import { sqlKit } from '../compiler.js'
import { isIntervalEq } from '../interval.js'

/**
 * Rules for a dialect with no interval values, such as SQLite and MySQL: an interval can
 * only be a constant that shifts a date or timestamp, which the dialect's `date_add`,
 * `date_sub`, `timestamp_add` and `timestamp_sub` rules fold into the SQL. Any other interval expression is an error.
 */
export function noIntervalValues(dialect: string) {
    const fail = (): never => {
        throw new Error(
            `${dialect} cannot compile: an interval value. ${dialect} has no interval type, so an interval can only be a constant that shifts a date or timestamp`,
        )
    }
    return [
        sqlKit.on(ops.IntervalLiteral, fail),
        sqlKit.on(ops.IntervalAdd, fail),
        sqlKit.on(ops.IntervalSub, fail),
        sqlKit.on(ops.IntervalMul, fail),
        sqlKit.on(ops.Eq, fail, isIntervalEq),
    ] as const
}
