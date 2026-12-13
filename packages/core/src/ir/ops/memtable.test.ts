import { describe, expect, it } from 'vitest'
import { DTCustom, DTInt } from '../datatype.js'
import type { IVOp } from '../ir.js'
import { litOp, NullLiteral } from './lit.js'
import { MemTable, type MemTableData, type MemTableOp } from './memtable.js'
import { schema } from '../schema.js'

/** `MemTable.make()` from JS values `data` and, if given, `sch`. */
const fromJs = (data: MemTableData['data'], sch?: MemTableData['schema']) =>
    MemTable.make(sch === undefined ? { data } : { data, schema: sch })

/** The JS values of a mem_table's cells: each literal's value, or null. */
function cellValues(op: MemTableOp): unknown[][] {
    return op.args.rows.map(row =>
        row.map(cell => (cell.kind === 'null_literal' ? null : (cell.args['value'] as unknown))),
    )
}

describe('MemTable.make() from JS values', () => {
    describe('with a schema', () => {
        const sch = { species: 'string', year: 'int32', seen: 'date' } as const

        it('accepts rows', () => {
            const op = fromJs(
                [
                    { species: 'Adelie', year: 2007, seen: '2007-11-10' },
                    { species: 'Gentoo', year: null, seen: '2008-01-02' },
                ],
                sch,
            )
            expect(Object.keys(op.schema)).toEqual(['species', 'year', 'seen'])
            expect(cellValues(op)).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
        })

        it('accepts columns', () => {
            const op = fromJs(
                {
                    species: ['Adelie', 'Gentoo'],
                    year: [2007, null],
                    seen: ['2007-11-10', '2008-01-02'],
                },
                sch,
            )
            expect(cellValues(op)).toEqual([
                ['Adelie', 2007, '2007-11-10'],
                ['Gentoo', null, '2008-01-02'],
            ])
        })

        it('orders values by the schema, not the data', () => {
            const op = fromJs([{ seen: '2007-11-10', year: 2007, species: 'Adelie' }], sch)
            expect(cellValues(op)).toEqual([['Adelie', 2007, '2007-11-10']])
        })

        it('accepts empty data', () => {
            const op = fromJs([], sch)
            expect(cellValues(op)).toEqual([])
            expect(Object.keys(op.schema)).toEqual(['species', 'year', 'seen'])
        })

        it('rejects a value of the wrong JS type', () => {
            expect(() =>
                fromJs([{ species: 'Adelie', year: 2007.5, seen: '2007-11-10' }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'year' must be an integer number for dtype 'int', got number 2007.5]`,
            )
            expect(() =>
                fromJs([{ species: 'Adelie', year: 2007, seen: 'Nov 10' }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'seen' must be an ISO date string 'YYYY-MM-DD' for dtype 'date', got string "Nov 10"]`,
            )
            expect(() =>
                fromJs([{ t: '2024-01-01' }], { t: 'timestamp' }),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 't' must be a valid Date for dtype 'timestamp', got string "2024-01-01"]`,
            )
        })

        it('rejects null in a non-nullable column', () => {
            expect(() =>
                fromJs([{ id: null }], { id: DTInt(64, { nullable: false }) }),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0, column 'id' is null, but the column is not nullable]`,
            )
        })

        it('rejects a column with a custom dtype', () => {
            expect(() => fromJs([{ g: 'x' }], { g: DTCustom('geometry') })).toThrow(
                "memTable() column 'g' has a custom dtype",
            )
        })

        it('rejects a column missing from the data', () => {
            expect(() =>
                fromJs([{ species: 'Adelie', year: 2007 }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0 is missing column 'seen']`,
            )
            expect(() =>
                fromJs({ species: ['Adelie'], year: [2007] }, sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() data is missing column 'seen' from the schema]`,
            )
        })

        it('rejects a column that is not in the schema', () => {
            expect(() =>
                fromJs([{ species: 'Adelie', year: 2007, seen: '2007-11-10', extra: 1 }], sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 0 has column 'extra', which is not in the schema]`,
            )
            expect(() =>
                fromJs(
                    { species: ['Adelie'], year: [2007], seen: ['2007-11-10'], extra: [1] },
                    sch,
                ),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() data has column 'extra', which is not in the schema]`,
            )
        })

        it('rejects columns of different lengths', () => {
            expect(() =>
                fromJs({ species: ['Adelie', 'Gentoo'], year: [2007], seen: ['2007-11-10'] }, sch),
            ).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() columns must all have the same length, but column 'year' has 1 values and an earlier column has 2]`,
            )
        })

        it('rejects an empty schema', () => {
            expect(() => fromJs([], {})).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() requires at least one column]`,
            )
        })
    })

    describe('without a schema', () => {
        it('infers dtypes with the same rules as lit()', () => {
            const op = fromJs([
                {
                    species: 'Adelie',
                    bill: 39.1,
                    male: true,
                    seen: new Date('2007-11-10T00:00:00Z'),
                },
                { species: null, bill: 40, male: false, seen: new Date('2007-11-11T00:00:00Z') },
            ])
            expect(op.schema).toEqual({
                species: { typecode: 'string', nullable: true },
                bill: { typecode: 'float', size: 64, nullable: true },
                male: { typecode: 'boolean', nullable: true },
                seen: { typecode: 'timestamp', nullable: true },
            })
        })

        it('infers dtypes from columns', () => {
            const op = fromJs({ species: ['Adelie', 'Gentoo'], bill: [39.1, null] })
            expect(op.schema).toEqual({
                species: { typecode: 'string', nullable: true },
                bill: { typecode: 'float', size: 64, nullable: true },
            })
            expect(cellValues(op)).toEqual([
                ['Adelie', 39.1],
                ['Gentoo', null],
            ])
        })

        it('rejects empty data', () => {
            expect(() => fromJs([])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() cannot infer a schema from empty data; pass a schema]`,
            )
        })

        it('rejects a column of only nulls', () => {
            expect(() => fromJs([{ a: 1, b: null }])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() column 'b' has only null values, so its dtype cannot be inferred; pass a schema]`,
            )
        })

        it('rejects a column with mixed JS types', () => {
            expect(() => fromJs([{ a: 1 }, { a: 'x' }])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() column 'a' mixes float and string values; pass a schema]`,
            )
        })

        it('rejects a value whose dtype cannot be inferred', () => {
            expect(() => fromJs([{ a: {} }])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() column 'a' has a value of JS type object, whose dtype cannot be inferred; pass a schema]`,
            )
        })

        it('rejects rows with different columns', () => {
            expect(() => fromJs([{ a: 1 }, { b: 2 }])).toThrowErrorMatchingInlineSnapshot(
                `[Error: memTable() row 1 has column 'b', which is not in row 0]`,
            )
        })
    })

    it('stores each cell as a literal op typed by its column', () => {
        const op = fromJs([{ id: 1, name: null }], { id: 'int16', name: 'string' })
        const [[id, name]] = op.args.rows as [[IVOp, IVOp]]
        expect(id.kind).toBe('int_literal')
        expect(id.dtype).toEqual({ typecode: 'int', size: 16, nullable: true })
        expect(name.kind).toBe('null_literal')
    })

    it('stores timestamps as ISO strings, so the node survives JSON', () => {
        const op = fromJs([{ ts: new Date('2024-01-02T03:04:05.123Z') }])
        expect(cellValues(op)).toEqual([['2024-01-02T03:04:05.123Z']])
        expect(JSON.parse(JSON.stringify(op))).toEqual(op)
    })
})

describe('MemTable.make() from stored args', () => {
    const sch = schema({ a: 'int32' })

    it('rejects a schema with no columns', () => {
        expect(() => MemTable.make({ schema: {}, rows: [] })).toThrowErrorMatchingInlineSnapshot(
            `[Error: A mem_table needs at least one column]`,
        )
    })

    it('rejects a row with the wrong number of cells', () => {
        expect(() =>
            MemTable.make({ schema: sch, rows: [[litOp(1, 'int32'), litOp(2, 'int32')]] }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: mem_table row 0 has 2 values but the schema has 1 columns]`,
        )
    })

    it("rejects a literal of another dtype than its column's, and accepts a null literal", () => {
        expect(() =>
            MemTable.make({ schema: sch, rows: [[litOp('x')]] }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: mem_table row 0, column 'a' is a string literal, but the column is int]`,
        )
        expect(() => MemTable.make({ schema: sch, rows: [[NullLiteral.make({})]] })).not.toThrow()
    })
})
