import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { toSql } from './index.js'
import { sqliteDb } from './test-utils/sqlite.js'

const t = ty.table('t', {
    price: ty.DTDecimal(10, 2),
    qty: 'int32',
    x: 'float64',
    s: 'string',
})

const sql = (q: ty.Relation<any, any>, dialect: Parameters<typeof toSql>[1]) =>
    toSql(q, dialect).sql

describe('decimals', () => {
    it('a literal is its digits inline, cast to the dialect’s decimal type', () => {
        const q = t.select(_ => ({ a: ty.decimal('-12.50'), b: ty.decimal('3') }))
        expect(sql(q, 'duckdb')).toBe(
            `SELECT CAST(-12.50 AS DECIMAL(4, 2)) AS "a", CAST(3 AS DECIMAL(1, 0)) AS "b" FROM "t"`,
        )
        expect(sql(q, 'postgres')).toBe(
            `SELECT CAST(-12.50 AS NUMERIC(4, 2)) AS "a", CAST(3 AS NUMERIC(1, 0)) AS "b" FROM "t"`,
        )
        expect(sql(q, 'mysql')).toBe(
            'SELECT CAST(-12.50 AS DECIMAL(4, 2)) AS `a`, CAST(3 AS DECIMAL(1, 0)) AS `b` FROM `t`',
        )
    })

    it('arithmetic and comparisons are the plain operators', () => {
        const q = t
            .filter(r => r.price.gt('9.99'))
            .select(r => ({ total: r.price.mul(r.qty).add(r.price) }))
        expect(sql(q, 'duckdb')).toBe(
            `SELECT (("price" * "qty") + "price") AS "total" FROM "t" WHERE "price" > CAST(9.99 AS DECIMAL(10, 2))`,
        )
    })

    it('div casts the left operand to a float, since Postgres and MySQL divide decimals exactly', () => {
        const q = t.select(r => ({ a: r.price.div(r.qty), b: r.price.div(r.x) }))
        expect(sql(q, 'postgres')).toBe(
            `SELECT (CAST("price" AS DOUBLE PRECISION) / "qty") AS "a", ("price" / "x") AS "b" FROM "t"`,
        )
        expect(sql(q, 'mysql')).toBe(
            'SELECT (CAST(`price` AS DOUBLE) / `qty`) AS `a`, (`price` / `x`) AS `b` FROM `t`',
        )
    })

    it('a memTable column is cast to the decimal type', () => {
        const m = ty.memTable([{ p: '1.5' }], { p: ty.DTDecimal(10, 2) })
        expect(sql(m, 'postgres')).toBe(
            `SELECT * FROM (SELECT CAST("p" AS NUMERIC(10, 2)) AS "p" FROM (SELECT CAST(1.50 AS NUMERIC(10, 2)) AS "p") AS _rows) AS _src`,
        )
    })

    it('MySQL refuses a scale above 30', () => {
        const q = t.select(_ => ({ a: ty.decimal('0.' + '1'.repeat(31)) }))
        expect(() => sql(q, 'mysql')).toThrow(/scale is at most 30/)
    })

    it('SQLite has no decimal type: a type error, and an error at runtime', () => {
        // @ts-expect-error SQLite has no decimal type
        expect(() => toSql(t, 'sqlite')).toThrow(/sqlite cannot compile: .*dtype:decimal/)
        const q = ty
            .table('u', { n: 'int64' })
            .select(r => ({ d: ty.cast(r.n, ty.DTDecimal(10, 2)) }))
        // @ts-expect-error SQLite has no decimal type
        expect(() => toSql(q, 'sqlite')).toThrow(/dtype:decimal/)
    })
})

describe('cast()', () => {
    const u = ty.table('u', { n: 'int64', s: 'string', x: 'float64' })

    it('is CAST to the dialect’s type', () => {
        const q = u.select(r => ({
            a: ty.cast(r.n, 'string'),
            b: ty.cast(r.s, 'int32'),
            c: ty.cast(r.x, ty.DTDecimal(12, 3)),
        }))
        expect(sql(q, 'duckdb')).toBe(
            `SELECT CAST("n" AS VARCHAR) AS "a", CAST("s" AS INTEGER) AS "b", CAST("x" AS DECIMAL(12, 3)) AS "c" FROM "u"`,
        )
        expect(sql(q, 'mysql')).toBe(
            'SELECT CAST(`n` AS CHAR) AS `a`, CAST(`s` AS SIGNED) AS `b`, CAST(`x` AS DECIMAL(12, 3)) AS `c` FROM `u`',
        )
    })

    it('runs on SQLite between ints, floats and strings', () => {
        const db = sqliteDb({ u: [{ n: 7, s: '42', x: 2.5 }] })
        const q = u.select(r => ({
            // The test database binds every JS number as a REAL, so cast an INTEGER instead of n.
            a: ty.cast(ty.cast(r.s, 'int64'), 'string'),
            b: ty.cast(r.s, 'int64'),
            c: ty.cast(r.x, 'string'),
            d: ty.cast(r.n, 'float64'),
        }))
        expect(db.run(q)).toEqual([{ a: '42', b: 42, c: '2.5', d: 7 }])
    })
})
