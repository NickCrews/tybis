import { ops } from '@tybis/core'
import {
    ANSI_SYNTAX,
    duckdbReadParquet,
    duckdbTypeName,
    sqlDialect,
    sqlKit,
    sqlStringLiteral,
} from '../compiler.js'
import { f, param } from '../types.js'

/** Compiles to DuckDB SQL. */
export const duckdbSql = sqlDialect('duckdb', { ...ANSI_SYNTAX, castType: duckdbTypeName }, [
    sqlKit.on(ops.CsvFile, op => {
        const { path, schema, options } = op.args
        const columns = Object.entries(schema)
            .map(
                ([name, dtype]) =>
                    `${sqlStringLiteral(name)}: ${sqlStringLiteral(duckdbTypeName(dtype))}`,
            )
            .join(', ')
        const args = [sqlStringLiteral(path), `columns = {${columns}}`]
        if (options.header !== undefined) args.push(`header = ${options.header}`)
        if (options.delimiter !== undefined)
            args.push(`delim = ${sqlStringLiteral(options.delimiter)}`)
        if (options.nullString !== undefined)
            args.push(`nullstr = ${sqlStringLiteral(options.nullString)}`)
        return [`read_csv(${args.join(', ')})`]
    }),
    sqlKit.on(ops.ParquetFile, op => [`(${duckdbReadParquet(op.args.path, op.args.schema)})`]),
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
