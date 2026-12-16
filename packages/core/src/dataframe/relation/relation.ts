import { type DataType } from '../../ir/datatype.js'
import { schema, type Schema, type InferSchema, type IntoSchema } from '../../ir/schema.js'
import type { AsSchema, RuleOut, StaticRule } from '../../ir/typefn.js'
import type { IROp } from '../../ir/ir.js'
import {
    AntiJoin,
    Filter,
    Group,
    Derive,
    Join,
    Select,
    SemiJoin,
    Sort,
    Take,
    From,
    type BuiltinROp,
    type JoinHow,
    type TablePath,
} from '../../ir/ops/relation.js'
import {
    checkJoinPredicate,
    isReducingOp,
    joinOutputs,
    keysPredicate,
    sideRef,
    type JoinKey,
    type JoinSchema,
    type KeysOf,
    type PairJoinHow,
    type SuffixClash,
} from './join.js'
import { compile, type Compiler, type ResultOf } from '../../ir/compilers/rules.js'
import { REQ, type SupportCheck, type DtReq, type ReqOf, type ReqOfRecord } from '../../ir/req.js'
import type { IVOp } from '../../ir/ir.js'
import type { IVExpr } from '../value/core.js'
import {
    ScalarSubquery,
    SortKey,
    type JoinSide,
    type SortKeyOp,
    type NullsOrder,
} from '../../ir/ops/value.js'
import { someVOp, walkVOp } from '../../ir/walk.js'
import { BooleanExpr, SortExpr, col, vOpToVExpr, VExpr, type IsOneColumn } from '../value/expr.js'
import type * as dt from '../../ir/datatype.js'
import type { DataShape } from '../../ir/datashape.js'
import { suggestColumnName } from '../../utils/typo.js'

// ---------------------------------------------------------------------------
// Column namespace
// ---------------------------------------------------------------------------

type Col<DT extends DataType = DataType> = VExpr<DT, 'columnar', 'col_ref' | DtReq<DT>>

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
        target[name] = (side
            ? vOpToVExpr(sideRef(name, sch[name]!, side))
            : col(name, sch[name]!)) as unknown as Col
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

// Maps each aggregation name that collides with a group key to an error message,
// which then appears in the type error for that property.
type NoKeyCollisions<A, KS extends Schema> = {
    [K in keyof A & keyof KS & string]: `Aggregation '${K}' has the same name as a group key`
}

type SelectInput<S extends Schema, D> = {
    [K in keyof D]: K extends keyof S ? IVExpr<any, any> | boolean : IVExpr<any, any>
}

/** The schema op `D`'s rule gives for the inputs `In`. */
type SchemaBy<
    D extends { readonly '~rules'?: { readonly schema: StaticRule<Schema> } },
    In,
> = RuleOut<D, 'schema', In>

/**
 * The values of a select-style mapping, as the `Select` rule reads them: each expression, and
 * the dtype in `S` of each kept column.
 */
// Kept columns come from `Pick<S, ...>`, not `K extends keyof S ? S[K] : never`, so that
// TypeScript can verify that `Relation` is covariant in `S`.
type SelectValues<S extends Schema, D> = {
    [K in keyof D as D[K] extends IVExpr<any, any> ? K : never]: D[K]
} & Pick<S, KeptKeys<D> & keyof S>

/** The keys of a select-style mapping that keep an existing column: those set to `true`. */
type KeptKeys<D> = {
    [K in keyof D]: D[K] extends false ? never : D[K] extends boolean ? K : never
}[keyof D]

/** A value op with the dtype and shape of `V`, a dtype or an expression. */
type OpOfValue<V> = V extends DataType
    ? IVOp<V>
    : V extends IVExpr<infer D, infer DS>
      ? IVOp<D, DS>
      : IVOp
/** The value ops of a record of dtypes and expressions. */
type OpsOf<V> = { [K in keyof V]: OpOfValue<V[K]> }

/** The schema of a select-style mapping. */
type SelectSchema<S extends Schema, D> = AsSchema<
    ReturnType<typeof Select.schema<{ source: IROp<S>; exprs: OpsOf<SelectValues<S, D>> }>>
>
/** The schema of `S` with the columns of `D` added. */
type DeriveSchema<S extends Schema, D> = AsSchema<
    ReturnType<typeof Derive.schema<{ source: IROp<S>; exprs: OpsOf<D> }>>
>

/** The `dtype:*` tokens of every column of `S`. */
export type SchemaReq<S extends Schema> = { [K in keyof S]: DtReq<S[K]> }[keyof S]

