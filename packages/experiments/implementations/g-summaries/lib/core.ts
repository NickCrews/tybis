// =============================================================================
// G core: plain-data IR, summarized requirements, compilers as values.
//
//   - The IR is plain JSON-serializable data: `{ kind, dtype, dshape, args, params }`
//     for values and `{ kind, schema, args, params }` for relations. Children
//     always live in `args`, so one walker serves rewriting, parsing and compiling.
//   - A node's static type is a SUMMARY, not the tree: `ValueNode<DT, DS, Req>`,
//     where `Req` is a union of capability tokens (`'add'`, `'dtype:timestamp'`)
//     that a backend needs to compile the subtree. Builders compute it at
//     construction: `Req = own kind | dtype:<out> | Req of children`.
//   - A compiler is an immutable value whose phantom type lists the tokens it
//     supports. Dialect safety is `Exclude<Req, Supported> extends never`.
// =============================================================================

// --- IR ----------------------------------------------------------------------

/** The column and value types the IR knows about. */
export type DataType = 'int' | 'float' | 'string' | 'boolean' | 'timestamp'
/** The numeric subset of {@link DataType}: what arithmetic accepts. */
export type Numeric = 'int' | 'float'
/** `scalar` is one value (a literal, an aggregate); `columnar` is one value per row (a column). */
export type DataShape = 'scalar' | 'columnar'
/** A column's type: a data type, with a `?` suffix if the column can be null, eg `'float?'`. */
export type ColType = DataType | `${DataType}?`
/** Column names to column types, eg `{ id: 'int', discount: 'float?' }`. */
export type Schema = Record<string, ColType>
/** The data type of a column type, without the `?`. */
export type BaseDT<C extends ColType> = C extends `${infer D extends DataType}?` ? D : C & DataType
/** `true` if a column type has the `?` suffix. */
export type IsNullableCol<C extends ColType> = C extends `${string}?` ? true : false
/** The column type of a value: `'float'`, or `'float?'` if it can be null. Unknown nullability counts as nullable. */
export type ColTypeOf<E> = [NullOf<E>] extends [false] ? DTOf<E> : `${DTOf<E>}?`
/** Runtime twin of {@link BaseDT} and {@link IsNullableCol}. */
export const parseColType = (c: ColType): { dtype: DataType; nullable: boolean } =>
    c.endsWith('?')
        ? { dtype: c.slice(0, -1) as DataType, nullable: true }
        : { dtype: c as DataType, nullable: false }
/** The params type of an op that has none. */
export type NoParams = Record<string, never>
/** Anything `JSON.stringify` round-trips. Op params must be `Json` so trees serialize as-is. */
export type Json =
    | string
    | number
    | boolean
    | null
    | readonly Json[]
    | { readonly [k: string]: Json }

/** Key of the phantom field that carries a node's requirements. Exists only in types. */
export declare const REQ: unique symbol

/** Fields every IR node has. Children always live in `args`, so one walker serves every op. */
export interface NodeBase<R extends string = string> {
    readonly kind: string
    readonly args: { readonly [slot: string]: AnyNode | { readonly [name: string]: AnyNode } }
    readonly params: { readonly [k: string]: Json }
    /** Effects declared by the op's definition, eg `nondeterministic`. */
    readonly effects?: readonly Effect[]
    /** Contexts this value needs from an enclosing op, eg `aggregate`. Computed from the op's {@link OpMeta}. */
    readonly contexts?: readonly Context[]
    /** Phantom: what a backend must support to compile this subtree. Never set at runtime. */
    readonly [REQ]?: R
}
/**
 * A node that produces a value.
 *
 * @typeParam DT - the value's data type
 * @typeParam DS - whether it is one value or one per row
 * @typeParam R - what a backend must support to compile this subtree: op kinds, `dtype:<t>` tokens and `effect:` tokens
 * @typeParam N - whether the value can be null; `boolean` when unknown
 */
export interface ValueNode<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
    N extends boolean = boolean,
> extends NodeBase<R> {
    readonly dtype: DT
    readonly dshape: DS
    readonly nullable: N
}
/**
 * A node that produces a table.
 *
 * @typeParam S - the output schema
 * @typeParam R - what a backend must support to compile this subtree
 */
export interface RelNode<S extends Schema = Schema, R extends string = string> extends NodeBase<R> {
    readonly schema: S
}
/** Any IR node, value or relation. */
export type AnyNode = ValueNode | RelNode

/** The requirement token for data type `DT`, eg `'dtype:timestamp'`. A compiler that lacks it cannot compile any node of that type. */
export type DtReq<DT extends DataType> = `dtype:${DT}`
/** Effects an op can declare in its {@link OpMeta}. */
export type Effect = 'nondeterministic'
/** A token that records an effect in the summary. Compilers ignore these; policies read them. */
export type EffectReq<E extends Effect, K extends string> = `effect:${E}:${K}`
/**
 * The requirements of a node or expression: every op kind, dtype and effect token in its subtree.
 *
 * @example
 * ```ts
 * type R = ReqOf<typeof query> // 'from' | 'filter' | 'gt' | 'col' | 'lit' | 'dtype:int' | ...
 * ```
 */
export type ReqOf<N> = N extends { readonly node: infer X }
    ? ReqOf<X>
    : N extends { readonly [REQ]?: infer R extends string }
      ? R
      : never
/** The data type of a value node or expression. */
export type DTOf<N> = N extends { readonly node: infer X }
    ? DTOf<X>
    : N extends ValueNode<infer DT, any, any>
      ? DT
      : never
/** The data shape of a value node or expression. */
export type DSOf<N> = N extends { readonly node: infer X }
    ? DSOf<X>
    : N extends ValueNode<any, infer DS, any>
      ? DS
      : never
/** Whether a value node or expression can be null. For a union, the union of each member's. */
export type NullOf<N> = N extends { readonly node: infer X }
    ? NullOf<X>
    : N extends { readonly nullable: infer B extends boolean }
      ? B
      : never
/** `true` if any of `Children` can be null, `false` if none can. The default null rule of every op. */
export type AnyNull<Children> = true extends NullOf<Children> ? true : false

// --- Op definitions ----------------------------------------------------------

/** What each child slot holds. Drives typed handler payloads and wire validation. */
export type SlotSpec = 'value' | 'numeric' | 'boolean' | 'string' | 'rel' | 'values'
// Handlers see children with Req = never: their requirements are already counted
// in the parent's summary, so a pass that builds new nodes from them only adds
// the ops it introduces.
type SlotType<S extends SlotSpec, R extends string> = S extends 'value'
    ? ValueNode<DataType, DataShape, R>
    : S extends 'numeric'
      ? ValueNode<Numeric, DataShape, R>
      : S extends 'boolean'
        ? ValueNode<'boolean', DataShape, R>
        : S extends 'string'
          ? ValueNode<'string', DataShape, R>
          : S extends 'rel'
            ? RelNode<Schema, R>
            : S extends 'values'
              ? { readonly [name: string]: ValueNode<DataType, DataShape, R> }
              : never
/** The `args` object of an op with these slots. `R` is the children's requirements; handlers see `never`. */
export type ArgsOf<Slots extends Record<string, SlotSpec>, R extends string = never> = {
    readonly [K in keyof Slots]: SlotType<Slots[K], R>
}

/** Documentation and policy facts about an op. Read by tooling ({@link opDocs}) and by policies (`effects`). */
export interface OpMeta {
    readonly description?: string
    readonly since?: string
    readonly deprecated?: string
    readonly effects?: readonly Effect[]
    /**
     * Contexts the op is valid in only, eg `['aggregate']` for an op that reduces rows. A value carries the
     * contexts of its ops until an enclosing op provides them: `agg()` provides `aggregate`, a window provides
     * `aggregate` and `ranking` to its function, and `derive()` provides `select`. The static twin is a
     * `ctx:<context>` token in the builder's requirements.
     */
    readonly context?: readonly Context[]
    /** Contexts this op provides to its value children. */
    readonly provides?: readonly Context[]
}

/**
 * Where a value is valid: `aggregate` inside `agg()` or a window, `ranking` only as a window's function,
 * `select` only in `derive()`.
 */
export type Context = 'aggregate' | 'ranking' | 'select'
/** The requirement token for context `C`. Builders add it; the op that provides the context removes it. */
export type CtxReq<C extends Context = Context> = `ctx:${C}`

/** A node as it appears on the wire, before validation. */
export interface RawNode {
    readonly kind: string
    readonly args?: Record<string, unknown>
    readonly params?: Record<string, Json>
}

/**
 * Everything that defines an op: its kind, child slots, runtime type rule, metadata and wire version.
 * Create one with {@link defineOp}.
 *
 * @typeParam K - the op's kind, namespaced for 3rd-party ops, eg `'@stats/cov'`
 * @typeParam Slots - the child slots and what each holds
 * @typeParam P - the params type: non-child data such as a literal's value
 * @typeParam Ty - what the type rule returns: `{ dtype, dshape }` or `{ schema }`
 */
export interface OpDef<
    K extends string = string,
    Slots extends Record<string, SlotSpec> = Record<string, SlotSpec>,
    P = any,
    Ty = unknown,
> {
    readonly kind: K
    readonly slots: Slots
    /** Runtime type rule. The static twin lives on the typed builder function. */
    readonly type: (args: ArgsOf<Slots>, params: P) => Ty
    readonly meta?: OpMeta
    /** Wire version of this op's shape. Defaults to 1. */
    readonly version?: number
    /** `migrate[n]` upgrades a raw node from wire version n to n + 1. */
    readonly migrate?: { readonly [from: number]: (raw: RawNode) => RawNode }
}
/** Any op definition. Use as a constraint. */
export type AnyDef = OpDef<string, any, any, any>

/** The node shape a rule's `emit` receives for op definition `D`: typed `args` and `params`, requirements erased. */
export type OpOf<D> =
    D extends OpDef<infer K, infer Slots, infer P, infer Ty>
        ? Ty &
              (Ty extends { dtype: unknown } ? { readonly nullable: boolean } : unknown) & {
                  readonly kind: K
                  readonly args: ArgsOf<Slots>
                  readonly params: P
                  readonly [REQ]?: never
              }
        : never

