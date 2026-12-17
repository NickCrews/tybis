import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbEngine, postgresEngine, type Engine, type TableData } from './test-utils/engines.js'

// Each case is a row; `l` is the list under test and `v` the values it is tested against.
const casesSchema = { name: 'string', l: ty.DTList('int32'), v: ty.DTList('int32') } as const
const casesRows = [
    { name: 'match', l: [1, 2], v: [2, 3] },
    { name: 'no match', l: [1, 2], v: [3] },
    { name: 'l null', l: null, v: [1] },
    { name: 'v null', l: [1], v: null },
    { name: 'l empty', l: [], v: [1] },
    { name: 'v empty', l: [1], v: [] },
    { name: 'both empty', l: [], v: [] },
    { name: 'l has null, no match', l: [1, null], v: [3] },
    { name: 'l has null, match', l: [1, null], v: [1] },
    { name: 'v only null', l: [1], v: [null] },
    { name: 'both have null', l: [1, null], v: [null] },
    { name: 'v has null, rest match', l: [1, 2], v: [1, null] },
    { name: 'l only null', l: [null], v: [1] },
    { name: 'duplicates', l: [1, 1], v: [1, 1] },
    { name: 'unsorted', l: [3, null, 1, 3], v: [] },
]
const groupsSchema = { k: 'string', x: 'int32' } as const
const groupsRows = [
    { k: 'a', x: 3 },
    { k: 'a', x: null },
    { k: 'a', x: 1 },
    { k: 'b', x: null },
    { k: 'b', x: null },
    { k: 'c', x: 5 },
]
const TABLES: Record<string, TableData> = {
    cases: { schema: ty.schema(casesSchema), rows: casesRows },
    groups: { schema: ty.schema(groupsSchema), rows: groupsRows },
}
const cases = ty.table('cases', casesSchema)
const groups = ty.table('groups', groupsSchema)

/** `{ name: result }` of a query with columns `name` and `out`. */
const byName = (rows: Record<string, unknown>[]) =>
    Object.fromEntries(rows.map(r => [r['name'] as string, r['out']]))

const engines: Engine[] = []
beforeAll(async () => {
    engines.push(await duckdbEngine(TABLES), await postgresEngine(TABLES))
})
afterAll(async () => {
    await Promise.all(engines.map(e => e.close()))
})

/** Run `q` on DuckDB and on Postgres, check that they agree, and return the rows. */
async function run(q: ty.Relation<any, any>) {
    const [duckdb, postgres] = await Promise.all(engines.map(e => e.run(q)))
    expect(postgres).toEqual(duckdb)
    return duckdb!
}
const outByName = async (q: ty.Relation<any, any>) => byName(await run(q))