/** The tokens of a select-style mapping: those of each expression, plus `col_ref` for kept columns. */
type SelectionReq<D> =
    | { [K in keyof D]: D[K] extends boolean ? 'col_ref' : ReqOf<D[K]> }[keyof D]
    | never

type SortKeyInput = SortExpr<string> | IVExpr<any, any>

/** The tokens of the keys a sort callback returns. */
type SortKeysReq<K> = K extends readonly (infer E)[] ? ReqOf<E> : ReqOf<K>

/** `unknown` when `S` has exactly one column; otherwise a type whose only key names the problem. */
type OneColumnCheck<S extends Schema> =
    IsOneColumn<S> extends true
        ? unknown
        : { 'asScalar() needs a relation with exactly one column': never }

/** The dtype of a one-column relation used as a value: nullable, since there may be no row. */
type ScalarDtype<S extends Schema> = RuleOut<typeof ScalarSubquery, 'dtype', S>

/** The `on` argument of a join: a predicate over both sides, or shared key column names. */
type JoinOn<L extends Schema, R extends Schema> =
    | ((l: Cols<L>, r: Cols<R>) => IVExpr<dt.DTBoolean, any>)
    | JoinKey<L, R>
    | readonly JoinKey<L, R>[]

/** The tokens of a join's `on`: those of the predicate, or the equalities of shorthand keys. */
type OnReq<On> = On extends (...args: any[]) => infer E
    ? ReqOf<E>
    : On extends readonly unknown[]
      ? 'eq' | 'and' | 'col_ref'
      : 'eq' | 'col_ref'

/** `coalesce` when a full join merges shorthand keys. */
type KeyMergeReq<How, On> = How extends 'full'
    ? [KeysOf<On>] extends [never]
        ? never
        : 'coalesce'
    : never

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

// `Relation` is covariant in `S` and `R` (`out`), so TypeScript relates two relations by
// comparing their type arguments, not every member, eg when one is passed to a parameter
// of type `Relation<Schema, string>`. TypeScript checks the annotation, and cannot prove
// covariance through a conditional type of `S` or `R`, so the members that need one (the
// joins, `asScalar` and `compile`) read the schema or the tokens from their `this`.

/**
 * A query that produces rows with schema `S`, and needs a compiler that supports the
 * requirement tokens `R` (see {@link ReqOf}).
 */
export class Relation<out S extends Schema = Schema, out R extends string = string> {
    declare readonly [REQ]?: R
    /**
     * A flat namespace of every column in the relation as a property.
     * @example penguins.cols.bill_length_mm.mean()
     * @example penguins.cols["first name"]  // bracket access for non-identifier names
     */
    readonly cols: Cols<S>

    constructor(/** @internal */ readonly _op: IROp) {
        this.cols = buildCols(_op.schema as S)
    }

    /**
     * The schema of the relation, i.e. the mapping of column names to their data types.
     * @example
     * const penguins = ty.table('penguins', { species: 'string', bill_length_mm: 'float64' })
     * penguins.derive(r => ({ bill_length_cm: r.bill_length_mm.div(10) })).schema
     * // Result: { species: 'string', bill_length_mm: 'float64', bill_length_cm: 'float64' }
     */
    get schema(): S {
        return this._op.schema as S
    }