/** An op definition plus `make`, which builds a frozen node. Returned by {@link defineOp}. */
export type DefinedOp<K extends string, Slots extends Record<string, SlotSpec>, P, Ty> = OpDef<
    K,
    Slots,
    P,
    Ty
> & { make(args: ArgsOf<Slots, string>, params: P): OpOf<OpDef<K, Slots, P, Ty>> }

/**
 * Define an op. The definition is plain data plus a runtime type rule; the static type rule lives on the builder
 * function you write next to it. A value op's result can be null if any value child can, unless its type rule
 * returns `nullable`; {@link Built} applies the same default statically.
 *
 * @example
 * ```ts
 * export const Cov = defineOp({
 *     kind: '@stats/cov',
 *     slots: { x: 'numeric', y: 'numeric' },
 *     type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
 *     meta: { description: 'Population covariance', since: '1.0.0' },
 * })
 * export const cov = <X extends NumIn, Y extends NumIn>(x: X, y: Y): Built<'@stats/cov', 'float', 'scalar', X | Y> =>
 *     wrap(Cov.make({ x: x.node, y: y.node }, {})) as any
 * ```
 */
export function defineOp<
    const K extends string,
    const Slots extends Record<string, SlotSpec>,
    P,
    Ty,
>(def: OpDef<K, Slots, P, Ty>): DefinedOp<K, Slots, P, Ty> {
    return {
        ...def,
        make: (args, params) => {
            const ty = def.type(args as ArgsOf<Slots>, params) as Record<string, unknown>
            const nullable =
                'dtype' in ty && !('nullable' in ty) ? { nullable: anyNullChild(args) } : {}
            const contexts = 'dtype' in ty ? contextsOf(args, def.meta) : []
            return Object.freeze({
                kind: def.kind,
                ...ty,
                ...nullable,
                args,
                params,
                ...(def.meta?.effects?.length ? { effects: def.meta.effects } : {}),
                ...(contexts.length ? { contexts } : {}),
            }) as any
        },
    }
}

/** The value children in `args`, including those in records. Relation children are left out: they are their own scope. */
export function valueChildren(args: object): ValueNode[] {
    const out: ValueNode[] = []
    for (const v of Object.values(args)) {
        if (!v || typeof v !== 'object') continue
        if ('kind' in v) {
            if ('dtype' in v) out.push(v as ValueNode)
        } else {
            for (const c of Object.values(v as Record<string, object>))
                if (c && 'dtype' in c) out.push(c as ValueNode)
        }
    }
    return out
}

/** The contexts a new value node needs: its own, plus its children's that it does not provide. */
function contextsOf(args: object, meta: OpMeta | undefined): Context[] {
    const out = new Set<Context>()
    for (const c of valueChildren(args)) for (const x of c.contexts ?? []) out.add(x)
    for (const x of meta?.provides ?? []) out.delete(x)
    for (const x of meta?.context ?? []) out.add(x)
    return [...out]
}

/**
 * Throw unless every expression only needs contexts in `allowed`. The runtime twin of the `ctx:` checks on
 * `filter`, `derive`, `agg` and `join`.
 */
export function checkContexts(
    where: string,
    exprs: readonly ValueNode[],
    allowed: readonly Context[],
): void {
    for (const e of exprs) {
        const bad = (e.contexts ?? []).filter(c => !allowed.includes(c))
        if (bad.length) throw new Error(`${where}: ${bad.map(describeContext).join('; ')}`)
    }
}
const describeContext = (c: Context): string =>
    c === 'aggregate'
        ? 'an aggregate needs agg() or .over()'
        : c === 'ranking'
          ? 'a ranking function needs .over()'
          : 'a window is only allowed in derive()'

/** Runtime twin of {@link AnyNull}: whether any value child in `args` can be null. */
function anyNullChild(args: object): boolean {
    return Object.values(args).some(v => v && 'dtype' in v && (v as ValueNode).nullable)
}

// --- User-facing expressions -------------------------------------------------
//
// Expr is a thin, method-bearing wrapper over a ValueNode. Behavior lives in
// the exported functions; methods are one-line sugar over them, so 3rd-party
// functions take and return the same Expr type as core ones.

/** `float` if either side is a float, else `int`: the result type of arithmetic. */
export type HighestNum<A extends DataType, B extends DataType> = 'float' extends A | B
    ? 'float'
    : 'int'
/** `columnar` if either side is columnar, else `scalar`. */
export type HighestShape<A extends DataShape, B extends DataShape> = 'columnar' extends A | B
    ? 'columnar'
    : 'scalar'
/** The data types a value of type `DT` can be compared with. */
export type Comparable<DT extends DataType> = DT extends Numeric ? Numeric : DT

/**
 * The expression a builder returns: an op of kind `K` producing `DT`/`DS` over `Children`.
 * Its requirements are `K`, `dtype:DT` and the children's requirements. It can be null if any child can, unless `N` says otherwise. Use it as the return type of a builder function.
 */
export type Built<
    K extends string,
    DT extends DataType,
    DS extends DataShape,
    Children,
    N extends boolean = AnyNull<Children>,
> = Expr<DT, DS, K | DtReq<DT> | ReqOf<Children>, N>

/**
 * A user-facing expression: a value node with methods. The methods depend on the data type
 * (`add` on numbers, `upper` on strings, `and` on booleans).
 *
 * In a helper function, a parameter typed `Expr<'float'>` accepts any float expression but forgets its
 * requirements (`R` becomes `string`), so trees built from it are checked only at compile time, not by tsc.
 * To keep the static check, make the helper generic: `<E extends AnyExpr<'float'>>(x: E)`.
 */
export type Expr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    R extends string = string,
    N extends boolean = boolean,
> = DT extends Numeric
    ? NumExpr<DT, DS, R, N>
    : DT extends 'string'
      ? StrExpr<DS, R, N>
      : DT extends 'boolean'
        ? BoolExpr<DS, R, N>
        : BaseExpr<DT, DS, R, N>

/**
 * Any expression of the given type, shape and nullability, whatever its requirements. Use as a parameter constraint.
 * `AnyExpr<'float', DataShape, false>` accepts only expressions that cannot be null.
 */
export type AnyExpr<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    N extends boolean = boolean,
> = BaseExpr<DT, DS, string, N>
/** Any numeric expression. */
export type NumIn = AnyExpr<Numeric>

/** Methods every expression has. Each is one-line sugar over the exported function of the same name. */
export class BaseExpr<
    DT extends DataType,
    DS extends DataShape,
    R extends string,
    N extends boolean = boolean,
> {
    constructor(readonly node: ValueNode<DT, DS, R, N>) {}
    /** Apply any function, eg one from a 3rd-party package, in a method chain. */
    pipe<Out>(fn: (self: this) => Out): Out {
        return fn(this)
    }
    /** `this = o`. See {@link eq}. */
    eq<O extends AnyExpr<Comparable<DT>>>(o: O) {
        return eq(this, o)
    }
    /** `this > o`. See {@link gt}. */
    gt<O extends AnyExpr<Comparable<DT>>>(o: O) {
        return gt(this, o)
    }
    /** `this`, or `o` where `this` is null. See {@link coalesce}. */
    coalesce<O extends AnyExpr<Comparable<DT>>>(o: O) {
        return coalesce(this, o)
    }
    /** Whether `this` is null. See {@link isNull}. */
    isNull() {
        return isNull(this)
    }
    /** Sort descending, eg in a window's `orderBy`. */
    desc(): SortKey<R> {
        return new SortKey(this.node, true)
    }
    /** Sort ascending, eg in a window's `orderBy`. */
    asc(): SortKey<R> {
        return new SortKey(this.node, false)
    }
    /**
     * Whether `this` equals any value of `rel`, a relation with one column of a comparable type.
     *
     * @example
     * ```ts
     * orders.filter(r => r.customer_id.isIn(customers.select('id')))
     * ```
     */
    isIn<E extends AnyExpr, S2 extends Schema, R2 extends string>(
        this: E,
        rel: Relation<S2, R2> & OneColumn<S2>,
    ): Expr<
        'boolean',
        DSOf<E>,
        ReqOf<E> | R2 | 'in_subquery' | DtReq<'boolean'>,
        [NullOf<E>] extends [false] ? IsNullableCol<S2[keyof S2]> : true
    > {
        checkOneColumn(rel.node)
        return wrap(InSubquery.make({ value: this.node, source: rel.node }, {})) as any
    }
    /**
     * Evaluate this aggregate over each row's window instead of reducing the rows. Without `orderBy` it is the
     * aggregate of the whole partition; with `orderBy` it is a running aggregate up to the row's peers.
     * The result is only allowed in `derive()`.
     *
     * @example
     * ```ts
     * r.amount.sum().over({ partitionBy: [r.customer_id], orderBy: [r.day] })
     * ```
     */
    over<
        E extends AnyExpr,
        const P extends readonly AnyExpr[] = [],
        const O extends readonly OrderKey[] = [],
    >(
        this: E & AggregateOnly<ReqOf<E>>,
        spec: WindowSpec<P, O> = {},
    ): Expr<
        DTOf<E>,
        'columnar',
        WindowReq<Exclude<ReqOf<E>, CtxReq<'aggregate'>>, P, O>,
        NullOf<E>
    > {
        return windowOf(this.node, spec)
    }
}

/** An expression with a sort direction, for a window's `orderBy`. Create with `expr.desc()` or `expr.asc()`. */
export class SortKey<R extends string = string> {
    constructor(
        readonly node: ValueNode<DataType, DataShape, R>,
        readonly descending: boolean,
    ) {}
}
/** A window ordering key: an expression (ascending) or a {@link SortKey}. */
export type OrderKey = AnyExpr | SortKey
/** The rows a window function sees for each row: those with the same `partitionBy` values, in `orderBy` order. */
export interface WindowSpec<P extends readonly AnyExpr[], O extends readonly OrderKey[]> {
    readonly partitionBy?: P
    readonly orderBy?: O
}
/** The requirements of a window over a function with requirements `F`. */
export type WindowReq<
    F extends string,
    P extends readonly unknown[],
    O extends readonly unknown[],
