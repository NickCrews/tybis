import { describe, expect, it } from 'vitest'
import { litOp, NullLiteral } from './lit.js'
import { CsvFile, MemTable, ParquetFile, UnboundRelation, unboundRelation } from './relation.js'
import { schema } from '../schema.js'

const sch = schema({ a: 'int32' })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('UnboundRelation', () => {
    it('rejects an empty id', () => {
        expect(() =>
            UnboundRelation.make({ id: '', schema: sch }),
        ).toThrowErrorMatchingInlineSnapshot(
            `[Error: A placeholder id must be a non-empty string, got ""]`,
        )
    })
})

describe('unboundRelation()', () => {
    it('normalizes the schema and gives each call its own random UUID', () => {
        const a = unboundRelation({ x: 'int32' })
        const b = unboundRelation({ x: 'int32' })
        expect(a.schema).toEqual(schema({ x: 'int32' }))
        expect(a.args.id).toMatch(UUID)
        expect(a.args.id).not.toBe(b.args.id)
    })

    it('takes an explicit id', () => {
        expect(unboundRelation({ x: 'int32' }, 'people').args.id).toBe('people')
    })
})

describe('MemTable', () => {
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

describe.each([
    ['csv_file', CsvFile],
    ['parquet_file', ParquetFile],
] as const)('%s', (kind, op) => {
    it('rejects an empty path', () => {
        expect(() => op.make({ path: '', schema: sch })).toThrow(
            `A ${kind} path must be a non-empty string, got ""`,
        )
    })

    it('rejects a schema with no columns', () => {
        expect(() => op.make({ path: 'a', schema: {} })).toThrow(
            `A ${kind} needs at least one column`,
        )
    })

    it('has no options arg when none is given', () => {
        expect('options' in op.make({ path: 'a', schema: sch }).args).toBe(false)
    })

    it('accepts backend options with identifier names and string, number or boolean values', () => {
        const backend = { duckdb: { a: 'x', b: -1, c: true }, postgres: { d: 1.5 } }
        expect(op.make({ path: 'a', schema: sch, options: { backend } }).args.options).toEqual({
            backend,
        })
    })

    it('rejects a backend option whose name is not an identifier', () => {
        expect(() =>
            op.make({ path: 'a', schema: sch, options: { backend: { duckdb: { 'x) --': 1 } } } }),
        ).toThrow(`The ${kind} duckdb option "x) --" must be named by an identifier`)
    })

    it('rejects a backend option value that is not a string, finite number or boolean', () => {
        for (const bad of [NaN, Infinity, null, {}]) {
            expect(() =>
                op.make({
                    path: 'a',
                    schema: sch,
                    options: { backend: { duckdb: { x: bad as never } } },
                }),
            ).toThrow(
                `The ${kind} duckdb option "x" must be a string, a finite number or a boolean`,
            )
        }
    })
})

describe('CsvFile', () => {
    it('keeps its portable options', () => {
        const options = { delimiter: '\t', header: true, nullString: 'NA' }
        expect(CsvFile.make({ path: 'a.csv', schema: sch, options }).args.options).toEqual(options)
    })
})
