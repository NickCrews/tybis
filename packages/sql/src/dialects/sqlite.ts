import { ops, type DataType } from '@tybis/core'
import { ANSI_SYNTAX, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'

/**
 * The SQLite storage class for a dtype. SQLite has no date, time or boolean types: it stores dates
 * and times as ISO 8601 TEXT, and booleans as the integers 1 and 0.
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
        case 'custom':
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
    ],
)
