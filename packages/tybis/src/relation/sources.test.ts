import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'
import * as dt from '../datatype.js'
import type { FilterOp, SelectOp } from './rops.js'

describe('ty.relation()', () => {
    it('builds a Relation with the declared schema and no storage', () => {
        const people = ty.relation({ name: 'string', age: 'int32' })
        expect(people.schema).toEqual({
            name: { typecode: 'string', nullable: true },
            age: { typecode: 'int', size: 32, nullable: true },
        })
        expect(people._op.kind).toBe('unbound')
        expect(people._op.name).toBeUndefined()
        expectTypeOf(people).toMatchTypeOf<ty.Relation<{ name: dt.DTString; age: dt.DTInt<32> }>>()
    })

    it('stores an optional name', () => {
        expect(ty.relation({ id: 'int64' }, { name: 'people' })._op.name).toBe('people')
    })

    it('rejects a name containing a dot', () => {
        expect(() => ty.relation({ id: 'int64' }, { name: 'hr.people' }))
            .toThrowErrorMatchingInlineSnapshot(`[Error: Relation name "hr.people" must not contain '.']`)
    })
})

describe('Relation.bind()', () => {
    const people = ty.relation({ name: 'string', age: 'int32' })
    const adults = people.filter(r => r.age.ge(18)).select({ name: true })

    it('replaces the placeholder with the source and keeps the ops above it', () => {
        const peopleTable = ty.table(['hr', 'people'], people.schema)
        const bound = adults.bind(people, peopleTable)
        const select = bound._op as SelectOp<any>
        const filter = select.source as FilterOp<any>
        expect(select.kind).toBe('select')
        expect(filter.kind).toBe('filter')
        expect(filter.source).toBe(peopleTable._op)
        expect(bound.schema).toEqual(adults.schema)
    })

    it('leaves the original relation unchanged', () => {
        adults.bind(people, ty.table('people', people.schema))
        const filter = (adults._op as SelectOp<any>).source as FilterOp<any>
        expect(filter.source).toBe(people._op)
    })

    it('accepts any kind of source', () => {
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const file = ty.csvFile('people.csv', people.schema)
        expect(() => adults.bind(people, rows)).not.toThrow()
        expect(() => adults.bind(people, file)).not.toThrow()
    })

    it('binds a placeholder that is the whole relation', () => {
        const peopleTable = ty.table('people', people.schema)
        expect(people.bind(people, peopleTable)._op).toBe(peopleTable._op)
    })

    it('rejects a source whose schema differs', () => {
        const wrong = ty.table('people', { name: 'string', age: 'int64' })
        expect(() => adults.bind(people, wrong as any)).toThrowErrorMatchingInlineSnapshot(
            `[Error: bind() source schema {name: string, age: int64} does not match placeholder schema {name: string, age: int32}]`
        )
    })

    it('rejects a placeholder that is not used in the relation', () => {
        const other = ty.relation({ name: 'string', age: 'int32' })
        expect(() => adults.bind(other, ty.table('people', people.schema)))
            .toThrowErrorMatchingInlineSnapshot(`[Error: bind() placeholder is not used in this relation]`)
    })

    it('rejects a placeholder that was not made by relation()', () => {
        const t = ty.table('people', people.schema)
        expect(() => adults.bind(t as any, t)).toThrowErrorMatchingInlineSnapshot(
            `[Error: bind() placeholder must be made by relation(), got an op of kind 'from']`
        )
    })
})

