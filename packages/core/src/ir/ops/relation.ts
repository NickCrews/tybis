import { schema, type InferSchema, type IntoSchema, type Schema } from '../schema.js'
import { defineROp, type IROp, type IVOp, type NodeOf } from '../ir.js'
import type { DTBoolean } from '../datatype.js'
import type { SortKeyOp } from './value.js'

/**
 * The location of a table: zero or more namespace parts (eg catalog, schema)
 * followed by the table name. Each part is one literal identifier and is never split on `.`.
 */
export type TablePath = readonly [string, ...string[]]

type Exprs = { readonly [name: string]: IVOp }

function exprSchema(exprs: Exprs): Schema {
    const s: Schema = {}
    for (const [k, v] of Object.entries(exprs)) s[k] = v.dtype
    return s
}

/** The rows of a table. */
export const From = defineROp({
    kind: 'from',
    schema: (a: { path: TablePath; schema: Schema }) => {
        if (a.path.length === 0) {
            throw new Error('Table path must have at least one part')
        }
        for (const part of a.path) {
            if (typeof part !== 'string' || part === '') {
                throw new Error(
                    `Table path parts must be non-empty strings, got ${JSON.stringify(a.path)}`,
                )
            }
        }
        return a.schema
    },
})
export type FromOp = NodeOf<typeof From>

/**
 * A placeholder relation with a schema and no storage. {@link replace} swaps it for a
 * relation that says where the rows come from; no compiler compiles it.
 *
 * `id` identifies the placeholder, so it can be found again in a copy of the query, such as one
 * read back from JSON. `relation()` sets it to a random UUID; `canonicalIds()` renumbers it.
 */
export const UnboundRelation = defineROp({
    kind: 'unbound_relation',
    schema: (a: { id: string; schema: Schema }) => {
        if (typeof a.id !== 'string' || a.id === '') {
            throw new Error(
                `A placeholder id must be a non-empty string, got ${JSON.stringify(a.id)}`,
            )
        }
        return a.schema
    },
})
export type UnboundRelationOp = NodeOf<typeof UnboundRelation>

/**
 * An `unbound_relation` op with schema `sch`. `id` defaults to a random UUID, so each call makes
 * a distinct placeholder.
 */
export function unboundRelation<S extends IntoSchema>(
    sch: S,
    id: string = globalThis.crypto.randomUUID(),
): UnboundRelationOp & { readonly schema: InferSchema<S> } {
    return UnboundRelation.make({ id, schema: schema(sch) }) as UnboundRelationOp & {
        readonly schema: InferSchema<S>
    }
}

/**
 * Rows held in the IR: each row is one literal op per column of `schema`, in its order.
 * A cell is a literal of the column's dtype, or a null literal.
 */
