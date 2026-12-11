import { type DataType } from '../datatype.js'
import { schema, type Schema, type InferSchema, type IntoSchema } from './schema.js'
import type { IROp } from './irop.js'
import {
    FilterOp,
    GroupOp,
    DeriveOp,
    SelectOp,
    SortOp,
    TakeOp,
    FromOp,
    type TablePath,
} from './rops.js'
import { isROp } from './irop.js'
import { eq as dtypeEq } from '../datatype.js'
import type { RCompiler } from '../compilers/base.js'
import { type IVOp, type IVExpr } from '../value/core.js'
import { SortSpec, type NullsOrder } from '../value/ops.js'
import { BooleanExpr, SortExpr, col, VExpr } from '../value/expr.js'
import { suggestColumnName } from '../utils/typo.js'

// ---------------------------------------------------------------------------
// Column namespace
// ---------------------------------------------------------------------------

type Col<DT extends DataType = DataType> = VExpr<DT, 'columnar'>

/**
 * A flat namespace of column expressions for a given schema.
 *
 * `cols.species` returns a columnar expression for the `species` column.
 * Bracket access (`cols["first name"]`) works for column names that aren't valid identifiers.
 * Accessing an unknown column throws an error (with a typo suggestion when applicable).
 */
export type Cols<S extends Schema> = {
    readonly [K in keyof S & string]: Col<S[K]>
}

