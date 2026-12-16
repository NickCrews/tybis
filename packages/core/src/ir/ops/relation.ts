import { schema, type InferSchema, type IntoSchema, type Schema } from '../schema.js'
import { defineROp, rmakerOf, type IROp, type IVOp, type NodeOf } from '../ir.js'
import { opSet, type NodesOf } from '../opset.js'
import { exprSchemaOf, schemaArgOf, schemaOf, withCheck } from '../typefn.js'
import { MemTable } from './memtable.js'
import { SortKey } from './value.js'
import * as arg from '../args.js'
import * as at from '../argtypes.js'

/**
 * The location of a table: zero or more namespace parts (eg catalog, schema)
 * followed by the table name. Each part is one literal identifier and is never split on `.`.
 */
export type TablePath = readonly [string, ...string[]]

const EXPRS = arg.record(arg.vop())

/** The rows of a table. */
export const From = defineROp({
    kind: 'from',
    args: arg.object({ path: arg.nonEmptyArray(arg.string()), schema: arg.schema() }),
    schema: schemaArgOf('schema', (a: { path: TablePath; schema: Schema }) => {
        for (const part of a.path) {
            if (part === '') {
                throw new Error(
                    `Table path parts must be non-empty strings, got ${JSON.stringify(a.path)}`,
                )
            }
        }
    }),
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
    args: arg.object({ id: arg.string(), schema: arg.schema() }),
    schema: schemaArgOf('schema', (a: { id: string; schema: Schema }) => {
        if (typeof a.id !== 'string' || a.id === '') {
            throw new Error(
                `A placeholder id must be a non-empty string, got ${JSON.stringify(a.id)}`,
            )
        }
    }),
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
    // The rule gives `InferSchema<S>` for a known `S`; here `S` is generic, so TypeScript defers it.
    return UnboundRelation.make({ id, schema: schema(sch) }) as unknown as UnboundRelationOp & {
        readonly schema: InferSchema<S>
    }
}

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

const isBackendOptionValue = (v: unknown): v is BackendOptionValue =>
    typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const BACKEND_OPTIONS = arg.optional(
    arg.record(
        arg.record(arg.custom(isBackendOptionValue, 'a string, a finite number or a boolean')),
    ),
)

// Backend option names are written into the query unquoted, so they must be identifiers.
const OPTION_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Checks shared by every file source, beyond its args schema: a non-empty path, at least one
 * column, and backend options named by identifiers.
 */
function checkFile(kind: string, path: string, sch: Schema, backend?: BackendOptions): void {
    if (path === '') {
        throw new Error(`A ${kind} path must be a non-empty string, got ""`)
    }
    if (Object.keys(sch).length === 0) {
        throw new Error(`A ${kind} needs at least one column`)
    }
    for (const [dialect, opts] of Object.entries(backend ?? {})) {
        for (const name of Object.keys(opts)) {
            if (!OPTION_NAME.test(name)) {
                throw new Error(
                    `The ${kind} ${dialect} option ${JSON.stringify(name)} must be named by an identifier`,
                )
            }
        }
    }
}

/** The rows of a CSV file, read when the query runs, with the columns of `schema`. */
export const CsvFile = defineROp({
    kind: 'csv_file',
    args: arg.object({
        path: arg.string(),
        schema: arg.schema(),
        options: arg.optional(
            arg.object({
                delimiter: arg.optional(arg.string()),
                header: arg.optional(arg.boolean()),
                nullString: arg.optional(arg.string()),
                backend: BACKEND_OPTIONS,
            }),
        ),
    }),
    schema: schemaArgOf('schema', (a: { path: string; schema: Schema; options?: CsvOptions }) => {
        if (a.options?.delimiter === '') {
            throw new Error('A csv_file delimiter must be a non-empty string')
        }
        checkFile('csv_file', a.path, a.schema, a.options?.backend)
    }),
})
export type CsvFileOp = NodeOf<typeof CsvFile>

/** The columns of `schema` from a Parquet file, read when the query runs. */
export const ParquetFile = defineROp({
    kind: 'parquet_file',
    args: arg.object({
        path: arg.string(),
        schema: arg.schema(),
        options: arg.optional(arg.object({ backend: BACKEND_OPTIONS })),
    }),
    schema: schemaArgOf('schema', (a: { path: string; schema: Schema; options?: ParquetOptions }) =>
        checkFile('parquet_file', a.path, a.schema, a.options?.backend),
    ),
})
export type ParquetFileOp = NodeOf<typeof ParquetFile>

/** The rows of `source` where `condition` is true. */
export const Filter = defineROp({
    kind: 'filter',
    args: arg.object({ source: arg.rop(), condition: arg.vop('boolean') }),
    schema: schemaOf('source'),
})
export type FilterOp = NodeOf<typeof Filter>

/** `source` with the columns of `exprs` added, replacing any of the same name. */
export const Derive = defineROp({
    kind: 'derive',
    args: arg.object({ source: arg.rop(), exprs: EXPRS }),
    schema: a => at.extendSchema(at.schemaOf(a, 'source'), at.argOf(a, 'exprs')),
})
export type DeriveOp = NodeOf<typeof Derive>
/** Builds a {@link Derive} node, typed with the schema of its args. */
export const derive = rmakerOf(Derive, Derive.schema)

/** The columns of `exprs`, computed from `source`. */
export const Select = defineROp({
    kind: 'select',
    args: arg.object({ source: arg.rop(), exprs: EXPRS }),
    schema: a => at.exprsSchema(at.argOf(a, 'exprs')),
})
export type SelectOp = NodeOf<typeof Select>
/** Builds a {@link Select} node, typed with the schema of its args. */
export const select = rmakerOf(Select, Select.schema)

/** One row per distinct value of `keys`, with the aggregations `aggs` over each group. */
export const Group = defineROp({
    kind: 'group',
    args: arg.object({ source: arg.rop(), keys: EXPRS, aggs: EXPRS }),
    schema: exprSchemaOf('keys', 'aggs'),
})
export type GroupOp = NodeOf<typeof Group>

/** The rows of `source`, sorted by `keys`. */
export const Sort = defineROp({
    kind: 'sort',
    args: arg.object({ source: arg.rop(), keys: arg.array(arg.nodeOf(SortKey)) }),
    schema: schemaOf('source'),
})
export type SortOp = NodeOf<typeof Sort>

/** The first `n` rows of `source`. */
export const Take = defineROp({
    kind: 'take',
    args: arg.object({ source: arg.rop(), n: arg.int() }),
    schema: schemaOf('source', (a: { source: IROp; n: number }) => {
        if (a.n < 0) {
            throw new Error('take requires a non-negative integer for n, got ' + a.n)
        }
    }),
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
    args: arg.object({
        left: arg.rop(),
        right: arg.rop(),
        on: arg.optional(arg.vop('boolean')),
        outputs: EXPRS,
        how: arg.literal('inner', 'left', 'right', 'full', 'cross'),
    }),
    schema: withCheck(exprSchemaOf('outputs'), (a: { how: JoinHow; on?: IVOp }) => {
        if ((a.how === 'cross') !== (a.on === undefined)) {
            throw new Error('A cross join has no predicate, and every other join has one')
        }
    }),
})
export type JoinOp = NodeOf<typeof Join>

const EXISTS_ARGS = arg.object({ left: arg.rop(), right: arg.rop(), on: arg.vop('boolean') })

/** The rows of `left` that match at least one row of `right`, each once. */
export const SemiJoin = defineROp({
    kind: 'semi_join',
    args: EXISTS_ARGS,
    schema: schemaOf('left'),
})
export type SemiJoinOp = NodeOf<typeof SemiJoin>

/** The rows of `left` that match no row of `right`. */
export const AntiJoin = defineROp({
    kind: 'anti_join',
    args: EXISTS_ARGS,
    schema: schemaOf('left'),
})
export type AntiJoinOp = NodeOf<typeof AntiJoin>

/** The leaves of a query: the core ops that produce rows without reading another relation. */
export const CORE_SOURCE_ROPS = opSet(From, UnboundRelation, MemTable, CsvFile, ParquetFile)

/** A node of a core leaf op. */
export type SourceROp = NodesOf<typeof CORE_SOURCE_ROPS>

/** The relational ops defined by the core. */
export const CORE_ROPS = opSet(
    CORE_SOURCE_ROPS,
    Filter,
    Derive,
    Select,
    Group,
    Sort,
    Take,
    Join,
    SemiJoin,
    AntiJoin,
)

/** A node of a core relational op: a union to `switch` on by `kind`. */
export type BuiltinROp = NodesOf<typeof CORE_ROPS>
