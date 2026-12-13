import {
    eq as dtypeEq,
    inferDtypeFromJs,
    type DataType,
    type InferDtypeFromJs,
    type InferrableJsType,
    type JSTypeFromDtype,
} from '../../ir/datatype.js'
import { isNode, isROp, type IROp, type IVOp, type Node } from '../../ir/ir.js'
import type { ReqOf } from '../../ir/req.js'
import { litOp, NullLiteral } from '../../ir/ops/lit.js'
import { Relation, type SchemaReq } from './relation.js'
import {
    CsvFile,
    MemTable,
    ParquetFile,
    UnboundRelation,
    type CsvOptions,
    type ParquetOptions,
} from '../../ir/ops/relation.js'
import {
    schema,
    type InferSchema,
    type IntoSchema,
    type Schema,
    type SchemaToJS,
} from '../../ir/schema.js'

// Forces TS to display a computed type as a flat object literal in IDE hovers.
type Prettify<T> = { [K in keyof T]: T[K] } & {}

// ---------------------------------------------------------------------------
// relation()
// ---------------------------------------------------------------------------

/**
 * Define a relation from its schema alone, with no storage attached.
 *
 * Build expressions on it like any other relation, then use {@link replace} to say where
 * its rows come from, eg a {@link table}, {@link memTable}, {@link csvFile} or {@link parquetFile}.
 * This lets one query run against a warehouse table in production and in-memory rows in tests.
 * No compiler compiles a placeholder, so compiling one is a type error and throws.
 *
 * Each call makes a distinct placeholder with a random UUID as its id, even for the same schema.
 * The id stays with the placeholder through copies and JSON, so {@link replace} can find it in a
 * query read back from storage. Use {@link canonicalIds} for ids that are the same on every run.
 *
 * @example
 * const people = relation({ name: 'string', age: 'int32' })
 * const adults = people.filter(r => r.age.ge(18))
 * toSql(replace(adults, [[people, table(['hr', 'people'], people.schema)]]))
 */
export function relation<S extends IntoSchema>(
    sch: S,
): Relation<InferSchema<S>, 'unbound_relation' | SchemaReq<InferSchema<S>>> {
    return new Relation(
        UnboundRelation.make({ id: globalThis.crypto.randomUUID(), schema: schema(sch) }),
    )
}

// ---------------------------------------------------------------------------
// replace()
// ---------------------------------------------------------------------------

/** One `[old, new]` pair for {@link replace}. Both relations have schema `S`. */
export type Replacement<S extends Schema = any> = readonly [Relation<S, any>, Relation<S, any>]

// Checks each pair separately, so every pair can have its own schema.
type CheckedReplacements<P extends readonly Replacement[]> = {
    [I in keyof P]: P[I] extends readonly [Relation<infer S, any>, Relation<any, any>]
        ? readonly [Relation<S, any>, Relation<S, any>]
        : never
}

/**
 * What {@link replace} matches a relation by: a placeholder by its id, a table by its path, and
 * any other relation by the node itself.
 */
function matchKey(op: IROp): unknown {
    if (op.kind === 'unbound_relation') return `unbound_relation:${op.args['id'] as string}`
    if (op.kind === 'from') return `from:${JSON.stringify(op.args['path'])}`
    return op
}

/** A relation as error messages name it. */
function describeRelation(op: IROp): string {
    const columns = `{${Object.keys(op.schema).join(', ')}}`
    if (op.kind === 'unbound_relation')
        return `relation() placeholder ${columns} with id ${op.args['id'] as string}`
    if (op.kind === 'from') return `table ${(op.args['path'] as string[]).join('.')}`
    return `relation with columns ${columns}`
}

/**
 * Return a copy of `rel` with each `old` relation in it replaced by its `new` relation.
 *
 * Typically `old` is a placeholder made by {@link relation}, and `new` says where its rows
 * come from. Each `old` is found wherever it appears in `rel`: on either side of a join, inside a
 * subquery, or in several places at once. How `old` is matched depends on what it is:
 *
 * - a placeholder by its id, so it is found in a copy of `rel`, such as one read back from JSON;
 * - a {@link table} by its path, so `table('people', schema)` matches every `people` table in
 *   `rel`, eg to swap in a {@link memTable} for a test;
 * - any other relation by identity: the same object, not an equal one.
 *
 * Each `new` must have the same column names and dtypes as its `old`, and a matched placeholder or
 * table in `rel` must have the same schema as `old`. Throws if an `old` is not in `rel` or is given
 * twice. `rel` is unchanged.
 *
 * The result's type drops the `unbound_relation` requirement, so it type-checks for compiling even if
 * another placeholder is left; compiling then throws.
 * @example
 * const people = relation({ name: 'string', age: 'int32' })
 * const adults = people.filter(r => r.age.ge(18))
 * replace(adults, [[people, table(['hr', 'people'], people.schema)]])
 * replace(adults, [[people, memTable([{ name: 'Ann', age: 30 }], people.schema)]])
 */
