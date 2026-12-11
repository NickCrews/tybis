import { type Schema } from './schema.js'
import { IROp, IsROpSymbol } from './irop.js'
import { IVOp } from '../value/core.js'
import type { DTBoolean } from '../datatype.js'
import type { SortSpec } from '../value/ops.js'
import type { DataType } from '../datatype.js'
import { litOp, NullLiteralOp } from '../value/lit.js'

export abstract class BaseROp<S extends Schema = Schema, K extends string = string> implements IROp<
    S,
    K
> {
    [IsROpSymbol] = true as const
    abstract readonly kind: K

    // We compute the schema once and store it.
    private _schema: S | undefined
    protected abstract computeSchema(): S

    schema(): S {
        if (!this._schema) {
            this._schema = this.computeSchema()
        }
        return this._schema
    }
}

/**
 * The location of a table: zero or more namespace parts (eg catalog, schema)
 * followed by the table name. Each part is one literal identifier and is never split on `.`.
 */
export type TablePath = readonly [string, ...string[]]

export class FromOp<S extends Schema> extends BaseROp<S, 'from'> {
    readonly kind = 'from' as const
    constructor(
        readonly path: TablePath,
        private readonly _initialSchema: S,
    ) {
        super()
        if (path.length === 0) {
            throw new Error('Table path must have at least one part')
        }
        for (const part of path) {
            if (typeof part !== 'string' || part === '') {
                throw new Error(
                    `Table path parts must be non-empty strings, got ${JSON.stringify(path)}`,
                )
            }
        }
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

/**
 * A placeholder relation that holds only a schema. It says nothing about where
 * the rows are stored; {@link replace} swaps it for a concrete source before compiling.
 */
export class UnboundOp<S extends Schema> extends BaseROp<S, 'unbound'> {
    readonly kind = 'unbound' as const
    constructor(private readonly _initialSchema: S) {
        super()
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

/**
 * A relation whose rows are JS values held in memory.
 *
 * `rows[i][j]` is the value of column `columns[j]` in row `i`. Every value has
 * already been checked against the schema, so it is either `null` or the JS
 * type that {@link JSTypeFromDtype} gives for that column's dtype.
 */
export class MemTableOp<S extends Schema> extends BaseROp<S, 'mem_table'> {
    readonly kind = 'mem_table' as const
    readonly columns: readonly string[]
    constructor(
        private readonly _initialSchema: S,
        readonly rows: readonly (readonly unknown[])[],
    ) {
        super()
        this.columns = Object.keys(_initialSchema)
        if (this.columns.length === 0) {
            throw new Error('memTable() requires at least one column')
        }
        for (const name of this.columns) {
            if (_initialSchema[name]!.typecode === 'custom') {
                throw new Error(
                    `memTable() column '${name}' has a custom dtype, which has no JS value representation`,
                )
            }
        }
        rows.forEach((row, i) => {
            if (row.length !== this.columns.length) {
                throw new Error(
                    `memTable() row ${i} has ${row.length} values but the schema has ${this.columns.length} columns`,
                )
            }
            row.forEach((value, j) => {
                const name = this.columns[j]!
                checkCellValue(
                    value,
                    _initialSchema[name]!,
                    `memTable() row ${i}, column '${name}'`,
                )
            })
        })
    }
    /**
     * The rows as literal value ops, one per cell, typed with the column's dtype.
     * Compilers use this to emit the data in their own literal syntax.
     */
    literalRows(): IVOp[][] {
        const dtypes = this.columns.map(name => this._initialSchema[name]!)
        return this.rows.map(row =>
            row.map((value, j) =>
                value === null ? new NullLiteralOp() : (litOp(value as any, dtypes[j]!) as IVOp),
            ),
        )
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

/** Parsing options for {@link CsvFileOp}. Unset options use the backend's defaults. */
export interface CsvOptions {
    /** The field separator. */
    readonly delimiter?: string
    /** Whether the first line holds column names. */
    readonly header?: boolean
    /** The string that represents NULL, eg `'NA'`. */
    readonly nullString?: string
}

/**
 * A relation whose rows are read from a CSV file when the query runs.
 * Building or compiling this op does no IO, so the schema is given by the caller.
 */
export class CsvFileOp<S extends Schema> extends BaseROp<S, 'csv_file'> {
    readonly kind = 'csv_file' as const
    constructor(
        readonly path: string,
        private readonly _initialSchema: S,
        readonly options: CsvOptions = {},
    ) {
        super()
        checkFileSource('csvFile()', path, _initialSchema)
        if (options.delimiter !== undefined && options.delimiter === '') {
            throw new Error('csvFile() delimiter must be a non-empty string')
        }
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

/**
 * A relation whose rows are read from a Parquet file when the query runs.
 * Building or compiling this op does no IO, so the schema is given by the caller.
 * Only the schema's columns are read, each as its declared dtype.
 */
export class ParquetFileOp<S extends Schema> extends BaseROp<S, 'parquet_file'> {
    readonly kind = 'parquet_file' as const
    constructor(
        readonly path: string,
        private readonly _initialSchema: S,
    ) {
        super()
        checkFileSource('parquetFile()', path, _initialSchema)
    }
    protected computeSchema(): S {
        return this._initialSchema
    }
}

/** Checks shared by every file source: a non-empty path and at least one column. */
function checkFileSource(fn: string, path: string, sch: Schema): void {
    if (typeof path !== 'string' || path === '') {
        throw new Error(`${fn} path must be a non-empty string, got ${JSON.stringify(path)}`)
    }
    if (Object.keys(sch).length === 0) {
        throw new Error(`${fn} requires at least one column`)
    }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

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
        case 'interval':
            if (typeof value !== 'string') fail('a string')
            return
        case 'uuid':
            if (typeof value !== 'string') fail('a string')
            return
        case 'custom':
            return
        default:
            throw new Error(`Unhandled typecode: ${(dtype satisfies never as DataType).typecode}`)
    }
}

function describeValue(value: unknown): string {
    if (value instanceof Date)
        return Number.isNaN(value.getTime()) ? 'Invalid Date' : `Date ${value.toISOString()}`
    if (typeof value === 'string') return `string ${JSON.stringify(value)}`
    return `${typeof value} ${String(value)}`
}

export class FilterOp<S extends Schema> extends BaseROp<S, 'filter'> {
    readonly kind = 'filter' as const
    constructor(
        readonly source: IROp<S>,
        readonly condition: IVOp<DTBoolean>,
    ) {
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

type DeriveOpSchema<S extends Schema, D extends Record<string, IVOp>> = Omit<S, keyof D> & {
    [K in keyof D]: ReturnType<D[K]['dtype']>
}

export class DeriveOp<S extends Schema, D extends Record<string, IVOp>> extends BaseROp<
    DeriveOpSchema<S, D>,
    'derive'
> {
    readonly kind = 'derive' as const
    constructor(
        readonly source: IROp<S>,
        readonly derivations: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): DeriveOpSchema<S, D> {
        const s = { ...this.source.schema() } as any
        for (const [k, v] of this.derivations) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class SelectOp<S extends Schema> extends BaseROp<S, 'select'> {
    readonly kind = 'select' as const
    constructor(
        readonly source: IROp<any>,
        readonly selections: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): S {
        const s: any = {}
        for (const [k, v] of this.selections) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class GroupOp<S extends Schema> extends BaseROp<S, 'group'> {
    readonly kind = 'group' as const
    constructor(
        readonly source: IROp<any>,
        readonly keys: [string, IVOp][],
        readonly aggregations: [string, IVOp][],
    ) {
        super()
    }
    protected computeSchema(): S {
        const s: any = {}
        for (const [k, v] of this.keys) {
            s[k] = v.dtype()
        }
        for (const [k, v] of this.aggregations) {
            s[k] = v.dtype()
        }
        return s
    }
}

export class SortOp<S extends Schema> extends BaseROp<S, 'sort'> {
    readonly kind = 'sort' as const
    constructor(
        readonly source: IROp<S>,
        readonly keys: SortSpec[],
    ) {
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

export class TakeOp<S extends Schema> extends BaseROp<S, 'take'> {
    readonly kind = 'take' as const
    constructor(
        readonly source: IROp<S>,
        readonly n: number,
    ) {
        if (n < 0) {
            throw new Error('TakeOp requires a non-negative integer for n, got ' + n)
        }
        super()
    }
    protected computeSchema(): S {
        return this.source.schema()
    }
}

/** Ops that start a chain: they produce rows and have no `source` op. */
export type SourceROp =
    | FromOp<any>
    | UnboundOp<any>
    | MemTableOp<any>
    | CsvFileOp<any>
    | ParquetFileOp<any>

export type BuiltinROp =
    | SourceROp
    | FilterOp<any>
    | DeriveOp<any, any>
    | SelectOp<any>
    | GroupOp<any>
    | SortOp<any>
    | TakeOp<any>
