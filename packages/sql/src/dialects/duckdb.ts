import { ops } from '@tybis/core'
import { ANSI_TARGET, sqlDialect, sqlKit } from '../compiler.js'
import { f, param } from '../types.js'

/** Compiles to DuckDB SQL. */
export const duckdbSql = sqlDialect('duckdb', ANSI_TARGET, [
    sqlKit.on(
        ops.Contains,
        (op, c) => f`contains(${c.compile(op.args.operand)}, ${c.compile(op.args.pattern)})`,
    ),
    sqlKit.on(
        ops.StartsWith,
        (op, c) => f`starts_with(${c.compile(op.args.operand)}, ${c.compile(op.args.prefix)})`,
    ),
    sqlKit.on(
        ops.EndsWith,
        (op, c) => f`ends_with(${c.compile(op.args.operand)}, ${c.compile(op.args.suffix)})`,
    ),
    sqlKit.on(
        ops.TemporalToString,
        (op, c) => f`strftime(${c.compile(op.args.operand)}, ${[param(op.args.format)]})`,
    ),
])