> = F | 'window' | CtxReq<'select'> | ReqOf<P[number]> | ReqOf<O[number]>
/** `unknown` if requirements `R` include an aggregate, else an object type whose `error` field explains. */
export type AggregateOnly<R extends string> =
    CtxReq<'aggregate'> extends R
        ? unknown
        : { error: 'over() needs an aggregate, eg sum() or count()' }
/** Methods of numeric expressions. */
export class NumExpr<
    DT extends Numeric,
    DS extends DataShape,
    R extends string,
    N extends boolean = boolean,
> extends BaseExpr<DT, DS, R, N> {
    /** `this + o`. See {@link add}. */
    add<O extends NumIn>(o: O) {
        return add(this, o)
    }
    /** `this - o`. See {@link sub}. */
    sub<O extends NumIn>(o: O) {
        return sub(this, o)
    }
    /** `this * o`. See {@link mul}. */
    mul<O extends NumIn>(o: O) {
        return mul(this, o)
    }
    /** Sum over rows. See {@link sum}. */
    sum() {
        return sum(this)
    }
    /** Mean over rows. See {@link mean}. */
    mean() {
        return mean(this)
    }
}
/** Methods of string expressions. */
export class StrExpr<
    DS extends DataShape,
    R extends string,
    N extends boolean = boolean,
> extends BaseExpr<'string', DS, R, N> {
    /** Upper-case. See {@link upper}. */
    upper() {
        return upper(this)
    }
}
/** Methods of boolean expressions. */
export class BoolExpr<
    DS extends DataShape,
    R extends string,
    N extends boolean = boolean,
> extends BaseExpr<'boolean', DS, R, N> {
    /** `this AND o`. See {@link and}. */
    and<O extends AnyExpr<'boolean'>>(o: O) {
        return and(this, o)
    }
}

/** Wrap a value node in the {@link Expr} class for its data type. 3rd-party builders call this on the node they make. */
export function wrap<N extends ValueNode>(node: N): Expr<DTOf<N>, DSOf<N>, ReqOf<N>, NullOf<N>> {
    const dt = node.dtype
    const E =
        dt === 'int' || dt === 'float'
            ? NumExpr
            : dt === 'string'
              ? StrExpr
              : dt === 'boolean'
                ? BoolExpr
                : BaseExpr
    return new (E as any)(node)
}

// --- Core value ops ----------------------------------------------------------

/** Runtime twin of {@link HighestNum}. */
export const highestNum = (a: DataType, b: DataType): Numeric =>
    a === 'float' || b === 'float' ? 'float' : 'int'
/** Runtime twin of {@link HighestShape}. */
export const highestShape = (a: DataShape, b: DataShape): DataShape =>
    a === 'columnar' || b === 'columnar' ? 'columnar' : 'scalar'

type JsOf<DT extends DataType> = DT extends Numeric
    ? number
    : DT extends 'boolean'
      ? boolean
      : string

/** Op definition of a literal. Build with {@link lit}. */
export const Lit = defineOp({
    kind: 'lit',
    slots: {},
    type: (_args, p: { value: Json; dtype: DataType }) => ({
        dtype: p.dtype,
        dshape: 'scalar' as DataShape,
    }),
    meta: { description: 'A literal value', since: '0.1.0' },
})
/**
 * A literal of type `dtype`. Its value is sent as a query parameter.
 *
 * @example
 * ```ts
 * lit(10, 'int')
 * lit('2026-01-01', 'timestamp')
 * ```
 */
export function lit<DT extends DataType>(
    value: JsOf<DT>,
    dtype: DT,
): Built<'lit', DT, 'scalar', never> {
    return wrap(Lit.make({}, { value, dtype })) as any
}

/** Op definition of a column reference. Build with {@link col}, or use `relation.cols`. */
export const Col = defineOp({
    kind: 'col',
    slots: {},
    type: (_args, p: { name: string; dtype: DataType; nullable?: boolean; side?: Side }) => ({
        dtype: p.dtype,
        dshape: 'columnar' as DataShape,
        nullable: p.nullable ?? false,
    }),
    meta: {
        description: 'A column of the input relation, or of one side of a join',
        since: '0.1.0',
    },
})
/** Which input of a join a column reference reads. */
export type Side = 'left' | 'right'
/** A reference to column `name` of the input relation, of type `dtype`. Pass `nullable: true` if it can be null. */
export function col<DT extends DataType, const N extends boolean = false>(
    name: string,
    dtype: DT,
    nullable?: N,
): Built<'col', DT, 'columnar', never, N> {
    return wrap(Col.make({}, { name, dtype, ...(nullable ? { nullable } : {}) })) as any
}

// One def per binary arithmetic op; the builder signature is the static type rule.
/** Define a binary numeric op of kind `kind`. Used for {@link Add}, {@link Sub} and {@link Mul}. */
export const arith = <const K extends string>(kind: K, description: string) =>
    defineOp({
        kind,
        slots: { left: 'numeric', right: 'numeric' },
        type: ({ left, right }, _p: NoParams) => ({
            dtype: highestNum(left.dtype, right.dtype),
            dshape: highestShape(left.dshape, right.dshape),
        }),
        meta: { description, since: '0.1.0' },
    })
/** Op definition of `+`. */
export const Add = arith('add', 'Numeric addition')
/** Op definition of `-`. */
export const Sub = arith('sub', 'Numeric subtraction')
/** Op definition of `*`. */
export const Mul = arith('mul', 'Numeric multiplication')

type BinNum<K extends string, L, R> = Built<
    K,
    HighestNum<DTOf<L>, DTOf<R>>,
    HighestShape<DSOf<L>, DSOf<R>>,
    L | R
>
/** `l + r`. The result is a float if either side is. */
export function add<L extends NumIn, R extends NumIn>(l: L, r: R): BinNum<'add', L, R> {
    return wrap(Add.make({ left: l.node, right: r.node }, {})) as any
}
/** `l - r`. The result is a float if either side is. */
export function sub<L extends NumIn, R extends NumIn>(l: L, r: R): BinNum<'sub', L, R> {
    return wrap(Sub.make({ left: l.node, right: r.node }, {})) as any
}
/** `l * r`. The result is a float if either side is. */
export function mul<L extends NumIn, R extends NumIn>(l: L, r: R): BinNum<'mul', L, R> {
    return wrap(Mul.make({ left: l.node, right: r.node }, {})) as any
}

const comparison = <const K extends string>(kind: K, description: string) =>
    defineOp({
        kind,
        slots: { left: 'value', right: 'value' },
        type: ({ left, right }, _p: NoParams) => ({
            dtype: 'boolean' as const,
            dshape: highestShape(left.dshape, right.dshape),
        }),
        meta: { description, since: '0.1.0' },
    })
/** Op definition of `=`. */
export const Eq = comparison('eq', 'Equality')
/** Op definition of `>`. At wire version 2; version 1 named the slots `lhs` and `rhs`. */
export const Gt = {
    ...comparison('gt', 'Greater than'),
    version: 2,
    migrate: {
        1: (raw: RawNode): RawNode => ({
            ...raw,
            args: { left: raw.args?.['lhs'], right: raw.args?.['rhs'] },
        }),
    },
}

type Cmp<K extends string, L, R> = Built<K, 'boolean', HighestShape<DSOf<L>, DSOf<R>>, L | R>
/** `l = r`. The sides must have comparable types: any two numerics, or the same type. */
export function eq<L extends AnyExpr, R extends AnyExpr<Comparable<DTOf<L>>>>(
    l: L,
    r: R,
): Cmp<'eq', L, R> {
    return wrap(Eq.make({ left: l.node, right: r.node }, {})) as any
}
/** `l > r`. The sides must have comparable types: any two numerics, or the same type. */
export function gt<L extends AnyExpr, R extends AnyExpr<Comparable<DTOf<L>>>>(
    l: L,
    r: R,
): Cmp<'gt', L, R> {
    return wrap(Gt.make({ left: l.node, right: r.node }, {})) as any
}

/** Op definition of logical `AND`. */
export const And = defineOp({
    kind: 'and',
    slots: { left: 'boolean', right: 'boolean' },
    type: ({ left, right }, _p: NoParams) => ({
        dtype: 'boolean' as const,
        dshape: highestShape(left.dshape, right.dshape),
    }),
    meta: { description: 'Logical and', since: '0.1.0' },
})
/** `l AND r`. */
export function and<L extends AnyExpr<'boolean'>, R extends AnyExpr<'boolean'>>(
    l: L,
    r: R,
): Cmp<'and', L, R> {
    return wrap(And.make({ left: l.node, right: r.node }, {})) as any
}

/** Op definition of `coalesce`: the left value, or the right where the left is null. */
export const Coalesce = defineOp({
    kind: 'coalesce',
    slots: { left: 'value', right: 'value' },
    type: ({ left, right }, _p: NoParams) => ({
        dtype: left.dtype,
        dshape: highestShape(left.dshape, right.dshape),
        nullable: left.nullable && right.nullable,
    }),
    meta: { description: 'The first non-null of two values', since: '0.2.0' },
})
/** `false` if either is `false`, `true` if both are `true`, else `boolean`. */
export type BothNull<A extends boolean, B extends boolean> = [A] extends [false]
    ? false
    : [B] extends [false]
      ? false
      : [A | B] extends [true]
        ? true
        : boolean
/** `l`, or `r` where `l` is null. Null only if both can be. */
export function coalesce<L extends AnyExpr, R extends AnyExpr<Comparable<DTOf<L>>>>(
    l: L,
    r: R,
): Built<
    'coalesce',
    DTOf<L>,
    HighestShape<DSOf<L>, DSOf<R>>,
    L | R,
    BothNull<NullOf<L>, NullOf<R>>
> {
    return wrap(Coalesce.make({ left: l.node, right: r.node }, {})) as any
}
/** Op definition of `IS NULL`. */
export const IsNull = defineOp({
    kind: 'is_null',
    slots: { operand: 'value' },
    type: ({ operand }, _p: NoParams) => ({
        dtype: 'boolean' as const,
        dshape: operand.dshape,
        nullable: false,
    }),
    meta: { description: 'Whether a value is null', since: '0.2.0' },
})
/** Whether `x` is null. Never null itself. */
export function isNull<X extends AnyExpr>(x: X): Built<'is_null', 'boolean', DSOf<X>, X, false> {
    return wrap(IsNull.make({ operand: x.node }, {})) as any
}

