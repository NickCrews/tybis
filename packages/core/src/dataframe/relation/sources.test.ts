import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import * as dt from '../../ir/datatype.js'
import type { FilterOp, JoinOp, SelectOp } from '../../ir/ops/relation.js'

/** The JS values of a memTable's cells: each literal's value, or null. */
function cellValues(rel: { _op: ty.IROp }): unknown[][] {
    const rows = rel._op.args['rows'] as readonly (readonly ty.IVOp[])[]
    return rows.map(row =>
        row.map(cell => (cell.kind === 'null_literal' ? null : (cell.args['value'] as unknown))),
    )
}

describe('ty.relation()', () => {
    it('builds a Relation with the declared schema and no storage', () => {
        const people = ty.relation({ name: 'string', age: 'int32' })
        expect(people.schema).toEqual({
            name: { typecode: 'string', nullable: true },
            age: { typecode: 'int', size: 32, nullable: true },
        })
        expect(people._op.kind).toBe('unbound_relation')
        expectTypeOf(people).toMatchTypeOf<ty.Relation<{ name: dt.DTString; age: dt.DTInt<32> }>>()
    })

    it('gives each placeholder its own UUID, even for the same schema', () => {
        const a = ty.relation({ x: 'int32' })
        const b = ty.relation({ x: 'int32' })
        expect(a._op.args['id']).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        )
        expect(a._op.args['id']).not.toBe(b._op.args['id'])
    })

    it('rejects an empty id', () => {
        expect(() => ty.ops.UnboundRelation.make({ id: '', schema: {} })).toThrow(
            'A placeholder id must be a non-empty string, got ""',
        )
    })
})

/** A copy of `rel` made through JSON, as if stored and read back: no node is shared with `rel`. */
function viaJson<S extends ty.Schema, R extends string>(rel: ty.Relation<S, R>): ty.Relation<S, R> {
    return new ty.Relation(JSON.parse(JSON.stringify(rel._op)) as ty.IROp) as ty.Relation<S, R>
}

