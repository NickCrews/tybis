import {
    inferDtypeFromJs,
    type DataType,
    type InferDtypeFromJs,
    type InferrableJsType,
    type IntervalValue,
    type JSTypeFromDtype,
} from '../datatype.js'
import { defineROp, type IVOp, type ROpDef, type ROpNode } from '../ir.js'
import { registerDefaultOp, type OpSet } from '../opset.js'
import { schema, type IntoSchema, type Schema, type SchemaToJS } from '../schema.js'
import { litOp, NullLiteral } from './lit.js'
import * as arg from '../args.js'

// Forces TS to display a computed type as a flat object literal in IDE hovers.
type Prettify<T> = { [K in keyof T]: T[K] } & {}

/** Rows of JS values matching schema `S`, eg `[{ a: 1, b: 'x' }]`. */
export type MemTableRows<S extends Schema> = readonly SchemaToJS<S>[]
/** Columns of JS values matching schema `S`, eg `{ a: [1, 2], b: ['x', 'y'] }`. */
export type MemTableColumns<S extends Schema> = {
    readonly [K in keyof S]: readonly JSTypeFromDtype<S[K]>[]
}

/**
 * The schema `memTable()` infers from a record of JS values.
 * `keyof R & string` keeps the mapped type from distributing when `R` is a union
 * of row types, so `{ a: 'x' } | { a: null }` gives one schema `{ a: DTString }`.
 */
export type InferSchemaFromJs<R extends Record<string, InferrableJsType>> = Prettify<{
    [K in keyof R & string]: InferDtypeFromJs<Exclude<R[K], null>>
}>

/** The row type of an object of column arrays `C`. */
export type ColumnsRow<C extends Record<string, readonly InferrableJsType[]>> = {
    [K in keyof C]: C[K][number]
}

/** The args a `mem_table` node stores: one literal op per cell, in the schema's column order. */
export type MemTableArgs = { schema: Schema; rows: readonly (readonly IVOp[])[] }

/**
 * JS values for {@link MemTable}: an array of row objects or an object of column arrays, and
 * optionally the schema, which is inferred from the values when absent.
 */
export type MemTableData = {
    data: readonly Record<string, unknown>[] | Record<string, readonly unknown[]>
    schema?: IntoSchema
}

export type MemTableOp = ROpNode<'mem_table', MemTableArgs>

/**
 * Rows held in the IR: each row is one literal op per column of `schema`, in its order.
 * A cell is a literal of the column's dtype, or a null literal.
 */
const MemTableDef = defineROp({
    kind: 'mem_table',
    args: arg.object({
        schema: arg.schema(),
        rows: arg.array(arg.array(arg.vop())),
    }) as arg.ArgSchema<MemTableArgs>,
    schema: (a: MemTableArgs) => {
        const columns = Object.keys(a.schema)
        if (columns.length === 0) {
            throw new Error('A mem_table needs at least one column')
        }
        a.rows.forEach((row, i) => {
            if (row.length !== columns.length) {
                throw new Error(
                    `mem_table row ${i} has ${row.length} values but the schema has ${columns.length} columns`,
                )
            }
            row.forEach((cell, j) => {
                const want = a.schema[columns[j]!]!.typecode
                const got = cell.dtype.typecode
                if (got !== want && got !== 'null') {
                    throw new Error(
                        `mem_table row ${i}, column '${columns[j]}' is a ${got} literal, but the column is ${want}`,
                    )
                }
            })
        })
        return a.schema
    },
})

/**
 * Make a `mem_table` node from its stored args, or from JS values.
 *
 * ```ts
 * MemTable.make({ data: [{ a: 1, b: 'x' }], schema: { a: 'int32', b: 'string' } })
 * MemTable.make({ data: { a: [1, 2], b: ['x', 'y'] } })  // { a: float64, b: string }
 * MemTable.make({ schema, rows: [[litOp(1, 'int32'), litOp('x')]] })
 * ```
 *
 * From JS values, each value must be `null` or the JS type for its column's dtype (see
 * `JSTypeFromDtype`), and becomes one literal op. Without a schema, each column's dtype is
 * inferred like `lit()` infers one; inference throws for empty data, a column of only nulls,
 * and a column that mixes JS types.
 */
export interface MemTableDefinition extends ROpDef<'mem_table', MemTableArgs> {
    make(input: MemTableData, ops?: OpSet): MemTableOp
    make(args: MemTableArgs, ops?: OpSet): MemTableOp
}

export const MemTable: MemTableDefinition = {
    ...MemTableDef,
    make(input: MemTableData | MemTableArgs, ops?: OpSet): MemTableOp {
        const args = 'data' in input ? argsFromJs(input.data, input.schema) : input
        return MemTableDef.make(args, ops)
    },
}
// The default op set holds the definition that `defineROp` made; replace it with this one,
// whose `make` also accepts JS values.
registerDefaultOp(MemTable)