/** Op definition of `upper`. */
export const Upper = defineOp({
    kind: 'upper',
    slots: { operand: 'string' },
    type: ({ operand }, _p: NoParams) => ({ dtype: 'string' as const, dshape: operand.dshape }),
    meta: { description: 'Upper-case a string', since: '0.1.0' },
})
/** Upper-case a string. */
export function upper<X extends AnyExpr<'string'>>(x: X): Built<'upper', 'string', DSOf<X>, X> {
    return wrap(Upper.make({ operand: x.node }, {})) as any
}

// Aggregations: always scalar, which is what `agg()` requires.
/** Op definition of `count(*)`. */
export const Count = defineOp({
    kind: 'count',
    slots: {},
    type: (_args, _p: NoParams) => ({ dtype: 'int' as const, dshape: 'scalar' as const }),
    meta: { description: 'Number of rows', since: '0.1.0', context: ['aggregate'] },
})
/** The number of rows. An aggregate: use inside `agg()`. */
export function count(): Built<'count' | CtxReq<'aggregate'>, 'int', 'scalar', never> {
    return wrap(Count.make({}, {})) as any
}
/** Op definition of `sum`. */
export const Sum = defineOp({
    kind: 'sum',
    slots: { operand: 'numeric' },
    type: ({ operand }, _p: NoParams) => ({ dtype: operand.dtype, dshape: 'scalar' as const }),
    meta: { description: 'Sum of a numeric column', since: '0.1.0', context: ['aggregate'] },
})
/** Sum of a numeric column. An aggregate: use inside `agg()`. */
export function sum<X extends NumIn>(
    x: X,
): Built<'sum' | CtxReq<'aggregate'>, DTOf<X>, 'scalar', X> {
    return wrap(Sum.make({ operand: x.node }, {})) as any
}
/** Op definition of `mean`. */
export const Mean = defineOp({
    kind: 'mean',
    slots: { operand: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: {
        description: 'Arithmetic mean of a numeric column',
        since: '0.1.0',
        context: ['aggregate'],
    },
})
/** Arithmetic mean of a numeric column, as a float. An aggregate: use inside `agg()`. */
export function mean<X extends NumIn>(
    x: X,
): Built<'mean' | CtxReq<'aggregate'>, 'float', 'scalar', X> {
    return wrap(Mean.make({ operand: x.node }, {})) as any
}

/** Op definition of `random`. Declares the `nondeterministic` effect. */
export const Random = defineOp({
    kind: 'random',
    slots: {},
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'columnar' as const }),
    meta: {
        description: 'A uniform random number in [0, 1) per row',
        since: '0.1.0',
        effects: ['nondeterministic'],
    },
})
/**
 * A uniform random number in [0, 1) per row. Its requirements include
 * `effect:nondeterministic:random`, which compilers ignore and policies can reject.
 */
export function random(): Built<
    'random' | EffectReq<'nondeterministic', 'random'>,
    'float',
    'columnar',
    never
> {
    return wrap(Random.make({}, {})) as any
}

// --- Windows and subqueries -------------------------------------------------

/** Op definition of a window: a function evaluated over each row's partition. Build with `aggregate.over()`. */
export const Window = defineOp({
    kind: 'window',
    slots: { func: 'value', partitionBy: 'values', orderBy: 'values' },
    type: ({ func }, _p: { descending: readonly boolean[] }) => ({
        dtype: func.dtype,
        dshape: 'columnar' as DataShape,
        nullable: func.nullable,
    }),
    meta: {
        description: 'A function evaluated over a window of rows',
        since: '0.2.0',
        provides: ['aggregate', 'ranking'],
        context: ['select'],
    },
})
const toRecord = (nodes: readonly ValueNode[]) =>
    Object.fromEntries(nodes.map((n, i) => [String(i), n]))
function windowOf(func: ValueNode, spec: WindowSpec<readonly AnyExpr[], readonly OrderKey[]>): any {
    const order = spec.orderBy ?? []
    return wrap(
        Window.make(
            {
                func,
                partitionBy: toRecord((spec.partitionBy ?? []).map(e => e.node)),
                orderBy: toRecord(order.map(k => k.node)),
            },
            { descending: order.map(k => k instanceof SortKey && k.descending) },
        ),
    )
}

const ranking = <const K extends string>(kind: K, description: string) =>
    defineOp({
        kind,
        slots: {},
        type: (_args, _p: NoParams) => ({
            dtype: 'int' as const,
            dshape: 'scalar' as const,
            nullable: false,
        }),
        meta: { description, since: '0.2.0', context: ['ranking'] },
    })
/** Op definition of `ROW_NUMBER()`. Build with {@link rowNumber}. */
export const RowNumber = ranking('row_number', "The row's position in its window, from 1")
/** Op definition of `RANK()`. Build with {@link rank}. */
export const Rank = ranking('rank', "The row's rank in its window, with gaps after ties")
/** Op definition of `DENSE_RANK()`. Build with {@link denseRank}. */
export const DenseRank = ranking('dense_rank', "The row's rank in its window, without gaps")

/** A ranking function. It has no value until `.over()` gives it a window, whose `orderBy` it requires. */
export interface RankingFunction<K extends string> {
    over<
        const O extends readonly [OrderKey, ...OrderKey[]],
        const P extends readonly AnyExpr[] = [],
    >(spec: {
        readonly partitionBy?: P
        readonly orderBy: O
    }): Expr<'int', 'columnar', WindowReq<K | DtReq<'int'>, P, O>, false>
}
const rankingFn = <K extends string>(def: DefinedOp<K, {}, NoParams, any>): RankingFunction<K> => ({
    over: spec => windowOf(def.make({}, {}) as ValueNode, spec),
})
/**
 * The row's position in its window, from 1. Ties are numbered in an unspecified order.
 *
 * @example
 * ```ts
 * rowNumber().over({ partitionBy: [r.customer_id], orderBy: [r.amount.desc()] })
 * ```
 */
export const rowNumber = () => rankingFn(RowNumber)
/** The row's rank in its window: ties share a rank, and the next rank skips (1, 1, 3). */
export const rank = () => rankingFn(Rank)
/** Like {@link rank}, without gaps (1, 1, 2). */
export const denseRank = () => rankingFn(DenseRank)

/** Op definition of a relation used as a value. Build with `relation.asScalar()`. */
export const ScalarSubquery = defineOp({
    kind: 'scalar_subquery',
    slots: { source: 'rel' },
    type: ({ source }, _p: NoParams) => ({
        dtype: parseColType(Object.values(source.schema)[0]!).dtype,
        dshape: 'scalar' as DataShape,
        nullable: true,
    }),
    meta: { description: 'The single value of a one-row, one-column relation', since: '0.2.0' },
})
/** Op definition of `x IN (subquery)`. Build with `expr.isIn(relation)`. */
export const InSubquery = defineOp({
    kind: 'in_subquery',
    slots: { value: 'value', source: 'rel' },
    type: ({ value, source }, _p: NoParams) => ({
        dtype: 'boolean' as const,
        dshape: value.dshape,
        nullable: value.nullable || parseColType(Object.values(source.schema)[0]!).nullable,
    }),
    meta: { description: 'Whether a value is in a one-column relation', since: '0.2.0' },
})

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
    x: infer I,
) => void
    ? I
    : never
/** `unknown` if schema `S` has exactly one column, else an object type whose `error` field explains. */
export type OneColumn<S extends Schema> = [keyof S] extends [never]
    ? { error: 'the relation has no columns' }
    : [keyof S] extends [UnionToIntersection<keyof S>]
      ? unknown
      : { error: 'a relation used as a value must have exactly one column' }
function checkOneColumn(rel: RelNode): void {
    if (Object.keys(rel.schema).length !== 1)
        throw new Error('a relation used as a value must have exactly one column')
}
/** Whether a relation has at most one row: a whole-relation `agg()`, then only ops that do not add rows. */
function atMostOneRow(rel: RelNode): boolean {
    if (rel.kind === 'group') return (rel.params['keys'] as readonly string[]).length === 0
    if (rel.kind === 'filter' || rel.kind === 'derive' || rel.kind === 'select')
        return atMostOneRow(rel.args['source'] as RelNode)
    return false
}

// --- Core relational ops -----------------------------------------------------
//
// Same IR base, same Req mechanism, same compiler machinery as value ops.

/** Runtime twin of {@link ColTypeOf}. */
const colTypeOf = (v: ValueNode): ColType => (v.nullable ? `${v.dtype}?` : v.dtype)

/** Op definition of a table scan. Build with {@link table}. */
export const From = defineOp({
    kind: 'from',
    slots: {},
    type: (_args, p: { table: string; schema: Schema }) => ({ schema: p.schema }),
    meta: { description: 'A table', since: '0.1.0' },
})
/** Op definition of a filter. Build with `relation.filter()`. */
export const Filter = defineOp({
    kind: 'filter',
    slots: { source: 'rel', cond: 'boolean' },
    type: ({ source }, _p: NoParams) => ({ schema: source.schema }),
    meta: { description: 'Keep the rows where a predicate holds', since: '0.1.0' },
})
/** Op definition of adding or replacing columns. Build with `relation.derive()`. */
export const Derive = defineOp({
    kind: 'derive',
    slots: { source: 'rel', exprs: 'values' },
    type: ({ source, exprs }, _p: NoParams) => {
        const schema: Record<string, ColType> = { ...source.schema }
        for (const [k, v] of Object.entries(exprs)) schema[k] = colTypeOf(v)
        return { schema }
    },
    meta: { description: 'Add or replace columns', since: '0.1.0' },
})
/** Op definition of group-and-aggregate. Build with `relation.groupBy().agg()`. */
export const Group = defineOp({
    kind: 'group',
    slots: { source: 'rel', aggs: 'values' },
    type: ({ source, aggs }, p: { keys: readonly string[] }) => {
        const schema: Record<string, ColType> = {}
        for (const k of p.keys) schema[k] = source.schema[k]!
        for (const [k, v] of Object.entries(aggs)) schema[k] = colTypeOf(v)
        return { schema }
    },
    meta: { description: 'Group by keys and aggregate', since: '0.1.0' },
})

