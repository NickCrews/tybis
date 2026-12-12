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
}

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
            return Object.freeze({
                kind: def.kind,
                ...ty,
                ...nullable,
                args,
                params,
                ...(def.meta?.effects?.length ? { effects: def.meta.effects } : {}),
            }) as any
        },
    }
}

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
}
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
    type: (_args, p: { name: string; dtype: DataType; nullable?: boolean }) => ({
        dtype: p.dtype,
        dshape: 'columnar' as DataShape,
        nullable: p.nullable ?? false,
    }),
    meta: { description: 'A column of the input relation', since: '0.1.0' },
})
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
    meta: { description: 'Number of rows', since: '0.1.0' },
})
/** The number of rows. An aggregate: use inside `agg()`. */
export function count(): Built<'count', 'int', 'scalar', never> {
    return wrap(Count.make({}, {})) as any
}
/** Op definition of `sum`. */
export const Sum = defineOp({
    kind: 'sum',
    slots: { operand: 'numeric' },
    type: ({ operand }, _p: NoParams) => ({ dtype: operand.dtype, dshape: 'scalar' as const }),
    meta: { description: 'Sum of a numeric column', since: '0.1.0' },
})
/** Sum of a numeric column. An aggregate: use inside `agg()`. */
export function sum<X extends NumIn>(x: X): Built<'sum', DTOf<X>, 'scalar', X> {
    return wrap(Sum.make({ operand: x.node }, {})) as any
}
/** Op definition of `mean`. */
export const Mean = defineOp({
    kind: 'mean',
    slots: { operand: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: { description: 'Arithmetic mean of a numeric column', since: '0.1.0' },
})
/** Arithmetic mean of a numeric column, as a float. An aggregate: use inside `agg()`. */
export function mean<X extends NumIn>(x: X): Built<'mean', 'float', 'scalar', X> {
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
        cb: (r: Cols<S>) => C,
    ): Relation<S, R | 'filter' | ReqOf<C>> {
        return new Relation(Filter.make({ source: this.node, cond: cb(this.cols).node }, {}) as any)
    }
    /**
     * Add columns, or replace columns of the same name.
     *
     * @example
     * ```ts
     * orders.derive(r => ({ amount_with_tax: r.amount.mul(lit(1.1, 'float')) }))
     * ```
     */
    derive<D extends Record<string, AnyExpr>>(
        cb: (r: Cols<S>) => D,
    ): Relation<
        Prettify<Omit<S, keyof D> & { [K in keyof D]: ColTypeOf<D[K]> }>,
        R | 'derive' | ReqOfRecord<D>
    > {
        const exprs = Object.fromEntries(Object.entries(cb(this.cols)).map(([k, v]) => [k, v.node]))
        return new Relation(Derive.make({ source: this.node, exprs }, {}) as any)
    }
    /** Group by the given columns. Call `.agg()` on the result. */
    groupBy<K extends keyof S & string>(...keys: K[]): Grouped<S, R, K> {
        return new Grouped(this, keys)
    }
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
        cb: (r: Cols<S>) => A,
    ): Relation<
        Prettify<Pick<S, K> & { [N in keyof A]: ColTypeOf<A[N]> }>,
        R | 'group' | ReqOfRecord<A>
    > {
        const aggs = Object.fromEntries(
            Object.entries(cb(this.source.cols)).map(([k, v]) => [k, v.node]),
        )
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
        ([PassTo<P>] extends [S]
            ? unknown
            : { error: `pass produces ops ${Name} cannot compile: ${Exclude<PassTo<P>, S>}` }),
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

/** The requirements of `N` that a compiler supporting `S` lacks. Effect tokens are ignored. */
export type Unsupported<N, S extends string> = Exclude<ReqOf<N>, S | `effect:${string}`>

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
