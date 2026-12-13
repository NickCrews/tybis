import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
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

    it('compiles the relation it was replaced with', () => {
        expect(toSql(ty.replace(q, [[penguins, ty.table(['zoo', 'penguins'], penguinSchema)]])))
            .toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT "species" FROM "zoo"."penguins" WHERE "year" > 2007",
          }
        `)
    })

    it('is a type error and throws while a placeholder remains', () => {
        // @ts-expect-error no compiler compiles a relation() placeholder
        expect(() => toSql(q)).toThrowErrorMatchingInlineSnapshot(
            `[Error: duckdb cannot compile: unbound_relation]`,
        )
    })
})

describe('memTable() source', () => {
    const t = ty.memTable(
        [
            { species: 'Adelie', year: 2007, seen: '2007-11-10' },
            { species: "O'Brien", year: null, seen: '2008-01-02' },
        ],
        { species: 'string', year: 'int32', seen: 'date' },
    )

    it('selects from a UNION ALL subquery with column names on the first row', () => {
        expect(toSql(t)).toMatchInlineSnapshot(`
          {
            "params": [
              "Adelie",
              "2007-11-10",
              "O'Brien",
              "2008-01-02",
            ],
            "sql": "SELECT * FROM (SELECT CAST("species" AS VARCHAR) AS "species", CAST("year" AS INTEGER) AS "year", CAST("seen" AS DATE) AS "seen" FROM (SELECT $1 AS "species", 2007 AS "year", $2 AS "seen" UNION ALL SELECT $3, NULL, $4) AS _rows) AS _src",
          }
        `)
    })

    it('feeds the ops above it', () => {
        expect(
            toSql(
                t
                    .filter(r => r.year.gt(2000))
                    .groupBy({ species: true })
                    .agg({ n: ty.count() }),
            ),
        ).toMatchInlineSnapshot(`
          {
            "params": [
              "Adelie",
              "2007-11-10",
              "O'Brien",
              "2008-01-02",
            ],
            "sql": "SELECT "species", COUNT(*) AS "n" FROM (SELECT CAST("species" AS VARCHAR) AS "species", CAST("year" AS INTEGER) AS "year", CAST("seen" AS DATE) AS "seen" FROM (SELECT $1 AS "species", 2007 AS "year", $2 AS "seen" UNION ALL SELECT $3, NULL, $4) AS _rows) AS _src WHERE "year" > 2000 GROUP BY "species"",
          }
        `)
    })

    it('selects zero rows with the right columns from empty data', () => {
        expect(toSql(ty.memTable([], { a: 'int32', b: 'string' }))).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM (SELECT CAST("a" AS INTEGER) AS "a", CAST("b" AS VARCHAR) AS "b" FROM (SELECT NULL AS "a", NULL AS "b" LIMIT 0) AS _rows) AS _src",
          }
        `)
    })

    it('casts each column to the dialect type for its dtype', () => {
        const typed = ty.memTable([{ d: '2024-01-02', n: 1, b: true }], {
            d: 'date',
            n: 'int8',
            b: 'boolean',
        })
        expect(toSql(typed, 'duckdb').sql).toMatchInlineSnapshot(
            `"SELECT * FROM (SELECT CAST("d" AS DATE) AS "d", CAST("n" AS TINYINT) AS "n", CAST("b" AS BOOLEAN) AS "b" FROM (SELECT $1 AS "d", 1 AS "n", TRUE AS "b") AS _rows) AS _src"`,
        )
        expect(toSql(typed, 'postgres').sql).toMatchInlineSnapshot(
            `"SELECT * FROM (SELECT CAST("d" AS DATE) AS "d", CAST("n" AS SMALLINT) AS "n", CAST("b" AS BOOLEAN) AS "b" FROM (SELECT $1 AS "d", 1 AS "n", TRUE AS "b") AS _rows) AS _src"`,
        )
        expect(toSql(typed, 'mysql').sql).toMatchInlineSnapshot(
            `"SELECT * FROM (SELECT CAST(\`d\` AS DATE) AS \`d\`, CAST(\`n\` AS SIGNED) AS \`n\`, CAST(\`b\` AS SIGNED) AS \`b\` FROM (SELECT ? AS \`d\`, 1 AS \`n\`, TRUE AS \`b\`) AS _rows) AS _src"`,
        )
        expect(toSql(typed, 'sqlite').sql).toMatchInlineSnapshot(
            `"SELECT * FROM (SELECT CAST("d" AS TEXT) AS "d", CAST("n" AS INTEGER) AS "n", CAST("b" AS INTEGER) AS "b" FROM (SELECT ? AS "d", 1 AS "n", TRUE AS "b") AS _rows) AS _src"`,
        )
    })

    it('quotes column names per dialect', () => {
        expect(toSql(ty.memTable([{ 'first name': 'Ann' }]), 'mysql')).toMatchInlineSnapshot(`
          {
            "params": [
              "Ann",
            ],
            "sql": "SELECT * FROM (SELECT CAST(\`first name\` AS CHAR) AS \`first name\` FROM (SELECT ? AS \`first name\`) AS _rows) AS _src",
          }
        `)
    })
})