/** Op definition of keeping some columns. Build with `relation.select()`. */
export const Select = defineOp({
    kind: 'select',
    slots: { source: 'rel' },
    type: ({ source }, p: { keys: readonly string[] }) => ({
        schema: Object.fromEntries(p.keys.map(k => [k, source.schema[k]!])) as Schema,
    }),
    meta: { description: 'Keep some columns', since: '0.2.0' },
})
/** How a join matches rows. `semi` and `anti` keep the left rows that have, or lack, a match. */
export type JoinHow = 'inner' | 'left' | 'right' | 'full' | 'cross' | 'semi' | 'anti'
/**
 * Op definition of a join. Its `outputs` are the output columns as expressions over the two sides, so
 * compilers need not re-derive names or nullability. Build with `relation.join()` and its siblings.
 */
export const Join = defineOp({
    kind: 'join',
    slots: { left: 'rel', right: 'rel', on: 'boolean', outputs: 'values' },
    type: ({ outputs }, _p: { how: JoinHow }) => ({
        schema: Object.fromEntries(
            Object.entries(outputs).map(([k, v]) => [k, colTypeOf(v)]),
        ) as Schema,
    }),
    meta: { description: 'Join two relations', since: '0.2.0' },
})

/** Every core op definition. Pass to {@link parse} and {@link serialize} as the registry, plus any 3rd-party ops. */
export const CORE_OPS = [
    Lit,
    Col,
    Add,
    Sub,
    Mul,
    Eq,
    Gt,
    And,
    Coalesce,
    IsNull,
    Upper,
    Count,
    Sum,
    Mean,
    Random,
    From,
    Filter,
    Derive,
    Group,
    Select,
    Join,
    Window,
    RowNumber,
    Rank,
    DenseRank,
    ScalarSubquery,
    InSubquery,
] as const

/** The columns of a relation with schema `S`, as expressions. */
export type Cols<S extends Schema> = {
    readonly [K in keyof S & string]: Expr<
        BaseDT<S[K]>,
        'columnar',
        'col' | DtReq<BaseDT<S[K]>>,
        IsNullableCol<S[K]>
    >
}
/** Flatten an intersection so hovers show one object type. */
export type Prettify<T> = { [K in keyof T]: T[K] } & {}
/** The union of the requirements of every expression in a record. */
export type ReqOfRecord<D> = { [K in keyof D]: ReqOf<D[K]> }[keyof D]

// --- Scopes ------------------------------------------------------------------
//
// Each callback (`filter`, `derive`, a join predicate, ...) receives column
// expressions registered to a fresh scope. What the callback returns may read only
// columns of its own scope, or unscoped ones (`col()`, `relation.cols`). A column
// of another callback's scope is a correlated reference, which this IR cannot
// express, so it is rejected when the relation is built instead of compiling to a
// query that reads the wrong table.

const scopes = new WeakMap<AnyNode, symbol>()

function scopedCols<S extends Schema>(schema: S, scope: symbol, side?: Side): Cols<S> {
    const out: Record<string, unknown> = {}
    for (const [k, c] of Object.entries(schema)) {
        const { dtype, nullable } = parseColType(c)
        const node = Col.make(
            {},
            { name: k, dtype, ...(nullable ? { nullable } : {}), ...(side ? { side } : {}) },
        )
        scopes.set(node, scope)
        out[k] = wrap(node as ValueNode)
    }
    return out as Cols<S>
}

function checkScope(where: string, exprs: readonly ValueNode[], allowed: readonly symbol[]): void {
    const visit = (n: ValueNode): void => {
        const scope = scopes.get(n)
        if (scope && !allowed.includes(scope))
            throw new Error(
                `${where}: column '${String(n.params['name'])}' belongs to another relation; correlated subqueries are not supported`,
            )
        for (const c of valueChildren(n.args)) visit(c)
    }
    exprs.forEach(visit)
}

/** Run a callback's checks: contexts, then scopes. */
function checkExprs(
    where: string,
    exprs: readonly ValueNode[],
    allowed: readonly Context[],
    scope: readonly symbol[],
) {
    checkContexts(where, exprs, allowed)
    checkScope(where, exprs, scope)
}

/**
 * `unknown` if requirements `R` need no context outside `Allowed`, else an object type whose `error` field explains,
 * which TypeScript prints in the error message.
 */
export type CtxCheck<R extends string, Allowed extends Context, Where extends string> = [
    Exclude<Extract<R, CtxReq>, CtxReq<Allowed>>,
] extends [never]
    ? unknown
    : { error: `${Where}: ${CtxMessage<Exclude<Extract<R, CtxReq>, CtxReq<Allowed>>>}` }
type CtxMessage<T> =
    T extends CtxReq<'aggregate'>
        ? 'an aggregate needs agg() or .over()'
        : T extends CtxReq<'select'>
          ? 'a window is only allowed in derive()'
          : 'a ranking function needs .over()'

// --- Join types ----------------------------------------------------------------

/** The joins that pair rows of both sides. */
export type PairHow = 'inner' | 'left' | 'right' | 'full'
/** Column type `C`, made nullable. */
export type Nullable<C extends ColType> = C extends `${string}?` ? C : `${C & DataType}?`
type MaybeNull<Sch, B extends boolean> = {
    [K in keyof Sch]: B extends true ? Nullable<Sch[K] & ColType> : Sch[K]
}
type LeftNull<How> = How extends 'right' | 'full' ? true : false
type RightNull<How> = How extends 'left' | 'full' ? true : false
type RightRenamed<SL, SR, Sfx extends string, Drop extends PropertyKey = never> = {
    [K in Exclude<keyof SR, Drop> & string as K extends keyof SL ? `${K}${Sfx}` : K]: SR[K]
}
/** The schema of a join: the left columns, then the right ones, renamed with `Sfx` where they collide. */
export type JoinSchema<SL extends Schema, SR extends Schema, How, Sfx extends string> = Prettify<
    MaybeNull<SL, LeftNull<How>> & MaybeNull<RightRenamed<SL, SR, Sfx>, RightNull<How>>
>
/** The schema of a join on shared key columns `Keys`, each of which appears once. */
export type KeyJoinSchema<
    SL extends Schema,
    SR extends Schema,
    Keys extends string,
    How,
    Sfx extends string,
> = Prettify<
    MaybeNull<Omit<SL, Keys>, LeftNull<How>> & {
        [K in Keys]: How extends 'right' ? SR[K] : How extends 'full' ? Nullable<SL[K]> : SL[K]
    } & MaybeNull<RightRenamed<SL, SR, Sfx, Keys>, RightNull<How>>
>
/** `unknown` unless a renamed right column still collides with a left one; then an object type whose `error` field explains. */
export type ClashCheck<SL, SR, Sfx extends string, Drop extends PropertyKey = never> = [
    Extract<keyof RightRenamed<SL, SR, Sfx, Drop>, keyof SL>,
] extends [never]
    ? unknown
    : {
          error: `join: '${Extract<keyof RightRenamed<SL, SR, Sfx, Drop>, keyof SL> & string}' is taken; pick another suffix`
      }
/** The column names two schemas share. */
export type SharedKey<SL, SR> = keyof SL & keyof SR & string
/** A join condition: a predicate over both sides, or the name or names of shared key columns. */
export type JoinOn<SL extends Schema, SR extends Schema> =
    | ((l: Cols<SL>, r: Cols<SR>) => AnyExpr<'boolean'>)
    | SharedKey<SL, SR>
    | readonly SharedKey<SL, SR>[]
type KeysOf<On> = On extends readonly (infer K extends string)[]
    ? K
    : On extends string
      ? On
      : never
type OnReq<On> = On extends (...a: any[]) => infer C ? ReqOf<C> : 'eq' | 'and' | DtReq<'boolean'>
type OnSchema<SL extends Schema, SR extends Schema, On, How, Sfx extends string> = On extends (
    ...a: any[]
) => any
    ? JoinSchema<SL, SR, How, Sfx>
    : KeyJoinSchema<SL, SR, KeysOf<On>, How, Sfx>
type OnChecks<SL, SR, On, Sfx extends string> = On extends (...a: any[]) => infer C
    ? CtxCheck<ReqOf<C>, never, 'join'> & ClashCheck<SL, SR, Sfx>
    : ClashCheck<SL, SR, Sfx, KeysOf<On>>

/**
 * A table expression: a relational node with query methods.
 *
 * @typeParam S - the output schema
 * @typeParam R - what a backend must support to compile the query
 */
