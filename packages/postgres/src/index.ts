import type { DataType, SupportedOf } from '@tybis/core'
import {
    decodeCommon,
    decodeRows,
    postgresSql,
    sqlEngine,
    type DateMidnight,
    type Adapter,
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

function adapter(
    name: string,
    dates: DateMidnight,
    run: (sql: string, params: unknown[]) => Promise<ArrayLike<unknown>>,
): Adapter {
    return {
        name,
        async query(sql, params, schema) {
            const rows = Array.from(await run(sql, params))
            return decodeRows(rows, schema, (v, dtype) => decodePostgres(v, dtype, dates))
        },
    }
}

/**
 * An adapter for a `PGlite` database from `@electric-sql/pglite`.
 *
 * @example
 * ```ts
 * import { PGlite } from '@electric-sql/pglite'
 * const engine = postgresEngine(pgliteAdapter(new PGlite()))
 * ```
 */
export function pgliteAdapter(db: {
    query(sql: string, params: any[]): Promise<{ rows: unknown[] }>
}): Adapter {
    return adapter('pglite', 'utc', async (sql, params) => (await db.query(sql, params)).rows)
}

/**
 * An adapter for a `Client` or `Pool` from `pg` (node-postgres). It has the same shape as a
 * PGlite database, but `pg` returns dates at local midnight, so use the adapter that matches
 * the client.
 *
 * @example
 * ```ts
 * import pg from 'pg'
 * const engine = postgresEngine(pgAdapter(new pg.Pool({ connectionString })))
 * ```
 */
export function pgAdapter(client: {
    query(sql: string, params: any[]): Promise<{ rows: unknown[] }>
}): Adapter {
    return adapter('pg', 'local', async (sql, params) => (await client.query(sql, params)).rows)
}

/**
 * An adapter for the `sql` function of `postgres` (postgres.js). It runs each query with
 * `sql.unsafe`, which is safe here: the SQL is compiled by tybis and every value is a parameter.
 *
 * @example
 * ```ts
 * import postgres from 'postgres'
 * const engine = postgresEngine(postgresJsAdapter(postgres(connectionString)))
 * ```
 */
export function postgresJsAdapter(sql: {
    unsafe(sql: string, params: any[]): PromiseLike<ArrayLike<unknown>>
}): Adapter {
    return adapter('postgres.js', 'utc', (text, params) =>
        Promise.resolve(sql.unsafe(text, params)),
    )
}

/**
 * An adapter for the `sql` function that `neon()` from `@neondatabase/serverless` returns, which
 * sends each query to Neon over HTTP. The driver parses values with `pg`'s type parsers, so dates
 * arrive at local midnight, as with {@link pgAdapter}. Each query asks for rows as objects, which
 * overrides an `arrayMode` or `fullResults` the function was made with.
 *
 * @example
 * ```ts
 * import { neon } from '@neondatabase/serverless'
 * const engine = postgresEngine(neonHttpAdapter(neon(process.env.DATABASE_URL!)))
 * ```
 */
export function neonHttpAdapter(sql: {
    query(
        sql: string,
        params: any[],
        opts: { arrayMode: false; fullResults: false },
    ): PromiseLike<ArrayLike<unknown>>
}): Adapter {
    return adapter('neon-http', 'local', (text, params) =>
        Promise.resolve(sql.query(text, params, { arrayMode: false, fullResults: false })),
    )
}

/**
 * An engine that compiles with `postgresSql`, or `opts.compiler`, and runs on Postgres with
 * `adapter`. Pass a compiler made with `extend(postgresSql, ...)` to run queries that use
 * other packages' ops.
 */
export function postgresEngine<C extends SqlCompiler = typeof postgresSql>(
    adapter: Adapter,
    opts: { compiler?: C } = {},
): SqlEngine<SupportedOf<C>> {
    return sqlEngine({
        name: `postgres/${adapter.name}`,
        compiler: (opts.compiler ?? postgresSql) as C,
        adapter,
    })
}
