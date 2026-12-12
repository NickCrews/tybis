// =============================================================================
// F core: spec-carrying op classes, compilation targets, and predicate rules.
//
//   - Each op is a class whose generic parameters are its children, so a
//     tree's static type IS the tree (`Gt<Col<'at','timestamp'>, Lit<'timestamp'>>`).
//   - A rule is `{ canHandle(op, target, canHandleChild): op is Supported, handle }`.
//     Rule sets are plain tuples; `compile(op, target, rules)` finds the first
//     rule whose `canHandle` accepts each node.
//   - Statically, `UnhandledOps` walks the tree type and checks every node
//     against the `Supported` types of the rules that accept the target type.
//     The walk is capped at depth 16.
// =============================================================================

/** The column and value types the IR knows about. */
export type DataType = 'int' | 'float' | 'string' | 'boolean' | 'timestamp'
/** The numeric subset of {@link DataType}: what arithmetic accepts. */
export type Numeric = 'int' | 'float'
/** `scalar` is one value (a literal, an aggregate); `columnar` is one value per row (a column). */
export type DataShape = 'scalar' | 'columnar'
/** Column names to data types, eg `{ id: 'int', at: 'timestamp' }`. */
export type Schema = Record<string, DataType>

/** Fields every op has. */
export interface Op<Kind extends string = string> {
    readonly kind: Kind
}
/** An op that produces a value. */
export interface IVOp<Kind extends string = string> extends Op<Kind> {
    dtype(): DataType
    dshape(): DataShape
}
/** An op that produces a table. */
export interface IROp<Kind extends string = string> extends Op<Kind> {
    schema(): Schema
}

/** Effects an op can declare in its {@link OpMeta}. */
export type Effect = 'nondeterministic'
/** Documentation attached to an op class as `static meta`. */
export interface OpMeta {
    readonly kind: string
    readonly description: string
    readonly since?: string
    readonly effects?: readonly Effect[]
}

/** The data type of a value op. */
export type DT<O> = O extends { dtype(): infer D extends DataType } ? D : never
/** The data shape of a value op. */
export type DS<O> = O extends { dshape(): infer D extends DataShape } ? D : never
/** The output schema of a relational op. */
export type SchemaOf<O> = O extends { schema(): infer S extends Schema } ? S : never
type HighestNum<A extends DataType, B extends DataType> = 'float' extends A | B ? 'float' : 'int'
type HighestShape<A extends DataShape, B extends DataShape> = 'columnar' extends A | B
    ? 'columnar'
    : 'scalar'
type Comparable<D extends DataType> = D extends Numeric ? Numeric : D
const highestShape = (a: DataShape, b: DataShape): DataShape =>
    a === 'columnar' || b === 'columnar' ? 'columnar' : 'scalar'

// --- Value ops ---------------------------------------------------------------

type ValueOf<D extends DataType> = D extends Numeric
    ? number
    : D extends 'boolean'
      ? boolean
      : string

