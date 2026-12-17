import {
    ops,
    type BackendOptions,
    type CsvOptions,
    type DataType,
    type ParquetOptions,
    type Schema,
} from '@tybis/core'
import {
    ANSI_SYNTAX,
    listElementSql,
    listRules,
    sqlDialect,
    sqlKit,
    sqlStringLiteral,
} from '../compiler.js'
import { f, param } from '../types.js'

/** The DuckDB type for a dtype, eg for `CAST` or `read_csv(columns = ...)`. */
export function duckdbTypeName(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'string':
            return 'VARCHAR'
        case 'boolean':
            return 'BOOLEAN'
        case 'int':
            return { 8: 'TINYINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[dtype.size]
        case 'float':
            if (dtype.size === 32) return 'FLOAT'
            if (dtype.size === 64) return 'DOUBLE'
            throw new Error(`DuckDB has no float${dtype.size} type`)
        case 'decimal':
            return `DECIMAL(${dtype.precision}, ${dtype.scale})`
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME'
        case 'timestamp':
            return 'TIMESTAMP'
        case 'interval':
            return 'INTERVAL'
        case 'uuid':
            return 'UUID'
        case 'list':
            return `${duckdbTypeName(dtype.element)}[]`
        case 'null':
        case 'custom':
            throw new Error(`DuckDB has no type for the ${dtype.typecode} dtype`)
    }
}

/** The `duckdb` entries of `backend` as named arguments, eg `dateformat = '%d/%m/%Y'`. */
function duckdbOptionArgs(backend: BackendOptions | undefined): string[] {
    return Object.entries(backend?.['duckdb'] ?? {}).map(([name, value]) => {
        const literal = typeof value === 'string' ? sqlStringLiteral(value) : String(value)
        return `${name} = ${literal}`
    })
}

/**
 * A DuckDB `read_csv(...)` call that reads `path` with the columns of `schema`, the portable
 * options, and the `duckdb` backend options last, as given.
 */
export function duckdbReadCsv(path: string, schema: Schema, options: CsvOptions = {}): string {
    const columns = Object.entries(schema)
        .map(
            ([name, dtype]) =>
                `${sqlStringLiteral(name)}: ${sqlStringLiteral(duckdbTypeName(dtype))}`,
        )
        .join(', ')
    const args = [sqlStringLiteral(path), `columns = {${columns}}`]
    if (options.header !== undefined) args.push(`header = ${options.header}`)
    if (options.delimiter !== undefined) args.push(`delim = ${sqlStringLiteral(options.delimiter)}`)
    if (options.nullString !== undefined)
        args.push(`nullstr = ${sqlStringLiteral(options.nullString)}`)
    args.push(...duckdbOptionArgs(options.backend))
    return `read_csv(${args.join(', ')})`
}

/**
 * DuckDB SQL that reads the columns of `schema` from a Parquet file, each cast to its dtype:
 * `SELECT CAST(_file."a" AS INTEGER) AS "a", ... FROM read_parquet('path') AS _file`.
 * Naming the columns makes DuckDB fail if one is missing, and ignore any others. They are
 * qualified with the file's alias, so a missing column is reported as not found instead of
 * as a reference to its own output alias. The `duckdb` backend options are passed to `read_parquet`.
 */
export function duckdbReadParquet(
    path: string,
    schema: Schema,
    options: ParquetOptions = {},
): string {
    const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
    const items = Object.entries(schema).map(([name, dtype]) => {
        const col = `_file.${quote(name)}`
        return dtype.typecode === 'null'
            ? `${col} AS ${quote(name)}`
            : `CAST(${col} AS ${duckdbTypeName(dtype)}) AS ${quote(name)}`
    })
    const args = [sqlStringLiteral(path), ...duckdbOptionArgs(options.backend)]
    return `SELECT ${items.join(', ')} FROM read_parquet(${args.join(', ')}) AS _file`
}

/** Compiles to DuckDB SQL. */
export const duckdbSql = sqlDialect(
    'duckdb',
    { ...ANSI_SYNTAX, compileDtype: duckdbTypeName, nullsOrder: () => 'last' },
    [
        sqlKit.on(ops.CsvFile, op => [
            duckdbReadCsv(op.args.path, op.args.schema, op.args.options),
        ]),
        sqlKit.on(ops.ParquetFile, op => [
            `(${duckdbReadParquet(op.args.path, op.args.schema, op.args.options)})`,
        ]),
        // DuckDB's `/` divides ints to a DOUBLE.
        sqlKit.on(
            ops.Div,
            (op, c) => f`(${c.compile(op.args.left)} / ${c.compile(op.args.right)})`,
        ),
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
        ...listRules([
            sqlKit.on(ops.ListLength, (op, c) => f`len(${c.compile(op.args.operand)})`),
            sqlKit.on(
                ops.ListHasAny,
                (op, c) =>
                    f`list_has_any(${c.compile(op.args.operand)}, ${c.compile(op.args.values)})`,
            ),
            // `list_has_all` ignores nulls in its second list.
            sqlKit.on(
                ops.ListHasAll,
                (op, c) =>
                    f`list_has_all(${c.compile(op.args.operand)}, ${c.compile(op.args.values)})`,
            ),
            sqlKit.on(ops.ListFilter, (op, c) => {
                const name = listElementSql(op.args.element.args.name)
                return f`list_filter(${c.compile(op.args.operand)}, lambda ${[name]}: ${c.compile(op.args.predicate)})`
            }),
            sqlKit.on(ops.ListMap, (op, c) => {
                const name = listElementSql(op.args.element.args.name)
                return f`list_transform(${c.compile(op.args.operand)}, lambda ${[name]}: ${c.compile(op.args.body)})`
            }),
            // The null order is always written: DuckDB's default depends on a setting.
            sqlKit.on(ops.ListSort, (op, c) => {
                const direction = op.args.direction === 'desc' ? 'DESC' : 'ASC'
                const nulls = op.args.nulls === 'first' ? 'NULLS FIRST' : 'NULLS LAST'
                return f`list_sort(${c.compile(op.args.operand)}, '${[direction]}', '${[nulls]}')`
            }),
        ]),
    ],
)