describe('lists on DuckDB and Postgres', () => {
    it('hasAny: nulls never match; false for an empty side; null for a null list', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.hasAny(r.v) }))
        expect(await outByName(q)).toEqual({
            match: true,
            'no match': false,
            'l null': null,
            'v null': null,
            'l empty': false,
            'v empty': false,
            'both empty': false,
            'l has null, no match': false,
            'l has null, match': true,
            'v only null': false,
            'both have null': false,
            'v has null, rest match': true,
            'l only null': false,
            duplicates: true,
            unsorted: false,
        })
    })

    it('hasAll: null values ignored, so true for no values; null for a null list', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.hasAll(r.v) }))
        expect(await outByName(q)).toEqual({
            match: false,
            'no match': false,
            'l null': null,
            'v null': null,
            'l empty': false,
            'v empty': true,
            'both empty': true,
            'l has null, no match': false,
            'l has null, match': true,
            'v only null': true,
            'both have null': true,
            'v has null, rest match': true,
            'l only null': false,
            duplicates: true,
            unsorted: true,
        })
    })

    it('hasAny and hasAll of JS values, nulls among them', async () => {
        const q = cases
            .filter(r => r.name.eq('l has null, match'))
            .select(r => ({
                any: r.l.hasAny([null, 1]),
                anyNull: r.l.hasAny([null]),
                all: r.l.hasAll([1, null]),
                allMissing: r.l.hasAll([1, 2]),
                none: r.l.hasAny([]),
            }))
        expect(await run(q)).toEqual([
            { any: true, anyNull: false, all: true, allMissing: false, none: false },
        ])
    })

    it('length: null elements count; 0 for empty; null for a null list', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.length() }))
        const out = await outByName(q)
        expect(out['l null']).toBe(null)
        expect(out['l empty']).toBe(0)
        expect(out['l only null']).toBe(1)
        expect(out['unsorted']).toBe(4)
    })

    it('filter: keeps order; drops elements whose predicate is false or null', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.filter(x => x.gt(1)) }))
        const out = await outByName(q)
        expect(out['unsorted']).toEqual([3, 3])
        expect(out['l has null, match']).toEqual([])
        expect(out['l empty']).toEqual([])
        expect(out['l null']).toBe(null)
    })

    it('filter: an isNull() predicate keeps the null elements', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.filter(x => x.isNull()) }))
        const out = await outByName(q)
        expect(out['unsorted']).toEqual([null])
        expect(out['match']).toEqual([])
    })

    it('map: same length and order; null elements are passed through', async () => {
        const q = cases.select(r => ({
            name: r.name,
            out: r.l.map(x => x.mul(ty.lit(10, 'int32'))),
        }))
        const out = await outByName(q)
        expect(out['unsorted']).toEqual([30, null, 10, 30])
        expect(out['l empty']).toEqual([])
        expect(out['l null']).toBe(null)
    })

    it('map: to another dtype', async () => {
        const q = cases.select(r => ({ name: r.name, out: r.l.map(x => x.isNull()) }))
        expect((await outByName(q))['unsorted']).toEqual([false, true, false, false])
    })

    it('a chain of filter, map and sort', async () => {
        const q = cases.select(r => ({
            name: r.name,
            out: r.l
                .filter(x => x.isNull().or(x.gt(1)))
                .map(x => x.mul(ty.lit(10, 'int32')))
                .sort('desc'),
        }))
        const out = await outByName(q)
        expect(out['unsorted']).toEqual([30, 30, null])
        expect(out['l empty']).toEqual([])
        expect(out['l null']).toBe(null)
    })

    it('a lambda reads the row and an outer lambda', async () => {
        // For each element x of l, how many elements of v are greater than x.
        const q = cases.select(r => ({
            name: r.name,
            out: r.l.map(x => r.v.filter(y => y.gt(x)).length()),
        }))
        const out = await outByName(q)
        expect(out['match']).toEqual([2, 1])
        expect(out['v null']).toEqual([null])
    })

    it('sort: ascending with nulls last by default, duplicates kept', async () => {
        const q = cases.select(r => ({
            name: r.name,
            asc: r.l.sort(),
            desc: r.l.sort('desc'),
            first: r.l.sort('asc', { nulls: 'first' }),
        }))
        const rows = await run(q)
        const unsorted = rows.find(r => r['name'] === 'unsorted')!
        expect(unsorted).toEqual({
            name: 'unsorted',
            asc: [1, 3, 3, null],
            desc: [3, 3, 1, null],
            first: [null, 1, 3, 3],
        })
        const empty = rows.find(r => r['name'] === 'l empty')!
        expect(empty['asc']).toEqual([])
        const nul = rows.find(r => r['name'] === 'l null')!
        expect(nul['asc']).toBe(null)
    })

    it('collect: keeps nulls, so a group of only nulls is a list of nulls', async () => {
        const q = groups
            .groupBy({ k: true })
            .agg(r => ({ xs: r.x.collect().sort() }))
            .sort({ k: 'asc' })
        expect(await run(q)).toEqual([
            { k: 'a', xs: [1, 3, null] },
            { k: 'b', xs: [null, null] },
            { k: 'c', xs: [5] },
        ])
    })

    it('collect: null, not [], over no rows', async () => {
        const q = groups.filter(r => r.k.eq('none')).agg(r => ({ xs: r.x.collect() }))
        expect(await run(q)).toEqual([{ xs: null }])
    })

    it('collect: under a window, the values of the row’s group', async () => {
        // Postgres cannot unnest a window function, so the window is derived first.
        const q = groups
            .derive(r => ({ xs: r.x.collect().over({ groupBy: r.k }) }))
            .derive(r => ({ xs: r.xs.sort() }))
            .filter(r => r.k.eq('a'))
            .select({ xs: true })
        expect(await run(q)).toEqual([
            { xs: [1, 3, null] },
            { xs: [1, 3, null] },
            { xs: [1, 3, null] },
        ])
    })

    it('ty.list: an empty list and a list with a null', async () => {
        const q = cases
            .filter(r => r.name.eq('match'))
            .select(_ => ({ empty: ty.list([], 'int32'), withNull: ty.list([1, null], 'int32') }))
        expect(await run(q)).toEqual([{ empty: [], withNull: [1, null] }])
    })
})
