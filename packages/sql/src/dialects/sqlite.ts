import { ALL_TYPECODES, ops, type DataType, type IVOp, type Typecode } from '@tybis/core'
import { ANSI_SYNTAX, sqlDialect, sqlKit } from '../compiler.js'
import { constantInterval, negateInterval } from '../interval.js'
import { f, param, type Sql } from '../types.js'
import { noDistinctWindows } from './no-distinct-windows.js'
import { noIntervalValues } from './no-intervals.js'

/** A signed SQLite modifier, eg `'+3 months'`. */
const modifier = (n: number | string, unit: string): string =>
    `'${String(n).startsWith('-') ? '' : '+'}${n} ${unit}'`

/**
 * `operand` shifted by the constant interval `interval`, with SQLite's date modifiers:
 * months, then days, then seconds. `'floor'` after the months clamps to the month's last day,
 * where SQLite would otherwise overflow into the next month; it needs SQLite 3.46 or later.
 * A date stays a date with `date()`; a timestamp is formatted as tybis writes them, in UTC,
 * to the millisecond, the most SQLite keeps.
 */
function shift(operand: Sql, interval: IVOp, sign: 1 | -1, result: 'date' | 'timestamp'): Sql {
    let v = constantInterval(interval, 'sqlite')
    if (sign < 0) v = negateInterval(v)
    if (v.micros % 1000 !== 0) {
        throw new Error(
            `sqlite cannot compile: an interval of ${v.micros} microseconds. SQLite keeps time to the millisecond`,
        )
    }
    const mods: string[] = []
    if (v.months !== 0) mods.push(modifier(v.months, 'months'), `'floor'`)
    if (v.days !== 0) mods.push(modifier(v.days, 'days'))
    if (v.micros !== 0) {
        const abs = Math.abs(v.micros)
        const secs = `${v.micros < 0 ? '-' : ''}${Math.floor(abs / 1e6)}.${String(abs % 1e6).padStart(6, '0')}`
        mods.push(modifier(secs, 'seconds'))
    }
    if (mods.length === 0) return operand
    const args = [mods.join(', ')]
    return result === 'date'
        ? f`date(${operand}, ${args})`
        : f`strftime('%Y-%m-%dT%H:%M:%fZ', ${operand}, ${args})`
}

/**
 * The SQLite storage class for a dtype. SQLite has no date, time or boolean types: it stores dates
 * and times as ISO 8601 TEXT, and booleans as the integers 1 and 0. It has no decimal type either:
 * a `NUMERIC` column stores a REAL or an INTEGER, which would lose digits, so decimals are not
 * among its dtypes.
 */
function sqliteCompileDtype(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'int':
        case 'boolean':
            return 'INTEGER'
        case 'float':
            return 'REAL'
        case 'string':
        case 'date':
        case 'time':
        case 'timestamp':
        case 'interval':
        case 'uuid':
            return 'TEXT'
        case 'null':
        case 'decimal':
        case 'custom':
        case 'list':
            throw new Error(`SQLite has no type for the ${dtype.typecode} dtype`)
    }
}

/** Compiles to SQLite: `?` placeholders and SQLite's storage classes. */
export const sqliteSql = sqlDialect(
    'sqlite',
    {
        ...ANSI_SYNTAX,
        placeholder: () => '?',
        compileDtype: sqliteCompileDtype,
        // Nulls compare less than every value.
        nullsOrder: direction => (direction === 'asc' ? 'first' : 'last'),
    },
    [
        sqlKit.on(
            ops.Contains,
            (op, c) => f`instr(${c.compile(op.args.operand)}, ${c.compile(op.args.pattern)}) > 0`,
        ),
        sqlKit.on(ops.StartsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const prefix = c.compile(op.args.prefix)
            return f`substr(${operand}, 1, length(${prefix})) = ${prefix}`
        }),
        sqlKit.on(ops.EndsWith, (op, c) => {
            const operand = c.compile(op.args.operand)
            const suffix = c.compile(op.args.suffix)
            return f`substr(${operand}, length(${operand}) - length(${suffix}) + 1) = ${suffix}`
        }),
        sqlKit.on(
            ops.TemporalToString,
            (op, c) => f`strftime(${[param(op.args.format)]}, ${c.compile(op.args.operand)})`,
        ),
        ...noIntervalValues('sqlite'),
        ...noDistinctWindows('sqlite'),
        sqlKit.on(ops.DateAdd, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, 1, 'date'),
        ),
        sqlKit.on(ops.DateSub, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, -1, 'date'),
        ),
        sqlKit.on(ops.TimestampAdd, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, 1, 'timestamp'),
        ),
        sqlKit.on(ops.TimestampSub, (op, c) =>
            shift(c.compile(op.args.operand), op.args.interval, -1, 'timestamp'),
        ),
    ],
    ALL_TYPECODES.filter(
        (tc): tc is Exclude<Typecode, 'decimal' | 'list'> => tc !== 'decimal' && tc !== 'list',
    ),
)