function buildCols<S extends Schema>(sch: S): Cols<S> {
    const target: Record<string, Col> = {}
    for (const name of Object.keys(sch)) {
        target[name] = col(name, sch[name]!) as Col
    }
    return new Proxy(target, {
        get(t, prop) {
            if (typeof prop === 'symbol' || prop in t) {
                return (t as any)[prop]
            }
            const name = prop as string
            const suggestion = suggestColumnName(name, Object.keys(t))
            throw new Error(
                `Column '${name}' does not exist.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
            )
        },
    }) as Cols<S>
}

// ---------------------------------------------------------------------------
// Schema-shape helpers
// ---------------------------------------------------------------------------

// Forces TS to display a computed type as a flat object literal in IDE hovers,
// rather than the raw `A & B` / `Omit<...> & { ... }` expression.
type Prettify<T> = { [K in keyof T]: T[K] } & {}

type AggResultSchema<A extends Record<string, IVExpr<any, 'scalar'>>> = {
    [K in keyof A]: A[K] extends IVExpr<infer T, 'scalar'> ? T : never
}

// Maps each aggregation name that collides with a group key to an error message,
// which then appears in the type error for that property.
type NoKeyCollisions<A, KS extends Schema> = {
    [K in keyof A & keyof KS & string]: `Aggregation '${K}' has the same name as a group key`
}

type DeriveSchema<S extends Schema, D extends Record<string, IVExpr<any, any>>> = Prettify<
    Omit<S, keyof D> & {
        [K in keyof D]: D[K] extends IVExpr<infer T, any> ? T : never
    }
>

type SelectInput<S extends Schema, D> = {
    [K in keyof D]: K extends keyof S ? IVExpr<any, any> | boolean : IVExpr<any, any>
}

type SelectSchema<S extends Schema, D> = Prettify<{
    [K in keyof D as D[K] extends false ? never : K]: D[K] extends IVExpr<infer T, any>
        ? T
        : D[K] extends boolean
          ? K extends keyof S
              ? S[K]
              : never
          : never
}>

type SortDir = 'asc' | 'desc'
type SortKeyOpts = { dir: SortDir; nulls?: NullsOrder }
type SortKeysObject<S extends Schema> = {
    [K in keyof S & string]?: SortDir | SortKeyOpts
}

// ---------------------------------------------------------------------------
// Relation class
// ---------------------------------------------------------------------------

export class Relation<S extends Schema = Schema, O extends IROp<S> = IROp<S>> {
    /**
     * A flat namespace of every column in the relation as a property.
     * @example penguins.cols.bill_length_mm.mean()
     * @example penguins.cols["first name"]  // bracket access for non-identifier names
     */
    readonly cols: Cols<S>

    constructor(/** @internal */ readonly _op: O) {
        this.cols = buildCols(_op.schema())
    }

    /**
     * The schema of the relation, i.e. the mapping of column names to their data types.
     * @example
     * const penguins = ty.table('penguins', { species: 'string', bill_length_mm: 'float64' })
     * penguins.derive(r => ({ bill_length_cm: r.bill_length_mm.div(10) })).schema
     * // Result: { species: 'string', bill_length_mm: 'float64', bill_length_cm: 'float64' }
     */
    get schema(): S {
        return this._op.schema()
    }

    /**
     * Filter rows using a boolean expression.
     * @example penguins.filter(r => r.bill_length_mm.gt(40))
     */
    filter(cb: (r: Cols<S>) => BooleanExpr): Relation<S, FilterOp<S>> {
        const condition = cb(this.cols)
        return new Relation(new FilterOp(this._op, condition.toOp()))
    }

    /**
     * Group rows by key columns, returning a {@link GroupedRelation} for aggregation.
     *
     * Use the plain-object form to group by existing columns.
     * @example
     * ```
     * penguins.groupBy({ species: true, year: true })
     * ```
     *
     * Use the callback form when you need to compute derived keys, eg turning the `year` column into a decade:
     * @example
     * ```
     * penguins.groupBy(r => ({ kind: r.species, decade: r.year.div(10) }))
     *   .agg(r => ({ count: ty.count(), mean_bill: r.bill_length_mm.mean() }))
     * ```
     */
    groupBy<K extends SelectInput<S, K>>(
        input: K & (keyof K extends never ? 'At least one grouping key is required' : K),
    ): GroupedRelation<S, SelectSchema<S, K>>
    groupBy<K extends SelectInput<S, K>>(
        input: (
            r: Cols<S>,
        ) => K & (keyof K extends never ? 'At least one grouping key is required' : K),
    ): GroupedRelation<S, SelectSchema<S, K>>
    groupBy<K extends SelectInput<S, K>>(
        input: K | ((r: Cols<S>) => K),
    ): GroupedRelation<S, SelectSchema<S, K>> {
        const groupingKeys = (
            typeof input === 'function' ? (input as any)(this.cols) : input
        ) as Record<string, IVExpr<any, any> | boolean>

        const { pairs: keyPairs, schema: keySchema } = this._resolveSelections(
            groupingKeys,
            'group by',
        )

        // We could extend this to support empty keys (aggregating the whole table) in the future.
        if (keyPairs.length === 0) {
            throw new Error('groupBy() requires at least one grouping key')
        }

        return new GroupedRelation<S, SelectSchema<S, K>>(
            this,
            keyPairs,
            keySchema as SelectSchema<S, K>,
        )
    }

    /**
     * Add computed columns to each row.
     *
     * Use the plain-object form for simple derivations that don't reference existing columns,
     * for example constant values:
     * @example
     * ```
     * penguins.derive({ year_offset: ty.lit(2000) })
     * ```
     *
     * Use the callback form when you need to compute new column values from existing columns:  
     * @example
     * ```
     * penguins.derive(r => ({ ratio: r.bill_length_mm.div(40) }))
     * ```
     */
    derive<D extends Record<string, IVExpr<any, any>>>(
        input: D | ((r: Cols<S>) => D),
    ): Relation<DeriveSchema<S, D>> {
        const derivations = typeof input === 'function' ? input(this.cols) : input
        const pairs = Object.entries(derivations).map(([k, v]) => [k, v.toOp()] as [string, IVOp])

        return new Relation(new DeriveOp(this._op, pairs)) as any
    }

    /**
     * Select a subset of columns, optionally computing new ones.
     *
     * Use the plain-object form to pick (or drop) existing columns by name:
     * @example
     * ```
     * penguins.select({ species: true, island: true, bill_length_mm: false })
     * ```
     *
     * Use the callback form when you need to compute new values from existing columns:
     * @example
     * ```
     * penguins.select(r => ({ species: r.species, age: r.year.sub(2000) }))
     * ```
     */
    select<D extends SelectInput<S, D>>(
        input: D | ((r: Cols<S>) => D),
    ): Relation<SelectSchema<S, D>, SelectOp<SelectSchema<S, D>>> {
        if (!input) {
            throw new Error(
                'select() requires a mapping object or callback. For example: .select({ species: true })',
            )
        }

        const selections = typeof input === 'function' ? (input as any)(this.cols) : input

        const { pairs } = this._resolveSelections(selections, 'select')

        if (pairs.length === 0) {
            throw new Error('select() requires at least one expression')
        }

        return new Relation(new SelectOp(this._op, pairs)) as any
    }

    /**
     * Resolve a select-style mapping into output pairs and their schema.
     * `true` keeps the existing column of that name, `false` omits it,
     * and an expression is computed under that name.
     * `verb` names the calling operation in error messages, eg "Cannot select 'x'".
     */
    private _resolveSelections(
        selections: Record<string, IVExpr<any, any> | boolean>,
        verb: string,
    ): { pairs: [string, IVOp][]; schema: Record<string, DataType> } {
        const pairs: [string, IVOp][] = []
        const schema: Record<string, DataType> = {}
        for (const [k, v] of Object.entries(selections)) {
            if (v === false) {
                continue
            }
            if (v === true) {
                if (!(k in this.schema)) {
                    const suggestion = suggestColumnName(k, Object.keys(this.schema))
                    throw new Error(
                        `Cannot ${verb} '${k}': column does not exist.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
                    )
                }
                pairs.push([k, (this.cols as any)[k].toOp() as IVOp])
                schema[k] = this.schema[k]!
            } else {
                pairs.push([k, v.toOp() as unknown as IVOp])
                schema[k] = v.dtype()
            }
        }
        return { pairs, schema }
    }

    /**
     * Sort rows by one or more keys.
     *
     * Plain-object form keys are column names; values are `'asc'`, `'desc'`,
     * or `{ dir, nulls? }`.
     *
     * @example penguins.sort({ year: 'desc' })
     * @example penguins.sort({ species: 'asc', year: { dir: 'desc', nulls: 'last' } })
     * @example penguins.sort(r => r.count.desc())
     * @example penguins.sort(r => [r.species, r.year.desc({ nulls: 'last' })])
     */
    sort(
        input:
            | SortKeysObject<S>
            | ((r: Cols<S>) => SortExpr | IVExpr<any, any> | (SortExpr | IVExpr<any, any>)[]),
    ): Relation<S, SortOp<S>> {
        const sortKeys: SortSpec[] =
            typeof input === 'function'
                ? this._sortKeysFromCallback(input)
                : this._sortKeysFromObject(input)
        if (sortKeys.length === 0) {
            throw new Error('sort() requires at least one key')
        }
        return new Relation(new SortOp(this._op, sortKeys))
    }

    private _sortKeysFromCallback(
        cb: (r: Cols<S>) => SortExpr | IVExpr<any, any> | (SortExpr | IVExpr<any, any>)[],
    ): SortSpec[] {
        const result = cb(this.cols)
        const keysList = Array.isArray(result) ? result : [result]
        return keysList.map(k =>
            k instanceof SortExpr ? k.toSortSpec() : new SortSpec(k.toOp(), 'asc'),
        )
    }

    private _sortKeysFromObject(obj: SortKeysObject<S>): SortSpec[] {
        const out: SortSpec[] = []
        for (const [name, value] of Object.entries(obj) as [string, SortDir | SortKeyOpts][]) {
            if (!(name in this.schema)) {
                const suggestion = suggestColumnName(name, Object.keys(this.schema))
                throw new Error(
                    `Cannot sort by '${name}': column does not exist.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
                )
            }
            const colOp = (this.cols as any)[name].toOp() as IVOp
            if (typeof value === 'string') {
                out.push(new SortSpec(colOp, value))
            } else {
                out.push(new SortSpec(colOp, value.dir, value.nulls))
            }
        }
        return out
    }

    /**
     * Take the first n rows.
     * @example penguins.take(10)
     */
    take(n: number): Relation<S, TakeOp<S>> {
        return new Relation(new TakeOp(this._op, n))
    }

    compile<R>(compiler: RCompiler<R, O>): R {
        return compiler.compileROp(this._op)
    }
}

// ---------------------------------------------------------------------------
// GroupedRelation
// ---------------------------------------------------------------------------

/**
 * The result of calling {@link Relation.groupBy}. Use {@link GroupedRelation.agg}
 * to produce a new aggregated {@link Relation}.
 */
export class GroupedRelation<S extends Schema, KS extends Schema> {
    constructor(
        private readonly _source: Relation<S>,
        private readonly _keyPairs: [string, IVOp][],
        /** @internal */ readonly _keySchema: KS,
    ) {}

    /**
     * Aggregate the group with a record of scalar expressions.
     *
     * Use the plain-object form for aggregations that don't reference columns:
     * @example
     * ```
     * penguins.groupBy({ species: true }).agg({ count: ty.count() })
     * ```
     *
     * Use the callback form when you need to aggregate existing columns:
     * @example
     * ```
     * penguins.groupBy({ species: true })
     *   .agg(r => ({ count: ty.count(), mean_bill: r.bill_length_mm.mean() }))
     * ```
     *
     * Aggregation names must differ from the group key names.
     */
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: A & NoKeyCollisions<A, KS>,
    ): Relation<Prettify<KS & AggResultSchema<A>>, GroupOp<Prettify<KS & AggResultSchema<A>>>>
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: (r: Cols<S>) => A & NoKeyCollisions<A, KS>,
    ): Relation<Prettify<KS & AggResultSchema<A>>, GroupOp<Prettify<KS & AggResultSchema<A>>>>
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: A | ((r: Cols<S>) => A),
    ): Relation<Prettify<KS & AggResultSchema<A>>, GroupOp<Prettify<KS & AggResultSchema<A>>>> {
        const aggregations = typeof input === 'function' ? input(this._source.cols) : input

        for (const [key, expr] of Object.entries(aggregations)) {
            if (key in this._keySchema) {
                throw new Error(`Aggregation '${key}' has the same name as a group key`)
            }
            if (expr.dshape() !== 'scalar') {
                throw new Error(
                    `Aggregation '${key}' must be a scalar expression, but got dshape='${expr.dshape()}'`,
                )
            }
        }

        const pairs = Object.entries(aggregations).map(([k, v]) => [k, v.toOp()] as [string, IVOp])

        return new Relation(new GroupOp(this._source._op, this._keyPairs, pairs)) as any
    }
}

// ---------------------------------------------------------------------------
// Public factory function
// ---------------------------------------------------------------------------

/**
 * Define a relation backed by a database table or view.
 * @param name The table name, or an array of identifiers ending in the table name,
 *   eg `['myschema', 'mytable']` or `['mycatalog', 'myschema', 'mytable']`.
 *   Every identifier is used literally and quoted by the compiler. A string is a
 *   single identifier, so a string containing `.` is rejected as ambiguous:
 *   use `['myschema', 'mytable']` for a qualified name, or `['my.table']` for a
 *   table whose name contains a dot.
 * @param sch An object describing the schema, where keys are column names and values are data types.
 * @example
 * const penguins = table('penguins', {
 *   species: DT.string,
 *   year: DT.int32,
 *   bill_length_mm: DT.float64,
 * })
 * const orders = table(['sales', 'orders'], { id: DT.int64 })
 */
export function table<S extends IntoSchema>(
    name: string | TablePath,
    sch: S,
): Relation<InferSchema<S>, FromOp<InferSchema<S>>> {
    return new Relation(new FromOp(toTablePath(name), schema(sch)))
}

function toTablePath(name: string | TablePath): TablePath {
    if (typeof name !== 'string') {
        return name
    }
    if (name.includes('.')) {
        throw new Error(
            `Table name ${JSON.stringify(name)} contains '.', which is ambiguous. ` +
                `For a qualified name pass an array of identifiers, eg ${JSON.stringify(name.split('.'))}. ` +
                `For a table whose name contains a dot, pass it as a one-element array, eg ${JSON.stringify([name])}.`,
        )
    }
    return [name]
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
 * Typically `old` is a placeholder made by {@link relation}, and `new` says where its
 * rows come from. Any relation can be replaced, eg a table can be swapped for a
 * {@link memTable} in tests. Relations are matched by identity, not by structure.
 *
 * Each `new` must have the same column names and dtypes as its `old`.
 * Throws if an `old` is not used in `rel`, or is given twice.
 * `rel` is unchanged.
 * @example
 * const people = relation({ name: 'string', age: 'int32' })
 * const adults = people.filter(r => r.age.ge(18))
 * replace(adults, [[people, table(['hr', 'people'], people.schema)]])
 * replace(adults, [[people, memTable([{ name: 'Ann', age: 30 }], people.schema)]])
 */
export function replace<
    S extends Schema,
    O extends IROp<S>,
    const P extends readonly Replacement[],
>(rel: Relation<S, O>, replacements: P & CheckedReplacements<P>): Relation<S, O> {
    const byOp = new Map<IROp, IROp>()
    for (const [oldRel, newRel] of replacements as readonly Replacement[]) {
        if (byOp.has(oldRel._op)) {
            throw new Error(`replace() got the same relation to replace twice`)
        }
        checkSameSchema(oldRel.schema, newRel.schema)
        byOp.set(oldRel._op, newRel._op)
    }
    const used = new Set<IROp>()
    const walk = (op: IROp): IROp => {
        const replacement = byOp.get(op)
        if (replacement !== undefined) {
            used.add(op)
            return replacement
        }
        const upstream = (op as { source?: unknown }).source
        if (!isROp(upstream)) {
            return op
        }
        const newUpstream = walk(upstream)
        if (newUpstream === upstream) {
            return op
        }
        // Copy the op with its new source. The schema is cached per instance, so clear it.
        const copy = Object.create(Object.getPrototypeOf(op))
        Object.assign(copy, op, { source: newUpstream, _schema: undefined })
        return copy
    }
    const newOp = walk(rel._op)
    const unused = [...byOp.keys()].filter(op => !used.has(op))
    if (unused.length > 0) {
        const describe = unused.map(op => `{${Object.keys(op.schema()).join(', ')}}`).join(', ')
        throw new Error(
            `replace() got ${unused.length} relation(s) that are not used in this relation, with columns ${describe}`,
        )
    }
    return new Relation(newOp as O)
}

function checkSameSchema(expected: Schema, actual: Schema): void {
    const describe = (sch: Schema) =>
        Object.entries(sch)
            .map(([k, v]) => `${k}: ${v.typecode}${'size' in v ? v.size : ''}`)
            .join(', ')
    const expectedNames = Object.keys(expected)
    const actualNames = Object.keys(actual)
    const same =
        expectedNames.length === actualNames.length &&
        expectedNames.every(name => name in actual && dtypeEq(expected[name]!, actual[name]!))
    if (!same) {
        throw new Error(
            `replace() new schema {${describe(actual)}} does not match old schema {${describe(expected)}}`,
        )
    }
}