describe('csvFile() source', () => {
    const t = ty.csvFile("data/o'brien.csv", penguinSchema, {
        header: true,
        delimiter: '\t',
        nullString: 'NA',
    })

    it('DuckDB calls read_csv with the schema as columns', () => {
        expect(
            toSql(
                t.filter(r => r.year.gt(2007)),
                'duckdb',
            ),
        ).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM read_csv('data/o''brien.csv', columns = {'species': 'VARCHAR', 'year': 'INTEGER', 'bill_length_mm': 'DOUBLE'}, header = true, delim = '	', nullstr = 'NA') AS _src WHERE "year" > 2007",
          }
        `)
    })

    it('DuckDB passes only the options that are set', () => {
        expect(toSql(ty.csvFile('a.csv', { a: 'int8', b: 'float32', c: 'timestamp' }), 'duckdb'))
            .toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM read_csv('a.csv', columns = {'a': 'TINYINT', 'b': 'FLOAT', 'c': 'TIMESTAMP'}) AS _src",
          }
        `)
    })

    for (const dialect of DIALECTS.filter(d => d !== 'duckdb')) {
        it(`${dialect} throws`, () => {
            // @ts-expect-error only DuckDB reads files
            expect(() => toSql(t, dialect)).toThrow(/cannot compile: csv_file/)
        })
    }
})

describe('backend options for file sources', () => {
    const backend = {
        duckdb: { dateformat: "%d/%m/'%Y", sample_size: -1, hive_partitioning: true },
        postgres: { x: 1 },
    }

    it('DuckDB passes its own options to read_csv after the portable ones, and ignores the rest', () => {
        const t = ty.csvFile('a.csv', { a: 'int32' }, { header: true, backend })
        expect(toSql(t, 'duckdb').sql).toMatchInlineSnapshot(
            `"SELECT * FROM read_csv('a.csv', columns = {'a': 'INTEGER'}, header = true, dateformat = '%d/%m/''%Y', sample_size = -1, hive_partitioning = true) AS _src"`,
        )
    })

    it('DuckDB passes its own options to read_parquet', () => {
        const t = ty.parquetFile('a.parquet', { a: 'int32' }, { backend })
        expect(toSql(t, 'duckdb').sql).toMatchInlineSnapshot(
            `"SELECT * FROM (SELECT CAST(_file."a" AS INTEGER) AS "a" FROM read_parquet('a.parquet', dateformat = '%d/%m/''%Y', sample_size = -1, hive_partitioning = true) AS _file) AS _src"`,
        )
    })
})

describe('parquetFile() source', () => {
    const t = ty.parquetFile("data/o'brien.parquet", {
        species: 'string',
        year: 'int32',
        'bill "mm"': 'float64',
    })

    it('DuckDB selects and casts the schema columns from read_parquet', () => {
        expect(
            toSql(
                t.filter(r => r.year.gt(2007)),
                'duckdb',
            ),
        ).toMatchInlineSnapshot(`
          {
            "params": [],
            "sql": "SELECT * FROM (SELECT CAST(_file."species" AS VARCHAR) AS "species", CAST(_file."year" AS INTEGER) AS "year", CAST(_file."bill ""mm""" AS DOUBLE) AS "bill ""mm""" FROM read_parquet('data/o''brien.parquet') AS _file) AS _src WHERE "year" > 2007",
          }
        `)
    })

    for (const dialect of DIALECTS.filter(d => d !== 'duckdb')) {
        it(`${dialect} throws`, () => {
            // @ts-expect-error only DuckDB reads files
            expect(() => toSql(t, dialect)).toThrow(/cannot compile: parquet_file/)
        })
    }

    it('is a type error for SQLite, and names the dialect and the source when it throws', () => {
        // @ts-expect-error SQLite cannot read files
        expect(() => toSql(t, 'sqlite')).toThrowErrorMatchingInlineSnapshot(
            `[Error: sqlite cannot compile: parquet_file]`,
        )
    })
})
