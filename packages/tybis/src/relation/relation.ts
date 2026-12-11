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
    JoinOp,
    type BuiltinROp,
    type JoinHow,
    type TablePath,
} from './rops.js'
import {
    checkJoinPredicate,
    joinOutputs,
    keysPredicate,
    type JoinKey,
    type JoinSchema,
    type KeysOf,
    type Nullable,
    type PairJoinHow,
    type SuffixClash,
} from './join.js'
import type { RCompiler } from '../compilers/base.js'
import { type IVOp, type IVExpr } from '../value/core.js'
import {
    ColRefOp,
    ScalarSubqueryOp,
    SortSpec,
    isAggregateOp,
    type JoinSide,
    type NullsOrder,
} from '../value/ops.js'
import { someVOp, walkVOp } from '../value/walk.js'
import { BooleanExpr, SortExpr, VExpr, vOpToVExpr, type IsOneColumn } from '../value/expr.js'
import type * as dt from '../datatype.js'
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

function buildCols<S extends Schema>(sch: S, side?: JoinSide): Cols<S> {
    const target: Record<string, Col> = {}
    for (const name of Object.keys(sch)) {
        target[name] = vOpToVExpr(new ColRefOp(name, sch[name]!, side)) as Col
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

/** `S` when it has exactly one column; otherwise a schema whose only key names the problem. */
type OneColumn<S extends Schema> =
    IsOneColumn<S> extends true
        ? S
        : { 'asScalar() needs a relation with exactly one column': DataType }

/** The dtype of the value of a one-column relation used as a scalar: nullable, since there may be no row. */
type ScalarDtype<S extends Schema> =
    Nullable<S[keyof S]> extends infer D extends DataType ? D : never

/** The `on` argument of a join: a predicate over both sides, or shared key column names. */
type JoinOn<L extends Schema, R extends Schema> =
    | ((l: Cols<L>, r: Cols<R>) => IVExpr<dt.DTBoolean, any>)
    | JoinKey<L, R>
    | readonly JoinKey<L, R>[]

/** Turns a suffix collision into a type error on the `right` argument. */
type NoSuffixClash<
    L extends Schema,
    R extends Schema,
    Keys extends PropertyKey,
    Suffix extends string,
> = [SuffixClash<L, R, Keys, Suffix>] extends [never]
    ? unknown
    : {
          [
              K in `Renaming a right column to '${SuffixClash<L, R, Keys, Suffix> & string}' collides with another column; pass a different suffix`
          ]: never
      }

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
        const condition = cb(this.cols).toOp()
        checkRowExprs('filter', [condition], false)
        return new Relation(new FilterOp(this._op, condition))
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
        checkRowExprs(
            'groupBy',
            keyPairs.map(([, v]) => v),
            false,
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
     * Aggregate the whole relation into a single row.
     *
     * Takes the same input as {@link GroupedRelation.agg}, with no group keys.
     * @example
     * ```
     * penguins.agg(r => ({ n: ty.count(), longest: r.bill_length_mm.max() }))
     * ```
     */
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: A | ((r: Cols<S>) => A),
    ): Relation<Prettify<AggResultSchema<A>>, GroupOp<Prettify<AggResultSchema<A>>>> {
        return new GroupedRelation<S, Record<never, DataType>>(this, [], {}).agg(
            input as any,
        ) as any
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
        checkRowExprs(
            'derive',
            pairs.map(([, v]) => v),
            true,
        )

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
        checkRowExprs(
            'select',
            pairs.map(([, v]) => v),
            true,
        )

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
        checkRowExprs(
            'sort',
            sortKeys.map(k => k.op),
            false,
        )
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

    /**
     * Join with another relation.
     *
     * `on` is either a predicate callback, which receives the columns of each side,
     * or the name (or names) of columns that both sides share, which are compared with `eq`.
     *
     * The result has every left column, then every right column.
     * A right column whose name is also a left column gets `suffix` appended (default `'_right'`).
     * With the shorthand, each key appears once:
     * for `inner` and `left` it holds the left value, for `right` the right value,
     * and for `full` the first non-null of the two.
     *
     * With `how: 'left'` the right columns become nullable, with `'right'` the left ones,
     * and with `'full'` both.
     *
     * @example orders.join(customers, (o, c) => o.customer_id.eq(c.id))
     * @example orders.join(shipments, 'order_id', { how: 'left' })
     * @example employees.join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
     */
    join<
        R extends Schema,
        On extends JoinOn<S, R>,
        How extends PairJoinHow = 'inner',
        Suffix extends string = '_right',
    >(
        right: Relation<R, any> & NoSuffixClash<S, R, KeysOf<On>, Suffix>,
        on: On,
        opts?: { how?: How; suffix?: Suffix },
    ): Relation<
        JoinSchema<S, R, How, KeysOf<On>, Suffix>,
        JoinOp<JoinSchema<S, R, How, KeysOf<On>, Suffix>>
    > {
        const how: PairJoinHow = opts?.how ?? 'inner'
        return this._join(right, how, on, opts?.suffix ?? '_right') as any
    }

    /**
     * Pair every left row with every right row.
     * Column names are resolved as in {@link Relation.join}.
     * @example sizes.crossJoin(colors)
     */
    crossJoin<R extends Schema, Suffix extends string = '_right'>(
        right: Relation<R, any> & NoSuffixClash<S, R, never, Suffix>,
        opts?: { suffix?: Suffix },
    ): Relation<
        JoinSchema<S, R, 'cross', never, Suffix>,
        JoinOp<JoinSchema<S, R, 'cross', never, Suffix>>
    > {
        return this._join(right, 'cross', undefined, opts?.suffix ?? '_right') as any
    }

    /**
     * Keep the rows that match at least one row of `right`, each once. Only the columns of this relation are kept.
     * `on` is as in {@link Relation.join}.
     * @example customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
     */
    semiJoin<R extends Schema, On extends JoinOn<S, R>>(
        right: Relation<R, any>,
        on: On,
    ): Relation<S, JoinOp<S>> {
        return this._join(right, 'semi', on, '') as any
    }

    /**
     * Keep the rows that match no row of `right`. Only the columns of this relation are kept.
     * A row whose key is null matches nothing, so it is kept.
     * `on` is as in {@link Relation.join}.
     * @example customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))
     */
    antiJoin<R extends Schema, On extends JoinOn<S, R>>(
        right: Relation<R, any>,
        on: On,
    ): Relation<S, JoinOp<S>> {
        return this._join(right, 'anti', on, '') as any
    }

    private _join(
        right: Relation<any, any>,
        how: JoinHow,
        on: unknown,
        suffix: string,
    ): Relation<Schema, JoinOp<Schema>> {
        let predicate: IVOp<dt.DTBoolean> | undefined
        let keys: string[] = []
        if (typeof on === 'function') {
            const result = on(
                buildCols(this.schema, 'left'),
                buildCols(right.schema, 'right'),
            ) as IVExpr<dt.DTBoolean>
            predicate = result.toOp()
            if (predicate.dtype().typecode !== 'boolean') {
                throw new Error(
                    `A join predicate must be a boolean expression, got ${JSON.stringify(predicate.dtype())}`,
                )
            }
            checkJoinPredicate(predicate)
        } else if (on !== undefined) {
            keys = Array.isArray(on) ? on : [on as string]
            predicate = keysPredicate(this.schema, right.schema, keys)
        }
        const outputs = joinOutputs(this.schema, right.schema, how, keys, suffix)
        return new Relation(new JoinOp(this._op, right._op, how, predicate, outputs))
    }

    /**
     * Use this relation as a single value, eg to compare a column with an aggregate of another relation.
     *
     * The relation must have exactly one column (checked by the types) and provably at most one row
     * (checked when called): it must end in a whole-relation {@link Relation.agg} or a `take(1)`,
     * followed only by ops that do not add rows. The value is null when there are no rows.
     *
     * @example
     * ```
     * const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
     * orders.filter(r => r.amount.gt(avg))
     * ```
     */
    asScalar(this: Relation<OneColumn<S>, any>): VExpr<ScalarDtype<S>, 'scalar'> {
        const sch: Schema = this.schema
        const names = Object.keys(sch)
        if (names.length !== 1) {
            throw new Error(
                `asScalar() needs a relation with exactly one column, got ${names.length}: ${names.join(', ')}`,
            )
        }
        if (!atMostOneRow(this._op)) {
            throw new Error(
                'asScalar() needs a relation with at most one row: end it with agg() or take(1)',
            )
        }
        const dtype = { ...sch[names[0]!]!, nullable: true }
        return vOpToVExpr(new ScalarSubqueryOp(this._op, dtype)) as any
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

/** Whether `op` contains an aggregate that is not the function of a window. */
function hasBareAggregate(op: IVOp): boolean {
    let found = false
    walkVOp(op, o => {
        if (found || o.kind === 'window') return false
        if (isAggregateOp(o)) found = true
        return !found
    })
    return found
}

/**
 * Check the per-row expressions of `verb`: no aggregate outside a window, and,
 * unless `windows` is set, no window function.
 */
function checkRowExprs(verb: string, exprs: IVOp[], windows: boolean): void {
    for (const op of exprs) {
        if (!windows && someVOp(op, o => o.kind === 'window')) {
            throw new Error(
                `${verb}() cannot contain a window function: compute it with derive() first`,
            )
        }
        if (hasBareAggregate(op)) {
            throw new Error(
                `${verb}() cannot contain an aggregate: use agg(), or .over() to evaluate it over a window`,
            )
        }
    }
}

/**
 * Whether `op` provably produces at most one row: it is a whole-relation aggregate or a take
 * of at most one row, followed only by ops that do not add rows.
 */
function atMostOneRow(op: IROp): boolean {
    const node = op as BuiltinROp
    switch (node.kind) {
        case 'group':
            return node.keys.length === 0 || atMostOneRow(node.source)
        case 'take':
            return node.n <= 1 || atMostOneRow(node.source)
        case 'filter':
        case 'sort':
        case 'derive':
        case 'select':
            return atMostOneRow(node.source)
        case 'join':
            return (node.how === 'semi' || node.how === 'anti') && atMostOneRow(node.left)
        case 'from':
            return false
        default:
            return false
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