export class Relation<S extends Schema, R extends string = string> {
    constructor(readonly node: RelNode<S, R>) {}
    /** The relation's columns as expressions, eg `orders.cols.amount`. */
    get cols(): Cols<S> {
        const out: Record<string, unknown> = {}
        for (const [k, c] of Object.entries(this.node.schema)) {
            const { dtype, nullable } = parseColType(c)
            out[k] = col(k, dtype, nullable)
        }
        return out as Cols<S>
    }
    /**
     * Keep the rows where the predicate holds.
     *
     * @example
     * ```ts
     * orders.filter(r => r.amount.gt(lit(50, 'float')))
     * ```
     */
    filter<C extends AnyExpr<'boolean'>>(
        this: Relation<S, R> & CtxCheck<ReqOf<C>, never, 'filter'>,
        cb: (r: Cols<S>) => C,
    ): Relation<S, R | 'filter' | ReqOf<C>> {
        const scope = Symbol('filter')
        const cond = cb(scopedCols(this.node.schema, scope)).node
        checkExprs('filter', [cond], [], [scope])
        return new Relation(Filter.make({ source: this.node, cond }, {}) as any)
    }
    /**
     * Add columns, or replace columns of the same name. The only place a window is allowed.
     *
     * @example
     * ```ts
     * orders.derive(r => ({ amount_with_tax: r.amount.mul(lit(1.1, 'float')) }))
     * ```
     */
    derive<D extends Record<string, AnyExpr>>(
        this: Relation<S, R> & CtxCheck<ReqOfRecord<D>, 'select', 'derive'>,
        cb: (r: Cols<S>) => D,
    ): Relation<
        Prettify<Omit<S, keyof D> & { [K in keyof D]: ColTypeOf<D[K]> }>,
        R | 'derive' | Exclude<ReqOfRecord<D>, CtxReq<'select'>>
    > {
        const scope = Symbol('derive')
        const exprs = Object.fromEntries(
            Object.entries(cb(scopedCols(this.node.schema, scope))).map(([k, v]) => [k, v.node]),
        )
        checkExprs('derive', Object.values(exprs), ['select'], [scope])
        return new Relation(Derive.make({ source: this.node, exprs }, {}) as any)
    }
    /** Keep only the given columns. */
    select<K extends keyof S & string>(...keys: K[]): Relation<Pick<S, K>, R | 'select'> {
        return new Relation(Select.make({ source: this.node }, { keys }) as any)
    }
    /** Group by the given columns. Call `.agg()` on the result. */
    groupBy<K extends keyof S & string>(...keys: K[]): Grouped<S, R, K> {
        return new Grouped(this, keys)
    }
    /**
     * Aggregate the whole relation into one row.
     *
     * @example
     * ```ts
     * orders.agg(r => ({ avg: r.amount.mean() }))
     * ```
     */
    agg<A extends Record<string, AnyExpr<DataType, 'scalar'>>>(
        this: Relation<S, R> & CtxCheck<ReqOfRecord<A>, 'aggregate', 'agg'>,
        cb: (r: Cols<S>) => A,
    ): Relation<
        Prettify<{ [N in keyof A]: ColTypeOf<A[N]> }>,
        R | 'group' | Exclude<ReqOfRecord<A>, CtxReq<'aggregate'>>
    > {
        return new Grouped(this, []).agg(cb as any) as any
    }
    /**
     * Join with `right`. `on` is a predicate over both sides, or the name (or names) of columns both share, which
     * then appear once. The output is the left columns, then the right ones; a right column whose name is taken
     * gets `suffix` (default `'_right'`). The columns of a side that may have no match become nullable.
     *
     * @example
     * ```ts
     * orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
     * orders.join(shipments, 'order_id', { how: 'full' })
     * ```
     */
    join<
        S2 extends Schema,
        R2 extends string,
        const On extends JoinOn<S, S2>,
        const How extends PairHow = 'inner',
        const Sfx extends string = '_right',
    >(
        this: Relation<S, R> & OnChecks<S, S2, On, Sfx>,
        right: Relation<S2, R2>,
        on: On,
        opts?: { readonly how?: How; readonly suffix?: Sfx },
    ): Relation<OnSchema<S, S2, On, How, Sfx>, R | R2 | 'join' | 'col' | OnReq<On>> {
        return new Relation(
            buildJoin(
                this.node,
                right.node,
                on as any,
                opts?.how ?? 'inner',
                opts?.suffix ?? '_right',
            ) as any,
        )
    }
    /** Every pair of rows. */
    crossJoin<S2 extends Schema, R2 extends string, const Sfx extends string = '_right'>(
        this: Relation<S, R> & ClashCheck<S, S2, Sfx>,
        right: Relation<S2, R2>,
        opts?: { readonly suffix?: Sfx },
    ): Relation<
        JoinSchema<S, S2, 'inner', Sfx>,
        R | R2 | 'join' | 'col' | 'lit' | DtReq<'boolean'>
    > {
        return new Relation(
            buildJoin(this.node, right.node, undefined, 'cross', opts?.suffix ?? '_right') as any,
        )
    }
    /** The rows of this relation that have a match in `right`. */
    semiJoin<S2 extends Schema, R2 extends string, C extends AnyExpr<'boolean'>>(
        this: Relation<S, R> & CtxCheck<ReqOf<C>, never, 'semiJoin'>,
        right: Relation<S2, R2>,
        on: (l: Cols<S>, r: Cols<S2>) => C,
    ): Relation<S, R | R2 | 'join' | 'col' | ReqOf<C>> {
        return new Relation(buildJoin(this.node, right.node, on as any, 'semi', '') as any)
    }
    /** The rows of this relation that have no match in `right`. */
    antiJoin<S2 extends Schema, R2 extends string, C extends AnyExpr<'boolean'>>(
        this: Relation<S, R> & CtxCheck<ReqOf<C>, never, 'antiJoin'>,
        right: Relation<S2, R2>,
        on: (l: Cols<S>, r: Cols<S2>) => C,
    ): Relation<S, R | R2 | 'join' | 'col' | ReqOf<C>> {
        return new Relation(buildJoin(this.node, right.node, on as any, 'anti', '') as any)
    }
    /**
     * This one-column relation as a value. It must have at most one row: a whole-relation `agg()`, then only
     * `filter`, `derive` or `select`. The value is null when the relation is empty.
     *
     * @example
     * ```ts
     * orders.filter(r => r.amount.gt(orders.agg(o => ({ avg: o.amount.mean() })).asScalar()))
     * ```
     * @throws if the relation could have more than one row
     */
    asScalar(
        this: Relation<S, R> & OneColumn<S>,
    ): Expr<BaseDT<S[keyof S]>, 'scalar', R | 'scalar_subquery' | DtReq<BaseDT<S[keyof S]>>, true> {
        checkOneColumn(this.node)
        if (!atMostOneRow(this.node))
            throw new Error(
                'asScalar: the relation may have more than one row; end it with a whole-relation agg()',
            )
        return wrap(ScalarSubquery.make({ source: this.node }, {})) as any
    }
}

function buildJoin(
    left: RelNode,
    right: RelNode,
    on: JoinOn<Schema, Schema> | undefined,
    how: JoinHow,
    suffix: string,
): RelNode {
    const ls = Symbol('left')
    const rs = Symbol('right')
    const nullL = how === 'right' || how === 'full'
    const nullR = how === 'left' || how === 'full'
    const side = (sch: Schema, scope: symbol, s: Side, nullable: boolean) =>
        scopedCols(
            nullable
                ? (Object.fromEntries(
                      Object.entries(sch).map(([k, c]) => [k, c.endsWith('?') ? c : `${c}?`]),
                  ) as Schema)
                : sch,
            scope,
            s,
        ) as Record<string, AnyExpr>
    const lc = side(left.schema, ls, 'left', nullL)
    const rc = side(right.schema, rs, 'right', nullR)
    const keys =
        typeof on === 'function' || on === undefined ? [] : typeof on === 'string' ? [on] : [...on]
    let cond: ValueNode
    if (typeof on === 'function') {
        cond = on(lc as any, rc as any).node
        checkExprs(
            how === 'semi' ? 'semiJoin' : how === 'anti' ? 'antiJoin' : 'join',
            [cond],
            [],
            [ls, rs],
        )
    } else if (keys.length) {
        cond = keys
            .map(k => eq(lc[k]!, rc[k]! as any) as AnyExpr<'boolean'>)
            .reduce((a, b) => and(a, b)).node
    } else {
        cond = lit(true, 'boolean').node
    }
    const outputs: Record<string, ValueNode> = {}
    if (how === 'semi' || how === 'anti') {
        for (const k of Object.keys(left.schema)) outputs[k] = lc[k]!.node
    } else {
        for (const k of Object.keys(left.schema)) {
            if (!keys.includes(k)) outputs[k] = lc[k]!.node
            else
                outputs[k] =
                    how === 'right'
                        ? rc[k]!.node
                        : how === 'full'
                          ? coalesce(lc[k]!, rc[k]! as any).node
                          : lc[k]!.node
        }
        for (const k of Object.keys(right.schema)) {
            if (keys.includes(k)) continue
            const name = k in left.schema ? `${k}${suffix}` : k
            if (name in outputs) throw new Error(`join: '${name}' is taken; pick another suffix`)
            outputs[name] = rc[k]!.node
        }
    }
    return Join.make({ left, right, on: cond as any, outputs }, { how })
}

/** A relation grouped by `K`, waiting for its aggregations. */
export class Grouped<S extends Schema, R extends string, K extends keyof S & string> {
    constructor(
        private readonly source: Relation<S, R>,
        private readonly keys: readonly K[],
    ) {}
    /**
     * Aggregate each group. Every aggregation must be scalar: a row-level (columnar) expression is a type error.
     *
     * @example
     * ```ts
     * readings.groupBy('sensor').agg(r => ({ v: varPop(r.x) }))
     * ```
     */
    agg<A extends Record<string, AnyExpr<DataType, 'scalar'>>>(
        this: Grouped<S, R, K> & CtxCheck<ReqOfRecord<A>, 'aggregate', 'agg'>,
        cb: (r: Cols<S>) => A,
    ): Relation<
        Prettify<Pick<S, K> & { [N in keyof A]: ColTypeOf<A[N]> }>,
        R | 'group' | Exclude<ReqOfRecord<A>, CtxReq<'aggregate'>>
    > {
        const scope = Symbol('agg')
        const aggs = Object.fromEntries(
            Object.entries(cb(scopedCols(this.source.node.schema, scope))).map(([k, v]) => [
                k,
                v.node,
            ]),
        )
        checkExprs('agg', Object.values(aggs), ['aggregate'], [scope])
        return new Relation(
            Group.make({ source: this.source.node, aggs }, { keys: this.keys }) as any,
        )
    }
}

/**
 * A table named `name` with the given schema.
 *
 * @example
 * ```ts
 * const orders = table('orders', { order_id: 'int', amount: 'float', discount: 'float?' })
 * ```
 */
export function table<const S extends Schema>(
    name: string,
    schema: S,
): Relation<S, 'from' | DtReq<BaseDT<S[keyof S]>>> {
    return new Relation(From.make({}, { table: name, schema }) as any)
}

// --- Compilers ---------------------------------------------------------------

/** Key of the phantom field that lists what a compiler supports. Exists only in types. */
export declare const SUPPORTS: unique symbol

/**
 * What a rule's `emit` receives besides the op.
 *
 * @typeParam Out - what the compiler produces per node, eg `Sql`
 * @typeParam T - the compiler's target, eg a dialect and version
 */
export interface Ctx<Out, T> {
    readonly target: T
    /** Compile a child node with the same compiler. */
    compile(node: AnyNode): Out
}
/**
 * How one compiler handles one op. Create with `on` from a {@link ruleKit}.
 *
 * @typeParam D - the op definition handled
 * @typeParam Out - what the rule produces
 * @typeParam T - the compiler's target
 */
