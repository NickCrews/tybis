import type { DataType, SupportedOf } from '@tybis/core'
import {
    decodeCommon,
    decodeRows,
    duckdbSql,
    sqlEngine,
    type Driver,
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
 * A driver for a `DuckDBConnection` from `@duckdb/node-api`.
 *
 * @example
 * ```ts
 * import { DuckDBInstance } from '@duckdb/node-api'
 * const conn = await (await DuckDBInstance.create(':memory:')).connect()
 * const engine = duckdbEngine(nodeApiDriver(conn))
 * ```
 */
export function nodeApiDriver(conn: {
    runAndReadAll(
        sql: string,
        values?: any[],
    ): Promise<{ getRowObjectsJS(): Record<string, unknown>[] }>
}): Driver {
    return {
        name: 'node-api',
        async query(sql, params, schema) {
            const reader = await conn.runAndReadAll(sql, params)
            return decodeRows(reader.getRowObjectsJS(), schema, decodeDuckdb)
        },
    }
}

/**
 * An engine that compiles with `duckdbSql`, or `opts.compiler`, and runs on DuckDB with `driver`.
 * Pass a compiler made with `extend(duckdbSql, ...)` to run queries that use other packages' ops.
 */
export function duckdbEngine<C extends SqlCompiler = typeof duckdbSql>(
    driver: Driver,
    opts: { compiler?: C } = {},
): SqlEngine<SupportedOf<C>> {
    return sqlEngine({
        name: `duckdb/${driver.name}`,
        compiler: (opts.compiler ?? duckdbSql) as C,
        driver,
    })
}