    /**
     * Filter rows using a boolean expression.
     * @example penguins.filter(r => r.bill_length_mm.gt(40))
     */
    filter<C extends BooleanExpr<DataShape, string>>(
        cb: (r: Cols<S>) => C,
    ): Relation<S, R | 'filter' | ReqOf<C>> {
        const condition = cb(this.cols).toOp()
        checkRowExprs('filter', [condition], false)
        return new Relation(Filter.make({ source: this._op, condition }))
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
    ): GroupedRelation<S, SelectSchema<S, K>, R | SelectionReq<K>>
    groupBy<K extends SelectInput<S, K>>(
        input: (
            r: Cols<S>,
        ) => K & (keyof K extends never ? 'At least one grouping key is required' : K),
    ): GroupedRelation<S, SelectSchema<S, K>, R | SelectionReq<K>>
    groupBy<K extends SelectInput<S, K>>(
        input: K | ((r: Cols<S>) => K),
    ): GroupedRelation<S, SelectSchema<S, K>, R | SelectionReq<K>> {
        const groupingKeys = (
            typeof input === 'function' ? (input as any)(this.cols) : input
        ) as Record<string, IVExpr<any, any> | boolean>

        const { exprs: keyExprs, schema: keySchema } = this._resolveSelections(
            groupingKeys,
            'group by',
        )

        if (Object.keys(keyExprs).length === 0) {
            throw new Error(
                'groupBy() requires at least one grouping key; use agg() to aggregate every row',
            )
        }
        checkRowExprs('groupBy', Object.values(keyExprs), false)

        return new GroupedRelation<S, SelectSchema<S, K>, R | SelectionReq<K>>(
            this,
            keyExprs,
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
    ): Relation<DeriveSchema<S, D>, R | 'derive' | ReqOfRecord<D>> {
        const derivations = typeof input === 'function' ? input(this.cols) : input
        const exprs: Record<string, IVOp> = {}
        for (const [k, v] of Object.entries(derivations)) exprs[k] = v.toOp()
        checkRowExprs('derive', Object.values(exprs), true)
        return new Relation(Derive.make({ source: this._op, exprs })) as any
    }

    /**
     * Aggregate every row into one row. Takes the same input as {@link GroupedRelation.agg}.
     * @example penguins.agg(r => ({ n: ty.count(), longest: r.bill_length_mm.max() }))
     */
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: A | ((r: Cols<S>) => A),
    ): Relation<SchemaBy<typeof Group, A>, R | 'group' | ReqOfRecord<A>> {
        return new GroupedRelation<S, {}, R>(this, {}, {}).agg(input as any) as any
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
    ): Relation<SelectSchema<S, D>, R | 'select' | SelectionReq<D>> {
        if (!input) {
            throw new Error(
                'select() requires a mapping object or callback. For example: .select({ species: true })',
            )
        }

        const selections = typeof input === 'function' ? (input as any)(this.cols) : input

        const { exprs } = this._resolveSelections(selections, 'select')

        if (Object.keys(exprs).length === 0) {
            throw new Error('select() requires at least one expression')
        }
        checkRowExprs('select', Object.values(exprs), true)

        return new Relation(Select.make({ source: this._op, exprs })) as any
    }