export function replace<S extends Schema, R extends string, const P extends readonly Replacement[]>(
    rel: Relation<S, R>,
    replacements: P & CheckedReplacements<P>,
): Relation<S, Exclude<R, 'unbound_relation'> | ReqOf<P[number][1]>> {
    const byKey = new Map<unknown, { old: IROp; new: IROp }>()
    for (const [oldRel, newRel] of replacements as readonly Replacement[]) {
        const key = matchKey(oldRel._op)
        if (byKey.has(key)) {
            throw new Error(`replace() got ${describeRelation(oldRel._op)} to replace twice`)
        }
        checkSameSchema(
            oldRel.schema,
            newRel.schema,
            (old, got) => `replace() new schema {${got}} does not match old schema {${old}}`,
        )
        byKey.set(key, { old: oldRel._op, new: newRel._op })
    }
    const used = new Set<unknown>()
    const newOp = rewrite(rel._op, node => {
        if (!isROp(node)) return undefined
        const key = matchKey(node)
        const pair = byKey.get(key)
        if (pair === undefined) return undefined
        checkSameSchema(
            pair.old.schema,
            node.schema,
            (old, got) =>
                `replace() old ${describeRelation(node)} has schema {${old}}, but in this relation it has {${got}}`,
        )
        used.add(key)
        return pair.new
    })
    const unused = [...byKey].filter(([key]) => !used.has(key)).map(([, pair]) => pair.old)
    if (unused.length > 0) {
        throw new Error(
            `replace() got ${unused.length} relation(s) that are not in this relation: ${unused.map(describeRelation).join(', ')}`,
        )
    }
    return new Relation(newOp as IROp)
}

// ---------------------------------------------------------------------------
// canonicalIds()
// ---------------------------------------------------------------------------

/**
 * Return a copy of `rel` with its placeholder ids renumbered `$0`, `$1`, ... in the order a walk of
 * the query first reaches them. Two queries built the same way then serialize to the same JSON,
 * whatever random ids {@link relation} gave them, so use this for snapshots, hashes and diffs.
 *
 * The new ids are unique only within `rel`, so do not combine its placeholders with those of
 * another query passed through `canonicalIds()`.
 * @example
 * const q = relation({ a: 'int32' }).filter(r => r.a.gt(0))
 * expect(JSON.stringify(canonicalIds(q)._op)).toMatchSnapshot()  // the placeholder's id is '$0'
 */
export function canonicalIds<S extends Schema, R extends string>(
    rel: Relation<S, R>,
): Relation<S, R> {
    const renamed = new Map<string, string>()
    const newOp = rewrite(rel._op, node => {
        if (!isROp(node) || node.kind !== 'unbound_relation') return undefined
        const id = node.args['id'] as string
        let newId = renamed.get(id)
        if (newId === undefined) {
            newId = `$${renamed.size}`
            renamed.set(id, newId)
        }
        return UnboundRelation.make({ id: newId, schema: node.schema })
    })
    return new Relation(newOp as IROp)
}

/**
 * Rebuild `node`, replacing each node reachable from it that `swap` returns a replacement for.
 * Nodes are visited depth first, in the order of their args. Each node is visited once, so a node
 * reached along several paths stays one shared node, and a node with nothing replaced below it is
 * returned as is.
 */
function rewrite(node: Node, swap: (node: Node) => Node | undefined): Node {
    const memo = new Map<Node, Node>()
    const visitNode = (n: Node): Node => {
        const done = memo.get(n)
        if (done !== undefined) return done
        const replacement = swap(n)
        let out: Node
        if (replacement !== undefined) {
            out = replacement
        } else {
            const args = visitValue(n.args) as Node['args']
            // The schema or dtype stays: each replacement has the same schema as what it replaces.
            out = args === n.args ? n : (Object.freeze({ ...n, args }) as Node)
        }
        memo.set(n, out)
        return out
    }
    const visitValue = (value: unknown): unknown => {
        if (isNode(value)) return visitNode(value)
        if (Array.isArray(value)) {
            const items = value.map(visitValue)
            return items.every((v, i) => v === value[i]) ? value : Object.freeze(items)
        }
        if (typeof value === 'object' && value !== null) {
            const entries = Object.entries(value)
            const mapped = entries.map(([k, v]) => [k, visitValue(v)] as const)
            return mapped.every(([, v], i) => v === entries[i]![1])
                ? value
                : Object.freeze(Object.fromEntries(mapped))
        }
        return value
    }
    return visitNode(node)
}

/**
 * Throw unless `actual` has the column names and dtypes of `expected`. `message` gets both
 * schemas, written like `a: int32, b: string`.
 */
