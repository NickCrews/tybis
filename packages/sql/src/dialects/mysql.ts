import { ops, type IVOp } from '@tybis/core'
import { sqlDialect, sqlKit } from '../compiler.js'
import { constantInterval, negateInterval } from '../interval.js'
import { f, param, type Sql } from '../types.js'
import { noIntervalValues } from './no-intervals.js'

/**
 * `operand` shifted by the constant interval `interval`, as nested `DATE_ADD`s: months, then
 * days, then microseconds. `DATE_ADD` clamps to the month's last day, and returns a `DATE`
 * for a `DATE` shifted by months and days.
 */
function shift(operand: Sql, interval: IVOp, sign: 1 | -1): Sql {
    let v = constantInterval(interval, 'mysql')
    if (sign < 0) v = negateInterval(v)
    let out = operand
    const steps = [
        [v.months, 'MONTH'],
        [v.days, 'DAY'],
        [v.micros, 'MICROSECOND'],
    ] as const
    for (const [n, unit] of steps) {
        if (n !== 0) out = f`DATE_ADD(${out}, INTERVAL ${[String(n)]} ${[unit]})`
    }
    return out
}

/** Compiles to MySQL: backtick-quoted identifiers and `?` placeholders. */
export const mysqlSql = sqlDialect(
    'mysql',
    { placeholder: () => '?', quoteIdent: name => `\`${name.replace(/`/g, '``')}\`` },
    [
        sqlKit.on(
            ops.Contains,
            (op, c) => f`LOCATE(${c.compile(op.args.pattern)}, ${c.compile(op.args.operand)}) > 0`,
        ),
        sqlKit.on(ops.StartsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const prefix = c.compile(op.args.prefix)
            return f`LEFT(${operand}, CHAR_LENGTH(${prefix})) = ${prefix}`
        }),
        sqlKit.on(ops.EndsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const suffix = c.compile(op.args.suffix)
            return f`RIGHT(${operand}, CHAR_LENGTH(${suffix})) = ${suffix}`
        }),
        sqlKit.on(
            ops.TemporalToString,
            (op, c) => f`DATE_FORMAT(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
        ),
        ...noIntervalValues('mysql'),
        sqlKit.on(ops.DateAdd, (op, c) => shift(c.compile(op.args.operand), op.args.interval, 1)),
        sqlKit.on(ops.DateSub, (op, c) => shift(c.compile(op.args.operand), op.args.interval, -1)),
        sqlKit.on(ops.TimestampAdd, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, 1),
        ),
        sqlKit.on(ops.TimestampSub, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, -1),
        ),
    ],
)