describe('ty.replace()', () => {
    const people = ty.relation({ name: 'string', age: 'int32' })
    const adults = people.filter(r => r.age.ge(18)).select({ name: true })

    it('replaces the old relation and keeps the ops above it', () => {
        const peopleTable = ty.table(['hr', 'people'], people.schema)
        const replaced = ty.replace(adults, [[people, peopleTable]])
        const select = replaced._op as SelectOp
        const filter = select.args.source as FilterOp
        expect(select.kind).toBe('select')
        expect(filter.kind).toBe('filter')
        expect(filter.args.source).toBe(peopleTable._op)
        expect(replaced.schema).toEqual(adults.schema)
    })

    it('leaves the original relation unchanged', () => {
        ty.replace(adults, [[people, ty.table('people', people.schema)]])
        const filter = (adults._op as SelectOp).args.source as FilterOp
        expect(filter.args.source).toBe(people._op)
    })

    it('accepts any kind of new relation', () => {
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const file = ty.csvFile('people.csv', people.schema)
        expect(() => ty.replace(adults, [[people, rows]])).not.toThrow()
        expect(() => ty.replace(adults, [[people, file]])).not.toThrow()
    })

    it('replaces several relations with different schemas in one call', () => {
        const pets = ty.relation({ species: 'string' })
        const petsTable = ty.table('pets', pets.schema)
        const peopleRows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        expect(ty.replace(adults, [[people, peopleRows]])._op).not.toBe(adults._op)
        expect(ty.replace(pets, [[pets, petsTable]])._op).toBe(petsTable._op)
        // Only one of these is used in `adults`, so the other is rejected.
        expect(() =>
            ty.replace(adults, [
                [people, peopleRows],
                [pets, petsTable],
            ]),
        ).toThrow(
            /^replace\(\) got 1 relation\(s\) that are not in this relation: relation\(\) placeholder \{species\} with id [0-9a-f-]{36}$/,
        )
    })

    it('replaces two placeholders with the same schema on the two sides of a join', () => {
        const a = ty.relation({ id: 'int32' })
        const b = ty.relation({ id: 'int32' })
        const j = a.join(b, (l, r) => l.id.eq(r.id))
        const aRows = ty.memTable([{ id: 1 }], a.schema)
        const bRows = ty.memTable([{ id: 2 }], b.schema)
        const replaced = ty.replace(j, [
            [a, aRows],
            [b, bRows],
        ])._op as JoinOp
        expect(replaced.args.left).toBe(aRows._op)
        expect(replaced.args.right).toBe(bRows._op)
        // Replacing only one side leaves the other placeholder in place.
        const half = ty.replace(j, [[a, aRows]])._op as JoinOp
        expect(half.args.left).toBe(aRows._op)
        expect(half.args.right).toBe(b._op)
    })

    it('replaces a placeholder that both sides of a self-join read with one shared node', () => {
        const a = ty.relation({ id: 'int32' })
        const filtered = a.filter(r => r.id.gt(0))
        const j = filtered.join(filtered, (l, r) => l.id.eq(r.id))
        const replaced = ty.replace(j, [[a, ty.memTable([{ id: 1 }], a.schema)]])._op as JoinOp
        expect(replaced.args.left).toBe(replaced.args.right)
    })

    it('replaces a placeholder inside a scalar subquery', () => {
        const limits = ty.relation({ max_age: 'int32' })
        const q = people.filter(r => r.age.le(limits.agg(r => ({ m: r.max_age.max() })).asScalar()))
        const limitRows = ty.memTable([{ max_age: 65 }], limits.schema)
        const replaced = ty.replace(q, [
            [people, ty.table('people', people.schema)],
            [limits, limitRows],
        ])
        expect(JSON.stringify(replaced._op)).not.toContain('"unbound_relation"')
    })

    it('finds a placeholder by its id in a copy read back from JSON', () => {
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const select = ty.replace(viaJson(adults), [[people, rows]])._op as SelectOp
        expect((select.args.source as FilterOp).args.source).toBe(rows._op)
    })

    it('replaces both copies of a placeholder that a self-join shared before JSON', () => {
        const j = viaJson(people.join(people, (l, r) => l.name.eq(r.name)))
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const replaced = ty.replace(j, [[people, rows]])._op as JoinOp
        expect(replaced.args.left).toBe(rows._op)
        expect(replaced.args.right).toBe(rows._op)
    })

    it('finds a table by its path, not by identity', () => {
        const q = ty.table(['hr', 'people'], people.schema).filter(r => r.age.ge(18))
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const sameTable = ty.table(['hr', 'people'], people.schema)
        const filter = ty.replace(viaJson(q), [[sameTable, rows]])._op as FilterOp
        expect(filter.args.source).toBe(rows._op)
    })

    it('does not match a table with another path', () => {
        const q = ty.table(['hr', 'people'], people.schema)
        expect(() =>
            ty.replace(q, [[ty.table('people', people.schema), ty.memTable([], people.schema)]]),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() got 1 relation(s) that are not in this relation: table people]`,
        )
    })

    it('rejects a table whose path matches but whose schema differs', () => {
        const q = ty.table('people', { name: 'string' })
        expect(() =>
            ty.replace(q, [
                [ty.table('people', people.schema), ty.memTable([], people.schema)],
            ] as any),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() old table people has schema {name: string, age: int32}, but in this relation it has {name: string}]`,
        )
    })

    it('replaces a relation that is not a placeholder or a table by identity', () => {
        const adultsRows = ty.memTable([{ name: 'Ann' }], adults.schema)
        expect(ty.replace(adults, [[adults, adultsRows]])._op).toBe(adultsRows._op)
        const equalCopy = people.filter(r => r.age.ge(18)).select({ name: true })
        expect(() => ty.replace(adults, [[equalCopy, adultsRows]])).toThrow(
            /not in this relation: relation with columns \{name\}/,
        )
    })

    it('replaces a relation that is not a placeholder', () => {
        const peopleTable = ty.table('people', people.schema)
        const q = peopleTable.filter(r => r.age.ge(18))
        const rows = ty.memTable([{ name: 'Ann', age: 30 }], people.schema)
        const filter = ty.replace(q, [[peopleTable, rows]])._op as FilterOp
        expect(filter.args.source).toBe(rows._op)
    })

    it('replaces the whole relation', () => {
        const peopleTable = ty.table('people', people.schema)
        expect(ty.replace(people, [[people, peopleTable]])._op).toBe(peopleTable._op)
    })

    it('rejects a new relation whose schema differs', () => {
        const wrong = ty.table('people', { name: 'string', age: 'int64' })
        expect(() =>
            ty.replace(adults, [[people, wrong as any]]),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: replace() new schema {name: string, age: int64} does not match old schema {name: string, age: int32}]`,
        )
    })

    it('rejects an old relation that is not used', () => {
        const other = ty.relation({ name: 'string', age: 'int32' })
        expect(() => ty.replace(adults, [[other, ty.table('people', people.schema)]])).toThrow(
            /^replace\(\) got 1 relation\(s\) that are not in this relation: relation\(\) placeholder \{name, age\} with id [0-9a-f-]{36}$/,
        )
    })

    it('rejects the same old relation twice', () => {
        const t = ty.table('people', people.schema)
        expect(() =>
            ty.replace(adults, [
                [people, t],
                [people, t],
            ]),
        ).toThrow(
            /^replace\(\) got relation\(\) placeholder \{name, age\} with id [0-9a-f-]{36} to replace twice$/,
        )
    })
})

describe('ty.canonicalIds()', () => {
    const build = () => {
        const a = ty.relation({ id: 'int32' })
        const b = ty.relation({ id: 'int32' })
        return a
            .join(b, (l, r) => l.id.eq(r.id), { suffix: '_b' })
            .join(a, (l, r) => l.id.eq(r.id), { suffix: '_a' })
    }

    it('gives two queries built the same way the same JSON', () => {
        expect(JSON.stringify(build()._op)).not.toBe(JSON.stringify(build()._op))
        expect(JSON.stringify(ty.canonicalIds(build())._op)).toBe(
            JSON.stringify(ty.canonicalIds(build())._op),
        )
    })

    it('numbers placeholders in the order a walk first reaches them, one id per placeholder', () => {
        const ids: string[] = []
        const walk = (node: unknown): void => {
            if (ty.isROp(node) && node.kind === 'unbound_relation')
                ids.push(node.args['id'] as string)
            if (node && typeof node === 'object') Object.values(node).forEach(walk)
        }
        walk(ty.canonicalIds(build())._op)
        expect(ids).toEqual(['$0', '$1', '$0'])
    })

    it('keeps a relation without placeholders as the same node', () => {
        const t = ty.table('t', { a: 'int32' }).filter(r => r.a.gt(0))
        expect(ty.canonicalIds(t)._op).toBe(t._op)
    })

    it('keeps the placeholders replaceable by their new ids', () => {
        const people = ty.relation({ name: 'string' })
        const canonical = ty.canonicalIds(people.filter(r => r.name.eq('Ann')))
        const placeholder = new ty.Relation(
            (canonical._op as FilterOp).args.source,
        ) as typeof people
        const rows = ty.memTable([{ name: 'Ann' }], people.schema)
        const replaced = ty.replace(canonical, [[placeholder, rows]])
        expect((replaced._op as FilterOp).args.source).toBe(rows._op)
    })
})

describe('ty.memTable()', () => {
    describe('with a schema', () => {
        const sch = { species: 'string', year: 'int32', seen: 'date' } as const

        it('accepts rows', () => {
            const t = ty.memTable(
                [
                    { species: 'Adelie', year: 2007, seen: '2007-11-10' },
                    { species: 'Gentoo', year: null, seen: '2008-01-02' },
                ],
                sch,
            )
            expect(Object.keys(t.schema)).toEqual(['species', 'year', 'seen'])
            expect(cellValues(t)).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
            expectTypeOf(t).toMatchTypeOf<
                ty.Relation<{ species: dt.DTString; year: dt.DTInt<32>; seen: dt.DTDate }>
            >()
        })

        it('accepts columns', () => {
            const t = ty.memTable(
                {
                    species: ['Adelie', 'Gentoo'],
                    year: [2007, null],
                    seen: ['2007-11-10', '2008-01-02'],
                },
                sch,
            )
            expect(cellValues(t)).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
        })

        it('orders values by the schema, not the data', () => {
            const t = ty.memTable([{ seen: '2007-11-10', year: 2007, species: 'Adelie' }], sch)
            expect(cellValues(t)).toEqual([['Adelie', 2007, '2007-11-10']])
        })

        it('accepts empty data', () => {
            const t = ty.memTable([], sch)
            expect(cellValues(t)).toEqual([])
            expect(Object.keys(t.schema)).toEqual(['species', 'year', 'seen'])
        })

        it('rejects a value of the wrong JS type', () => {
            expect(() =>
                ty.memTable([{ species: 'Adelie', year: 2007.5, seen: '2007-11-10' }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'year' must be an integer number for dtype 'int', got number 2007.5]`,
            )
            expect(() =>
                ty.memTable([{ species: 'Adelie', year: 2007, seen: 'Nov 10' }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'seen' must be an ISO date string 'YYYY-MM-DD' for dtype 'date', got string "Nov 10"]`,
            )
            expect(() =>
                ty.memTable([{ t: '2024-01-01' }] as any, { t: 'timestamp' } as const),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 't' must be a valid Date for dtype 'timestamp', got string "2024-01-01"]`,
            )
        })

        it('rejects null in a non-nullable column', () => {
            expect(() =>
                ty.memTable([{ id: null }], { id: dt.DTInt(64, { nullable: false }) } as any),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'id' is null, but the column is not nullable]`,
            )
        })

        it('rejects a column missing from the data', () => {
            expect(() =>
                ty.memTable([{ species: 'Adelie', year: 2007 }] as any, sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0 is missing column 'seen']`,
            )
            expect(() =>
                ty.memTable({ species: ['Adelie'], year: [2007] } as any, sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() data is missing column 'seen' from the schema]`,
            )
        })

        it('rejects a column that is not in the schema', () => {
            expect(() =>
                ty.memTable(
                    [{ species: 'Adelie', year: 2007, seen: '2007-11-10', extra: 1 }] as any,
                    sch,
                ),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0 has column 'extra', which is not in the schema]`,
            )
            expect(() =>
                ty.memTable(
                    { species: ['Adelie'], year: [2007], seen: ['2007-11-10'], extra: [1] } as any,
                    sch,
                ),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() data has column 'extra', which is not in the schema]`,
            )
        })

        it('rejects columns of different lengths', () => {
            expect(() =>
                ty.memTable(
                    { species: ['Adelie', 'Gentoo'], year: [2007], seen: ['2007-11-10'] } as any,
                    sch,
                ),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() columns must all have the same length, but column 'year' has 1 values and an earlier column has 2]`,
            )
        })
    })

    describe('without a schema', () => {
        it('infers dtypes with the same rules as lit()', () => {
            const t = ty.memTable([
                {
                    species: 'Adelie',
                    bill: 39.1,
                    male: true,
                    seen: new Date('2007-11-10T00:00:00Z'),
                },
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
            expect(cellValues(t)).toEqual([
                ['Adelie', 39.1],
                ['Gentoo', null],
            ])
        })

        it('rejects empty data', () => {
            expect(() => ty.memTable([] as any)).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() cannot infer a schema from empty data; pass a schema]`,
            )
        })

        it('rejects a column of only nulls', () => {
            expect(() => ty.memTable([{ a: 1, b: null }])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() column 'b' has only null values, so its dtype cannot be inferred; pass a schema]`,
            )
        })

        it('rejects a column with mixed JS types', () => {
            expect(() =>
                ty.memTable([{ a: 1 }, { a: 'x' }] as any),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() column 'a' mixes float and string values; pass a schema]`,
            )
        })

        it('rejects rows with different columns', () => {
            expect(() =>
                ty.memTable([{ a: 1 }, { b: 2 }] as any),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 1 has column 'b', which is not in row 0]`,
            )
        })
    })

    it('stores each cell as a literal op typed by its column', () => {
        const t = ty.memTable([{ id: 1, name: null }], { id: 'int16', name: 'string' } as const)
        const [[id, name]] = t._op.args.rows as [[ty.IVOp, ty.IVOp]]
        expect(id.kind).toBe('int_literal')
        expect(id.dtype).toEqual({ typecode: 'int', size: 16, nullable: true })
        expect(name.kind).toBe('null_literal')
    })

    it('stores timestamps as ISO strings, so the node survives JSON', () => {
        const t = ty.memTable([{ ts: new Date('2024-01-02T03:04:05.123Z') }])
        expect(cellValues(t)).toEqual([['2024-01-02T03:04:05.123Z']])
        expect(JSON.parse(JSON.stringify(t._op))).toEqual(t._op)
    })
})

