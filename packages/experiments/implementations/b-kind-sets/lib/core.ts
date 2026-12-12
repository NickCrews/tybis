// Approach B: every node carries a phantom union of the op kinds in its subtree.
//
// A composite's kind set is its own kind plus its children's sets, computed once
// at construction, so the set is flat: checking a tree against a compiler is one
// union comparison, whatever the depth. Dtypes that a dialect may lack are folded
// into leaf kinds (`lit:timestamp`, `col:timestamp`) so the same check gates them.
//
// Compilers are records of handlers keyed by kind. `KindMap`, open to declaration
// merging, gives each handler the concrete class of its op.

/** The column and value types the IR knows about. */
export type DataType = 'int' | 'float' | 'string' | 'boolean' | 'timestamp'
/** The numeric subset of {@link DataType}: what arithmetic accepts. */
export type Numeric = 'int' | 'float'
/** `scalar` is one value (a literal, an aggregate); `columnar` is one value per row (a column). */
export type DataShape = 'columnar' | 'scalar'
/** Column names to data types, eg `{ id: 'int', at: 'timestamp' }`. */
export type Schema = Readonly<Record<string, DataType>>
/** Every {@link DataType}, at runtime. */
export const DTYPES = [
    'int',
    'float',
    'string',
    'boolean',
    'timestamp',
] as const satisfies readonly DataType[]

type Prettify<T> = { [K in keyof T]: T[K] } & {}

/**
 * Fields every op has.
 *
 * @typeParam K - the kinds in this subtree, eg `'gt' | 'col:int' | 'lit:int'`
 */
export interface Node<K extends string = string> {
    readonly kind: string
    /** Phantom: the kinds in this subtree. Never set at runtime. */
    readonly __kinds?: K
}
/**
 * An op that produces a value.
 *
 * In a helper function, a parameter typed `Expr<string, 'float'>` accepts any float expression but forgets its kind
 * set, so trees built from it are checked only at compile time, not by tsc. To keep the static check, make the
 * helper generic: `<E extends Expr<string, 'float'>>(x: E)`.
 *
 * @typeParam K - the kinds in this subtree
 * @typeParam D - the value's data type
 * @typeParam S - whether it is one value or one per row
 */
export interface Expr<
    K extends string = string,
    D extends DataType = DataType,
    S extends DataShape = DataShape,
> extends Node<K> {
    dtype(): D
    dshape(): S
}
/**
 * An op that produces a table.
 *
 * @typeParam K - the kinds in this subtree
 * @typeParam Sch - the output schema
 */
export interface Rel<K extends string = string, Sch extends Schema = Schema> extends Node<K> {
    schema(): Sch
}

/**
 * The kinds in a node's subtree, from its phantom kind set.
 *
 * @example
 * ```ts
 * type K = KindsOf<typeof predicate> // 'and' | 'gt' | 'col:int' | 'lit:int'
 * ```
 */
export type KindsOf<N> = N extends Node<infer K> ? K : never

/** Effects an op can declare in its {@link OpMeta}. */
export type Effect = 'nondeterministic'
/** A token that records an effect in the kind set. Compilers ignore these; policies read them. */
export type EffectKind<E extends Effect, K extends string> = `effect:${E}:${K}`

/** Documentation attached to an op class as `static meta`. */
export interface OpMeta {
    /** The kind, or a pattern such as `lit:<dtype>` for per-dtype leaves. */
    readonly kind: string
    readonly description: string
    readonly since?: string
    readonly effects?: readonly Effect[]
}
/** The data type of an expression. */
export type DTOf<E> = E extends { dtype(): infer D } ? D : never
type ShapeOf<E> = E extends { dshape(): infer S } ? S : never
type SchemaOf<R> = R extends { schema(): infer S extends Schema } ? S : never
type Shape2<A, B> = 'columnar' extends ShapeOf<A> | ShapeOf<B> ? 'columnar' : 'scalar'
type ArithDT<A, B> = 'float' extends DTOf<A> | DTOf<B> ? 'float' : 'int'

type AnyExpr = Expr<string, DataType, DataShape>
type NumExpr = Expr<string, Numeric, DataShape>
type BoolExpr = Expr<string, 'boolean', DataShape>

// --- Value ops -----------------------------------------------------------------

