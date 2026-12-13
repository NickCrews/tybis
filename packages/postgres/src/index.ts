import type { DataType, SupportedOf } from '@tybis/core'
import {
    decodeCommon,
    decodeRows,
    postgresSql,
    sqlEngine,
    type DateMidnight,
    type Driver,
    type SqlCompiler,
    type SqlEngine,
} from '@tybis/sql'

/**
 * Decode a value from a Postgres client. 64-bit integers come as a `bigint` or a string, and
 * `numeric`, eg from `AVG` of integers, as a string. Clients disagree on dates: `pg` makes a
 * `Date` at local midnight, PGlite and postgres.js one at midnight UTC, so `dates` says which.
 */
export function decodePostgres(value: unknown, dtype: DataType, dates: DateMidnight): unknown {
    return decodeCommon(value, dtype, { dates })
}

function driver(
    name: string,
    dates: DateMidnight,
    run: (sql: string, params: unknown[]) => Promise<ArrayLike<unknown>>,
): Driver {
    return {
        name,
        async query(sql, params, schema) {
            const rows = Array.from(await run(sql, params))
            return decodeRows(rows, schema, (v, dtype) => decodePostgres(v, dtype, dates))
        },
    }
}

/**
 * A driver for a `PGlite` database from `@electric-sql/pglite`.
 *
 * @example
 * ```ts
 * import { PGlite } from '@electric-sql/pglite'
 * const engine = postgresEngine(pgliteDriver(new PGlite()))
 * ```
 */
export function pgliteDriver(db: {
    query(sql: string, params: any[]): Promise<{ rows: unknown[] }>
}): Driver {
    return driver('pglite', 'utc', async (sql, params) => (await db.query(sql, params)).rows)
}

/**
 * A driver for a `Client` or `Pool` from `pg` (node-postgres). It has the same shape as a
 * PGlite database, but `pg` returns dates at local midnight, so use the driver that matches
 * the client.
 *
 * @example
 * ```ts
 * import pg from 'pg'
 * const engine = postgresEngine(pgDriver(new pg.Pool({ connectionString })))
 * ```
 */
export function pgDriver(client: {
    query(sql: string, params: any[]): Promise<{ rows: unknown[] }>
}): Driver {
    return driver('pg', 'local', async (sql, params) => (await client.query(sql, params)).rows)
}

/**
 * A driver for the `sql` function of `postgres` (postgres.js). It runs each query with
 * `sql.unsafe`, which is safe here: the SQL is compiled by tybis and every value is a parameter.
 *
 * @example
 * ```ts
 * import postgres from 'postgres'
 * const engine = postgresEngine(postgresJsDriver(postgres(connectionString)))
 * ```
 */
export function postgresJsDriver(sql: {
    unsafe(sql: string, params: any[]): PromiseLike<ArrayLike<unknown>>
}): Driver {
    return driver('postgres.js', 'utc', (text, params) => Promise.resolve(sql.unsafe(text, params)))
}

/**
 * An engine that compiles with `postgresSql`, or `opts.compiler`, and runs on Postgres with
 * `driver`. Pass a compiler made with `extend(postgresSql, ...)` to run queries that use
 * other packages' ops.
 */
export function postgresEngine<C extends SqlCompiler = typeof postgresSql>(
    driver: Driver,
    opts: { compiler?: C } = {},
): SqlEngine<SupportedOf<C>> {
    return sqlEngine({
        name: `postgres/${driver.name}`,
        compiler: (opts.compiler ?? postgresSql) as C,
        driver,
    })
}
