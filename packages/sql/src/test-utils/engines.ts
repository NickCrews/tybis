import { DuckDBInstance } from '@duckdb/node-api'
import { PGlite } from '@electric-sql/pglite'
import type * as ty from '@tybis/core'
import { duckdbSql } from '../dialects/duckdb.js'
import { postgresSql } from '../dialects/postgres.js'
import { toSql } from '../index.js'

export type Row = Record<string, unknown>
export interface TableData {
    schema: ty.Schema
    rows: Row[]
}

/** An in-process database of a dialect: DuckDB, or Postgres compiled to WASM (PGlite). */
export interface Engine {
    readonly dialect: 'duckdb' | 'postgres'
    /** Compile `relation` for the engine's dialect, run it, and return its rows as JS values. */
    run(relation: ty.Relation<any, any>): Promise<Row[]>
    close(): Promise<void>
}

/** `value` as a SQL literal of `dtype`, eg `CAST(ARRAY[1, NULL] AS INTEGER[])`. */
function literal(value: unknown, dtype: ty.DataType, typeName: (d: ty.DataType) => string): string {
    if (value === null) return `CAST(NULL AS ${typeName(dtype)})`
    if (Array.isArray(value)) {
        if (dtype.typecode !== 'list') throw new Error(`not a list dtype: ${JSON.stringify(dtype)}`)
        const items = value.map(v => literal(v, dtype.element, typeName))
        return `CAST(ARRAY[${items.join(', ')}] AS ${typeName(dtype)})`
    }
    if (typeof value === 'string')
        return `CAST('${value.replace(/'/g, "''")}' AS ${typeName(dtype)})`
    return `CAST(${String(value)} AS ${typeName(dtype)})`
}

/** Create each table with `CREATE TABLE ... AS SELECT` of its rows' literals. */
function createTables(
    tables: Record<string, TableData>,
    typeName: (d: ty.DataType) => string,
): string[] {
    return Object.entries(tables).map(([name, { schema, rows }]) => {
        const cols = Object.entries(schema)
        const selects = rows.map(
            row =>
                `SELECT ${cols.map(([c, d]) => `${literal(row[c] ?? null, d, typeName)} AS "${c}"`).join(', ')}`,
        )
        return `CREATE TABLE "${name}" AS ${selects.join(' UNION ALL ')}`
    })
}

/** Convert bigints to numbers, recursively, so DuckDB's and Postgres's rows compare equal. */
function normalize(value: unknown): unknown {
    if (typeof value === 'bigint') return Number(value)
    if (Array.isArray(value)) return value.map(normalize)
    if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)]))
    }
    return value
}

export async function duckdbEngine(tables: Record<string, TableData>): Promise<Engine> {
    const instance = await DuckDBInstance.create(':memory:')
    const conn = await instance.connect()
    for (const stmt of createTables(tables, d => duckdbSql.options.compileDtype(d))) {
        await conn.run(stmt)
    }
    return {
        dialect: 'duckdb',
        async run(relation) {
            const { sql, params } = toSql(relation, 'duckdb')
            const reader = await conn.runAndReadAll(sql, params as never)
            return reader.getRowObjectsJS().map(r => normalize(r) as Row)
        },
        async close() {
            conn.closeSync()
            instance.closeSync()
        },
    }
}

export async function postgresEngine(tables: Record<string, TableData>): Promise<Engine> {
    const db = new PGlite()
    for (const stmt of createTables(tables, d => postgresSql.options.compileDtype(d))) {
        await db.exec(stmt)
    }
    return {
        dialect: 'postgres',
        async run(relation) {
            const { sql, params } = toSql(relation, 'postgres')
            const { rows } = await db.query<Row>(sql, params)
            return rows.map(r => normalize(r) as Row)
        },
        async close() {
            await db.close()
        },
    }
}
