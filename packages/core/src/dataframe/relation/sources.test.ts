// The dataframe source functions wrap IR functions, which are tested in ir/: these tests check
// the types they give and that they pass their arguments through.
import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import * as dt from '../../ir/datatype.js'
import type { FilterOp } from '../../ir/ops/relation.js'

describe('ty.relation()', () => {
    it('builds a placeholder Relation with the declared schema type', () => {
        const people = ty.relation({ name: 'string', age: 'int32' })
        expect(people._op.kind).toBe('unbound_relation')
        expect(people.schema).toEqual(ty.schema({ name: 'string', age: 'int32' }))
        expect(ty.relation({ name: 'string' })._op.args['id']).not.toBe(
            ty.relation({ name: 'string' })._op.args['id'],
        )
        expectTypeOf(people.schema).toEqualTypeOf<{ name: dt.DTString; age: dt.DTInt<32> }>()
    })
})

describe('ty.replace()', () => {
    const people = ty.relation({ name: 'string', age: 'int32' })
    const adults = people.filter(r => r.age.ge(18))

    it('replaces the placeholder and keeps the schema type', () => {
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const replaced = ty.replace(adults, [[people, rows]])
        expect((replaced._op as FilterOp).args.source).toBe(rows._op)
        expectTypeOf(replaced.schema).toEqualTypeOf<{ name: dt.DTString; age: dt.DTInt<32> }>()
    })

    it('rejects a pair whose schemas differ, as a type error and at runtime', () => {
        const wrong = ty.table('people', { name: 'string' })
        // @ts-expect-error The new relation's schema must match the old one's.
        expect(() => ty.replace(adults, [[people, wrong]])).toThrow('does not match old schema')
    })
})

describe('ty.canonicalIds()', () => {
    it('renumbers the placeholder ids and keeps the Relation type', () => {
        const q = ty.relation({ a: 'int32' }).filter(r => r.a.gt(0))
        const canonical = ty.canonicalIds(q)
        expect(((canonical._op as FilterOp).args.source as ty.IROp).args['id']).toBe('$0')
        expectTypeOf(canonical.schema).toEqualTypeOf<{ a: dt.DTInt<32> }>()
    })
})

describe('ty.memTable()', () => {
    it('takes rows and a schema, and types the Relation by the schema', () => {
        const t = ty.memTable([{ species: 'Adelie', year: 2007 }], {
            species: 'string',
            year: 'int32',
        })
        expect(t._op.kind).toBe('mem_table')
        expect(t.schema).toEqual(ty.schema({ species: 'string', year: 'int32' }))
        expectTypeOf(t.schema).toEqualTypeOf<{ species: dt.DTString; year: dt.DTInt<32> }>()
    })

    it('infers the schema type from rows or columns', () => {
        const rows = ty.memTable([
            { s: 'a', n: 1, b: true, d: new Date(0) },
            { s: null, n: 2, b: false, d: new Date(0) },
        ])
        expectTypeOf(rows.schema).toEqualTypeOf<{
            s: dt.DTString
            n: dt.DTFloat<64>
            b: dt.DTBoolean
            d: dt.DTTimestamp
        }>()
        const columns = ty.memTable({ s: ['a', 'b'], n: [1, null] })
        expect(columns.schema).toEqual(ty.schema({ s: 'string', n: 'float64' }))
        expectTypeOf(columns.schema).toEqualTypeOf<{ s: dt.DTString; n: dt.DTFloat<64> }>()
    })

    it('rejects values of the wrong JS type for the schema as a type error', () => {
        // @ts-expect-error year must be a number.
        expect(() => ty.memTable([{ year: '2007' }], { year: 'int32' })).toThrow()
    })
})

describe('ty.memTable() with an interval column', () => {
    it('stores each { months, days, micros } as an interval literal', () => {
        const m = ty.memTable([{ span: { months: 1, days: 2, micros: 3 } }], { span: 'interval' })
        const cell = (m._op.args as { rows: ty.IVOp[][] }).rows[0]![0]!
        expect(cell).toMatchObject({
            kind: 'interval_literal',
            args: { months: 1, days: 2, micros: 3 },
        })
    })

    it('rejects an interval that is not { months, days, micros }', () => {
        expect(() => ty.memTable([{ span: '1 day' as never }], { span: 'interval' })).toThrow(
            /must be \{ months, days, micros \} of integers/,
        )
    })
})

describe('ty.csvFile()', () => {
    it('passes the path, schema and options to the op, and types the Relation', () => {
        const options = { header: true, backend: { duckdb: { sample_size: -1 } } }
        const t = ty.csvFile('a.csv', { species: 'string', year: 'int32' }, options)
        expect(t._op.kind).toBe('csv_file')
        expect(t._op.args).toEqual({
            path: 'a.csv',
            schema: ty.schema({ species: 'string', year: 'int32' }),
            options,
        })
        expectTypeOf(t.schema).toEqualTypeOf<{ species: dt.DTString; year: dt.DTInt<32> }>()
    })
})

describe('ty.parquetFile()', () => {
    it('passes the path, schema and options to the op, and types the Relation', () => {
        const options = { backend: { duckdb: { hive_partitioning: true } } }
        const t = ty.parquetFile('a.parquet', { species: 'string' }, options)
        expect(t._op.kind).toBe('parquet_file')
        expect(t._op.args).toEqual({
            path: 'a.parquet',
            schema: ty.schema({ species: 'string' }),
            options,
        })
        expectTypeOf(t.schema).toEqualTypeOf<{ species: dt.DTString }>()
    })
})
