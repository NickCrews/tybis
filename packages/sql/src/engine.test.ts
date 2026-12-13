import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { sqliteSql, sqlEngine, type Adapter } from './index.js'

/** An adapter that records each statement and answers every query with `rows`. */
function fakeAdapter(rows: Record<string, unknown>[] = []) {
    const statements: { sql: string; params: unknown[] }[] = []
    const adapter: Adapter = {
        name: 'fake',
        async query(sql, params) {
            statements.push({ sql, params })
            return rows
        },
    }
    return { adapter, statements }
}

describe('sqlEngine', () => {
    it('compiles with its compiler and returns what the adapter returns', async () => {
        const { adapter, statements } = fakeAdapter([{ a: 1 }])
        const engine = sqlEngine({ name: 'test', compiler: sqliteSql, adapter })
        const rows = await engine.run(ty.table('t', { a: 'int64' }).filter(r => r.a.gt(0)))
        expect(rows).toEqual([{ a: 1 }])
        expect(statements).toEqual([{ sql: 'SELECT * FROM "t" WHERE "a" > 0', params: [] }])
    })

    it('throws if the adapter returns columns other than the schema, in its order', async () => {
        const { adapter } = fakeAdapter([{ b: 1, a: 1 }])
        const engine = sqlEngine({ name: 'test', compiler: sqliteSql, adapter })
        await expect(engine.run(ty.table('t', { a: 'int64', b: 'int64' }))).rejects.toThrow(
            'test returned columns [b, a], expected [a, b]',
        )
    })

    it('supports a relation its compiler supports, and not an expression', () => {
        const engine = sqlEngine({
            name: 'test',
            compiler: sqliteSql,
            adapter: fakeAdapter().adapter,
        })
        const t = ty.table('t', { a: 'int64' })
        expect(engine.supports(t)).toBe(true)
        expect(engine.supports(t.cols.a.add(1))).toBe(false)
        expect(engine.supports(ty.parquetFile('x.parquet', { a: 'int64' }))).toBe(false)
    })

    it('loads a memTable as a table with the dialect types, in two statements', async () => {
        const { adapter, statements } = fakeAdapter()
        const engine = sqlEngine({ name: 'test', compiler: sqliteSql, adapter })
        await engine.loadTable(
            ['main', 'people'],
            ty.memTable([{ name: 'Ann', born: '1990-01-02' }], { name: 'string', born: 'date' }),
        )
        expect(statements[0]).toEqual({
            sql: 'CREATE TABLE "main"."people" ("name" TEXT, "born" TEXT)',
            params: [],
        })
        expect(statements[1]!.sql).toMatch(/^INSERT INTO "main"."people" SELECT /)
        expect(statements[1]!.params).toEqual(['Ann', '1990-01-02'])
    })

    it('loads only a memTable', async () => {
        const engine = sqlEngine({
            name: 'test',
            compiler: sqliteSql,
            adapter: fakeAdapter().adapter,
        })
        await expect(engine.loadTable('t', ty.table('u', { a: 'int64' }))).rejects.toThrow(
            'loadTable takes a memTable(), got a from relation',
        )
    })
})
