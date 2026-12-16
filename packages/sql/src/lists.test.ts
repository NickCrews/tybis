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
