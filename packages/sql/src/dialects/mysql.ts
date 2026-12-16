import { ops, type DataType, type IVOp } from '@tybis/core'
import { NO_LIST_TYPECODES, sqlDialect, sqlKit } from '../compiler.js'
import { constantInterval, negateInterval } from '../interval.js'
import { f, param, type Sql } from '../types.js'
import { noDistinctWindows } from './no-distinct-windows.js'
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

/** The most digits after the point a MySQL `DECIMAL` holds. */
const MYSQL_MAX_DECIMAL_SCALE = 30

/**
 * The MySQL type for a dtype in `CAST`, which takes fewer type names than a column declaration:
 * eg `SIGNED`, not `BIGINT`.
 */
function mysqlCompileDtype(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'string':
        case 'uuid':
            return 'CHAR'
        case 'int':
        // TRUE and FALSE are the integers 1 and 0.
        case 'boolean':
            return 'SIGNED'
        case 'float':
            return dtype.size === 64 ? 'DOUBLE' : 'FLOAT'
        case 'decimal':
            if (dtype.scale > MYSQL_MAX_DECIMAL_SCALE) {
                throw new Error(
                    `MySQL has no type for DECIMAL(${dtype.precision}, ${dtype.scale}): its scale is at most ${MYSQL_MAX_DECIMAL_SCALE}`,
                )
            }
            return `DECIMAL(${dtype.precision}, ${dtype.scale})`
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME(6)'
        case 'timestamp':
            return 'DATETIME(6)'
        case 'interval':
        case 'null':
        case 'custom':
        case 'list':
            throw new Error(`MySQL has no type for the ${dtype.typecode} dtype`)
    }
}

/** Compiles to MySQL: backtick-quoted identifiers and `?` placeholders. */
export const mysqlSql = sqlDialect(
    'mysql',
    {
        placeholder: () => '?',
        quoteIdent: name => `\`${name.replace(/`/g, '``')}\``,
        compileDtype: mysqlCompileDtype,
        // Nulls compare less than every value.
        nullsOrder: direction => (direction === 'asc' ? 'first' : 'last'),
    },
    [
        // MySQL has no `NULLS FIRST/LAST`, so a key that needs one is preceded by `x IS NULL`,
        // which sorts the non-null rows (0) before the null rows (1), or `x IS NOT NULL` for the
        // reverse. A key without `nulls` sorts nulls last.
        sqlKit.on(ops.SortKey, (op, c) => {
            const inner = c.compile(op.args.operand)
            const withDir: Sql = op.args.direction === 'desc' ? f`${inner} DESC` : inner
            const nulls = op.args.nulls ?? 'last'
            if (nulls === c.options.nullsOrder(op.args.direction)) return withDir
            return nulls === 'last'
                ? f`${inner} IS NULL, ${withDir}`
                : f`${inner} IS NOT NULL, ${withDir}`
        }),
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
        ...noDistinctWindows('mysql'),
        sqlKit.on(ops.DateAdd, (op, c) => shift(c.compile(op.args.operand), op.args.interval, 1)),
        sqlKit.on(ops.DateSub, (op, c) => shift(c.compile(op.args.operand), op.args.interval, -1)),
        sqlKit.on(ops.TimestampAdd, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, 1),
        ),
        sqlKit.on(ops.TimestampSub, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, -1),
        ),
    ],
    NO_LIST_TYPECODES,
)
