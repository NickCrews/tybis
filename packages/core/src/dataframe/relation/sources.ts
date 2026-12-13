import type { InferDtypeFromJs, InferrableJsType, JSTypeFromDtype } from '../../ir/datatype.js'
import { memTableFromJs } from '../../ir/memtable.js'
import type { ReqOf } from '../../ir/req.js'
import { canonicalizeIds, replaceROps } from '../../ir/replace.js'
import {
    CsvFile,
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
import { Relation, type SchemaReq } from './relation.js'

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
    const pairs = (replacements as readonly Replacement[]).map(
        ([oldRel, newRel]) => [oldRel._op, newRel._op] as const,
    )
    return new Relation(replaceROps(rel._op, pairs))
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
    return new Relation(canonicalizeIds(rel._op))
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
    return new Relation(memTableFromJs(data, sch === undefined ? undefined : schema(sch)))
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
