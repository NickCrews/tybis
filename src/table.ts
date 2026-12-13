import type { Schema, DataType } from './datatypes.js'
import { Col, Expr, BoolExpr, AggExpr, SortExpr } from './expr.js'
import { compile, CompileOptions } from 'prqlc'

// ---------------------------------------------------------------------------
// Internal IR
// ---------------------------------------------------------------------------

type IRNode =
    | { kind: 'table'; name: string }
    | { kind: 'filter'; source: IRNode; condition: string }
    | { kind: 'derive'; source: IRNode; derivations: [string, string][] }
    | { kind: 'group'; source: IRNode; keys: string[]; aggregations: [string, string][] }
    | { kind: 'aggregate'; source: IRNode; aggregations: [string, string][] }
    | { kind: 'sort'; source: IRNode; keys: string[] }
    | { kind: 'take'; source: IRNode; n: number }

function toPRQL(node: IRNode): string {
    switch (node.kind) {
        case 'table':
            return `from ${node.name}`
        case 'filter':
            return `${toPRQL(node.source)}\nfilter ${node.condition}`
        case 'derive': {
            const dervs = node.derivations.map(([k, v]) => `  ${k} = ${v}`).join(',\n')
            return `${toPRQL(node.source)}\nderive {\n${dervs}\n}`
        }
        case 'group': {
            const keys = node.keys.join(', ')
            const aggs = node.aggregations.map(([k, v]) => `    ${k} = ${v}`).join(',\n')
            return `${toPRQL(node.source)}\ngroup {${keys}} (\n  aggregate {\n${aggs}\n  }\n)`
        }
        case 'aggregate': {
            const aggs = node.aggregations.map(([k, v]) => `  ${k} = ${v}`).join(',\n')
            return `${toPRQL(node.source)}\naggregate {\n${aggs}\n}`
        }
        case 'sort': {
            const keys = node.keys.join(', ')
            return `${toPRQL(node.source)}\nsort {${keys}}`
        }
        case 'take':
            return `${toPRQL(node.source)}\ntake ${node.n}`
    }
}

// ---------------------------------------------------------------------------
// Row and group accessors
// ---------------------------------------------------------------------------

class RowAccessor<S extends Schema> {
    constructor(private readonly _schema: S) { }

    col<K extends keyof S & string>(name: K): Col<K, S[K], S> {
        return new Col(name, this._schema[name] as S[K])
    }
}

/** Result of calling g.agg({...}) inside a group() callback. */
class GroupResult<A extends Record<string, AggExpr<DataType>>> {
    constructor(readonly aggregations: A) { }
}

class GroupAccessor<S extends Schema> extends RowAccessor<S> {
    agg<A extends Record<string, AggExpr<DataType>>>(
        aggregations: A
    ): GroupResult<A> {
        return new GroupResult(aggregations)
    }
}

// ---------------------------------------------------------------------------
// Helper types for derive() result schema
// ---------------------------------------------------------------------------

/**
 * Schema after derive(): columns in D are added, and replace any existing
 * column of the same name. Omit is needed because intersecting two different
 * dtypes for one key (e.g. 'int32' & 'float64') would collapse it to never.
 */
type DeriveSchema<S extends Schema, D extends Record<string, Expr<DataType>>> = {
    [K in keyof Omit<S, keyof D> | keyof D]: K extends keyof D
        ? D[K] extends Expr<infer T> ? T : never
        : K extends keyof S ? S[K] : never
}

// ---------------------------------------------------------------------------
// Helper types for group() result schema
// ---------------------------------------------------------------------------

/**
 * Literal column names in a key array. An empty `[]` is inferred as
 * `Col<any, ...>[]`, whose name is not a literal, so it contributes no keys.
 */
type ColArrayNames<KC> = KC extends Array<Col<infer N, DataType, Schema>>
    ? string extends N ? never : N
    : never

type AggResultSchema<A extends Record<string, AggExpr<DataType>>> = {
    [K in keyof A]: A[K] extends AggExpr<infer T> ? T : never
}

// ---------------------------------------------------------------------------
// Table class
// ---------------------------------------------------------------------------

export class Table<S extends Schema = Schema> {
    constructor(
        readonly schema: S,
        private readonly _ir: IRNode
    ) { }

    /**
     * Filter rows using a boolean expression.
     * @example penguins.filter(r => r.col("bill_length_mm").gt(40))
     */
    filter(cb: (r: RowAccessor<S>) => BoolExpr): Table<S> {
        const accessor = new RowAccessor(this.schema)
        const condition = cb(accessor).prql()
        return new Table(this.schema, { kind: 'filter', source: this._ir, condition })
    }