describe('ty.memTable()', () => {
    describe('with a schema', () => {
        const sch = { species: 'string', year: 'int32', seen: 'date' } as const

        it('accepts rows', () => {
            const t = ty.memTable([
                { species: 'Adelie', year: 2007, seen: '2007-11-10' },
                { species: 'Gentoo', year: null, seen: '2008-01-02' },
            ], sch)
            expect(t._op.columns).toEqual(['species', 'year', 'seen'])
            expect(t._op.rows).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
            expectTypeOf(t).toMatchTypeOf<ty.Relation<{ species: dt.DTString; year: dt.DTInt<32>; seen: dt.DTDate }>>()
        })

        it('accepts columns', () => {
            const t = ty.memTable({
                species: ['Adelie', 'Gentoo'],
                year: [2007, null],
                seen: ['2007-11-10', '2008-01-02'],
            }, sch)
            expect(t._op.rows).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
        })

        it('orders values by the schema, not the data', () => {
            const t = ty.memTable([{ seen: '2007-11-10', year: 2007, species: 'Adelie' }], sch)
            expect(t._op.rows).toEqual([['Adelie', 2007, '2007-11-10']])
        })

        it('accepts empty data', () => {
            const t = ty.memTable([], sch)
            expect(t._op.rows).toEqual([])
            expect(Object.keys(t.schema)).toEqual(['species', 'year', 'seen'])
        })

        it('rejects a value of the wrong JS type', () => {
            expect(() => ty.memTable([{ species: 'Adelie', year: 2007.5, seen: '2007-11-10' }], sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0, column 'year' must be an integer number for dtype 'int', got number 2007.5]`)
            expect(() => ty.memTable([{ species: 'Adelie', year: 2007, seen: 'Nov 10' }], sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0, column 'seen' must be an ISO date string 'YYYY-MM-DD' for dtype 'date', got string "Nov 10"]`)
            expect(() => ty.memTable([{ t: '2024-01-01' }] as any, { t: 'timestamp' } as const))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0, column 't' must be a valid Date for dtype 'timestamp', got string "2024-01-01"]`)
        })

        it('rejects null in a non-nullable column', () => {
            expect(() => ty.memTable([{ id: null }], { id: dt.DTInt(64, { nullable: false }) } as any))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0, column 'id' is null, but the column is not nullable]`)
        })

        it('rejects a column missing from the data', () => {
            expect(() => ty.memTable([{ species: 'Adelie', year: 2007 }] as any, sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0 is missing column 'seen']`)
            expect(() => ty.memTable({ species: ['Adelie'], year: [2007] } as any, sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() data is missing column 'seen' from the schema]`)
        })

        it('rejects a column that is not in the schema', () => {
            expect(() => ty.memTable([{ species: 'Adelie', year: 2007, seen: '2007-11-10', extra: 1 }] as any, sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 0 has column 'extra', which is not in the schema]`)
            expect(() => ty.memTable({ species: ['Adelie'], year: [2007], seen: ['2007-11-10'], extra: [1] } as any, sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() data has column 'extra', which is not in the schema]`)
        })

        it('rejects columns of different lengths', () => {
            expect(() => ty.memTable({ species: ['Adelie', 'Gentoo'], year: [2007], seen: ['2007-11-10'] } as any, sch))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() columns must all have the same length, but column 'year' has 1 values and an earlier column has 2]`)
        })
    })

    describe('without a schema', () => {
        it('infers dtypes with the same rules as lit()', () => {
            const t = ty.memTable([
                { species: 'Adelie', bill: 39.1, male: true, seen: new Date('2007-11-10T00:00:00Z') },
                { species: null, bill: 40, male: false, seen: new Date('2007-11-11T00:00:00Z') },
            ])
            expect(t.schema).toEqual({
                species: { typecode: 'string', nullable: true },
                bill: { typecode: 'float', size: 64, nullable: true },
                male: { typecode: 'boolean', nullable: true },
                seen: { typecode: 'timestamp', nullable: true },
            })
            expectTypeOf(t.schema).toEqualTypeOf<{
                species: dt.DTString
                bill: dt.DTFloat<64>
                male: dt.DTBoolean
                seen: dt.DTTimestamp
            }>()
        })

        it('infers dtypes from columns', () => {
            const t = ty.memTable({ species: ['Adelie', 'Gentoo'], bill: [39.1, null] })
            expect(t.schema).toEqual({
                species: { typecode: 'string', nullable: true },
                bill: { typecode: 'float', size: 64, nullable: true },
            })
            expect(t._op.rows).toEqual([['Adelie', 39.1], ['Gentoo', null]])
        })

        it('rejects empty data', () => {
            expect(() => ty.memTable([] as any)).toThrowErrorMatchingInlineSnapshot(`[Error: memTable() cannot infer a schema from empty data; pass a schema]`)
        })

        it('rejects a column of only nulls', () => {
            expect(() => ty.memTable([{ a: 1, b: null }]))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() column 'b' has only null values, so its dtype cannot be inferred; pass a schema]`)
        })

        it('rejects a column with mixed JS types', () => {
            expect(() => ty.memTable([{ a: 1 }, { a: 'x' }] as any))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() column 'a' mixes float and string values; pass a schema]`)
        })

        it('rejects rows with different columns', () => {
            expect(() => ty.memTable([{ a: 1 }, { b: 2 }] as any))
                .toThrowErrorMatchingInlineSnapshot(`[Error: memTable() row 1 has column 'b', which is not in row 0]`)
        })
    })

    it('gives each cell as a literal op typed by its column', () => {
        const t = ty.memTable([{ id: 1, name: null }], { id: 'int16', name: 'string' } as const)
        const [[id, name]] = t._op.literalRows() as [[ty.IVOp, ty.IVOp]]
        expect(id.kind).toBe('int_literal')
        expect(id.dtype()).toEqual({ typecode: 'int', size: 16, nullable: true })
        expect(name.kind).toBe('null_literal')
    })
})

describe('ty.csvFile()', () => {
    it('builds a Relation with the declared schema and options', () => {
        const t = ty.csvFile('data/penguins.csv', { species: 'string', year: 'int32' }, { delimiter: '\t', header: true })
        expect(t._op.kind).toBe('csv_file')
        expect(t._op.path).toBe('data/penguins.csv')
        expect(t._op.options).toEqual({ delimiter: '\t', header: true })
        expectTypeOf(t).toMatchTypeOf<ty.Relation<{ species: dt.DTString; year: dt.DTInt<32> }>>()
    })

    it('rejects an empty path', () => {
        expect(() => ty.csvFile('', { a: 'int32' }))
            .toThrowErrorMatchingInlineSnapshot(`[Error: csvFile() path must be a non-empty string, got ""]`)
    })

    it('rejects an empty schema', () => {
        expect(() => ty.csvFile('a.csv', {}))
            .toThrowErrorMatchingInlineSnapshot(`[Error: csvFile() requires at least one column]`)
    })
})