export interface Rule<D extends AnyDef = AnyDef, Out = unknown, T = unknown> {
    readonly def: D
    // Method syntax so a Rule<SpecificDef> is assignable to Rule<AnyDef>.
    /** Produce the output for `op`, using `ctx.compile` for its children. */
    emit(op: OpOf<D>, ctx: Ctx<Out, T>): Out
    /** Whether the rule applies to this node and target. If it returns false, earlier rules for the op are tried, then the compiler's lowering pass. */
    when?(op: OpOf<D>, target: T): boolean
}

/** Key of the phantom field that records what a pass rewrites from and to. Exists only in types. */
export declare const PASS: unique symbol
/**
 * A rewrite of one op into other ops, eg a portable lowering. Create with {@link definePass}.
 *
 * @typeParam From - the op kind it removes
 * @typeParam To - the requirements of what it produces
 */
export interface Pass<From extends string = string, To extends string = string> {
    readonly def: AnyDef
    rewrite(op: AnyNode): AnyNode
    readonly [PASS]?: [From, To]
}

/**
 * A compiler: an immutable value listing the rules it uses. Create one with `compiler` from a
 * {@link ruleKit}, and derive others with {@link extend} and {@link withPass}.
 *
 * @typeParam Name - the compiler's name, shown in error messages
 * @typeParam S - everything it supports: op kinds and `dtype:` tokens. A tree whose requirements are not all in `S` is a type error at {@link compile}.
 * @typeParam Out - what it produces per node
 * @typeParam T - its target
 */
export interface Compiler<
    Name extends string = string,
    S extends string = string,
    Out = unknown,
    T = unknown,
> {
    readonly name: Name
    readonly target: T
    readonly dtypes: readonly DataType[]
    readonly rules: readonly Rule<AnyDef, Out, T>[]
    readonly passes: readonly Pass[]
    readonly [SUPPORTS]?: S
}
/** What a compiler supports: its op kinds and `dtype:` tokens. */
export type SupportsOf<C> = C extends Compiler<any, infer S, any, any> ? S : never

/** The op kinds a list of rules handles. */
export type KindsOf<Rs extends readonly Rule<AnyDef, any, any>[]> = Rs[number]['def']['kind']

/**
 * Fix the output and target types once per compiler family, so `on` infers the op type in each rule.
 *
 * @example
 * ```ts
 * export const sql = ruleKit<Sql, SqlTarget>()
 * export const duckdb = sql.compiler({
 *     name: 'duckdb',
 *     target: { placeholder: i => `$${i}` },
 *     dtypes: ['int', 'float', 'string', 'boolean', 'timestamp'],
 *     rules: [sql.on(Add, (op, c) => sqlf`(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`), ...],
 * })
 * ```
 */
export function ruleKit<Out, T>() {
    return {
        /**
         * A rule for op `def`. `emit` receives the op with typed `args` and `params`, and a context whose `compile`
         * compiles children. With `when`, the rule only applies to the nodes and targets it accepts.
         *
         * @example
         * ```ts
         * sql.on(Cov, (op, c) => sqlf`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`)
         * ```
         */
        on<D extends AnyDef>(
            def: D,
            emit: (op: OpOf<D>, ctx: Ctx<Out, T>) => Out,
            when?: (op: OpOf<D>, target: T) => boolean,
        ): Rule<D, Out, T> {
            return when ? { def, emit, when } : { def, emit }
        },
        /** A compiler with these rules. It supports the rules' op kinds and the listed dtypes. */
        compiler<
            const Name extends string,
            const DTs extends DataType,
            const Rs extends readonly Rule<AnyDef, Out, T>[],
        >(c: {
            name: Name
            target: T
            dtypes: readonly DTs[]
            rules: Rs
        }): Compiler<Name, KindsOf<Rs> | DtReq<DTs>, Out, T> {
            return { ...c, passes: [] }
        },
    }
}

/**
 * Derive a new compiler from `base`. The new rules are added after the base's, and for the same op a later
 * rule wins. `dtypes` replaces the dtype set, `target` replaces the target. The result supports what `base` does
 * plus the new rules' kinds.
 *
 * @example
 * ```ts
 * const duckdbStats = extend(duckdb, {
 *     name: 'duckdb+stats',
 *     rules: [sql.on(Cov, (op, c) => sqlf`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`)],
 * })
 * ```
 */
export function extend<
    Name extends string,
    S extends string,
    Out,
    T,
    const NewName extends string,
    const Rs extends readonly Rule<AnyDef, Out, T>[],
    const DTs extends DataType = never,
>(
    base: Compiler<Name, S, Out, T>,
    ext: { name: NewName; rules: Rs; dtypes?: readonly DTs[]; target?: T },
): Compiler<
    NewName,
    ([DTs] extends [never] ? S : Exclude<S, `dtype:${string}`> | DtReq<DTs>) | KindsOf<Rs>,
    Out,
    T
> {
    return {
        name: ext.name,
        target: ext.target ?? base.target,
        dtypes: ext.dtypes ?? base.dtypes,
        rules: [...base.rules, ...ext.rules],
        passes: base.passes,
    }
}

/**
 * Define a lowering of op `def` into other ops. The pass's output requirements come from what `rewrite`
 * returns, so {@link withPass} can check a compiler supports them.
 *
 * @example
 * ```ts
 * export const covToArithmetic = definePass(Cov, op => {
 *     const x = wrap(op.args.x), y = wrap(op.args.y)
 *     return sub(mean(mul(x, y)), mul(mean(x), mean(y)))
 * })
 * ```
 */
export function definePass<D extends AnyDef, N extends { readonly node: AnyNode } | AnyNode>(
    def: D,
    rewrite: (op: OpOf<D>) => N,
): Pass<D['kind'], ReqOf<N>> {
    return {
        def,
        rewrite: op => {
            const out = rewrite(op as OpOf<D>)
            return 'node' in out ? out.node : out
        },
    }
}

/**
 * Give a compiler a lowering pass, used for nodes no rule handles. A type error unless the compiler supports
 * everything the pass produces. The result also supports the op the pass removes.
 *
 * @example
 * ```ts
 * const sqliteStats = withPass(sqlite, covToArithmetic)
 * ```
 */
export function withPass<Name extends string, S extends string, Out, T, P extends Pass>(
    c: Compiler<Name, S, Out, T>,
    pass: P &
        ([Exclude<PassTo<P>, NotCapability>] extends [S]
            ? unknown
            : {
                  error: `pass produces ops ${Name} cannot compile: ${Exclude<PassTo<P>, S | NotCapability>}`
              }),
): Compiler<Name, S | PassFrom<P>, Out, T> {
    return { ...c, passes: [...c.passes, pass] }
}
/** The op kind a pass removes. */
export type PassFrom<P> = P extends Pass<infer F, any> ? F : never
/** The requirements of what a pass produces. */
export type PassTo<P> = P extends Pass<any, infer To> ? To : never

/** Rebuild a node with each child replaced by `fn(child)`. Returns the same node if nothing changed. */
export function mapChildren(node: AnyNode, fn: (child: AnyNode) => AnyNode): AnyNode {
    let changed = false
    const args: Record<string, unknown> = {}
    for (const [slot, v] of Object.entries(node.args)) {
        if ('kind' in v && typeof v.kind === 'string') {
            const nv = fn(v as AnyNode)
            changed ||= nv !== v
            args[slot] = nv
        } else {
            const rec: Record<string, AnyNode> = {}
            for (const [name, child] of Object.entries(v as Record<string, AnyNode>)) {
                const nc = fn(child)
                changed ||= nc !== child
                rec[name] = nc
            }
            args[slot] = rec
        }
    }
    return changed ? (Object.freeze({ ...node, args }) as AnyNode) : node
}

const mapTree = (node: AnyNode, fn: (n: AnyNode) => AnyNode): AnyNode => {
    const go = (n: AnyNode): AnyNode => fn(mapChildren(n, go))
    return go(node)
}

/** Whether `n` is an op of definition `def`. Narrows `n` to that op's shape. */
export function isOp<D extends AnyDef>(def: D, n: AnyNode): n is AnyNode & OpOf<D> {
    return n.kind === def.kind
}

/** The op kinds in a tree, at runtime. */
export function kindsIn(node: AnyNode | { readonly node: AnyNode }): Set<string> {
    const out = new Set<string>()
    const go = (n: AnyNode): AnyNode => {
        out.add(n.kind)
        return mapChildren(n, go)
    }
    go('node' in node ? node.node : node)
    return out
}

/**
 * Rewrite a tree bottom-up with `fn`. The requirements are an upper bound, so a rewrite that only removes ops
 * keeps the type. A rewrite that introduces ops lists them in `adds`: the result's requirements include them,
 * and it throws if the rewrite introduced any op not listed.
 *
 * @example
 * ```ts
 * const merged = transform(query.node, mergeFilters, ['and'])
 * ```
 */
export function transform<N extends AnyNode, const Added extends string = never>(
    node: N,
    fn: (n: AnyNode) => AnyNode,
    adds: readonly Added[] = [],
): WithReq<N, ReqOf<N> | Added> {
    const out = mapTree(node, fn)
    const allowed = new Set([...kindsIn(node), ...adds])
    const extra = [...kindsIn(out)].filter(k => !allowed.has(k))
    if (extra.length) throw new Error(`transform introduced undeclared op(s): ${extra.join(', ')}`)
    return out as any
}

/** Node type `N` with its requirements replaced by `R`. */
export type WithReq<N, R extends string> =
    N extends ValueNode<infer DT, infer DS, any>
        ? ValueNode<DT, DS, R>
        : N extends RelNode<infer S, any>
          ? RelNode<S, R>
          : never
type Lowered<R extends string, F extends string, To extends string> = [Extract<R, F>] extends [
    never,
]
    ? R
    : Exclude<R, F> | To

/** Apply a lowering pass to every node of its op in a tree. The result's requirements swap the removed op for the pass's output. */
export function lower<N extends AnyNode, P extends Pass>(
    node: N,
    pass: P,
): WithReq<N, Lowered<ReqOf<N>, PassFrom<P>, PassTo<P>>> {
    return mapTree(node, n => (n.kind === pass.def.kind ? pass.rewrite(n) : n)) as any
}

