// Shared test harness: loads fixture tables into real DuckDB and SQLite
// databases, runs compiled queries against them, and compares result rows.
//
// Comparing rows rather than SQL text lets every implementation emit whatever
// SQL it likes (CTEs, nested subqueries, ...) while "pass" means the same thing.

import { createRequire } from 'node:module'
import { expect } from 'vitest'
import { DuckDBInstance } from '@duckdb/node-api'

export type ColType = 'int' | 'float' | 'string' | 'boolean' | 'timestamp'
export type Row = Record<string, unknown>
export type Dialect = 'duckdb' | 'sqlite'

export interface TableFixture {
    readonly name: string
    readonly schema: Readonly<Record<string, ColType>>
    readonly rows: readonly Row[]
}

export interface CompiledQuery {
    readonly sql: string
    readonly params: readonly unknown[]
}

/** How every test file declares how well its implementation covers the use case. */
export interface UseCaseMeta {
    readonly status: 'full' | 'partial' | 'unsupported'
    /** What is missing or awkward, for `partial` and `unsupported`. */
    readonly notes?: string
}

const DUCKDB_TYPES: Record<ColType, string> = {
    int: 'BIGINT',
    float: 'DOUBLE',
    string: 'VARCHAR',
    boolean: 'BOOLEAN',
    timestamp: 'TIMESTAMP',
}
const SQLITE_TYPES: Record<ColType, string> = {
    int: 'INTEGER',
    float: 'REAL',
    string: 'TEXT',
    boolean: 'INTEGER',
    timestamp: 'TEXT',
}

const quote = (ident: string) => `"${ident.replace(/"/g, '""')}"`

/** Run a compiled query against a fresh in-memory database holding `tables`. */
export async function run(
    dialect: Dialect,
    tables: readonly TableFixture[],
    query: CompiledQuery,
): Promise<Row[]> {
    return dialect === 'duckdb' ? runDuckdb(tables, query) : runSqlite(tables, query)
}

async function runDuckdb(tables: readonly TableFixture[], query: CompiledQuery): Promise<Row[]> {
    const db = await DuckDBInstance.create(':memory:')
    const conn = await db.connect()
    try {
        for (const t of tables) {
            const cols = Object.entries(t.schema)
            await conn.run(
                `CREATE TABLE ${quote(t.name)} (${cols.map(([c, ty]) => `${quote(c)} ${DUCKDB_TYPES[ty]}`).join(', ')})`,
            )
            const placeholders = cols
                .map(([, ty], i) => `CAST($${i + 1} AS ${DUCKDB_TYPES[ty]})`)
                .join(', ')
            for (const row of t.rows) {
                await conn.run(
                    `INSERT INTO ${quote(t.name)} VALUES (${placeholders})`,
                    cols.map(([c]) => row[c] as never),
                )
            }
        }
        const result = await conn.runAndReadAll(query.sql, query.params as never[])
        return result.getRowObjectsJS().map(normalizeRow)
    } finally {
        conn.closeSync()
    }
}

type SqliteDb = {
    exec(sql: string): void
    prepare(sql: string): { run(...params: unknown[]): unknown; all(...params: unknown[]): Row[] }
    close(): void
}

function runSqlite(tables: readonly TableFixture[], query: CompiledQuery): Row[] {
    // Loaded through require so vite-node does not try to resolve the builtin.
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
        DatabaseSync: new (path: string) => SqliteDb
    }
    const db = new DatabaseSync(':memory:')
    try {
        for (const t of tables) {
            const cols = Object.entries(t.schema)
            db.exec(
                `CREATE TABLE ${quote(t.name)} (${cols.map(([c, ty]) => `${quote(c)} ${SQLITE_TYPES[ty]}`).join(', ')})`,
            )
            const insert = db.prepare(
                `INSERT INTO ${quote(t.name)} VALUES (${cols.map(() => '?').join(', ')})`,
            )
            for (const row of t.rows) insert.run(...cols.map(([c]) => toSqliteValue(row[c])))
        }
        return db
            .prepare(query.sql)
            .all(...query.params.map(toSqliteValue))
            .map(normalizeRow)
    } finally {
        db.close()
    }
}

const toSqliteValue = (v: unknown) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)

function normalizeRow(row: Row): Row {
    const out: Row = {}
    for (const [k, v] of Object.entries(row)) out[k] = typeof v === 'bigint' ? Number(v) : v
    return out
}

/** Order-insensitive row comparison, with floats compared to 9 significant digits. */
export function expectSameRows(actual: readonly Row[], expected: readonly Row[]): void {
    const canon = (rows: readonly Row[]) =>
        rows
            .map(r =>
                Object.fromEntries(
                    Object.keys(r)
                        .sort()
                        .map(k => [k, roundFloat(r[k])]),
                ),
            )
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    expect(canon(actual)).toEqual(canon(expected))
}

const roundFloat = (v: unknown) =>
    typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(9)) : v

/** The application database of u4: a table of saved searches as JSON text. */
export function createSavedSearchStore() {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
        DatabaseSync: new (path: string) => SqliteDb
    }
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE saved_searches (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
    let nextId = 1
    return {
        save(payload: string): number {
            const id = nextId++
            db.prepare('INSERT INTO saved_searches VALUES (?, ?)').run(id, payload)
            return id
        },
        load(id: number): string {
            const row = db.prepare('SELECT payload FROM saved_searches WHERE id = ?').all(id)[0]
            if (!row) throw new Error(`no saved search ${id}`)
            return row.payload as string
        },
    }
}
