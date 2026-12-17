import { describe, it, expect } from 'vitest'
import * as ty from '@tybis/core'
import { mysqlSql, sqliteSql, toSql } from './index.js'

const people = ty.table('people', {
    id: 'int64',
    tags: ty.DTList('string'),
    scores: ty.DTList('int32'),
    team: 'string',
})

const filtered = people.filter(r =>
    r.tags
        .hasAny(['volunteer', 'donor'])
        .and(r.tags.hasAll(['local', null]))
        .and(r.scores.hasAny(ty.list([], 'int32')))
        .and(r.tags.length().gt(1)),
)
const collected = people.groupBy({ team: true }).agg(r => ({ ids: r.id.collect() }))

describe('lists on DuckDB', () => {
    it('compiles the list ops to its list functions', () => {
        expect(toSql(filtered, 'duckdb')).toEqual({
            sql:
                'SELECT * FROM "people" WHERE ' +
                '(((list_has_any("tags", CAST(ARRAY[$1, $2] AS VARCHAR[]))) AND ' +
                '(list_has_all("tags", CAST(ARRAY[$3, NULL] AS VARCHAR[])))) AND ' +
                '(list_has_any("scores", CAST(ARRAY[] AS INTEGER[])))) AND ' +
                '(len("tags") > 1)',
            params: ['volunteer', 'donor', 'local'],
        })
    })

    it('compiles collect() to array_agg', () => {
        expect(toSql(collected, 'duckdb').sql).toBe(
            'SELECT "team", array_agg("id") AS "ids" FROM "people" GROUP BY "team"',
        )
    })

    it('names list types as T[]', () => {
        const q = ty.parquetFile('p.parquet', { tags: ty.DTList(ty.DTList('uuid')) })
        expect(toSql(q, 'duckdb').sql).toContain('CAST(_file."tags" AS UUID[][])')
    })
})

describe('lists on Postgres', () => {
    it('compiles the list ops to its array operators', () => {
        expect(toSql(filtered, 'postgres')).toEqual({
            sql:
                'SELECT * FROM "people" WHERE ' +
                '(((("tags" && CAST(ARRAY[$1, $2] AS TEXT[]))) AND ' +
                '(("tags" @> array_remove(CAST(ARRAY[$3, NULL] AS TEXT[]), NULL)))) AND ' +
                '(("scores" && CAST(ARRAY[] AS INTEGER[])))) AND ' +
                '(cardinality("tags") > 1)',
            params: ['volunteer', 'donor', 'local'],
        })
    })

    it('compiles collect() to array_agg', () => {
        expect(toSql(collected, 'postgres').sql).toBe(
            'SELECT "team", array_agg("id") AS "ids" FROM "people" GROUP BY "team"',
        )
    })

    it('throws for a list of lists, which Postgres arrays cannot hold', () => {
        const q = people.select(_ => ({ x: ty.list([], ty.DTList('string')) }))
        expect(() => toSql(q, 'postgres')).toThrow('postgres cannot compile: a list of lists')
    })
})

describe('filter, map and sort', () => {
    const q = people.select(r => ({
        f: r.tags.filter(t => t.startsWith('v')),
        m: r.scores.map(s => s.mul(r.id)),
        s: r.tags.sort('desc', { nulls: 'first' }),
    }))

    it('DuckDB: lambdas with list_filter and list_transform, and list_sort', () => {
        expect(toSql(q, 'duckdb')).toEqual({
            sql:
                'SELECT list_filter("tags", lambda _tybis_e1: starts_with(_tybis_e1, $1)) AS "f", ' +
                'list_transform("scores", lambda _tybis_e1: (_tybis_e1 * "id")) AS "m", ' +
                `list_sort("tags", 'DESC', 'NULLS FIRST') AS "s" FROM "people"`,
            params: ['v'],
        })
    })

    it('Postgres: a subquery over the unnested array, in its order', () => {
        expect(toSql(q, 'postgres').sql).toBe(
            'SELECT (SELECT CASE WHEN _tybis_e1_l IS NULL THEN NULL ELSE ARRAY(SELECT _tybis_e1 FROM unnest(_tybis_e1_l) WITH ORDINALITY AS _tybis_e1_t(_tybis_e1, _tybis_e1_i) WHERE starts_with(_tybis_e1, $1) ORDER BY _tybis_e1_i) END FROM (SELECT "tags" AS _tybis_e1_l) AS _tybis_e1_s) AS "f", ' +
                'CAST((SELECT CASE WHEN _tybis_e1_l IS NULL THEN NULL ELSE ARRAY(SELECT (_tybis_e1 * "id") FROM unnest(_tybis_e1_l) WITH ORDINALITY AS _tybis_e1_t(_tybis_e1, _tybis_e1_i) ORDER BY _tybis_e1_i) END FROM (SELECT "scores" AS _tybis_e1_l) AS _tybis_e1_s) AS BIGINT[]) AS "m", ' +
                '(SELECT CASE WHEN _tybis_sort_l IS NULL THEN NULL ELSE ARRAY(SELECT _tybis_sort FROM unnest(_tybis_sort_l) WITH ORDINALITY AS _tybis_sort_t(_tybis_sort, _tybis_sort_i) ORDER BY _tybis_sort DESC NULLS FIRST) END FROM (SELECT "tags" AS _tybis_sort_l) AS _tybis_sort_s) AS "s" FROM "people"',
        )
    })

    it('Postgres: writes each op of a chain once, so the SQL grows linearly', () => {
        const chain = people.select(r => ({
            x: r.tags
                .filter(t => t.startsWith('v'))
                .map(t => t.upper())
                .sort(),
        }))
        const { sql, params } = toSql(chain, 'postgres')
        expect(sql.match(/unnest\(/g)).toHaveLength(3)
        expect(sql.match(/"tags"/g)).toHaveLength(1)
        expect(params).toEqual(['v'])
    })

    it('Postgres: throws for a list op on a window function, which it cannot unnest', () => {
        const w = people.derive(r => ({ ids: r.id.collect().over({ groupBy: r.team }).sort() }))
        expect(() => toSql(w, 'postgres')).toThrow(
            'postgres cannot compile: list_sort of a window function',
        )
        expect(() => toSql(w, 'duckdb')).not.toThrow()
    })
})

describe('dialects with no list type', () => {
    it('reject a list column, even when the result is not a list', () => {
        const q = people.select(r => ({ n: r.tags.length() }))
        // @ts-expect-error cannot compile: dtype:list | list_length
        expect(() => toSql(q, 'sqlite')).toThrow('sqlite cannot compile: dtype:list')
        // @ts-expect-error cannot compile: dtype:list | list_length
        expect(() => toSql(q, 'mysql')).toThrow('mysql cannot compile: dtype:list')
    })

    it('reject collect()', () => {
        // @ts-expect-error cannot compile: dtype:list | collect
        expect(() => collected.compile(sqliteSql)).toThrow('sqlite cannot compile')
        // @ts-expect-error cannot compile: dtype:list | collect
        expect(() => collected.compile(mysqlSql)).toThrow('mysql cannot compile')
    })
})