/** A literal. Its kind includes its dtype, eg `lit:timestamp`, so a compiler can lack a dtype. Build with {@link lit}. */
export class Lit<D extends DataType = DataType> implements Expr<`lit:${D}`, D, 'scalar'> {
    static readonly meta: OpMeta = {
        kind: 'lit:<dtype>',
        description: 'A literal value',
        since: '0.1.0',
    }
    declare readonly __kinds: `lit:${D}`
    readonly kind: `lit:${D}`
    constructor(
        readonly value: unknown,
        readonly dt: D,
    ) {
        this.kind = `lit:${dt}`
    }
    dtype(): D {
        return this.dt
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

/** A column reference. Its kind includes its dtype, eg `col:timestamp`. Usually obtained from a relation's columns. */
export class Col<N extends string = string, D extends DataType = DataType> implements Expr<
    `col:${D}`,
    D,
    'columnar'
> {
    static readonly meta: OpMeta = {
        kind: 'col:<dtype>',
        description: 'A column of the input relation',
        since: '0.1.0',
    }
    declare readonly __kinds: `col:${D}`
    readonly kind: `col:${D}`
    constructor(
        readonly name: N,
        readonly dt: D,
    ) {
        this.kind = `col:${dt}`
    }
    dtype(): D {
        return this.dt
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

const shape2 = (a: Expr, b: Expr): DataShape =>
    a.dshape() === 'columnar' || b.dshape() === 'columnar' ? 'columnar' : 'scalar'

abstract class Binary<
    Kind extends string,
    K extends string,
    D extends DataType,
    S extends DataShape,
> implements Expr<Kind | K, D, S> {
    declare readonly __kinds: Kind | K
    abstract readonly kind: Kind
    constructor(
        readonly left: Expr,
        readonly right: Expr,
    ) {}
    abstract dtype(): D
    dshape(): S {
        return shape2(this.left, this.right) as S
    }
}
abstract class Arith<
    Kind extends string,
    K extends string,
    D extends Numeric,
    S extends DataShape,
> extends Binary<Kind, K, D, S> {
    dtype(): D {
        return (
            this.left.dtype() === 'float' || this.right.dtype() === 'float' ? 'float' : 'int'
        ) as D
    }
}
abstract class Predicate<Kind extends string, K extends string, S extends DataShape> extends Binary<
    Kind,
    K,
    'boolean',
    S
> {
    dtype(): 'boolean' {
        return 'boolean'
    }
}
/** `left + right`. Build with {@link add}. */
export class Add<
    K extends string = string,
    D extends Numeric = Numeric,
    S extends DataShape = DataShape,
> extends Arith<'add', K, D, S> {
    static readonly meta: OpMeta = { kind: 'add', description: 'Numeric addition', since: '0.1.0' }
    readonly kind = 'add' as const
}
/** `left - right`. Build with {@link sub}. */
export class Sub<
    K extends string = string,
    D extends Numeric = Numeric,
    S extends DataShape = DataShape,
> extends Arith<'sub', K, D, S> {
    static readonly meta: OpMeta = {
        kind: 'sub',
        description: 'Numeric subtraction',
        since: '0.1.0',
    }
    readonly kind = 'sub' as const
}
/** `left * right`. Build with {@link mul}. */
export class Mul<
    K extends string = string,
    D extends Numeric = Numeric,
    S extends DataShape = DataShape,
> extends Arith<'mul', K, D, S> {
    static readonly meta: OpMeta = {
        kind: 'mul',
        description: 'Numeric multiplication',
        since: '0.1.0',
    }
    readonly kind = 'mul' as const
}
/** `left = right`. Build with {@link eq}. */
export class Eq<K extends string = string, S extends DataShape = DataShape> extends Predicate<
    'eq',
    K,
    S
> {
    static readonly meta: OpMeta = { kind: 'eq', description: 'Equality', since: '0.1.0' }
    readonly kind = 'eq' as const
}
/** `left > right`. Build with {@link gt}. */
export class Gt<K extends string = string, S extends DataShape = DataShape> extends Predicate<
    'gt',
    K,
    S
> {
    static readonly meta: OpMeta = { kind: 'gt', description: 'Greater than', since: '0.1.0' }
    readonly kind = 'gt' as const
}
/** `left AND right`. Build with {@link and}. */
export class And<K extends string = string, S extends DataShape = DataShape> extends Predicate<
    'and',
    K,
    S
> {
    static readonly meta: OpMeta = { kind: 'and', description: 'Logical and', since: '0.1.0' }
    readonly kind = 'and' as const
}

/** Upper-case a string. Build with {@link upper}. */
export class Upper<K extends string = string, S extends DataShape = DataShape> implements Expr<
    'upper' | K,
    'string',
    S
> {
    static readonly meta: OpMeta = {
        kind: 'upper',
        description: 'Upper-case a string',
        since: '0.1.0',
    }
    declare readonly __kinds: 'upper' | K
    readonly kind = 'upper' as const
    constructor(readonly operand: Expr) {}
    dtype(): 'string' {
        return 'string'
    }
    dshape(): S {
        return this.operand.dshape() as S
    }
}
/** `count(*)`. Build with {@link count}. */
export class Count implements Expr<'count', 'int', 'scalar'> {
    static readonly meta: OpMeta = { kind: 'count', description: 'Number of rows', since: '0.1.0' }
    declare readonly __kinds: 'count'
    readonly kind = 'count' as const
    dtype(): 'int' {
        return 'int'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
/** Sum of a numeric column. Build with {@link sum}. */
export class Sum<K extends string = string, D extends Numeric = Numeric> implements Expr<
    'sum' | K,
    D,
    'scalar'
> {
    static readonly meta: OpMeta = {
        kind: 'sum',
        description: 'Sum of a numeric column',
        since: '0.1.0',
    }
    declare readonly __kinds: 'sum' | K
    readonly kind = 'sum' as const
    constructor(readonly operand: Expr) {}
    dtype(): D {
        return this.operand.dtype() as D
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
/** Arithmetic mean of a numeric column. Build with {@link mean}. */
export class Mean<K extends string = string> implements Expr<'mean' | K, 'float', 'scalar'> {
    static readonly meta: OpMeta = {
        kind: 'mean',
        description: 'Arithmetic mean of a numeric column',
        since: '0.1.0',
    }
    declare readonly __kinds: 'mean' | K
    readonly kind = 'mean' as const
    constructor(readonly operand: Expr) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

/** A uniform random number in [0, 1) per row. Its kind set includes `effect:nondeterministic:random`, which compilers ignore and policies can reject. */
export class Random implements Expr<
    'random' | EffectKind<'nondeterministic', 'random'>,
    'float',
    'columnar'
> {
    static readonly meta: OpMeta = {
        kind: 'random',
        description: 'A uniform random number in [0, 1) per row',
        since: '0.1.0',
        effects: ['nondeterministic'],
    }
    declare readonly __kinds: 'random' | EffectKind<'nondeterministic', 'random'>
    readonly kind = 'random' as const
    readonly effects = Random.meta.effects
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

/**
 * A literal of type `dt`.
 *
 * @example
 * ```ts
 * lit(10, 'int')
 * lit('2026-01-01', 'timestamp')
 * ```
 */
export const lit = <const D extends DataType>(value: unknown, dt: D) => new Lit(value, dt)
/** `a + b`. The result is a float if either side is. */
export const add = <A extends NumExpr, B extends NumExpr>(a: A, b: B) =>
    new Add(a, b) as Add<KindsOf<A> | KindsOf<B>, ArithDT<A, B>, Shape2<A, B>>
/** `a - b`. The result is a float if either side is. */
export const sub = <A extends NumExpr, B extends NumExpr>(a: A, b: B) =>
    new Sub(a, b) as Sub<KindsOf<A> | KindsOf<B>, ArithDT<A, B>, Shape2<A, B>>
/** `a * b`. The result is a float if either side is. */
export const mul = <A extends NumExpr, B extends NumExpr>(a: A, b: B) =>
    new Mul(a, b) as Mul<KindsOf<A> | KindsOf<B>, ArithDT<A, B>, Shape2<A, B>>
/** `a = b`. */
export const eq = <A extends AnyExpr, B extends AnyExpr>(a: A, b: B) =>
    new Eq(a, b) as Eq<KindsOf<A> | KindsOf<B>, Shape2<A, B>>
/** `a > b`. */
export const gt = <A extends AnyExpr, B extends AnyExpr>(a: A, b: B) =>
    new Gt(a, b) as Gt<KindsOf<A> | KindsOf<B>, Shape2<A, B>>
/** `a AND b`. */
export const and = <A extends BoolExpr, B extends BoolExpr>(a: A, b: B) =>
    new And(a, b) as And<KindsOf<A> | KindsOf<B>, Shape2<A, B>>
/** Upper-case a string. */
export const upper = <A extends Expr<string, 'string'>>(a: A) =>
    new Upper(a) as Upper<KindsOf<A>, ShapeOf<A>>
/** The number of rows. An aggregate: use in {@link groupAgg}. */
export const count = () => new Count()
/** A uniform random number in [0, 1) per row. */
export const random = () => new Random()
/** Sum of a numeric column. An aggregate: use in {@link groupAgg}. */
export const sum = <A extends NumExpr>(a: A) => new Sum(a) as Sum<KindsOf<A>, DTOf<A>>
/** Arithmetic mean of a numeric column, as a float. An aggregate: use in {@link groupAgg}. */
export const mean = <A extends NumExpr>(a: A) => new Mean(a) as Mean<KindsOf<A>>

// --- Relational ops --------------------------------------------------------------

/** The columns of a relation with schema `S`, as {@link Col}s. */
export type ColsOf<S extends Schema> = { [C in keyof S & string]: Col<C, S[C]> }
const colsOf = <S extends Schema>(s: S) =>
    Object.fromEntries(Object.entries(s).map(([n, d]) => [n, new Col(n, d)])) as ColsOf<S>

/** A table scan. Its kind set includes the `col:<dtype>` kinds of its columns, because `SELECT *` returns them. Build with {@link table}. */
export class From<S extends Schema = Schema> implements Rel<'from' | `col:${S[keyof S]}`, S> {
    static readonly meta: OpMeta = { kind: 'from', description: 'A table', since: '0.1.0' }
    declare readonly __kinds: 'from' | `col:${S[keyof S]}`
    readonly kind = 'from' as const
    constructor(
        readonly table: string,
        readonly columns: S,
    ) {}
    schema(): S {
        return this.columns
    }
}
/** Keep the rows where `cond` holds. Build with {@link filter}. */
export class Filter<K extends string = string, S extends Schema = Schema> implements Rel<
    'filter' | K,
    S
> {
    static readonly meta: OpMeta = {
        kind: 'filter',
        description: 'Keep the rows where a predicate holds',
        since: '0.1.0',
    }
    declare readonly __kinds: 'filter' | K
    readonly kind = 'filter' as const
    constructor(
        readonly source: Rel,
        readonly cond: Expr,
    ) {}
    schema(): S {
        return this.source.schema() as S
    }
}
/** Add or replace columns. Build with {@link derive}. */
export class Derive<K extends string = string, S extends Schema = Schema> implements Rel<
    'derive' | K,
    S
> {
    static readonly meta: OpMeta = {
        kind: 'derive',
        description: 'Add or replace columns',
        since: '0.1.0',
    }
    declare readonly __kinds: 'derive' | K
    readonly kind = 'derive' as const
    constructor(
        readonly source: Rel,
        readonly exprs: Readonly<Record<string, Expr>>,
    ) {}
    schema(): S {
        return {
            ...this.source.schema(),
            ...Object.fromEntries(Object.entries(this.exprs).map(([k, e]) => [k, e.dtype()])),
        } as S
    }
}
/** Group by `keys` and aggregate. Build with {@link groupAgg}. */
export class Group<K extends string = string, S extends Schema = Schema> implements Rel<
    'group' | K,
    S
> {
    static readonly meta: OpMeta = {
        kind: 'group',
        description: 'Group by keys and aggregate',
        since: '0.1.0',
    }
    declare readonly __kinds: 'group' | K
    readonly kind = 'group' as const
    constructor(
        readonly source: Rel,
        readonly keys: readonly string[],
        readonly aggs: Readonly<Record<string, Expr>>,
    ) {}
    schema(): S {
        const src = this.source.schema()
        return {
            ...Object.fromEntries(this.keys.map(k => [k, src[k]])),
            ...Object.fromEntries(Object.entries(this.aggs).map(([k, e]) => [k, e.dtype()])),
        } as S
    }
}

/**
 * A table named `name` with the given schema.
 *
 * @example
 * ```ts
 * const orders = table('orders', { order_id: 'int', amount: 'float', status: 'string' })
 * ```
 */
export const table = <const S extends Schema>(name: string, schema: S) => new From(name, schema)

/**
 * Keep the rows of `src` where the predicate holds.
 *
 * @example
 * ```ts
 * filter(orders, c => gt(c.amount, lit(50, 'float')))
 * ```
 */
export function filter<R extends Rel, C extends BoolExpr>(
    src: R,
    cb: (c: ColsOf<SchemaOf<R>>) => C,
) {
    return new Filter(src, cb(colsOf(src.schema() as SchemaOf<R>))) as Filter<
        KindsOf<R> | KindsOf<C>,
        SchemaOf<R>
    >
}
/**
 * Add columns to `src`, or replace columns of the same name.
 *
 * @example
 * ```ts
 * derive(orders, c => ({ amount_with_tax: mul(c.amount, lit(1.1, 'float')) }))
 * ```
 */
export function derive<R extends Rel, D extends Record<string, AnyExpr>>(
    src: R,
    cb: (c: ColsOf<SchemaOf<R>>) => D,
) {
    return new Derive(src, cb(colsOf(src.schema() as SchemaOf<R>))) as Derive<
        KindsOf<R> | KindsOf<D[keyof D]>,
        Prettify<Omit<SchemaOf<R>, keyof D> & { [K in keyof D]: DTOf<D[K]> }>
    >
}
/**
 * Group `src` by `keys` and aggregate each group. Every aggregation must be scalar.
 *
 * @example
 * ```ts
 * groupAgg(readings, ['sensor'], c => ({ v: varPop(c.x) }))
 * ```
 */
export function groupAgg<
    R extends Rel,
    Keys extends keyof SchemaOf<R> & string,
    A extends Record<string, Expr<string, DataType, 'scalar'>>,
>(src: R, keys: readonly Keys[], cb: (c: ColsOf<SchemaOf<R>>) => A) {
    return new Group(src, keys, cb(colsOf(src.schema() as SchemaOf<R>))) as Group<
        KindsOf<R> | KindsOf<A[keyof A]>,
        Prettify<Pick<SchemaOf<R>, Keys> & { [K in keyof A]: DTOf<A[K]> }>
    >
}

// --- Compilers -------------------------------------------------------------------

/** Kind to op class, so a handler receives the concrete class of its op. Packages add their ops by declaration merging. */
export interface KindMap {
    'lit:int': Lit<'int'>
    'lit:float': Lit<'float'>
    'lit:string': Lit<'string'>
    'lit:boolean': Lit<'boolean'>
    'lit:timestamp': Lit<'timestamp'>
    'col:int': Col<string, 'int'>
    'col:float': Col<string, 'float'>
    'col:string': Col<string, 'string'>
    'col:boolean': Col<string, 'boolean'>
    'col:timestamp': Col<string, 'timestamp'>
    add: Add
    sub: Sub
    mul: Mul
    eq: Eq
    gt: Gt
    and: And
    upper: Upper
    count: Count
    sum: Sum
    mean: Mean
    random: Random
    from: From
    filter: Filter
    derive: Derive
    group: Group
}
/** Every core kind. Listed out because `keyof KindMap` also includes the kinds other packages merge in. */
export type CoreKind =
    | `lit:${DataType}`
    | `col:${DataType}`
    | 'add'
    | 'sub'
    | 'mul'
    | 'eq'
    | 'gt'
    | 'and'
    | 'upper'
    | 'count'
    | 'sum'
    | 'mean'
    | 'random'
    | 'from'
    | 'filter'
    | 'derive'
    | 'group'
/** The op class for kind `K`, from {@link KindMap}. */
export type OpFor<K extends string> = K extends keyof KindMap ? KindMap[K] : Node<K>

/** Compiles a child op with the same compiler. */
export type Rec<Out> = (sub: Node) => Out
/** How a compiler handles kind `K`: receives the op and `rec` for its children. */
export type Handler<K extends string, Out> = (op: OpFor<K>, rec: Rec<Out>) => Out
/** One handler per kind in `S`. */
export type Handlers<S extends string, Out> = { readonly [K in S]: Handler<K, Out> }

type MissingKind<M extends string> = {
    readonly __tybis_error: `compiler has no handler for kind '${M}'`
}
/**
 * `unknown` when every kind in `K` is supported, or when `K` is unknown (`string`, as for a tree built from a
 * parameter typed `Expr<string, 'float'>`), which leaves the runtime check; else an object type that names the
 * missing kinds.
 */
export type CompileCheck<K extends string, S extends string> = string extends K
    ? unknown
    : [Exclude<K, S | `effect:${string}`>] extends [never]
      ? unknown
      : MissingKind<Exclude<K, S | `effect:${string}`>>

/** All kinds in a tree, at runtime. Matches the phantom kind set. */
export function kindsIn(node: Node): string[] {
    const out = new Set<string>([node.kind])
    if (node instanceof From) Object.values(node.schema()).forEach(d => out.add(`col:${d}`))
    for (const child of childrenOf(node)) kindsIn(child).forEach(k => out.add(k))
    return [...out]
}
const isNode = (v: unknown): v is Node =>
    !!v &&
    typeof v === 'object' &&
    typeof (v as Node).kind === 'string' &&
    (typeof (v as Expr).dtype === 'function' || typeof (v as Rel).schema === 'function')
/** The direct children of an op: every field that is an op, or a record of ops. */
export function childrenOf(node: Node): Node[] {
    return Object.values(node).flatMap(v =>
        isNode(v)
            ? [v]
            : v && typeof v === 'object' && !Array.isArray(v)
              ? Object.values(v).filter(isNode)
              : [],
    )
}

/**
 * A compiler: a record of handlers keyed by kind.
 *
 * @typeParam S - the kinds it handles. A tree whose kind set is not inside `S` is a type error at `compile`.
 * @typeParam Out - what it produces per op
 *
 * @example
 * ```ts
 * const duckdbStats = duckdb.extend('duckdb+stats', {
 *     '@stats/cov': (op, r) => sqlf`covar_pop(${r(op.x)}, ${r(op.y)})`,
 * })
 * ```
 */
export class Compiler<S extends string, Out> {
    constructor(
        readonly name: string,
        readonly handlers: Handlers<S, Out>,
    ) {}

    /** Whether the compiler handles `kind`. */
    supports(kind: string): kind is S {
        return Object.hasOwn(this.handlers, kind)
    }

    /** The kinds this compiler handles, for menus. */
    kinds(): string[] {
        return Object.keys(this.handlers).sort()
    }

    /** Runtime twin of the static check, without throwing. */
    canCompile<N extends Node>(tree: N): tree is N & Node<S> {
        return kindsIn(tree).every(k => this.supports(k))
    }

    /**
     * Compile a tree. A type error, naming the missing kinds, unless the compiler handles every kind in the tree.
     *
     * @throws if the tree has a kind the compiler does not handle
     */
    compile<N extends Node>(tree: N & CompileCheck<KindsOf<N>, S>): Out {
        const missing = kindsIn(tree).filter(k => !this.supports(k))
        if (missing.length)
            throw new Error(missing.map(k => `compiler has no handler for kind '${k}'`).join('; '))
        const handlers = this.handlers as unknown as Record<
            string,
            (op: Node, rec: Rec<Out>) => Out
        >
        const rec: Rec<Out> = n => handlers[n.kind]!(n, rec)
        return rec(tree)
    }

    /** A new compiler named `name` with more handlers, or replacements for existing ones. Its kinds are this compiler's plus the new handlers'. */
    extend<New extends string>(name: string, more: Handlers<New, Out>): Compiler<S | New, Out> {
        return new Compiler<S | New, Out>(name, { ...this.handlers, ...more } as Handlers<
            S | New,
            Out
        >)
    }
}

/** One handler for a leaf kind across several dtypes, eg `lit:int` to `lit:boolean`. */
export function perDtype<P extends 'lit' | 'col', D extends DataType, Out>(
    prefix: P,
    dtypes: readonly D[],
    handler: Handler<`${P}:${D}`, Out>,
): Handlers<`${P}:${D}`, Out> {
    return Object.fromEntries(dtypes.map(d => [`${prefix}:${d}`, handler])) as unknown as Handlers<
        `${P}:${D}`,
        Out
    >
}

/** The kinds a compiler handles. */
export type KindsHandledBy<C> = C extends Compiler<infer S, any> ? S : never

/** A markdown op reference built from op classes' `static meta`. */
export function opDocs(classes: readonly { readonly meta: OpMeta }[]): string {
    return classes
        .map(({ meta: m }) => {
            const notes = [m.since && `since ${m.since}`, ...(m.effects ?? [])]
                .filter(Boolean)
                .join(', ')
            return `- \`${m.kind}\`: ${m.description}${notes ? ` (${notes})` : ''}`
        })
        .join('\n')
}

// --- Rewriting -----------------------------------------------------------------------

type WithKinds<N, K extends string> = N extends { schema(): infer S extends Schema }
    ? Rel<K, S>
    : N extends { dtype(): infer D extends DataType; dshape(): infer Sh extends DataShape }
      ? Expr<K, D, Sh>
      : never

/** Rebuild an op with each child replaced by `fn(child)`. Returns the same op if nothing changed. */
export function mapChildren(node: Node, fn: (child: Node) => Node): Node {
    let changed = false
    const fields: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node)) {
        if (isNode(v)) {
            const nv = fn(v)
            changed ||= nv !== v
            fields[k] = nv
        } else if (
            v &&
            typeof v === 'object' &&
            !Array.isArray(v) &&
            Object.values(v).some(isNode)
        ) {
            fields[k] = Object.fromEntries(
                Object.entries(v).map(([n, c]) => {
                    const nc = isNode(c) ? fn(c) : c
                    changed ||= nc !== c
                    return [n, nc]
                }),
            )
        } else fields[k] = v
    }
    return changed ? Object.assign(Object.create(Object.getPrototypeOf(node)), fields) : node
}

/**
 * Rewrite a tree bottom-up with `fn`. The kind set is an upper bound, so a rewrite that only removes ops keeps
 * the type. A rewrite that introduces ops lists them in `adds`: the result's kind set includes them, and it
 * throws if the rewrite introduced any kind not listed.
 */
export function transform<N extends Node, const Added extends string = never>(
    node: N,
    fn: (n: Node) => Node,
    adds: readonly Added[] = [],
): WithKinds<N, KindsOf<N> | Added> {
    const go = (n: Node): Node => fn(mapChildren(n, go))
    const out = go(node)
    const allowed = new Set([...kindsIn(node), ...adds])
    const extra = kindsIn(out).filter(k => !allowed.has(k))
    if (extra.length) throw new Error(`transform introduced undeclared op(s): ${extra.join(', ')}`)
    return out as never
}

/** Every core op class, for {@link opDocs}. */
export const CORE_CLASSES = [
    Lit,
    Col,
    Add,
    Sub,
    Mul,
    Eq,
    Gt,
    And,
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

// --- Wire format -------------------------------------------------------------------
//
// `parse` takes the kinds the caller allows. It rejects anything else at runtime and
// gives the result that kind set, so it reaches `compile` with the same check as a
// tree built in code.

/** An op as it appears on the wire, before it is built. */
export type Raw = { kind: string } & Record<string, any>
/** How to read one kind from the wire: its wire version, migrations, and how to build the op. */
export interface OpCodec {
    readonly version?: number
    /** `migrate[n]` upgrades a raw node from wire version n to n + 1. */
    readonly migrate?: { readonly [from: number]: (raw: Raw) => Raw }
    /** Build the op from its raw form, using `child` to build each child. */
    readonly build: (raw: Raw, child: (v: unknown) => any) => Node
}
/** One codec per kind. */
export type Codecs = Readonly<Record<string, OpCodec>>

const leafCodecs = (prefix: 'lit' | 'col'): Codecs =>
    Object.fromEntries(
        DTYPES.map(d => [
            `${prefix}:${d}`,
            {
                build: (r: Raw) =>
                    prefix === 'lit' ? new Lit(r['value'], d) : new Col(r['name'], d),
            },
        ]),
    )
/** Codecs for the core value kinds. Pass to {@link parse} and {@link serialize}, plus any 3rd-party codecs. */
export const CORE_CODECS: Codecs = {
    ...leafCodecs('lit'),
    ...leafCodecs('col'),
    add: { build: (r, c) => new Add(c(r['left']), c(r['right'])) },
    sub: { build: (r, c) => new Sub(c(r['left']), c(r['right'])) },
    mul: { build: (r, c) => new Mul(c(r['left']), c(r['right'])) },
    eq: { build: (r, c) => new Eq(c(r['left']), c(r['right'])) },
    gt: {
        version: 2,
        migrate: { 1: ({ lhs, rhs, ...rest }) => ({ ...rest, kind: 'gt', left: lhs, right: rhs }) },
        build: (r, c) => new Gt(c(r['left']), c(r['right'])),
    },
    and: { build: (r, c) => new And(c(r['left']), c(r['right'])) },
    upper: { build: (r, c) => new Upper(c(r['operand'])) },
    count: { build: () => new Count() },
    random: { build: () => new Random() },
    sum: { build: (r, c) => new Sum(c(r['operand'])) },
    mean: { build: (r, c) => new Mean(c(r['operand'])) },
}

/**
 * Serialize a tree to JSON, recording the wire version of each kind.
 *
 * @throws if the tree has a kind with no codec
 */
export function serialize(node: Node, codecs: Codecs): string {
    const versions: Record<string, number> = {}
    for (const k of kindsIn(node)) {
        const codec = codecs[k]
        if (!codec) throw new Error(`serialize: '${k}' has no codec`)
        versions[k] = codec.version ?? 1
    }
    const encode = (n: Node): Raw => {
        const out: Raw = { kind: n.kind }
        for (const [k, v] of Object.entries(n)) {
            if (k === 'kind' || k === 'dt') continue
            out[k] = isNode(v) ? encode(v) : v
        }
        return out
    }
    return JSON.stringify({ versions, root: encode(node) })
}

/**
 * Parse a serialized expression. Only kinds in `allowed` are accepted, and the result's kind set is `Allowed`,
 * so it reaches `compile` with the same check as a tree built in code.
 *
 * @throws on an unknown or disallowed kind
 */
export function parse<const Allowed extends string>(
    text: string,
    codecs: Codecs,
    allowed: readonly Allowed[],
): Expr<Allowed> {
    const { versions, root } = JSON.parse(text) as { versions: Record<string, number>; root: Raw }
    const build = (input: unknown): Node => {
        let raw = input as Raw
        const codec = Object.hasOwn(codecs, raw?.kind) ? codecs[raw.kind] : undefined
        if (!codec) throw new Error(`parse: unknown op kind '${raw?.kind}'`)
        if (!(allowed as readonly string[]).includes(raw.kind))
            throw new Error(`parse: op kind '${raw.kind}' is not allowed here`)
        for (let v = versions[raw.kind] ?? 1; v < (codec.version ?? 1); v++)
            raw = codec.migrate![v]!(raw)
        return codec.build(raw, build)
    }
    const node = build(root)
    if (!isNode(node) || !('dtype' in node)) throw new Error('parse: root is not an expression')
    return node as Expr<Allowed>
}

/** Narrow an expression's dtype with a runtime check. */
export function isOfType<E extends Expr, D extends DataType>(
    e: E,
    dt: D,
): e is E & Expr<KindsOf<E>, D> {
    return e.dtype() === dt
}

// --- A first-party repr compiler -----------------------------------------------------

type Out = string
const bin =
    (sym: string): Handler<'add' | 'sub' | 'mul' | 'eq' | 'gt' | 'and', Out> =>
    (op, r) =>
        `(${r(op.left)} ${sym} ${r(op.right)})`
/** A compiler that renders trees as readable strings, eg `(x + 1)`. For debugging and tests. */
export const repr = new Compiler('repr', {
    ...perDtype('lit', DTYPES, op => JSON.stringify(op.value)),
    ...perDtype('col', DTYPES, op => op.name),
    add: bin('+'),
    sub: bin('-'),
    mul: bin('*'),
    eq: bin('=='),
    gt: bin('>'),
    and: bin('and'),
    upper: (op, r) => `upper(${r(op.operand)})`,
    count: () => 'count()',
    random: () => 'random()',
    sum: (op, r) => `sum(${r(op.operand)})`,
    mean: (op, r) => `mean(${r(op.operand)})`,
    from: op => op.table,
    filter: (op, r) => `${r(op.source)}.filter(${r(op.cond)})`,
    derive: (op, r) =>
        `${r(op.source)}.derive(${Object.entries(op.exprs)
            .map(([k, e]) => `${k}=${r(e)}`)
            .join(', ')})`,
    group: (op, r) =>
        `${r(op.source)}.group(${op.keys.join(', ')}).agg(${Object.entries(op.aggs)
            .map(([k, e]) => `${k}=${r(e)}`)
            .join(', ')})`,
} satisfies Handlers<CoreKind, Out>)
