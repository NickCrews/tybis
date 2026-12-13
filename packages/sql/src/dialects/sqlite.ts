import { ops } from '@tybis/core'
import { ANSI_SYNTAX, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'

/**
 * Compiles to SQLite: `?` placeholders. It never casts memTable columns: SQLite stores dates
 * and times as TEXT, its literals already have the right storage class, and
 * `CAST('2024-01-02' AS DATE)` would give 2024.
 */
export const sqliteSql = sqlDialect('sqlite', { ...ANSI_SYNTAX, placeholder: () => '?' }, [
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
])