function argsFromJs(data: MemTableData['data'], sch: IntoSchema | undefined): MemTableArgs {
    const columnArrays = Array.isArray(data)
        ? rowsToColumns(
              data as readonly Record<string, unknown>[],
              sch === undefined ? undefined : Object.keys(sch),
          )
        : checkColumns(data as Record<string, readonly unknown[]>)
    const finalSchema: Schema = sch === undefined ? inferSchema(columnArrays) : schema(sch)

    const names = Object.keys(finalSchema)
    if (names.length === 0) {
        throw new Error('memTable() requires at least one column')
    }
    for (const name of Object.keys(columnArrays)) {
        if (!(name in finalSchema)) {
            throw new Error(`memTable() data has column '${name}', which is not in the schema`)
        }
    }
    for (const name of names) {
        if (!(name in columnArrays)) {
            throw new Error(`memTable() data is missing column '${name}' from the schema`)
        }
        if (finalSchema[name]!.typecode === 'custom') {
            throw new Error(
                `memTable() column '${name}' has a custom dtype, which has no JS value representation`,
            )
        }
    }
    const nRows = columnArrays[names[0]!]!.length
    const rows: IVOp[][] = []
    for (let i = 0; i < nRows; i++) {
        rows.push(
            names.map(name => {
                const value = columnArrays[name]![i]
                const dtype = finalSchema[name]!
                checkCellValue(value, dtype, `memTable() row ${i}, column '${name}'`)
                if (value === null) return NullLiteral.make({})
                if (dtype.typecode === 'interval') {
                    // litOp takes interval parts, which name the micros `microseconds`.
                    const { months, days, micros } = value as IntervalValue
                    return litOp({ months, days, microseconds: micros }, dtype) as IVOp
                }
                return litOp(value as never, dtype) as IVOp
            }),
        )
    }
    return { schema: finalSchema, rows }
}

function rowsToColumns(
    rows: readonly Record<string, unknown>[],
    schemaNames: string[] | undefined,
): Record<string, unknown[]> {
    const names = schemaNames ?? (rows.length > 0 ? Object.keys(rows[0]!) : [])
    const out: Record<string, unknown[]> = Object.fromEntries(names.map(n => [n, []]))
    rows.forEach((row, i) => {
        for (const key of Object.keys(row)) {
            if (!(key in out)) {
                const expected = schemaNames ? 'the schema' : 'row 0'
                throw new Error(
                    `memTable() row ${i} has column '${key}', which is not in ${expected}`,
                )
            }
        }
        for (const name of names) {
            if (!(name in row)) {
                throw new Error(`memTable() row ${i} is missing column '${name}'`)
            }
            out[name]!.push(row[name])
        }
    })
    return out
}

function checkColumns(
    columns: Record<string, readonly unknown[]>,
): Record<string, readonly unknown[]> {
    let length: number | undefined
    for (const [name, values] of Object.entries(columns)) {
        if (!Array.isArray(values)) {
            throw new Error(`memTable() column '${name}' must be an array, got ${typeof values}`)
        }
        if (length === undefined) {
            length = values.length
        } else if (values.length !== length) {
            throw new Error(
                `memTable() columns must all have the same length, but column '${name}' has ${values.length} values and an earlier column has ${length}`,
            )
        }
    }
    return columns
}

function inferSchema(columns: Record<string, readonly unknown[]>): Schema {
    const names = Object.keys(columns)
    if (names.length === 0 || columns[names[0]!]!.length === 0) {
        throw new Error('memTable() cannot infer a schema from empty data; pass a schema')
    }
    const out: Record<string, DataType> = {}
    for (const name of names) {
        let inferred: DataType | undefined
        for (const value of columns[name]!) {
            if (value === null) continue
            const dtype = inferDtypeFromJsChecked(value, name)
            if (inferred && inferred.typecode !== dtype.typecode) {
                throw new Error(
                    `memTable() column '${name}' mixes ${inferred.typecode} and ${dtype.typecode} values; pass a schema`,
                )
            }
            inferred = dtype
        }
        if (!inferred) {
            throw new Error(
                `memTable() column '${name}' has only null values, so its dtype cannot be inferred; pass a schema`,
            )
        }
        out[name] = inferred
    }
    return out
}

function inferDtypeFromJsChecked(value: unknown, column: string): DataType {
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value instanceof Date
    ) {
        return inferDtypeFromJs(value)
    }
    throw new Error(
        `memTable() column '${column}' has a value of JS type ${typeof value}, whose dtype cannot be inferred; pass a schema`,
    )
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** Throw unless `value` is null or the JS type {@link JSTypeFromDtype} gives for `dtype`. */
function checkCellValue(value: unknown, dtype: DataType, where: string): void {
    if (value === null) {
        if (!dtype.nullable) {
            throw new Error(`${where} is null, but the column is not nullable`)
        }
        return
    }
    const fail = (expected: string): never => {
        throw new Error(
            `${where} must be ${expected} for dtype '${dtype.typecode}', got ${describeValue(value)}`,
        )
    }
    switch (dtype.typecode) {
        case 'null':
            return fail('null')
        case 'string':
        case 'uuid':
            if (typeof value !== 'string') fail('a string')
            return
        case 'interval': {
            const v = value as Partial<Record<string, unknown>>
            const ok =
                typeof value === 'object' &&
                Object.keys(v).sort().join() === 'days,micros,months' &&
                Object.values(v).every(n => Number.isInteger(n))
            if (!ok) fail('{ months, days, micros } of integers')
            return
        }
        case 'boolean':
            if (typeof value !== 'boolean') fail('a boolean')
            return
        case 'int':
            if (typeof value !== 'number' || !Number.isInteger(value)) fail('an integer number')
            return
        case 'float':
            if (typeof value !== 'number') fail('a number')
            return
        case 'decimal':
            if (typeof value !== 'string') fail("a string of digits, eg '12.50'")
            return
        case 'date':
            if (typeof value !== 'string' || !ISO_DATE.test(value))
                fail("an ISO date string 'YYYY-MM-DD'")
            return
        case 'time':
            if (typeof value !== 'string' || !ISO_TIME.test(value))
                fail("an ISO time string 'HH:MM[:SS[.fff]]'")
            return
        case 'timestamp':
            if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail('a valid Date')
            return
        case 'custom':
            return
    }
}

function describeValue(value: unknown): string {
    if (value instanceof Date)
        return Number.isNaN(value.getTime()) ? 'Invalid Date' : `Date ${value.toISOString()}`
    if (typeof value === 'string') return `string ${JSON.stringify(value)}`
    return `${typeof value} ${String(value)}`
}