describe('ty.csvFile()', () => {
    it('builds a Relation with the declared schema and options', () => {
        const t = ty.csvFile(
            'data/penguins.csv',
            { species: 'string', year: 'int32' },
            { delimiter: '\t', header: true },
        )
        expect(t._op.kind).toBe('csv_file')
        expect(t._op.args.path).toBe('data/penguins.csv')
        expect(t._op.args.options).toEqual({ delimiter: '\t', header: true })
        expectTypeOf(t).toMatchTypeOf<ty.Relation<{ species: dt.DTString; year: dt.DTInt<32> }>>()
    })

    it('rejects an empty path', () => {
        expect(() => ty.csvFile('', { a: 'int32' })).toThrowErrorMatchingInlineSnapshot(
            `[Error: A csv_file path must be a non-empty string, got ""]`,
        )
    })

    it('rejects an empty schema', () => {
        expect(() => ty.csvFile('a.csv', {})).toThrowErrorMatchingInlineSnapshot(
            `[Error: A csv_file needs at least one column]`,
        )
    })

    it('has no options arg when no options are given', () => {
        expect('options' in ty.csvFile('a.csv', { a: 'int32' })._op.args).toBe(false)
    })

    it('rejects a backend option whose name is not an identifier', () => {
        expect(() =>
            ty.csvFile('a.csv', { a: 'int32' }, { backend: { duckdb: { 'x) --': 1 } } }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: The csv_file duckdb option "x) --" must be named by an identifier]`,
        )
    })

    it('rejects a backend option value that is not a string, finite number or boolean', () => {
        expect(() =>
            ty.csvFile('a.csv', { a: 'int32' }, { backend: { duckdb: { x: NaN } } }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: The csv_file duckdb option "x" must be a string, a finite number or a boolean, got NaN]`,
        )
    })
})

describe('ty.parquetFile()', () => {
    it('checks backend options like csvFile()', () => {
        expect(() =>
            ty.parquetFile('a.parquet', { a: 'int32' }, { backend: { duckdb: { 'a b': true } } }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: The parquet_file duckdb option "a b" must be named by an identifier]`,
        )
    })

    it('builds a Relation with the declared schema', () => {
        const t = ty.parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
        expect(t._op.kind).toBe('parquet_file')
        expect(t._op.args.path).toBe('data/penguins.parquet')
        expectTypeOf(t).toMatchTypeOf<ty.Relation<{ species: dt.DTString; year: dt.DTInt<32> }>>()
    })

    it('rejects an empty path', () => {
        expect(() => ty.parquetFile('', { a: 'int32' })).toThrowErrorMatchingInlineSnapshot(
            `[Error: A parquet_file path must be a non-empty string, got ""]`,
        )
    })

    it('rejects an empty schema', () => {
        expect(() => ty.parquetFile('a.parquet', {})).toThrowErrorMatchingInlineSnapshot(
            `[Error: A parquet_file needs at least one column]`,
        )
    })
})