const dtypesOf = (n: AnyNode): DataType[] =>
    'dtype' in n ? [n.dtype] : Object.values(n.schema).map(c => parseColType(c).dtype)

/** The requirements of `N` that a compiler supporting `S` lacks. Effect and context tokens are not capabilities, so they are ignored. */
export type Unsupported<N, S extends string> = Exclude<ReqOf<N>, S | NotCapability>
/** Requirement tokens that record facts about a tree rather than what a compiler must support. */
export type NotCapability = `effect:${string}` | CtxReq

// The check sits on the tree argument, so tsc prints the message itself:
// "Property 'error' is missing in ... { error: "sqlite cannot compile: dtype:timestamp" }".
/**
 * `unknown` if a compiler supporting `S` can compile `N`, or if `N`'s requirements are unknown (`string`, as for a
 * tree built from a non-generic `Expr<DT>` parameter), which leaves the runtime check; otherwise an object type whose `error` field names
 * what is missing, which TypeScript prints in the error message.
 */
export type CompileCheck<N, Name extends string, S extends string> =
    string extends ReqOf<N>
        ? unknown
        : [Unsupported<N, S>] extends [never]
          ? unknown
          : { error: `${Name} cannot compile: ${Unsupported<N, S>}` }

/**
 * Compile a tree. A type error, naming what is missing, unless the compiler supports every requirement of the
 * tree. At runtime each node uses the last rule for its op whose `when` accepts it, else the compiler's pass for the op.
 *
 * @example
 * ```ts
 * compile(x.add(lit(1, 'int')), reprCompiler) // '(x + 1)'
 * ```
 * @throws if a node has no applicable rule or pass, or a dtype the compiler lacks
 */
export function compile<
    N extends AnyNode | { readonly node: AnyNode },
    Name extends string,
    S extends string,
    Out,
>(tree: N & CompileCheck<N, Name, S>, c: Compiler<Name, S, Out, any>): Out {
    const node: AnyNode = 'node' in tree ? tree.node : tree
    const passes = new Map(c.passes.map(p => [p.def.kind, p]))
    const byKind = new Map<string, Rule<AnyDef, Out, unknown>[]>()
    for (const r of c.rules) byKind.set(r.def.kind, [...(byKind.get(r.def.kind) ?? []), r])
    const dtypes = new Set<DataType>(c.dtypes)
    const ctx: Ctx<Out, unknown> = {
        target: c.target,
        compile(n) {
            const bad = dtypesOf(n).find(d => !dtypes.has(d))
            if (bad) throw new Error(`${c.name} cannot compile: dtype:${bad}`)
            const candidates = byKind.get(n.kind) ?? []
            // Later rules override earlier ones.
            for (let i = candidates.length - 1; i >= 0; i--) {
                const r = candidates[i]!
                if (!r.when || r.when(n as never, c.target)) return r.emit(n as never, ctx)
            }
            // No rule applies: fall back to a lowering pass, if the compiler has one.
            const pass = passes.get(n.kind)
            if (pass) return ctx.compile(pass.rewrite(n))
            throw new Error(`${c.name} cannot compile: ${n.kind}`)
        },
    }
    return ctx.compile(node)
}

/** Runtime twin of the static check. A type guard, so it narrows a deserialized tree to one the compiler accepts. */
export function canCompile<N extends AnyNode | { readonly node: AnyNode }, S extends string>(
    tree: N,
    c: Compiler<string, S, any, any>,
): tree is N & { readonly [REQ]?: S } & { readonly node?: { readonly [REQ]?: S } } {
    const kinds = new Set(c.rules.map(r => r.def.kind))
    for (const p of c.passes) kinds.add(p.def.kind)
    const dtypes = new Set<DataType>(c.dtypes)
    const ok = (n: AnyNode): boolean => {
        if (!kinds.has(n.kind)) return false
        if (dtypesOf(n).some(d => !dtypes.has(d))) return false
        let all = true
        mapChildren(n, child => {
            all &&= ok(child)
            return child
        })
        return all
    }
    return ok('node' in tree ? tree.node : tree)
}

/** The op kinds a compiler handles, natively or through a pass, at runtime. */
export function supportedKinds(c: Compiler): string[] {
    return [...new Set([...c.rules.map(r => r.def.kind), ...c.passes.map(p => p.def.kind)])].sort()
}

/** A markdown op reference built from op definitions. */
export function opDocs(defs: readonly AnyDef[]): string {
    return defs
        .map(d => {
            const m = d.meta ?? {}
            const notes = [m.since && `since ${m.since}`, ...(m.effects ?? [])]
                .filter(Boolean)
                .join(', ')
            return `- \`${d.kind}\`: ${m.description ?? '(undocumented)'}${notes ? ` (${notes})` : ''}`
        })
        .join('\n')
}

// --- Wire format -------------------------------------------------------------

/** The wire format: the tree, and the wire version of each op kind in it. */
export interface Envelope {
    readonly versions: Record<string, number>
    readonly root: unknown
}
/** The requirements a tree parsed with registry `Reg` may have. */
export type RegistryReq<Reg extends readonly AnyDef[]> = Reg[number]['kind'] | DtReq<DataType>

/**
 * Serialize a tree to JSON, recording the wire version of each op from `registry`.
 *
 * @throws if the tree uses an op that is not in the registry
 */
export function serialize(
    tree: AnyNode | { readonly node: AnyNode },
    registry: readonly AnyDef[],
): string {
    const root = 'node' in tree ? tree.node : tree
    const versionOf = new Map(registry.map(d => [d.kind, d.version ?? 1]))
    const versions: Record<string, number> = {}
    mapTree(root, n => {
        const v = versionOf.get(n.kind)
        if (v === undefined) throw new Error(`serialize: '${n.kind}' is not in the registry`)
        versions[n.kind] = v
        return n
    })
    return JSON.stringify({ versions, root } satisfies Envelope)
}

/**
 * Parse a serialized tree. Each node is migrated to the registry's current wire version, then rebuilt through
 * its definition, so types are recomputed rather than trusted. The result's requirements are anything the
 * registry could produce; narrow with {@link canCompile}.
 *
 * @throws on an unknown op kind, a missing slot or a missing migration
 */
export function parse<const Reg extends readonly AnyDef[]>(
    text: string,
    registry: Reg,
): ValueNode<DataType, DataShape, RegistryReq<Reg>> | RelNode<Schema, RegistryReq<Reg>> {
    const defs = new Map<string, AnyDef & { make(a: any, p: any): AnyNode }>()
    for (const d of registry) {
        if (defs.has(d.kind))
            throw new Error(`parse: two ops in the registry share the kind '${d.kind}'`)
        defs.set(d.kind, d as any)
    }
    const envelope = JSON.parse(text) as Envelope
    const build = (input: any, path: string): AnyNode => {
        const def = defs.get(input?.kind)
        if (!def) throw new Error(`parse: unknown op kind '${input?.kind}' at ${path || '<root>'}`)
        let raw = input as RawNode
        for (let v = envelope.versions[def.kind] ?? 1; v < (def.version ?? 1); v++) {
            const step = def.migrate?.[v]
            if (!step)
                throw new Error(`parse: no migration for '${def.kind}' from wire version ${v}`)
            raw = step(raw)
        }
        const args: Record<string, unknown> = {}
        for (const [slot, spec] of Object.entries(def.slots as Record<string, SlotSpec>)) {
            const v = raw.args?.[slot]
            if (v === undefined)
                throw new Error(
                    `parse: '${def.kind}' is missing slot '${slot}' at ${path || '<root>'}`,
                )
            args[slot] =
                spec === 'values'
                    ? Object.fromEntries(
                          Object.entries(v as object).map(([k, c]) => [
                              k,
                              build(c, `${path}.${slot}.${k}`),
                          ]),
                      )
                    : build(v, `${path}.${slot}`)
        }
        return def.make(args, raw.params ?? {})
    }
    return build(envelope.root, '') as any
}

/** Parse a tree that must be a boolean predicate, eg a saved filter. */
export function parsePredicate<const Reg extends readonly AnyDef[]>(
    text: string,
    registry: Reg,
): Expr<'boolean', DataShape, RegistryReq<Reg>> {
    const node = parse(text, registry)
    if (!('dtype' in node) || node.dtype !== 'boolean')
        throw new Error('parsePredicate: the payload is not a boolean expression')
    return wrap(node as ValueNode<'boolean', DataShape, RegistryReq<Reg>>) as any
}

// --- A first-party debug-repr compiler ---------------------------------------

/** Rule kit for the debug-repr compiler: produces a string per node. */
export const repr = ruleKit<string, NoParams>()
/** Rules of {@link reprCompiler}. */
export const REPR_RULES = [
    repr.on(Lit, op => JSON.stringify(op.params.value)),
    repr.on(Col, op => op.params.name),
    repr.on(Add, (op, c) => `(${c.compile(op.args.left)} + ${c.compile(op.args.right)})`),
    repr.on(Sub, (op, c) => `(${c.compile(op.args.left)} - ${c.compile(op.args.right)})`),
    repr.on(Mul, (op, c) => `(${c.compile(op.args.left)} * ${c.compile(op.args.right)})`),
    repr.on(Eq, (op, c) => `(${c.compile(op.args.left)} == ${c.compile(op.args.right)})`),
    repr.on(Gt, (op, c) => `(${c.compile(op.args.left)} > ${c.compile(op.args.right)})`),
    repr.on(And, (op, c) => `(${c.compile(op.args.left)} and ${c.compile(op.args.right)})`),
    repr.on(Upper, (op, c) => `upper(${c.compile(op.args.operand)})`),
    repr.on(Count, () => 'count()'),
    repr.on(Sum, (op, c) => `sum(${c.compile(op.args.operand)})`),
    repr.on(Mean, (op, c) => `mean(${c.compile(op.args.operand)})`),
]
/** A compiler that renders expressions as readable strings, eg `(x + 1)`. For debugging and tests. */
export const reprCompiler = repr.compiler({
    name: 'repr',
    target: {},
    dtypes: ['int', 'float', 'string', 'boolean', 'timestamp'],
    rules: REPR_RULES,
})
