import {
    inferDtypeFromJs,
    type DataType,
    type InferDtypeFromJs,
    type InferrableJsType,
    type JSTypeFromDtype,
} from '../datatype.js'
import {
    schema,
    type InferSchema,
    type IntoSchema,
    type Schema,
    type SchemaToJS,
} from './schema.js'
import { CsvFileOp, MemTableOp, ParquetFileOp, UnboundOp, type CsvOptions } from './rops.js'
import { Relation } from './relation.js'

// Forces TS to display a computed type as a flat object literal in IDE hovers.
type Prettify<T> = { [K in keyof T]: T[K] } & {}

// ---------------------------------------------------------------------------
// relation()
// ---------------------------------------------------------------------------

/**
 * Define a relation from its schema alone, with no storage attached.
 *
 * Build expressions on it like any other relation, then use {@link replace}
 * to say where its rows come from, eg a {@link table}, {@link memTable}, {@link csvFile} or {@link parquetFile}.
 * This lets one pipeline run against a warehouse table in production and in-memory rows in tests.
 * Compiling a relation that still contains a placeholder throws.
 *
 * @param sch An object describing the schema, where keys are column names and values are data types.
 * @example
 * const people = relation({ name: 'string', age: 'int32' })
 * const adults = people.filter(r => r.age.ge(18))
 * toSql(replace(adults, [[people, table(['hr', 'people'], people.schema)]]))
 */
export function relation<S extends IntoSchema>(
    sch: S,
): Relation<InferSchema<S>, UnboundOp<InferSchema<S>>> {
    return new Relation(new UnboundOp(schema(sch)))
}

// ---------------------------------------------------------------------------
// memTable()
// ---------------------------------------------------------------------------

/** Rows of JS values matching schema `S`, eg `[{ a: 1, b: 'x' }]`. */
export type MemTableRows<S extends Schema> = readonly SchemaToJS<S>[]
/** Columns of JS values matching schema `S`, eg `{ a: [1, 2], b: ['x', 'y'] }`. */
export type MemTableColumns<S extends Schema> = {
    readonly [K in keyof S]: readonly JSTypeFromDtype<S[K]>[]
}

/**
 * The schema {@link memTable} infers from a record of JS values.
 * `keyof R & string` keeps the mapped type from distributing when `R` is a union
 * of row types, so `{ a: 'x' } | { a: null }` gives one schema `{ a: DTString }`.
 */
export type InferSchemaFromJs<R extends Record<string, InferrableJsType>> = Prettify<{
    [K in keyof R & string]: InferDtypeFromJs<Exclude<R[K], null>>
}>

/**
 * Define a relation whose rows are JS values held in memory.
 *
 * `data` is either an array of row objects or an object of column arrays.
 * Each value must be `null` or the JS type for its column's dtype
 * (see {@link JSTypeFromDtype}): eg a `number` for ints and floats,
 * a `'YYYY-MM-DD'` string for dates, and a `Date` for timestamps.
 *
 * Without a schema, each column's dtype is inferred with the same rules as `lit()`:
 * `string` → string, `number` → float64, `boolean` → boolean, `Date` → timestamp.
 * Inference throws for a column whose values have different JS types or are all `null`,
 * and for empty data. Pass a schema to get ints, dates, or any other dtype.
 *
 * @example
 * memTable([{ species: 'Adelie', year: 2007 }], { species: 'string', year: 'int32' })
 * memTable({ species: ['Adelie', 'Gentoo'], year: [2007, 2008] }, { species: 'string', year: 'int32' })
 * memTable([{ species: 'Adelie', bill_length_mm: 39.1 }])  // { species: string, bill_length_mm: float64 }
 */
export function memTable<S extends IntoSchema>(
    data: MemTableRows<InferSchema<S>> | MemTableColumns<InferSchema<S>>,
    sch: S,
): Relation<InferSchema<S>, MemTableOp<InferSchema<S>>>
export function memTable<R extends Record<string, InferrableJsType>>(
    rows: readonly R[],
): Relation<InferSchemaFromJs<R>, MemTableOp<InferSchemaFromJs<R>>>
export function memTable<C extends Record<string, readonly InferrableJsType[]>>(
    columns: C,
): Relation<
    InferSchemaFromJs<{ [K in keyof C]: C[K][number] }>,
    MemTableOp<InferSchemaFromJs<{ [K in keyof C]: C[K][number] }>>
>
export function memTable(
    data: readonly Record<string, unknown>[] | Record<string, readonly unknown[]>,
    sch?: IntoSchema,
): Relation<Schema, MemTableOp<Schema>> {
    const columnArrays = Array.isArray(data)
        ? rowsToColumns(
              data as readonly Record<string, unknown>[],
              sch === undefined ? undefined : Object.keys(sch),
          )
        : checkColumns(data as Record<string, readonly unknown[]>)
    const finalSchema: Schema = sch === undefined ? inferSchema(columnArrays) : schema(sch)

    const names = Object.keys(finalSchema)
    for (const name of Object.keys(columnArrays)) {
        if (!(name in finalSchema)) {
            throw new Error(`memTable() data has column '${name}', which is not in the schema`)
        }
    }
    for (const name of names) {
        if (!(name in columnArrays)) {
            throw new Error(`memTable() data is missing column '${name}' from the schema`)
        }
    }
    const nRows = names.length === 0 ? 0 : columnArrays[names[0]!]!.length
    const rows: unknown[][] = []
    for (let i = 0; i < nRows; i++) {
        rows.push(names.map(name => columnArrays[name]![i]))
    }
    return new Relation(new MemTableOp(finalSchema, rows))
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
        `memTable() column '${column}' has a ${typeof value} value, whose dtype cannot be inferred; pass a schema`,
    )
}

// ---------------------------------------------------------------------------
// csvFile()
// ---------------------------------------------------------------------------

/**
 * Define a relation whose rows are read from a CSV file when the query runs.
 *
 * Building or compiling the relation does no IO, so the schema must be given.
 * It also acts as a contract: the backend parses each column as the declared dtype.
 *
 * Only compilers whose backend can read files support this, eg DuckDB.
 *
 * @param path The file path or URL, as the backend that runs the query will see it.
 * @param sch An object describing the schema, in the file's column order.
 * @param options Parsing options; unset options use the backend's defaults.
 * @example
 * const penguins = csvFile('data/penguins.csv', { species: 'string', year: 'int32' })
 * const tsv = csvFile('data/penguins.tsv', { species: 'string' }, { delimiter: '\t', nullString: 'NA' })
 */
export function csvFile<S extends IntoSchema>(
    path: string,
    sch: S,
    options: CsvOptions = {},
): Relation<InferSchema<S>, CsvFileOp<InferSchema<S>>> {
    return new Relation(new CsvFileOp(path, schema(sch), options))
}

// ---------------------------------------------------------------------------
// parquetFile()
// ---------------------------------------------------------------------------

/**
 * Define a relation whose rows are read from a Parquet file when the query runs.
 *
 * Building or compiling the relation does no IO, so the schema must be given,
 * even though the file stores its own. The backend reads only the schema's columns,
 * casts each to its declared dtype, and fails if a column is missing from the file.
 *
 * Only compilers whose backend can read files support this, eg DuckDB.
 *
 * @param path The file path, URL or glob, as the backend that runs the query will see it.
 * @param sch An object describing the columns to read.
 * @example
 * const penguins = parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
 */
export function parquetFile<S extends IntoSchema>(
    path: string,
    sch: S,
): Relation<InferSchema<S>, ParquetFileOp<InferSchema<S>>> {
    return new Relation(new ParquetFileOp(path, schema(sch)))
}