    /**
     * Resolve a select-style mapping into output expressions and their schema.
     * `true` keeps the existing column of that name, `false` omits it,
     * and an expression is computed under that name.
     * `verb` names the calling operation in error messages, eg "Cannot select 'x'".
     */
    private _resolveSelections(
        selections: Record<string, IVExpr<any, any> | boolean>,
        verb: string,
    ): { exprs: Record<string, IVOp>; schema: Record<string, DataType> } {
        const exprs: Record<string, IVOp> = {}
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
                exprs[k] = (this.cols as any)[k].toOp() as IVOp
                schema[k] = this.schema[k]!
            } else {
                exprs[k] = v.toOp() as unknown as IVOp
                schema[k] = v.dtype()
            }
        }
        return { exprs, schema }
    }

    /**
     * Sort rows by one or more keys.
     *
     * Plain-object form keys are column names; values are `'asc'`, `'desc'`,
     * or `{ dir, nulls? }`. Nulls sort last in either direction unless `nulls` says otherwise.
     *
     * @example penguins.sort({ year: 'desc' })
     * @example penguins.sort({ species: 'asc', year: { dir: 'desc', nulls: 'last' } })
     * @example penguins.sort(r => r.count.desc())
     * @example penguins.sort(r => [r.species, r.year.desc({ nulls: 'last' })])
     */
    sort(input: SortKeysObject<S>): Relation<S, R | 'sort' | 'sort_key' | 'col_ref'>
    sort<K extends SortKeyInput | SortKeyInput[]>(
        input: (r: Cols<S>) => K,
    ): Relation<S, R | 'sort' | 'sort_key' | SortKeysReq<K>>
    sort(
        input: SortKeysObject<S> | ((r: Cols<S>) => SortKeyInput | SortKeyInput[]),
    ): Relation<S, string> {
        const sortKeys: SortKeyOp[] =
            typeof input === 'function'
                ? this._sortKeysFromCallback(input)
                : this._sortKeysFromObject(input)
        if (sortKeys.length === 0) {
            throw new Error('sort() requires at least one key')
        }
        checkRowExprs('sort', sortKeys, false)
        return new Relation(Sort.make({ source: this._op, keys: sortKeys }))
    }

    private _sortKeysFromCallback(cb: (r: Cols<S>) => SortKeyInput | SortKeyInput[]): SortKeyOp[] {
        const result = cb(this.cols)
        const keysList = Array.isArray(result) ? result : [result]
        return keysList.map(k =>
            k instanceof SortExpr
                ? k.toOp()
                : SortKey.make({ operand: k.toOp(), direction: 'asc' }),
        )
    }

    private _sortKeysFromObject(obj: SortKeysObject<S>): SortKeyOp[] {
        const out: SortKeyOp[] = []
        for (const [name, value] of Object.entries(obj) as [string, SortDir | SortKeyOpts][]) {
            if (!(name in this.schema)) {
                const suggestion = suggestColumnName(name, Object.keys(this.schema))
                throw new Error(
                    `Cannot sort by '${name}': column does not exist.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
                )
            }
            const operand = (this.cols as any)[name].toOp() as IVOp
            if (typeof value === 'string') {
                out.push(SortKey.make({ operand, direction: value }))
            } else if (value.nulls === undefined) {
                out.push(SortKey.make({ operand, direction: value.dir }))
            } else {
                out.push(SortKey.make({ operand, direction: value.dir, nulls: value.nulls }))
            }
        }
        return out
    }

    /**
     * Take the first n rows.
     * @example penguins.take(10)
     */
    take(n: number): Relation<S, R | 'take'> {
        return new Relation(Take.make({ source: this._op, n }))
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
        L extends Schema,
        RS extends Schema,
        RR extends string,
        On extends JoinOn<L, RS>,
        How extends PairJoinHow = 'inner',
        Suffix extends string = '_right',
    >(
        this: Relation<L, R>,
        right: Relation<RS, RR> & NoSuffixClash<L, RS, KeysOf<On>, Suffix>,
        on: On,
        opts?: { how?: How; suffix?: Suffix },
    ): Relation<
        JoinSchema<L, RS, How, KeysOf<On>, Suffix>,
        R | RR | 'join' | 'col_ref' | OnReq<On> | KeyMergeReq<How, On>
    > {
        return this._join(right, opts?.how ?? 'inner', on, opts?.suffix ?? '_right') as any
    }

    /**
     * Pair every left row with every right row. Column names are resolved as in {@link Relation.join}.
     * @example sizes.crossJoin(colors)
     */
    crossJoin<
        L extends Schema,
        RS extends Schema,
        RR extends string,
        Suffix extends string = '_right',
    >(
        this: Relation<L, R>,
        right: Relation<RS, RR> & NoSuffixClash<L, RS, never, Suffix>,
        opts?: { suffix?: Suffix },
    ): Relation<JoinSchema<L, RS, 'cross', never, Suffix>, R | RR | 'join' | 'col_ref'> {
        return this._join(right, 'cross', undefined, opts?.suffix ?? '_right') as any
    }

    /**
     * Keep the rows that match at least one row of `right`, each once. Only the columns of this
     * relation are kept. `on` is as in {@link Relation.join}.
     * @example customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
     */
    semiJoin<L extends Schema, RS extends Schema, RR extends string, On extends JoinOn<L, RS>>(
        this: Relation<L, R>,
        right: Relation<RS, RR>,
        on: On,
    ): Relation<L, R | RR | 'semi_join' | OnReq<On>> {
        return new Relation(SemiJoin.make(this._exists(right, on)))
    }

    /**
     * Keep the rows that match no row of `right`. Only the columns of this relation are kept.
     * A row whose key is null matches nothing, so it is kept. `on` is as in {@link Relation.join}.
     * @example customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))
     */
    antiJoin<L extends Schema, RS extends Schema, RR extends string, On extends JoinOn<L, RS>>(
        this: Relation<L, R>,
        right: Relation<RS, RR>,
        on: On,
    ): Relation<L, R | RR | 'anti_join' | OnReq<On>> {
        return new Relation(AntiJoin.make(this._exists(right, on)))
    }

    /** The predicate of a join, and the shorthand keys if `on` names them. */
    private _predicate(
        right: Relation<any, any>,
        on: unknown,
    ): { predicate: IVOp<dt.DTBoolean>; keys: string[] } {
        if (typeof on === 'function') {
            const predicate = (
                on(buildCols(this.schema, 'left'), buildCols(right.schema, 'right')) as IVExpr
            ).toOp() as IVOp<dt.DTBoolean>
            checkJoinPredicate(predicate)
            return { predicate, keys: [] }
        }
        const keys = Array.isArray(on) ? (on as string[]) : [on as string]
        return { predicate: keysPredicate(this.schema, right.schema, keys), keys }
    }

    private _join(right: Relation<any, any>, how: JoinHow, on: unknown, suffix: string) {
        if (how === 'cross') {
            const outputs = joinOutputs(this.schema, right.schema, how, [], suffix)
            return new Relation(Join.make({ left: this._op, right: right._op, outputs, how }))
        }
        const { predicate, keys } = this._predicate(right, on)
        const outputs = joinOutputs(this.schema, right.schema, how, keys, suffix)
        return new Relation(
            Join.make({ left: this._op, right: right._op, on: predicate, outputs, how }),
        )
    }

    private _exists(right: Relation<any, any>, on: unknown) {
        return { left: this._op, right: right._op, on: this._predicate(right, on).predicate }
    }

    /**
     * Use this relation as a single value, eg to compare a column with an aggregate of another relation.
     *
     * The relation must have exactly one column (checked by the types) and provably at most one row
     * (checked when called): it must end in a whole-relation {@link Relation.agg} or a `take(1)`,
     * followed only by ops that do not add rows. The value is null when there are no rows.
     *
     * The subquery is uncorrelated: it cannot read the columns of the relation it is used in.
     *
     * @example
     * ```
     * const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
     * orders.filter(r => r.amount.gt(avg))
     * ```
     */
    asScalar<L extends Schema>(
        this: Relation<L, R> & OneColumnCheck<L>,
    ): VExpr<ScalarDtype<L>, 'scalar', R | 'scalar_subquery' | DtReq<ScalarDtype<L>>> {
        const names = Object.keys(this.schema)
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
        return vOpToVExpr(ScalarSubquery.make({ relation: this._op })) as any
    }

    /**
     * Compile with `compiler`. A type error if the relation needs a token the compiler does
     * not support, eg an op or data type it lacks.
     */
    compile<C extends Compiler<string, string, any, any, any>, Self extends Relation<any, any>>(
        this: Self & SupportCheck<ReqOf<Self>, C>,
        compiler: C,
    ): ResultOf<C> {
        return compile(this._op, compiler)
    }
}

// ---------------------------------------------------------------------------
// GroupedRelation
// ---------------------------------------------------------------------------

/**
 * The result of calling {@link Relation.groupBy}. Use {@link GroupedRelation.agg}
 * to produce a new aggregated {@link Relation}.
 */
export class GroupedRelation<S extends Schema, KS extends Schema, R extends string = string> {
    constructor(
        private readonly _source: Relation<S, any>,
        private readonly _keys: Record<string, IVOp>,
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
    ): Relation<SchemaBy<typeof Group, KS & A>, R | 'group' | ReqOfRecord<A>>
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: (r: Cols<S>) => A & NoKeyCollisions<A, KS>,
    ): Relation<SchemaBy<typeof Group, KS & A>, R | 'group' | ReqOfRecord<A>>
    agg<A extends Record<string, IVExpr<any, 'scalar'>>>(
        input: A | ((r: Cols<S>) => A),
    ): Relation<SchemaBy<typeof Group, KS & A>, R | 'group' | ReqOfRecord<A>> {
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
            if (someVOp(expr.toOp(), o => o.kind === 'window')) {
                throw new Error(`agg() cannot contain a window function: '${key}'`)
            }
        }

        const aggs: Record<string, IVOp> = {}
        for (const [k, v] of Object.entries(aggregations)) aggs[k] = v.toOp()
        return new Relation(Group.make({ source: this._source._op, keys: this._keys, aggs })) as any
    }
}

/** Whether `op` contains an aggregate or ranking op that is not the function of a window. */
function hasBareReduction(op: IVOp): boolean {
    let found = false
    walkVOp(op, o => {
        if (found || o.kind === 'window') return false
        if (isReducingOp(o)) found = true
        return !found
    })
    return found
}

/**
 * Check the per-row expressions of `verb`: no aggregate outside a window, and, unless
 * `windows` is set, no window function.
 */
function checkRowExprs(verb: string, exprs: IVOp[], windows: boolean): void {
    for (const op of exprs) {
        if (!windows && someVOp(op, o => o.kind === 'window')) {
            throw new Error(
                `${verb}() cannot contain a window function: compute it with derive() first`,
            )
        }
        if (hasBareReduction(op)) {
            throw new Error(
                `${verb}() cannot contain an aggregate: use agg(), or .over() to evaluate it over a window`,
            )
        }
    }
}

/**
 * Whether `op` provably produces at most one row: a whole-relation aggregate or a take of at
 * most one row, followed only by ops that do not add rows.
 */
function atMostOneRow(op: IROp): boolean {
    const node = op as BuiltinROp
    switch (node.kind) {
        case 'group':
            return Object.keys(node.args.keys).length === 0 || atMostOneRow(node.args.source)
        case 'take':
            return node.args.n <= 1 || atMostOneRow(node.args.source)
        case 'filter':
        case 'sort':
        case 'derive':
        case 'select':
            return atMostOneRow(node.args.source)
        case 'semi_join':
        case 'anti_join':
            return atMostOneRow(node.args.left)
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
): Relation<InferSchema<S>, 'from' | SchemaReq<InferSchema<S>>> {
    return new Relation(From.make({ path: toTablePath(name), schema: schema(sch) }))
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