    /**
     * Aggregate the whole table into a single row (a grand total).
     * @example
     * orders.agg(r => ({ n: count(), total: r.col("amount").sum() }))
     */
    agg<A extends Record<string, AggExpr<DataType>>>(
        cb: (r: RowAccessor<S>) => A
    ): Table<AggResultSchema<A>> {
        const accessor = new RowAccessor(this.schema)
        const aggs = cb(accessor)
        const aggregations = Object.entries(aggs).map(
            ([k, v]) => [k, v.prql()] as [string, string]
        )

        const resultSchema: Record<string, DataType> = {}
        for (const [k, agg] of Object.entries(aggs)) {
            resultSchema[k] = agg.dtype
        }

        return new Table(resultSchema as any, {
            kind: 'aggregate',
            source: this._ir,
            aggregations,
        })
    }

    /**
     * Group rows by key columns and apply aggregations.
     * With no key columns, this is the same as `agg()`: one row for the whole table.
     * @example
     * penguins.group(
     *   r => [r.col("species"), r.col("year")],
     *   g => g.agg({ count: count(), mean_bill: g.col("bill_length_mm").mean() })
     * )
     */
    group<
        KC extends Col<any, any, S>[],
        A extends Record<string, AggExpr<DataType>>
    >(
        keys: (r: RowAccessor<S>) => KC,
        transform: (g: GroupAccessor<S>) => GroupResult<A>
    ): Table<Pick<S, ColArrayNames<KC> & keyof S> & AggResultSchema<A>> {
        const accessor = new RowAccessor(this.schema)
        const keyCols = keys(accessor)
        const groupAccessor = new GroupAccessor(this.schema)
        const result = transform(groupAccessor)

        if (keyCols.length === 0) {
            return this.agg(() => result.aggregations) as any
        }

        const keyNames = keyCols.map(c => c.name as string)
        const aggregations = Object.entries(result.aggregations).map(
            ([k, v]) => [k, v.prql()] as [string, string]
        )

        const resultSchema: Record<string, DataType> = {}
        for (const col of keyCols) {
            resultSchema[col.name as string] = col.dtype
        }
        for (const [k, agg] of Object.entries(result.aggregations)) {
            resultSchema[k] = agg.dtype
        }

        return new Table(resultSchema as any, {
            kind: 'group',
            source: this._ir,
            keys: keyNames,
            aggregations,
        })
    }

    /**
     * Add computed columns to each row.
     * @example penguins.derive(r => ({ ratio: r.col("bill_length_mm").div(40) }))
     */
    derive<D extends Record<string, Expr<DataType>>>(
        cb: (r: RowAccessor<S>) => D
    ): Table<DeriveSchema<S, D>> {
        const accessor = new RowAccessor(this.schema)
        const derivations = cb(accessor)
        const pairs = Object.entries(derivations).map(([k, v]) => [k, v.prql()] as [string, string])

        const newSchema = { ...this.schema } as Record<string, DataType>
        for (const [k, v] of Object.entries(derivations)) {
            newSchema[k] = v.dtype
        }

        return new Table(newSchema as any, {
            kind: 'derive',
            source: this._ir,
            derivations: pairs,
        })
    }

    /**
     * Sort rows by one or more keys.
     * @example penguins.sort(r => r.col("count").desc())
     * @example penguins.sort(r => [r.col("species"), r.col("year").desc()])
     */
    sort(
        cb: (r: RowAccessor<S>) => SortExpr | Expr<DataType> | (SortExpr | Expr<DataType>)[]
    ): Table<S> {
        const accessor = new RowAccessor(this.schema)
        const result = cb(accessor)
        const keysList = Array.isArray(result) ? result : [result]
        const prqlKeys = keysList.map(k => k instanceof SortExpr ? k._prql : k.prql())
        return new Table(this.schema, { kind: 'sort', source: this._ir, keys: prqlKeys })
    }

    /**
     * Take the first n rows.
     * @example penguins.take(10)
     */
    take(n: number): Table<S> {
        return new Table(this.schema, { kind: 'take', source: this._ir, n })
    }

    /** Return the PRQL query string for this table expression. */
    toPrql(): string {
        return toPRQL(this._ir)
    }

    /** Compile to SQL using the PRQL compiler. */
    toSql(): string {
        const prqlText = this.toPrql()
        const opts = new CompileOptions()
        opts.format = false
        opts.signature_comment = false
        const result = compile(prqlText, opts)
        if (result === undefined) {
            throw new Error(`PRQL compilation failed for query:\n${prqlText}`)
        }
        return result
    }
}

// ---------------------------------------------------------------------------
// Public factory function
// ---------------------------------------------------------------------------

/**
 * Define a table with an explicit name and schema.
 * @example
 * const penguins = table('penguins', {
 *   species: 'string',
 *   year: 'int32',
 *   bill_length_mm: 'float64',
 * })
 */
export function table<S extends Schema>(name: string, schema: S): Table<S> {
    return new Table(schema, { kind: 'table', name })
}
