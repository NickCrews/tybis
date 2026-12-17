import { ops } from '@tybis/core'
import { ANSI_SYNTAX, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'
import { noDistinctWindows } from './no-distinct-windows.js'

/** Compiles to PostgreSQL. */
export const postgresSql = sqlDialect('postgres', ANSI_SYNTAX, [
    sqlKit.on(
        ops.Contains,
        (op, c) => f`strpos(${c.compile(op.args.operand)}, ${c.compile(op.args.pattern)}) > 0`,
    ),
    sqlKit.on(
        ops.StartsWith,
        (op, c) => f`starts_with(${c.compile(op.args.operand)}, ${c.compile(op.args.prefix)})`,
    ),
    sqlKit.on(ops.EndsWith, (op, c) => {
        const suffix = c.compile(op.args.suffix)
        return f`right(${c.compile(op.args.operand)}, length(${suffix})) = ${suffix}`
    }),
    sqlKit.on(
        ops.TemporalToString,
        (op, c) => f`to_char(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
    ),
    ...noDistinctWindows('postgres'),
])
