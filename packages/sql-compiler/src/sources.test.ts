import { describe, it, expect } from 'vitest'
import * as ty from 'tybis'
import { toSql, DIALECTS } from '.'

const penguinSchema = { species: 'string', year: 'int32', bill_length_mm: 'float64' } as const

describe('table() source', () => {
    it('selects from the quoted table path', () => {
        expect(toSql(ty.table(['zoo', 'penguins'], penguinSchema))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM "zoo"."penguins"",
          }
        `)
    })
})

describe('relation() source', () => {
    const penguins = ty.relation(penguinSchema)
    const q = penguins.filter(r => r.year.gt(2007)).select({ species: true })

    it('compiles the source it is bound to', () => {
        expect(toSql(q.bind(penguins, ty.table(['zoo', 'penguins'], penguinSchema)))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT "species" FROM "zoo"."penguins" WHERE "year" > 2007",
          }
        `)
    })

    it('reads an unbound named relation as a table', () => {
        expect(toSql(ty.relation(penguinSchema, { name: 'penguins' }).take(5))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM "penguins" LIMIT 5",
          }
        `)
    })

    it('throws for an unbound relation with no name', () => {
        expect(() => toSql(q)).toThrowErrorMatchingInlineSnapshot(`[Error: Cannot compile a relation() placeholder (columns: species, year, bill_length_mm) that has no name and was never bound. Call .bind(placeholder, source) before compiling, or pass relation(schema, { name }) to read it as a table.]`)
    })
})

describe('memTable() source', () => {
    const t = ty.memTable([
        { species: 'Adelie', year: 2007, seen: '2007-11-10' },
        { species: "O'Brien", year: null, seen: '2008-01-02' },
    ], { species: 'string', year: 'int32', seen: 'date' })

    it('selects from a UNION ALL subquery with column names on the first row', () => {
        expect(toSql(t)).toMatchInlineSnapshot(`
          {
            "params": [
              "Adelie",
              "2007-11-10",
              "O'Brien",
              "2008-01-02",
            ],
            "sql": "SELECT * FROM (SELECT $1 AS "species", 2007 AS "year", $2 AS "seen" UNION ALL SELECT $3, NULL, $4) AS _src",
          }
        `)
    })

    it('feeds the ops above it', () => {
        expect(toSql(t.filter(r => r.year.gt(2000)).groupBy({ species: true }).agg({ n: ty.count() }))).toMatchInlineSnapshot(`
          {
            "params": [
              "Adelie",
              "2007-11-10",
              "O'Brien",
              "2008-01-02",
            ],
            "sql": "SELECT "species", COUNT(*) AS "n" FROM (SELECT $1 AS "species", 2007 AS "year", $2 AS "seen" UNION ALL SELECT $3, NULL, $4) AS _src WHERE "year" > 2000 GROUP BY "species"",
          }
        `)
    })

    it('selects zero rows with the right columns from empty data', () => {
        expect(toSql(ty.memTable([], { a: 'int32', b: 'string' }))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM (SELECT NULL AS "a", NULL AS "b" LIMIT 0) AS _src",
          }
        `)
    })

    it('quotes column names per dialect', () => {
        expect(toSql(ty.memTable([{ 'first name': 'Ann' }]), 'mysql')).toMatchInlineSnapshot(`
          {
            "params": [
              "Ann",
            ],
            "sql": "SELECT * FROM (SELECT ? AS \`first name\`) AS _src",
          }
        `)
    })
})

describe('csvFile() source', () => {
    const t = ty.csvFile("data/o'brien.csv", penguinSchema, { header: true, delimiter: '\t', nullString: 'NA' })

    it('DuckDB calls read_csv with the schema as columns', () => {
        expect(toSql(t.filter(r => r.year.gt(2007)), 'duckdb')).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM read_csv('data/o''brien.csv', columns = {'species': 'VARCHAR', 'year': 'INTEGER', 'bill_length_mm': 'DOUBLE'}, header = true, delim = '	', nullstr = 'NA') AS _src WHERE "year" > 2007",
          }
        `)
    })

    it('DuckDB passes only the options that are set', () => {
        expect(toSql(ty.csvFile('a.csv', { a: 'int8', b: 'float32', c: 'timestamp' }), 'duckdb')).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM read_csv('a.csv', columns = {'a': 'TINYINT', 'b': 'FLOAT', 'c': 'TIMESTAMP'}) AS _src",
          }
        `)
    })

    for (const dialect of DIALECTS.filter(d => d !== 'duckdb')) {
        it(`${dialect} throws`, () => {
            expect(() => toSql(t, dialect)).toThrow(/cannot read CSV files/)
        })
    }
})
