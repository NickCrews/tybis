import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbSql } from './dialects/duckdb.js'
import { flattenSql, sql as sqlExpr, type Sql } from './index.js'

/** The duckdb compiler, without resolving parameters. */
const rawDuckdb = { ...duckdbSql, finish: (s: Sql) => s }
const compileVal = (e: ty.VExpr<any, any>): Sql => ty.compile(e.toOp(), rawDuckdb)
const finalizeVal = (e: ty.VExpr<any, any>) => ty.compile(e.toOp(), duckdbSql)

const t = ty.table('t', {
    s: 'string',
    i: 'int32',
    f: 'float64',
    b: 'boolean',
    d: 'date',
    ts: 'timestamp',
    tm: 'time',
    u: 'uuid',
})
const compileR = (rel: ty.Relation<any, string>) => rel.compile(duckdbSql)

describe('VOp output - literals', () => {
    it('int', () => {
        expect(finalizeVal(ty.lit(42, 'int32'))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "42",
          }
        `)
    })
    it('float', () => {
        expect(finalizeVal(ty.lit(3.14))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "3.14",
          }
        `)
    })
    it('string -> param', () => {
        expect(finalizeVal(ty.lit('hello'))).toMatchInlineSnapshot(`
          {
            "params": [
              "hello",
            ],
            "sql": "$1",
          }
        `)
    })
    it('boolean', () => {
        expect(finalizeVal(ty.lit(true))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "TRUE",
          }
        `)
    })
    it('null', () => {
        expect(finalizeVal(ty.lit(null))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "NULL",
          }
        `)
    })
    it('date -> param', () => {
        expect(finalizeVal(ty.lit('2024-01-15', 'date'))).toMatchInlineSnapshot(`
          {
            "params": [
              "2024-01-15",
            ],
            "sql": "$1",
          }
        `)
    })
    it('timestamp -> param', () => {
        expect(finalizeVal(ty.lit('2024-01-15T12:34:56.000Z', 'timestamp'))).toMatchInlineSnapshot(`
              {
                "params": [
                  "2024-01-15T12:34:56.000Z",
                ],
                "sql": "$1",
              }
            `)
    })
    it('time -> param without timezone suffix', () => {
        expect(finalizeVal(ty.lit('12:34:56.789', 'time')).params).toEqual(['12:34:56.789'])
    })
    it('uuid -> param', () => {
        expect(finalizeVal(ty.lit('11111111-2222-3333-4444-555555555555', 'uuid')))
            .toMatchInlineSnapshot(`
              {
                "params": [
                  "11111111-2222-3333-4444-555555555555",
                ],
                "sql": "$1",
              }
            `)
    })
})

describe('VOp output - column ref / count / raw_sql', () => {
    it('col_ref', () => {
        expect(compileVal(t.cols.s)).toMatchInlineSnapshot(`
          [
            ""s"",
          ]
        `)
    })
    it('count()', () => {
        expect(compileVal(ty.count())).toMatchInlineSnapshot(`
          [
            "COUNT(*)",
          ]
        `)
    })
    it('count(expr)', () => {
        expect(compileVal(t.cols.s.count())).toMatchInlineSnapshot(`
      [
        "COUNT(",
        [
          ""s"",
        ],
        ")",
      ]
    `)
    })
    it('countDistinct(expr)', () => {
        expect(compileVal(t.cols.s.countDistinct())).toMatchInlineSnapshot(`
          [
            "COUNT(DISTINCT ",
            [
              ""s"",
            ],
            ")",
          ]
        `)
    })
    it('raw_sql passthrough', () => {
        const e = sqlExpr('my_udf(col)', ty.dtype('string'), 'columnar')
        expect(compileVal(e)).toMatchInlineSnapshot(`
          [
            "my_udf(col)",
          ]
        `)
    })
})