/** A literal. Build with {@link lit}. */
export class Lit<D extends DataType = DataType> implements IVOp<'lit'> {
    static readonly meta: OpMeta = { kind: 'lit', description: 'A literal value', since: '0.1.0' }
    readonly kind = 'lit' as const
    constructor(
        readonly value: ValueOf<D>,
        readonly dt: D,
    ) {}
    dtype(): D {
        return this.dt
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
/** A column reference. Usually obtained from a relation's columns. */
export class Col<N extends string = string, D extends DataType = DataType> implements IVOp<'col'> {
    static readonly meta: OpMeta = {
        kind: 'col',
        description: 'A column of the input relation',
        since: '0.1.0',
    }
    readonly kind = 'col' as const
    constructor(
        readonly name: N,
        readonly dt: D,
    ) {}
    dtype(): D {
        return this.dt
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

abstract class Binary<L extends IVOp, R extends IVOp> {
    constructor(
        readonly left: L,
        readonly right: R,
    ) {}
    dshape(): HighestShape<DS<L>, DS<R>> {
        return highestShape(this.left.dshape(), this.right.dshape()) as any
    }
}
abstract class Arith<L extends IVOp, R extends IVOp> extends Binary<L, R> {
    dtype(): HighestNum<DT<L>, DT<R>> {
        return (
            this.left.dtype() === 'float' || this.right.dtype() === 'float' ? 'float' : 'int'
        ) as any
    }
}
abstract class Predicate<L extends IVOp, R extends IVOp> extends Binary<L, R> {
    dtype(): 'boolean' {
        return 'boolean'
    }
}
/** `left + right`. The class's type parameters are its children's types. Build with {@link add}. */
export class Add<L extends IVOp, R extends IVOp> extends Arith<L, R> implements IVOp<'add'> {
    static readonly meta: OpMeta = { kind: 'add', description: 'Numeric addition', since: '0.1.0' }
    readonly kind = 'add' as const
}
/** `left - right`. Build with {@link sub}. */
export class Sub<L extends IVOp, R extends IVOp> extends Arith<L, R> implements IVOp<'sub'> {
    static readonly meta: OpMeta = {
        kind: 'sub',
        description: 'Numeric subtraction',
        since: '0.1.0',
    }
    readonly kind = 'sub' as const
}
/** `left * right`. Build with {@link mul}. */
export class Mul<L extends IVOp, R extends IVOp> extends Arith<L, R> implements IVOp<'mul'> {
    static readonly meta: OpMeta = {
        kind: 'mul',
        description: 'Numeric multiplication',
        since: '0.1.0',
    }
    readonly kind = 'mul' as const
}
/** `left = right`. Build with {@link eq}. */
export class Eq<L extends IVOp, R extends IVOp> extends Predicate<L, R> implements IVOp<'eq'> {
    static readonly meta: OpMeta = { kind: 'eq', description: 'Equality', since: '0.1.0' }
    readonly kind = 'eq' as const
}
/** `left > right`. Build with {@link gt}. */
export class Gt<L extends IVOp, R extends IVOp> extends Predicate<L, R> implements IVOp<'gt'> {
    static readonly meta: OpMeta = { kind: 'gt', description: 'Greater than', since: '0.1.0' }
    readonly kind = 'gt' as const
}
/** `left AND right`. Build with {@link and}. */
export class And<L extends IVOp, R extends IVOp> extends Predicate<L, R> implements IVOp<'and'> {
    static readonly meta: OpMeta = { kind: 'and', description: 'Logical and', since: '0.1.0' }
    readonly kind = 'and' as const
}

/** Upper-case a string. Build with {@link upper}. */
export class Upper<X extends IVOp> implements IVOp<'upper'> {
    static readonly meta: OpMeta = {
        kind: 'upper',
        description: 'Upper-case a string',
        since: '0.1.0',
    }
    readonly kind = 'upper' as const
    constructor(readonly operand: X) {}
    dtype(): 'string' {
        return 'string'
    }
    dshape(): DS<X> {
        return this.operand.dshape() as DS<X>
    }
}
/** `count(*)`. Build with {@link count}. */
export class Count implements IVOp<'count'> {
    static readonly meta: OpMeta = { kind: 'count', description: 'Number of rows', since: '0.1.0' }
    readonly kind = 'count' as const
    dtype(): 'int' {
        return 'int'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
/** Sum of a numeric column. Build with {@link sum}. */
export class Sum<X extends IVOp> implements IVOp<'sum'> {
    static readonly meta: OpMeta = {
        kind: 'sum',
        description: 'Sum of a numeric column',
        since: '0.1.0',
    }
    readonly kind = 'sum' as const
    constructor(readonly operand: X) {}
    dtype(): DT<X> {
        return this.operand.dtype() as DT<X>
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}
/** Arithmetic mean of a numeric column. Build with {@link mean}. */
export class Mean<X extends IVOp> implements IVOp<'mean'> {
    static readonly meta: OpMeta = {
        kind: 'mean',
        description: 'Arithmetic mean of a numeric column',
        since: '0.1.0',
    }
    readonly kind = 'mean' as const
    constructor(readonly operand: X) {}
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'scalar' {
        return 'scalar'
    }
}

/** A uniform random number in [0, 1) per row. Declares the `nondeterministic` effect. */
export class Random implements IVOp<'random'> {
    static readonly meta: OpMeta = {
        kind: 'random',
        description: 'A uniform random number in [0, 1) per row',
        since: '0.1.0',
        effects: ['nondeterministic'],
    }
    readonly kind = 'random' as const
    readonly effects = ['nondeterministic'] as const
    dtype(): 'float' {
        return 'float'
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

type NumOp = IVOp & { dtype(): Numeric }
type CmpWith<L> = IVOp & { dtype(): Comparable<DT<L>> }
type BoolOp = IVOp & { dtype(): 'boolean' }

/**
 * A literal of type `dtype`.
 *
 * @example
 * ```ts
 * lit(10, 'int')
 * lit('2026-01-01', 'timestamp')
 * ```
 */
export const lit = <D extends DataType>(value: ValueOf<D>, dtype: D) => new Lit(value, dtype)
/** `l + r`. The result's type is `Add<typeof l, typeof r>`: the tree itself. */
export const add = <L extends NumOp, R extends NumOp>(l: L, r: R) => new Add(l, r)
/** `l - r`. */
export const sub = <L extends NumOp, R extends NumOp>(l: L, r: R) => new Sub(l, r)
/** `l * r`. */
export const mul = <L extends NumOp, R extends NumOp>(l: L, r: R) => new Mul(l, r)
/** `l = r`. The sides must have comparable types. */
export const eq = <L extends IVOp, R extends CmpWith<L>>(l: L, r: R) => new Eq(l, r)
/** `l > r`. The sides must have comparable types. */
export const gt = <L extends IVOp, R extends CmpWith<L>>(l: L, r: R) => new Gt(l, r)
/** `l AND r`. */
export const and = <L extends BoolOp, R extends BoolOp>(l: L, r: R) => new And(l, r)
/** Upper-case a string. */
export const upper = <X extends IVOp & { dtype(): 'string' }>(x: X) => new Upper(x)
/** The number of rows. An aggregate: use in {@link groupAgg}. */
export const count = () => new Count()
/** A uniform random number in [0, 1) per row. */
export const random = () => new Random()
/** Sum of a numeric column. An aggregate: use in {@link groupAgg}. */
export const sum = <X extends NumOp>(x: X) => new Sum(x)
/** Arithmetic mean of a numeric column, as a float. An aggregate: use in {@link groupAgg}. */
export const mean = <X extends NumOp>(x: X) => new Mean(x)

// --- Relational ops ----------------------------------------------------------

type Prettify<T> = { [K in keyof T]: T[K] } & {}
/** The columns of a relation with schema `S`, as {@link Col}s. */
export type Cols<S extends Schema> = { readonly [K in keyof S & string]: Col<K, S[K]> }
const colsOf = <S extends Schema>(s: S): Cols<S> =>
    Object.fromEntries(Object.entries(s).map(([k, d]) => [k, new Col(k, d)])) as Cols<S>

/** A table scan. Build with {@link table}. */
export class From<S extends Schema = Schema> implements IROp<'from'> {
    static readonly meta: OpMeta = { kind: 'from', description: 'A table', since: '0.1.0' }
    readonly kind = 'from' as const
    // Private, so the tree walk does not mistake a schema with a `kind` column for an op.
    readonly #schema: S
    constructor(
        readonly table: string,
        schema: S,
    ) {
        this.#schema = schema
    }
    schema(): S {
        return this.#schema
    }
}
/** Keep the rows where `cond` holds. Build with {@link filter}. */
export class Filter<Src extends IROp, C extends IVOp> implements IROp<'filter'> {
    static readonly meta: OpMeta = {
        kind: 'filter',
        description: 'Keep the rows where a predicate holds',
        since: '0.1.0',
    }
    readonly kind = 'filter' as const
    constructor(
        readonly source: Src,
        readonly cond: C,
    ) {}
    schema(): SchemaOf<Src> {
        return this.source.schema() as SchemaOf<Src>
    }
}
type DeriveSchema<S extends Schema, D extends Record<string, IVOp>> = Prettify<
    Omit<S, keyof D> & { [K in keyof D]: DT<D[K]> }
>
/** Add or replace columns. Build with {@link derive}. */
export class Derive<Src extends IROp, D extends Record<string, IVOp>> implements IROp<'derive'> {
    static readonly meta: OpMeta = {
        kind: 'derive',
        description: 'Add or replace columns',
        since: '0.1.0',
    }
    readonly kind = 'derive' as const
    constructor(
        readonly source: Src,
        readonly exprs: D,
    ) {}
    schema(): DeriveSchema<SchemaOf<Src>, D> {
        const s: Record<string, DataType> = { ...this.source.schema() }
        for (const [k, v] of Object.entries(this.exprs)) s[k] = v.dtype()
        return s as any
    }
}
type GroupSchema<S extends Schema, K extends keyof S, A extends Record<string, IVOp>> = Prettify<
    Pick<S, K> & { [N in keyof A]: DT<A[N]> }
>
/** Group by keys and aggregate. Build with {@link groupAgg}. */
export class Group<
    Src extends IROp,
    K extends string,
    A extends Record<string, IVOp>,
> implements IROp<'group'> {
    static readonly meta: OpMeta = {
        kind: 'group',
        description: 'Group by keys and aggregate',
        since: '0.1.0',
    }
    readonly kind = 'group' as const
    constructor(
        readonly source: Src,
        readonly keys: readonly K[],
        readonly aggs: A,
    ) {}
    schema(): GroupSchema<SchemaOf<Src>, K, A> {
        const src = this.source.schema()
        const s: Record<string, DataType> = {}
        for (const k of this.keys) s[k] = src[k]!
        for (const [k, v] of Object.entries(this.aggs)) s[k] = v.dtype()
        return s as any
    }
}

type ScalarOp = IVOp & { dshape(): 'scalar' }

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
export const filter = <Src extends IROp, C extends BoolOp>(
    src: Src,
    cb: (c: Cols<SchemaOf<Src>>) => C,
) => new Filter(src, cb(colsOf(src.schema() as SchemaOf<Src>)))
/** Add columns to `src`, or replace columns of the same name. */
export const derive = <Src extends IROp, D extends Record<string, IVOp>>(
    src: Src,
    cb: (c: Cols<SchemaOf<Src>>) => D,
) => new Derive(src, cb(colsOf(src.schema() as SchemaOf<Src>)))
/**
 * Group `src` by `keys` and aggregate each group. Every aggregation must be scalar: a row-level (columnar)
 * expression is a type error.
 */
export const groupAgg = <
    Src extends IROp,
    K extends keyof SchemaOf<Src> & string,
    A extends Record<string, ScalarOp>,
>(
    src: Src,
    keys: readonly K[],
    cb: (c: Cols<SchemaOf<Src>>) => A,
) => new Group(src, keys, cb(colsOf(src.schema() as SchemaOf<Src>)))

// --- Compilation machinery ---------------------------------------------------

// Direct children: every property that is an op, or a record of ops (derive/group).
type DirectChildren<O> = {
    [K in keyof O]: O[K] extends Op
        ? O[K]
        : O[K] extends (...args: any[]) => any
          ? never
          : O[K] extends Readonly<Record<string, infer V>>
            ? V extends Op
                ? V
                : never
            : never
}[keyof O]
const directChildren = (op: Op): Op[] =>
    Object.values(op).flatMap(v =>
        v && typeof v === 'object' && 'kind' in v
            ? [v as Op]
            : v && typeof v === 'object' && !Array.isArray(v)
              ? Object.values(v).filter((c): c is Op => !!c && typeof c === 'object' && 'kind' in c)
              : [],
    )

/** Compiles a child op with the same rules. Pass `target` to compile it for a different target. */
export type VisitNext<Out, Target> = (sub: Op, target?: Target) => Out
/** Whether some rule in the list can handle `child`. Passed to `canHandle` so a rule can require its children to be handleable. */
export type CanHandleChild = (child: Op) => boolean
type OpFor<S extends Op> = string extends S['kind'] ? never : S

// Error text names the offending ops: `lit<timestamp, scalar>`, or the kind for relations.
type OpDesc<O extends Op> = O extends IVOp
    ? `${O['kind']}<${ReturnType<O['dtype']>}, ${ReturnType<O['dshape']>}>`
    : O['kind']
type MissingError<Missing extends Op> = `No compilation rule for op(s): ${OpDesc<Missing> & string}`

/**
 * A rule: a type guard that says which ops (and targets) it handles, and how to compile them.
 *
 * @typeParam Target - the targets it serves; a rule whose target type does not accept the compile target is ignored, statically and at runtime
 * @typeParam Out - what it produces
 * @typeParam Supported - the op types its `canHandle` accepts. The static check compares every op type in the tree with these.
 */
export type CompilationRule<Target, Out, Supported extends Op = Op> = {
    /** A label for debugging. */
    name?: string
    /** Whether this rule handles `op` for `target`. A type guard: the op type it narrows to is what the static check counts as handled. */
    canHandle: (op: Op, target: Target, canHandleChild: CanHandleChild) => op is Supported
    /** Compile `op`, using `visit` for its children. */
    handle: (op: OpFor<Supported>, target: Target, visit: VisitNext<Out, Target>) => Out
}

type AnyArgs = any[]
/** The op types rule list `R` handles for target `T`. Rules whose target type does not accept `T` drop out. */
export type OpsHandledBy<R, T = never> = R extends readonly unknown[]
    ? {
          [K in keyof R]: R[K] extends {
              canHandle: (op: Op, target: infer RT, ...rest: AnyArgs) => op is infer O extends Op
          }
              ? [T] extends [RT]
                  ? O
                  : never
              : never
      }[number]
    : never
/** The targets a rule list accepts. */
export type TargetOf<R> = R extends readonly unknown[]
    ? {
          [K in keyof R]: R[K] extends {
              handle: (op: any, target: infer T, ...rest: AnyArgs) => unknown
          }
              ? T
              : never
      }[number]
    : never
/** What a rule list produces. */
export type OutOf<R> = R extends readonly unknown[]
    ? {
          [K in keyof R]: R[K] extends { handle: (...args: AnyArgs) => infer O } ? O : never
      }[number]
    : never

type Decr = [never, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
/**
 * The op types in tree `O` that no rule in `R` handles for target `T`. Walks the tree type, so nodes deeper than
 * `Depth` are not checked and count as handled.
 */
export type UnhandledOps<R, O extends Op, T = never, Depth extends number = 16> = [Depth] extends [
    never,
]
    ? never
    : O extends Op
      ? O extends OpsHandledBy<R, T>
          ? UnhandledOps<R, DirectChildren<O>, T, Decr[Depth]>
          : O
      : never

/**
 * Compile a tree with a rule list. Each node uses the first rule whose `canHandle` accepts it. A type error,
 * naming the unhandled ops, if a rule is missing for any op within 16 levels of the root; deeper ops are not checked.
 *
 * @example
 * ```ts
 * compile(add(x, lit(1, 'int')), {}, REPR_RULES) // '(x + 1)'
 * ```
 * @throws if no rule handles a node
 */
export function compile<O extends Op, R extends readonly unknown[], const T extends TargetOf<R>>(
    op: O,
    target: T,
    rules: R,
    ..._proof: [UnhandledOps<R, O, T>] extends [never]
        ? []
        : [missing: MissingError<UnhandledOps<R, O, T>>]
): OutOf<R> {
    type Rule = {
        canHandle: (op: Op, target: unknown, c: CanHandleChild) => boolean
        handle: (op: Op, target: unknown, v: VisitNext<unknown, unknown>) => unknown
    }
    const rs = rules as unknown as readonly Rule[]
    const makeCanHandleChild = (t: unknown): CanHandleChild => {
        const fn: CanHandleChild = child => rs.some(r => r.canHandle(child, t, fn))
        return fn
    }
    const next: VisitNext<unknown, unknown> = (sub, passed) => {
        const t = passed ?? target
        const rule = rs.find(r => r.canHandle(sub, t, makeCanHandleChild(t)))
        if (!rule) throw new Error(`No compilation rule handles op: ${sub.kind}`)
        return rule.handle(sub, t, next)
    }
    return next(op) as OutOf<R>
}

/** Every op type in a tree, down to `Depth` levels. Deeper ops are left out. */
export type OpsIn<O, Depth extends number = 16> = [Depth] extends [never]
    ? never
    : O extends Op
      ? O | OpsIn<DirectChildren<O>, Decr[Depth]>
      : never
/** The op kinds rule list `R` handles for target `T`. */
export type KindsHandledBy<R, T> = OpsHandledBy<R, T>['kind']

/** Rebuild an op with each child replaced. Works for op classes that keep children in public fields. */
export function mapChildren(op: Op, fn: (child: Op) => Op): Op {
    let changed = false
    const fields: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(op)) {
        const isOp = (x: unknown): x is Op => !!x && typeof x === 'object' && 'kind' in x
        if (isOp(v)) {
            const nv = fn(v)
            changed ||= nv !== v
            fields[k] = nv
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
            fields[k] = Object.fromEntries(
                Object.entries(v).map(([n, c]) => {
                    const nc = isOp(c) ? fn(c) : c
                    changed ||= nc !== c
                    return [n, nc]
                }),
            )
        } else fields[k] = v
    }
    return changed ? Object.assign(Object.create(Object.getPrototypeOf(op)), fields) : op
}

/**
 * Rewrite a tree bottom-up with `fn`. The result is typed `Op`: the static type was the tree, and the rewrite
 * changed it, so it must be cast before {@link compile} will accept it.
 */
export function transform(op: Op, fn: (o: Op) => Op): Op {
    const go = (o: Op): Op => fn(mapChildren(o, go))
    return go(op)
}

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

/** `true` if rule list `R` handles every op in tree `O` for target `T`, within the depth cap. */
export type CanHandle<R, O extends Op, T = never> = [UnhandledOps<R, O, T>] extends [never]
    ? true
    : false

/** Whether a rule list handles every op in a tree, at runtime. Its return type is the static answer. */
export function canHandle<
    R extends readonly unknown[],
    O extends Op,
    const T extends TargetOf<R> = never,
>(rules: R, op: O, target?: T): CanHandle<R, O, T>
export function canHandle(
    rules: readonly { canHandle: (op: Op, t: unknown, c: CanHandleChild) => boolean }[],
    op: Op,
    target?: unknown,
): boolean {
    const fn: CanHandleChild = child => rules.some(r => r.canHandle(child, target, fn))
    return fn(op)
}

/** A `canHandle` that matches by kind and requires every child to be handleable. */
export function makeIsKind<O extends Op>(
    kind: O['kind'],
): (op: Op, target: unknown, canHandleChild?: CanHandleChild) => op is O {
    return (op: Op, _t: unknown, canHandleChild: CanHandleChild = () => true): op is O =>
        op.kind === kind && directChildren(op).every(canHandleChild)
}

// --- Wire format -------------------------------------------------------------
//
// Ops are classes, so a JSON payload must be turned back into instances.
// The static tree type is gone at that point: a parsed tree is just `Op`.

/** An op as it appears on the wire, before it is built. */
export type Raw = { kind: string } & Record<string, any>
/** How to read one kind from the wire: its wire version, migrations, and how to build the op. */
export interface OpCodec {
    readonly kind: string
    readonly version?: number
    /** `migrate[n]` upgrades a raw node from wire version n to n + 1. */
    readonly migrate?: { readonly [from: number]: (raw: Raw) => Raw }
    /** Build an instance from a raw node whose children are already built. */
    readonly build: (raw: Raw, child: (v: unknown) => any) => Op
}

/** Codecs for the core value ops. Pass to {@link parse} and {@link serialize}, plus any 3rd-party codecs. */
export const CORE_CODECS: readonly OpCodec[] = [
    { kind: 'lit', build: r => new Lit(r['value'], r['dt']) },
    { kind: 'col', build: r => new Col(r['name'], r['dt']) },
    { kind: 'add', build: (r, c) => new Add(c(r['left']), c(r['right'])) },
    { kind: 'sub', build: (r, c) => new Sub(c(r['left']), c(r['right'])) },
    { kind: 'mul', build: (r, c) => new Mul(c(r['left']), c(r['right'])) },
    { kind: 'eq', build: (r, c) => new Eq(c(r['left']), c(r['right'])) },
    {
        kind: 'gt',
        version: 2,
        migrate: { 1: ({ lhs, rhs, ...rest }) => ({ ...rest, kind: 'gt', left: lhs, right: rhs }) },
        build: (r, c) => new Gt(c(r['left']), c(r['right'])),
    },
    { kind: 'and', build: (r, c) => new And(c(r['left']), c(r['right'])) },
    { kind: 'upper', build: (r, c) => new Upper(c(r['operand'])) },
    { kind: 'count', build: () => new Count() },
    { kind: 'random', build: () => new Random() },
    { kind: 'sum', build: (r, c) => new Sum(c(r['operand'])) },
    { kind: 'mean', build: (r, c) => new Mean(c(r['operand'])) },
]

/** Serialize a tree to JSON, recording the wire version of each kind. */
export function serialize(op: Op, codecs: readonly OpCodec[]): string {
    const versionOf = new Map(codecs.map(c => [c.kind, c.version ?? 1]))
    const versions: Record<string, number> = {}
    const visit = (o: Op): void => {
        const v = versionOf.get(o.kind)
        if (v === undefined) throw new Error(`serialize: '${o.kind}' has no codec`)
        versions[o.kind] = v
        directChildren(o).forEach(visit)
    }
    visit(op)
    return JSON.stringify({ versions, root: op })
}

/**
 * Parse a serialized tree. The result is typed `Op`: a tree's static type is its shape, which is unknown
 * until runtime, so it must be cast before {@link compile} will accept it.
 *
 * @throws on an unknown kind
 */
export function parse(text: string, codecs: readonly OpCodec[]): Op {
    const byKind = new Map(codecs.map(c => [c.kind, c]))
    const { versions, root } = JSON.parse(text) as { versions: Record<string, number>; root: Raw }
    const build = (input: unknown): Op => {
        let raw = input as Raw
        const codec = byKind.get(raw?.kind)
        if (!codec) throw new Error(`parse: unknown op kind '${raw?.kind}'`)
        for (let v = versions[codec.kind] ?? 1; v < (codec.version ?? 1); v++)
            raw = codec.migrate![v]!(raw)
        return codec.build(raw, build)
    }
    return build(root)
}

// --- A first-party repr compiler ---------------------------------------------

/** The target of the debug-repr rules. */
export interface ReprTarget {
    readonly precision?: number
}
/** Rules that render trees as readable strings, eg `(x + 1)`. For debugging and tests. */
export const REPR_RULES = [
    { canHandle: makeIsKind<Lit>('lit'), handle: (op: Lit) => JSON.stringify(op.value) },
    { canHandle: makeIsKind<Col>('col'), handle: (op: Col) => op.name },
    {
        canHandle: makeIsKind<Add<IVOp, IVOp>>('add'),
        handle: (op: Add<IVOp, IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `(${n(op.left)} + ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Sub<IVOp, IVOp>>('sub'),
        handle: (op: Sub<IVOp, IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `(${n(op.left)} - ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Mul<IVOp, IVOp>>('mul'),
        handle: (op: Mul<IVOp, IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `(${n(op.left)} * ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Gt<IVOp, IVOp>>('gt'),
        handle: (op: Gt<IVOp, IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `(${n(op.left)} > ${n(op.right)})`,
    },
    {
        canHandle: makeIsKind<Mean<IVOp>>('mean'),
        handle: (op: Mean<IVOp>, _t: ReprTarget, n: VisitNext<string, ReprTarget>) =>
            `mean(${n(op.operand)})`,
    },
] as const satisfies CompilationRule<ReprTarget, string>[]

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
