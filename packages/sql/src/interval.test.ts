import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { toSql } from './index.js'
import { foldInterval } from './interval.js'

const t = ty.table('t', {
    d: 'date',
    ts: 'timestamp',
    i: 'interval',
    n: 'int64',
})

const sql = (q: ty.Relation<any, any>, dialect: Parameters<typeof toSql>[1]) =>
    toSql(q, dialect).sql

describe('foldInterval', () => {
    it('folds literals, sums, differences and integer multiples', () => {
        const e = ty.interval({ months: 1, days: 2 }).add({ hours: 1 }).sub({ days: 1 }).mul(3)
        expect(foldInterval(e.toOp())).toEqual({ months: 3, days: 3, micros: 10_800_000_000 })
    })

    it('does not fold a column or a non-literal factor', () => {
        expect(foldInterval(t.cols.i.toOp())).toBeUndefined()
        expect(foldInterval(ty.interval({ days: 1 }).mul(t.cols.n).toOp())).toBeUndefined()
    })
})

describe('Postgres and DuckDB', () => {
    for (const dialect of ['postgres', 'duckdb'] as const) {
        it(`${dialect}: an interval literal`, () => {
            const q = t.select(_ => ({
                a: ty.interval({ months: 3, days: 4, microseconds: 5 }),
                b: ty.interval({ months: -3, days: 4 }),
                c: ty.interval({ hours: -25, seconds: -1, microseconds: -2 }),
                z: ty.interval({ days: 0 }),
            }))
            expect(sql(q, dialect)).toBe(
                `SELECT INTERVAL '3 months 4 days 5 microseconds' AS "a", INTERVAL '-3 months 4 days' AS "b", INTERVAL '-25 hours -1 seconds -2 microseconds' AS "c", INTERVAL '0 days' AS "z" FROM "t"`,
            )
        })

        it(`${dialect}: a date plus an interval is cast back to a date`, () => {
            const q = t.select(r => ({ a: r.d.add({ months: 1 }), b: r.d.sub({ days: 2 }) }))
            expect(sql(q, dialect)).toBe(
                `SELECT CAST(("d" + INTERVAL '1 months') AS DATE) AS "a", CAST(("d" - INTERVAL '2 days') AS DATE) AS "b" FROM "t"`,
            )
        })

        it(`${dialect}: a date or timestamp literal is cast, since it is an untyped parameter`, () => {
            const q = t.select(_ => ({
                a: ty.lit('2024-01-31', 'date').add({ months: 1 }),
                b: ty.lit('2024-01-31T00:00:00Z', 'timestamp').add({ hours: 1 }),
            }))
            expect(sql(q, dialect)).toBe(
                `SELECT CAST((CAST($1 AS DATE) + INTERVAL '1 months') AS DATE) AS "a", (CAST($2 AS TIMESTAMPTZ) + INTERVAL '1 hours') AS "b" FROM "t"`,
            )
        })

        it(`${dialect}: a timestamp plus an interval column`, () => {
            const q = t.select(r => ({ a: r.ts.add(r.i.mul(2)) }))
            expect(sql(q, dialect)).toBe(`SELECT ("ts" + ("i" * 2)) AS "a" FROM "t"`)
        })

        it(`${dialect}: intervals are equal part by part`, () => {
            const q = t.filter(r => r.i.eq({ months: 1 }))
            expect(sql(q, dialect)).toMatchInlineSnapshot(
                `"SELECT * FROM "t" WHERE ((EXTRACT(YEAR FROM "i") * 12 + EXTRACT(MONTH FROM "i")) = (EXTRACT(YEAR FROM INTERVAL '1 months') * 12 + EXTRACT(MONTH FROM INTERVAL '1 months')) AND EXTRACT(DAY FROM "i") = EXTRACT(DAY FROM INTERVAL '1 months') AND (EXTRACT(HOUR FROM "i") * 3600000000 + EXTRACT(MINUTE FROM "i") * 60000000 + EXTRACT(MICROSECONDS FROM "i")) = (EXTRACT(HOUR FROM INTERVAL '1 months') * 3600000000 + EXTRACT(MINUTE FROM INTERVAL '1 months') * 60000000 + EXTRACT(MICROSECONDS FROM INTERVAL '1 months')))"`,
            )
        })
    }
})

describe('MySQL', () => {
    it('shifts by nested DATE_ADDs: months, then days, then microseconds', () => {
        const q = t.select(r => ({
            a: r.d.add({ months: 3, days: 4 }),
            b: r.ts.sub(ty.interval({ days: 1, milliseconds: 5 }).mul(2)),
            c: r.d.add({ months: 0 }),
        }))
        expect(sql(q, 'mysql')).toBe(
            'SELECT DATE_ADD(DATE_ADD(`d`, INTERVAL 3 MONTH), INTERVAL 4 DAY) AS `a`, DATE_ADD(DATE_ADD(`ts`, INTERVAL -2 DAY), INTERVAL -10000 MICROSECOND) AS `b`, `d` AS `c` FROM `t`',
        )
    })

    it('rejects an interval that is not a constant', () => {
        const q = t.select(r => ({ a: r.ts.add(r.i) }))
        expect(() => toSql(q, 'mysql')).toThrow(
            'mysql cannot compile: an interval that is not a constant',
        )
    })

    it('rejects an interval value', () => {
        const q = t.select(_ => ({ a: ty.interval({ days: 1 }) }))
        expect(() => toSql(q, 'mysql')).toThrow('mysql cannot compile: an interval value')
        const e = t.filter(r => r.i.eq({ days: 1 }))
        expect(() => toSql(e, 'mysql')).toThrow('mysql cannot compile: an interval value')
    })
})

describe('SQLite', () => {
    it('shifts with date modifiers, clamping months with floor', () => {
        const q = t.select(r => ({
            a: r.d.add({ months: 3, days: 4 }),
            b: r.ts.sub({ days: 1, milliseconds: 1500 }),
        }))
        expect(sql(q, 'sqlite')).toBe(
            `SELECT date("d", '+3 months', 'floor', '+4 days') AS "a", strftime('%Y-%m-%dT%H:%M:%fZ', "ts", '-1 days', '-1.500000 seconds') AS "b" FROM "t"`,
        )
    })

    it('rejects sub-millisecond intervals', () => {
        const q = t.select(r => ({ a: r.ts.add({ microseconds: 1 }) }))
        expect(() => toSql(q, 'sqlite')).toThrow('SQLite keeps time to the millisecond')
    })

    it('rejects an interval value', () => {
        const q = t.select(r => ({ a: r.i.add({ days: 1 }) }))
        expect(() => toSql(q, 'sqlite')).toThrow('sqlite cannot compile: an interval value')
    })
})
