import type { DataType, SupportedOf } from '@tybis/core'
import {
    decodeCommon,
    decodeRows,
    sqlEngine,
    sqliteSql,
    type Driver,
    type SqlCompiler,
    type SqlEngine,
} from '@tybis/sql'

/**
 * Decode a value from any SQLite client. SQLite has no boolean, date, time or timestamp types,
 * and `sqliteSql` stores them as INTEGER and TEXT, so they are decoded by the column's dtype:
 * `0`/`1` as a boolean, and ISO 8601 text as a date, time or `Date`. A timestamp with no
 * offset is read as UTC, as SQLite's own date functions do.
 */
export function decodeSqlite(value: unknown, dtype: DataType): unknown {
    return decodeCommon(value, dtype)
}

/**
 * A driver for any client whose statements have a synchronous `all(...params)`:
 * `DatabaseSync` from `node:sqlite`, `better-sqlite3` and `bun:sqlite`.
 *
 * @example
 * ```ts
 * import { DatabaseSync } from 'node:sqlite'
 * const engine = sqliteEngine(syncPrepareDriver(new DatabaseSync(':memory:')))
 * ```
 */
export function syncPrepareDriver(
    db: { prepare(sql: string): { all(...params: any[]): unknown[] } },
    opts: { name?: string } = {},
): Driver {
    return {
        name: opts.name ?? 'sync',
        async query(sql, params, schema) {
            return decodeRows(db.prepare(sql).all(...params), schema, decodeSqlite)
        },
    }
}

/**
 * A driver for `@libsql/client`, for a local file, an in-memory database or a remote one.
 *
 * @example
 * ```ts
 * import { createClient } from '@libsql/client'
 * const engine = sqliteEngine(libsqlDriver(createClient({ url: ':memory:' })))
 * ```
 */
export function libsqlDriver(client: {
    execute(stmt: { sql: string; args: any[] }): Promise<{ rows: ArrayLike<unknown> }>
}): Driver {
    return {
        name: 'libsql',
        async query(sql, params, schema) {
            const { rows } = await client.execute({ sql, args: params })
            return decodeRows(Array.from(rows), schema, decodeSqlite)
        },
    }
}

/**
 * An engine that compiles with `sqliteSql`, or `opts.compiler`, and runs on SQLite with `driver`.
 * Pass a compiler made with `extend(sqliteSql, ...)` to run queries that use other packages' ops.
 */
export function sqliteEngine<C extends SqlCompiler = typeof sqliteSql>(
    driver: Driver,
    opts: { compiler?: C } = {},
): SqlEngine<SupportedOf<C>> {
    return sqlEngine({
        name: `sqlite/${driver.name}`,
        compiler: (opts.compiler ?? sqliteSql) as C,
        driver,
    })
}
