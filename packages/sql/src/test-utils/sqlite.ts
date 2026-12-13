import { createRequire } from 'node:module'
import type * as ty from '@tybis/core'
import { toSql } from '../index.js'

type SqlValue = null | number | string
// The part of `node:sqlite` used here; @types/node 20 has no types for it.
interface DatabaseSync {
    exec(sql: string): void
    prepare(sql: string): {
        run(...params: SqlValue[]): unknown
        all(...params: SqlValue[]): Record<string, unknown>[]
    }
}

// vite cannot resolve `node:sqlite`, so load it through require.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
    DatabaseSync: new (path: string) => DatabaseSync
}

export type Row = Record<string, unknown>

/** An in-memory SQLite database holding `tables`, created from rows of JS values. */
export function sqliteDb(tables: Record<string, Row[]>) {
    const db = new DatabaseSync(':memory:')
    for (const [name, rows] of Object.entries(tables)) {
        const cols = Object.keys(rows[0]!)
        db.exec(`CREATE TABLE "${name}" (${cols.map(c => `"${c}"`).join(', ')})`)
        const insert = db.prepare(
            `INSERT INTO "${name}" VALUES (${cols.map(() => '?').join(', ')})`,
        )
        for (const row of rows) insert.run(...cols.map(c => row[c] as SqlValue))
    }
    return {
        /** Compile `relation` for SQLite and return its rows as plain objects. */
        run(relation: ty.Relation<any, any>): Row[] {
            const { sql, params } = toSql(relation, 'sqlite')
            return db
                .prepare(sql)
                .all(...(params as SqlValue[]))
                .map(r => ({ ...r }))
        },
    }
}