export const MemTable = defineROp({
    kind: 'mem_table',
    schema: (a: { schema: Schema; rows: readonly (readonly IVOp[])[] }) => {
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
export type MemTableOp = NodeOf<typeof MemTable>

/** A value passed to a backend's file reader as is: a string, a finite number or a boolean. */
export type BackendOptionValue = string | number | boolean

/**
 * Options for specific backends, keyed by dialect name, eg `{ duckdb: { dateformat: '%d/%m/%Y' } }`.
 * A backend passes its own entries to its file reader as named arguments, unchecked, and ignores the
 * others, so a query that sets them still compiles for every backend that can read the file.
 */
export type BackendOptions = {
    readonly [dialect: string]: { readonly [name: string]: BackendOptionValue }
}

/** Options for {@link CsvFile}. Unset options use the backend's defaults. */
export interface CsvOptions {
    /** The field separator. */
    readonly delimiter?: string
    /** Whether the first line holds column names. */
    readonly header?: boolean
    /** The string that represents NULL, eg `'NA'`. */
    readonly nullString?: string
    /** Options for specific backends' CSV readers. */
    readonly backend?: BackendOptions
}

/** Options for {@link ParquetFile}. */
export interface ParquetOptions {
    /** Options for specific backends' Parquet readers. */
    readonly backend?: BackendOptions
}

// Backend option names are written into the query unquoted, so they must be identifiers.
const OPTION_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Checks shared by every file source: a non-empty path, at least one column, and backend options
 * whose names are identifiers and whose values are strings, finite numbers or booleans.
 */
function fileSchema(kind: string, path: string, sch: Schema, backend?: BackendOptions): Schema {
    if (typeof path !== 'string' || path === '') {
        throw new Error(`A ${kind} path must be a non-empty string, got ${JSON.stringify(path)}`)
    }
    if (Object.keys(sch).length === 0) {
        throw new Error(`A ${kind} needs at least one column`)
    }
    for (const [dialect, opts] of Object.entries(backend ?? {})) {
        for (const [name, value] of Object.entries(opts)) {
            const where = `${kind} ${dialect} option ${JSON.stringify(name)}`
            if (!OPTION_NAME.test(name)) {
                throw new Error(`The ${where} must be named by an identifier`)
            }
            const ok =
                typeof value === 'string' ||
                typeof value === 'boolean' ||
                (typeof value === 'number' && Number.isFinite(value))
            if (!ok) {
                throw new Error(
                    `The ${where} must be a string, a finite number or a boolean, got ${typeof value === 'number' ? value : JSON.stringify(value)}`,
                )
            }
        }
    }
    return sch
}

/** The rows of a CSV file, read when the query runs, with the columns of `schema`. */
export const CsvFile = defineROp({
    kind: 'csv_file',
    schema: (a: { path: string; schema: Schema; options?: CsvOptions }) => {
        if (a.options?.delimiter === '') {
            throw new Error('A csv_file delimiter must be a non-empty string')
        }
        return fileSchema('csv_file', a.path, a.schema, a.options?.backend)
    },
})
export type CsvFileOp = NodeOf<typeof CsvFile>

/** The columns of `schema` from a Parquet file, read when the query runs. */
export const ParquetFile = defineROp({
    kind: 'parquet_file',
    schema: (a: { path: string; schema: Schema; options?: ParquetOptions }) =>
        fileSchema('parquet_file', a.path, a.schema, a.options?.backend),
})
export type ParquetFileOp = NodeOf<typeof ParquetFile>

/** The rows of `source` where `condition` is true. */
export const Filter = defineROp({
    kind: 'filter',
    schema: (args: { source: IROp; condition: IVOp<DTBoolean> }) => args.source.schema,
})
export type FilterOp = NodeOf<typeof Filter>

/** `source` with the columns of `exprs` added, replacing any of the same name. */
export const Derive = defineROp({
    kind: 'derive',
    schema: (args: { source: IROp; exprs: Exprs }) => ({
        ...args.source.schema,
        ...exprSchema(args.exprs),
    }),
})
export type DeriveOp = NodeOf<typeof Derive>

/** The columns of `exprs`, computed from `source`. */
export const Select = defineROp({
    kind: 'select',
    schema: (args: { source: IROp; exprs: Exprs }) => exprSchema(args.exprs),
})
export type SelectOp = NodeOf<typeof Select>

/** One row per distinct value of `keys`, with the aggregations `aggs` over each group. */
export const Group = defineROp({
    kind: 'group',
    schema: (args: { source: IROp; keys: Exprs; aggs: Exprs }) => ({
        ...exprSchema(args.keys),
        ...exprSchema(args.aggs),
    }),
})
export type GroupOp = NodeOf<typeof Group>

/** The rows of `source`, sorted by `keys`. */
export const Sort = defineROp({
    kind: 'sort',
    schema: (args: { source: IROp; keys: readonly SortKeyOp[] }) => args.source.schema,
})
export type SortOp = NodeOf<typeof Sort>

/** The first `n` rows of `source`. */
export const Take = defineROp({
    kind: 'take',
    schema: (args: { source: IROp; n: number }) => {
        if (args.n < 0) {
            throw new Error('take requires a non-negative integer for n, got ' + args.n)
        }
        return args.source.schema
    },
})
export type TakeOp = NodeOf<typeof Take>

/** The joins that keep the columns of both sides. */
export type JoinHow = 'inner' | 'left' | 'right' | 'full' | 'cross'

/**
 * The rows of `left` paired with the rows of `right` where `on` is true. The columns are
 * `outputs`, expressions over side-tagged column references; they hold the output names and
 * nullability, so compilers need not recompute them. A cross join has no `on`.
 */
export const Join = defineROp({
    kind: 'join',
    schema: (args: {
        left: IROp
        right: IROp
        on?: IVOp<DTBoolean>
        outputs: Exprs
        how: JoinHow
    }) => {
        if ((args.how === 'cross') !== (args.on === undefined)) {
            throw new Error('A cross join has no predicate, and every other join has one')
        }
        return exprSchema(args.outputs)
    },
})
export type JoinOp = NodeOf<typeof Join>

type ExistsArgs = { left: IROp; right: IROp; on: IVOp<DTBoolean> }

/** The rows of `left` that match at least one row of `right`, each once. */
export const SemiJoin = defineROp({
    kind: 'semi_join',
    schema: (args: ExistsArgs) => args.left.schema,
})
export type SemiJoinOp = NodeOf<typeof SemiJoin>

/** The rows of `left` that match no row of `right`. */
export const AntiJoin = defineROp({
    kind: 'anti_join',
    schema: (args: ExistsArgs) => args.left.schema,
})
export type AntiJoinOp = NodeOf<typeof AntiJoin>

/** The leaves of a query: ops that produce rows without reading another relation. */
export type SourceROp = FromOp | UnboundRelationOp | MemTableOp | CsvFileOp | ParquetFileOp

export type BuiltinROp =
    | FromOp
    | UnboundRelationOp
    | MemTableOp
    | CsvFileOp
    | ParquetFileOp
    | FilterOp
    | DeriveOp
    | SelectOp
    | GroupOp
    | SortOp
    | TakeOp
    | JoinOp
    | SemiJoinOp
    | AntiJoinOp