function checkSameSchema(
    expected: Schema,
    actual: Schema,
    message: (expected: string, actual: string) => string,
): void {
    const describe = (sch: Schema) =>
        Object.entries(sch)
            .map(([k, v]) => `${k}: ${v.typecode}${'size' in v ? v.size : ''}`)
            .join(', ')
    const expectedNames = Object.keys(expected)
    const same =
        expectedNames.length === Object.keys(actual).length &&
        expectedNames.every(name => name in actual && dtypeEq(expected[name]!, actual[name]!))
    if (!same) {
        throw new Error(message(describe(expected), describe(actual)))
    }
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

type MemTableReq<S extends Schema> = 'mem_table' | SchemaReq<S>
type ColumnsRow<C extends Record<string, readonly InferrableJsType[]>> = {
    [K in keyof C]: C[K][number]
}

/**
 * Define a relation whose rows are JS values held in memory.
 *
 * `data` is either an array of row objects or an object of column arrays.
 * Each value must be `null` or the JS type for its column's dtype
 * (see {@link JSTypeFromDtype}): eg a `number` for ints and floats,
 * a `'YYYY-MM-DD'` string for dates, and a `Date` for timestamps.
 * The values are stored in the IR as literal ops, one per cell.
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
): Relation<InferSchema<S>, MemTableReq<InferSchema<S>>>
export function memTable<R extends Record<string, InferrableJsType>>(
    rows: readonly R[],
): Relation<InferSchemaFromJs<R>, MemTableReq<InferSchemaFromJs<R>>>
export function memTable<C extends Record<string, readonly InferrableJsType[]>>(
    columns: C,
): Relation<InferSchemaFromJs<ColumnsRow<C>>, MemTableReq<InferSchemaFromJs<ColumnsRow<C>>>>
export function memTable(
    data: readonly Record<string, unknown>[] | Record<string, readonly unknown[]>,
    sch?: IntoSchema,
): Relation<any, any> {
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
                return value === null
                    ? NullLiteral.make({})
                    : (litOp(value as never, dtype) as IVOp)
            }),
        )
    }
    return new Relation(MemTable.make({ schema: finalSchema, rows }))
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
        case 'interval':
        case 'uuid':
            if (typeof value !== 'string') fail('a string')
            return
        case 'boolean':
            if (typeof value !== 'boolean') fail('a boolean')
            return
        case 'int':
            if (typeof value !== 'number' || !Number.isInteger(value)) fail('an integer number')
            return
        case 'float':
            if (typeof value !== 'number') fail('a number')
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

// ---------------------------------------------------------------------------
// csvFile() and parquetFile()
// ---------------------------------------------------------------------------

/**
 * Define a relation whose rows are read from a CSV file when the query runs.
 *
 * Building or compiling the relation does no IO, so the schema must be given.
 * It also acts as a contract: the backend parses each column as the declared dtype.
 *
 * Only compilers whose backend can read files support this, eg DuckDB; compiling it with
 * another is a type error and throws.
 *
 * @param path The file path or URL, as the backend that runs the query will see it.
 * @param sch An object describing the schema, in the file's column order.
 * @param options Parsing options; unset options use the backend's defaults. `backend` passes
 *   options to one backend's CSV reader as is, eg `{ duckdb: { dateformat: '%d/%m/%Y' } }`.
 * @example
 * const penguins = csvFile('data/penguins.csv', { species: 'string', year: 'int32' })
 * const tsv = csvFile('data/penguins.tsv', { species: 'string' }, { delimiter: '\t', nullString: 'NA' })
 */
export function csvFile<S extends IntoSchema>(
    path: string,
    sch: S,
    options?: CsvOptions,
): Relation<InferSchema<S>, 'csv_file' | SchemaReq<InferSchema<S>>> {
    return new Relation(
        CsvFile.make({ path, schema: schema(sch), ...(options ? { options } : {}) }),
    )
}

/**
 * Define a relation whose rows are read from a Parquet file when the query runs.
 *
 * Building or compiling the relation does no IO, so the schema must be given,
 * even though the file stores its own. The backend reads only the schema's columns,
 * casts each to its declared dtype, and fails if a column is missing from the file.
 *
 * Only compilers whose backend can read files support this, eg DuckDB; compiling it with
 * another is a type error and throws.
 *
 * @param path The file path, URL or glob, as the backend that runs the query will see it.
 * @param sch An object describing the columns to read.
 * @param options `backend` passes options to one backend's Parquet reader as is, eg
 *   `{ duckdb: { hive_partitioning: true } }`.
 * @example
 * const penguins = parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
 */
export function parquetFile<S extends IntoSchema>(
    path: string,
    sch: S,
    options?: ParquetOptions,
): Relation<InferSchema<S>, 'parquet_file' | SchemaReq<InferSchema<S>>> {
    return new Relation(
        ParquetFile.make({ path, schema: schema(sch), ...(options ? { options } : {}) }),
    )
}
