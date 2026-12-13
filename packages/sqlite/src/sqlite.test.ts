import { createRequire } from 'node:module'
import { createClient } from '@libsql/client'
import * as ty from '@tybis/core'
import { f, sqliteSql, sqlKit } from '@tybis/sql'
import { expectTypeOf } from 'expect-type'
import { describe, expect, it } from 'vitest'
import { coreCases, fileCases } from '@tybis/conformance'
import { describeEngine } from '@tybis/conformance/vitest'
import { libsqlAdapter, sqliteEngine, syncPrepareAdapter } from './index.js'

// vite cannot resolve `node:sqlite`, so load it through require. @types/node 20 has no types for it.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
    DatabaseSync: new (path: string) => {
        prepare(sql: string): { all(...params: unknown[]): unknown[] }
    }
}

const noIntervals = 'SQLite has no interval values'
const xfail = {
    'value/upper/non-ascii': "SQLite's upper() changes only ASCII letters",
    'value/col-ref/interval': noIntervals,
    'value/literal/interval': noIntervals,
    'value/interval-mul': noIntervals,
    'value/eq/interval-month-is-not-30-days': noIntervals,
}
const cases = [...coreCases, ...fileCases('files')]

describeEngine(
    sqliteEngine(syncPrepareAdapter(new DatabaseSync(':memory:'), { name: 'node:sqlite' })),
    {
        cases,
        xfail,
        tableMode: true,
    },
)
// @libsql/client bundles SQLite 3.45, and shifting a date by months needs the 'floor'
// modifier from 3.46, without which SQLite returns null.
const noFloor = "libsql's SQLite 3.45 has no 'floor' date modifier"
describeEngine(sqliteEngine(libsqlAdapter(createClient({ url: ':memory:' }))), {
    cases,
    xfail: {
        ...xfail,
        'value/date-add': noFloor,
        'value/date-add/interval-add': noFloor,
        'value/date-add/interval-sub': noFloor,
        'value/date-sub/interval-mul': noFloor,
        'value/timestamp-add': noFloor,
    },
    tableMode: true,
})

describe('sqliteEngine', () => {
    const engine = sqliteEngine(syncPrepareAdapter(new DatabaseSync(':memory:')))

    it('runs a query through execute, typed by its schema', async () => {
        const q = ty.memTable([{ a: 1, d: '2024-01-02' }], { a: 'int32', d: 'date' })
        const rows = await ty.execute(q, engine)
        expect(rows).toEqual([{ a: 1, d: '2024-01-02' }])
        expectTypeOf(rows).toEqualTypeOf<{ a: number | null; d: string | null }[]>()
    })

    it('rejects statically a query SQLite cannot compile', async () => {
        const q = ty.parquetFile('x.parquet', { a: 'int32' })
        // @ts-expect-error sqliteSql has no rule for parquet_file
        await expect(ty.execute(q, engine)).rejects.toThrow('sqlite/sync cannot run this query')
    })

    it('reads a table it loaded', async () => {
        const rows = ty.memTable([{ id: 1, at: new Date('2024-03-10T10:30:00Z') }], {
            id: 'int64',
            at: 'timestamp',
        })
        await engine.loadTable('events', rows)
        const read = await ty.execute(ty.table('events', rows.schema), engine)
        expect(read).toEqual([{ id: 1, at: new Date('2024-03-10T10:30:00Z') }])
    })

    it("runs another package's op with a compiler extended with its rule", async () => {
        const Twice = ty.defineVOp({
            kind: '@test/twice',
            type: (a: { operand: ty.IVOp }) => ({
                dtype: a.operand.dtype,
                dshape: a.operand.dshape,
            }),
        })
        const extended = sqliteEngine(syncPrepareAdapter(new DatabaseSync(':memory:')), {
            compiler: ty.extend(sqliteSql, {
                name: 'sqlite+twice',
                rules: [sqlKit.on(Twice, (op, c) => f`(${c.compile(op.args.operand)} * 2)`)],
            }),
        })
        const q = ty
            .memTable([{ a: 21 }], { a: 'int64' })
            .derive(r => ({ b: ty.vOpToVExpr(Twice.make({ operand: r.a.toOp() })) }))
        expect(await extended.run(q)).toEqual([{ a: 21, b: 42 }])
        expect(engine.supports(q)).toBe(false)
    })
})
