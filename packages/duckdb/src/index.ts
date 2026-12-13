import type { DataType, SupportedOf } from '@tybis/core'
import {
    decodeCommon,
    decodeRows,
    duckdbSql,
    sqlEngine,
    type Adapter,
    type SqlCompiler,
    type SqlEngine,
} from '@tybis/sql'

/**
 * Decode a value from `@duckdb/node-api`'s `getRowObjectsJS()`: 64-bit integers as `bigint`,
 * dates as a `Date` at midnight UTC, times as a `bigint` of microseconds since midnight, and
 * timestamps as a `Date`.
 */
export function decodeDuckdb(value: unknown, dtype: DataType): unknown {
    return decodeCommon(value, dtype, { dates: 'utc' })
}

/**
 * An adapter for a `DuckDBConnection` from `@duckdb/node-api`.
 *
 * @example
 * ```ts
 * import { DuckDBInstance } from '@duckdb/node-api'
 * const conn = await (await DuckDBInstance.create(':memory:')).connect()
 * const engine = duckdbEngine(nodeApiAdapter(conn))
 * ```
 */
export function nodeApiAdapter(conn: {
    runAndReadAll(
        sql: string,
        values?: any[],
    ): Promise<{ getRowObjectsJS(): Record<string, unknown>[] }>
}): Adapter {
    return {
        name: 'node-api',
        async query(sql, params, schema) {
            const reader = await conn.runAndReadAll(sql, params)
            return decodeRows(reader.getRowObjectsJS(), schema, decodeDuckdb)
        },
    }
}

/**
 * Decode a value from duckdb-wasm, which returns Apache Arrow values: dates and timestamps as
 * milliseconds since the epoch, times as a `bigint` of microseconds since midnight, and 64-bit
 * integers as `bigint`. Intervals arrive as text: see {@link wasmAdapter}.
 */
export function decodeDuckdbWasm(value: unknown, dtype: DataType): unknown {
    if (
        typeof value === 'number' &&
        (dtype.typecode === 'date' || dtype.typecode === 'timestamp')
    ) {
        return decodeCommon(new Date(value), dtype, { dates: 'utc' })
    }
    return decodeCommon(value, dtype, { dates: 'utc' })
}

/** The part of an Apache Arrow `Table` that {@link wasmAdapter} reads. */
interface ArrowRows {
    readonly schema: { readonly fields: readonly { name: string; type: { scale?: unknown } }[] }
    toArray(): { toJSON(): Record<string, unknown> }[]
}

/**
 * The rows of `table` as plain objects. Arrow gives a decimal, which DuckDB returns for a
 * literal such as `1.5` and for `SUM` of a `BIGINT`, as its unscaled digits (`15`), so each
 * is divided by its column's scale here: to a `bigint` when the scale is 0, else a number.
 */
function arrowRows(table: ArrowRows): Record<string, unknown>[] {
    const scales = new Map<string, number>()
    for (const f of table.schema.fields) {
        if (typeof f.type.scale === 'number') scales.set(f.name, f.type.scale)
    }
    return table.toArray().map(row => {
        const out = row.toJSON()
        for (const [name, scale] of scales) {
            const v = out[name]
            if (v === null || v === undefined) continue
            const digits = BigInt(String(v))
            out[name] = scale === 0 ? digits : Number(digits) / 10 ** scale
        }
        return out
    })
}

/**
 * An adapter for a duckdb-wasm connection: an `AsyncDuckDBConnection` in the browser, or the
 * `DuckDBConnection` of its blocking Node build.
 *
 * duckdb-wasm returns results as Apache Arrow tables, and apache-arrow cannot read DuckDB's
 * intervals: it gives `1 year 2 months 3 days` as `[1, 2]`. So the adapter casts each interval
 * column of a query's result to text, in SQL, and decodes the text. It also scales decimals,
 * which Arrow gives as unscaled digits.
 *
 * @example
 * ```ts
 * import * as duckdb from '@duckdb/duckdb-wasm'
 * const conn = await db.connect() // an AsyncDuckDB, instantiated
 * const engine = duckdbEngine(wasmAdapter(conn))
 * ```
 */
export function wasmAdapter(conn: {
    prepare(sql: string): PromiseLike<WasmStatement> | WasmStatement
}): Adapter {
    return {
        name: 'wasm',
        async query(sql, params, schema) {
            const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
            const intervals = Object.keys(schema).filter(c => schema[c]!.typecode === 'interval')
            if (intervals.length > 0) {
                const casts = intervals.map(c => `CAST(${quote(c)} AS VARCHAR) AS ${quote(c)}`)
                sql = `SELECT * REPLACE (${casts.join(', ')}) FROM (${sql}) AS _wasm`
            }
            const stmt = await conn.prepare(sql)
            try {
                const table = await stmt.query(...params)
                return decodeRows(arrowRows(table), schema, decodeDuckdbWasm)
            } finally {
                await stmt.close()
            }
        },
    }
}

/** A prepared statement of a duckdb-wasm connection, async in the browser and sync in Node. */
interface WasmStatement {
    query(...params: any[]): PromiseLike<ArrowRows> | ArrowRows
    close(): PromiseLike<void> | void
}

/**
 * An engine that compiles with `duckdbSql`, or `opts.compiler`, and runs on DuckDB with `adapter`.
 * Pass a compiler made with `extend(duckdbSql, ...)` to run queries that use other packages' ops.
 */
export function duckdbEngine<C extends SqlCompiler = typeof duckdbSql>(
    adapter: Adapter,
    opts: { compiler?: C } = {},
): SqlEngine<SupportedOf<C>> {
    return sqlEngine({
        name: `duckdb/${adapter.name}`,
        compiler: (opts.compiler ?? duckdbSql) as C,
        adapter,
    })
}