describe('Relation - simple cases', () => {
    it('SELECT *', () => {
        expect(compileR(t)).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM "t"",
          }
        `)
    })

    it('filter eq with string param', () => {
        expect(compileR(t.filter(r => r.s.eq('hi')))).toMatchInlineSnapshot(`
              {
                "params": [
                  "hi",
                ],
                "sql": "SELECT * FROM "t" WHERE "s" = $1",
              }
            `)
    })

    it('filter gt int', () => {
        expect(compileR(t.filter(r => r.i.gt(40)))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT * FROM "t" WHERE "i" > 40",
              }
            `)
    })

    it('filter is_not_null', () => {
        expect(compileR(t.filter(r => r.s.isNotNull()))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT * FROM "t" WHERE "s" IS NOT NULL",
              }
            `)
    })

    it('filter and / or / not', () => {
        expect(compileR(t.filter(r => r.i.gt(1).and(r.i.lt(10))))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT * FROM "t" WHERE ("i" > 1) AND ("i" < 10)",
              }
            `)
    })

    it('select shorthand', () => {
        expect(compileR(t.select(_r => ({ s: true, i: true })))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT "s", "i" FROM "t"",
              }
            `)
    })

    it('select with derived expressions', () => {
        const q = t.select(r => ({
            s: r.s,
            half: r.f.div(2),
            one: ty.lit(1),
        }))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT "s", ("f" / 2) AS "half", 1 AS "one" FROM "t"",
          }
        `)
    })

    it('derive (no shadow)', () => {
        const q = t.derive(r => ({ doubled: r.i.mul(2) }))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT *, ("i" * 2) AS "doubled" FROM "t"",
          }
        `)
    })

    it('group + agg', () => {
        const q = t
            .groupBy(_r => ({ s: true }))
            .agg(r => ({
                cnt: ty.count(),
                avg_f: r.f.mean(),
                tot: r.i.sum(),
            }))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT "s", COUNT(*) AS "cnt", AVG("f") AS "avg_f", SUM("i") AS "tot" FROM "t" GROUP BY "s"",
          }
        `)
    })

    it('sort asc / desc', () => {
        expect(compileR(t.sort(r => r.i))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT * FROM "t" ORDER BY "i"",
              }
            `)
        expect(compileR(t.sort(r => r.i.desc()))).toMatchInlineSnapshot(`
              {
                "params": [],
                "sql": "SELECT * FROM "t" ORDER BY "i" DESC",
              }
            `)
    })

    it('take', () => {
        expect(compileR(t.take(10))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM "t" LIMIT 10",
          }
        `)
    })
})

describe('String ops - DuckDB', () => {
    it('upper / lower', () => {
        const q = t.derive(r => ({
            up: r.s.upper(),
            lo: r.s.lower(),
        }))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT *, UPPER("s") AS "up", LOWER("s") AS "lo" FROM "t"",
          }
        `)
    })
    it('contains (DuckDB function form)', () => {
        const q = t.filter(r => r.s.contains('foo'))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [
              "foo",
            ],
            "sql": "SELECT * FROM "t" WHERE contains("s", $1)",
          }
        `)
    })
    it('starts_with (DuckDB function form)', () => {
        const q = t.filter(r => r.s.startsWith('pre'))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [
              "pre",
            ],
            "sql": "SELECT * FROM "t" WHERE starts_with("s", $1)",
          }
        `)
    })
    it('ends_with (DuckDB function form)', () => {
        const q = t.filter(r => r.s.endsWith('suf'))
        expect(compileR(q)).toMatchInlineSnapshot(`
      {
        "params": [
          "suf",
        ],
        "sql": "SELECT * FROM "t" WHERE ends_with("s", $1)",
      }
    `)
    })
})

describe('Temporal toString - DuckDB', () => {
    it('date', () => {
        const q = t.derive(r => ({ formatted: r.d.toString('%Y-%m-%d') }))
        expect(compileR(q)).toMatchInlineSnapshot(`
          {
            "params": [
              "%Y-%m-%d",
            ],
            "sql": "SELECT *, strftime("d", $1) AS "formatted" FROM "t"",
          }
        `)
    })
})

describe('Sql fragments', () => {
    it('flattenSql yields nested fragments in order', () => {
        const p = { value: 1 }
        expect(flattenSql(['a', ['b', [p, []], 'c'], 'd'])).toEqual(['a', 'b', p, 'c', 'd'])
    })
    it('compiles a 100000-deep chain of ands', () => {
        let e: ty.VExpr<ty.DTBoolean, 'columnar'> = t.cols.i.gt(0)
        for (let i = 1; i <= 100_000; i++) e = e.and(t.cols.i.gt(i))
        const { sql } = finalizeVal(e)
        expect(sql.split(' AND ')).toHaveLength(100_001)
        expect(sql.endsWith('("i" > 100000)')).toBe(true)
    })
    it('compiles a 100000-deep chain of additions', () => {
        // Starting from an addition gives `e` the type every later addition has.
        let e = t.cols.i.add(t.cols.i)
        for (let i = 2; i <= 100_000; i++) e = e.add(t.cols.i)
        const { sql } = finalizeVal(e)
        expect(sql.split(' + ')).toHaveLength(100_001)
    })
})
