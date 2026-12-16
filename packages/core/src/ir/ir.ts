import { isValidDataType, type DataType } from './datatype.js'
import { isValidDataShape, type DataShape } from './datashape.js'
import type { Schema } from './schema.js'
import { defaultOps, registerDefaultOp, type OpSet } from './opset.js'
import { formatIssues, type StandardSchemaV1 } from './args.js'
import type { Apply, Const, StaticOf, StaticRule, AnyTyped } from './typefn.js'

/** A value that survives `JSON.stringify` and `JSON.parse` unchanged. */
export type Json =
    | null
    | boolean
    | number
    | string
    | readonly Json[]
    | { readonly [k: string]: Json }

/**
 * A node of the IR: a plain, frozen object. `args` holds the op's inputs: child nodes and
 * JSON values. A child node may sit directly in `args` or inside arrays and plain objects
 * there, so generic code can find the children of any node without knowing its op.
 */
export interface NodeBase<K extends string = string> {
    readonly kind: K
    readonly args: Args
}

/**
 * A value op, for example `add(5, relation.cols.height_cm)`: a scalar or columnar value
 * with a known {@link DataType}.
 *
 * The op says what to compute, not how. A compiler decides how to express it on a backend,
 * so the same op has the same meaning in SQL, PRQL or in memory, and can be stored as JSON.
 */
export interface IVOp<
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
    K extends string = string,
> extends NodeBase<K> {
    /** The {@link DataType} of this value. */
    readonly dtype: DT
    /** The {@link DataShape} of this value: 'scalar' or 'columnar'. */
    readonly dshape: DS
}

/**
 * A relational op, representing a step in a query such as a `filter` or a `group`.
 * It produces rows with a known {@link Schema}.
 */
export interface IROp<S extends Schema = Schema, K extends string = string> extends NodeBase<K> {
    /** The {@link Schema} of the rows this op produces. */
    readonly schema: S
}

export type Node = IVOp | IROp

/** Whether `obj` is an IR node: a value op or a relational op. */
export function isNode(obj: unknown): obj is Node {
    return isVOp(obj) || isROp(obj)
}

function hasNodeBase(obj: unknown): obj is NodeBase {
    return (
        typeof obj === 'object' &&
        obj !== null &&
        typeof (obj as { kind?: unknown }).kind === 'string' &&
        typeof (obj as { args?: unknown }).args === 'object' &&
        (obj as { args?: unknown }).args !== null
    )
}

/** Whether `obj` is a value op: a node with a valid `dtype` and `dshape`. */
export function isVOp(obj: unknown): obj is IVOp {
    return (
        hasNodeBase(obj) &&
        isValidDataType((obj as IVOp).dtype) &&
        isValidDataShape((obj as IVOp).dshape)
    )
}

/** Whether `obj` is a relational op: a node with a `schema`. */
export function isROp(obj: unknown): obj is IROp {
    return (
        hasNodeBase(obj) &&
        typeof (obj as IROp).schema === 'object' &&
        (obj as IROp).schema !== null &&
        !('dtype' in obj)
    )
}

function collectNodes(value: unknown, out: Node[]): void {
    if (isNode(value)) {
        out.push(value)
    } else if (Array.isArray(value)) {
        for (const v of value) collectNodes(v, out)
    } else if (typeof value === 'object' && value !== null) {
        for (const v of Object.values(value)) collectNodes(v, out)
    }
}

/**
 * Every node held in `node.args`, directly or inside arrays and plain objects, in the order
 * the args list them. The children's own children are not included.
 */
export function childNodes(node: Node): Node[] {
    const out: Node[] = []
    collectNodes(node.args, out)
    return out
}

type Args = { readonly [name: string]: unknown }

/** A value op node of kind `K` whose args are `A`, with dtype `DT` and shape `DS`. */
export type VOpNode<
    K extends string,
    A extends Args,
    DT extends DataType = DataType,
    DS extends DataShape = DataShape,
> = IVOp<DT, DS, K> & { readonly args: A }

/** A relational op node of kind `K` whose args are `A`, with schema `S`. */
export type ROpNode<K extends string, A extends Args, S extends Schema = Schema> = IROp<S, K> & {
    readonly args: A
}

/**
 * Metadata for documentation, tooling and validation. A definition keeps the literal type of its
 * `meta`, so `KindsWithMeta` can find, eg, the aggregate kinds of an op set in the type.
 */
export interface OpMeta {
    readonly description?: string
    /**
     * The op reduces rows to one value, like `sum`: it is valid in `agg()` or as the function of
     * a window.
     */
    readonly aggregate?: boolean
    /**
     * The op ranks rows, like `row_number`: it is valid only as the function of a window.
     */
    readonly ranking?: boolean
}

/**
 * The definition of a value op: its kind, how to compute its type, and a constructor.
 * `DTF` and `DSF` are its static rules (see `typefn.ts`): the dtype and shape of a node, as
 * functions of the type of its args.
 */
export interface VOpDef<
    K extends string,
    A extends Args,
    M extends OpMeta = OpMeta,
    DTF extends StaticRule<DataType> = Const<DataType>,
    DSF extends StaticRule<DataShape> = Const<DataShape>,
> {
    /** Phantom: the static rules, which the dataframe builders read. Never set at runtime. */
    readonly '~rules'?: { readonly dtype: DTF; readonly dshape: DSF }
    readonly kind: K
    readonly meta: OpMeta & M
    /** The shape of the args, which `make` checks before {@link VOpDef.type} runs. */
    readonly args: StandardSchemaV1<unknown, A>
    /**
     * Compute the type of a node from its args. Throws if they are invalid. `ops` is the op set
     * to look up the definitions of the children in, eg to read their `meta`.
     */
    type(args: A, ops: OpSet): { dtype: DataType; dshape: DataShape }
    /**
     * Build a frozen node. Throws if `args` does not match {@link VOpDef.args} or
     * {@link VOpDef.type} throws. Checks that need the definitions of the children look them up
     * in `ops`, or in the {@link defaultOps | default op set} if it is not given.
     *
     * Its static dtype and shape are the op's rules applied to the type of `args`.
     */
    make<X extends A>(args: X, ops?: OpSet): VOpNode<K, A, Apply<DTF, X>, Apply<DSF, X>>
}

/**
 * The definition of a relational op: its kind, how to compute its schema, and a constructor.
 * `SF` is its static rule (see `typefn.ts`): the schema of a node, as a function of the type of
 * its args.
 */
export interface ROpDef<
    K extends string,
    A extends Args,
    M extends OpMeta = OpMeta,
    SF extends StaticRule<Schema> = Const<Schema>,
> {
    /** Phantom: the static rule, which the dataframe builders read. Never set at runtime. */
    readonly '~rules'?: { readonly schema: SF }
    readonly kind: K
    readonly meta: OpMeta & M
    /** The shape of the args, which `make` checks before {@link ROpDef.schema} runs. */
    readonly args: StandardSchemaV1<unknown, A>
    /**
     * Compute the schema of a node from its args. Throws if they are invalid. `ops` is the op
     * set to look up the definitions of the children in.
     */
    schema(args: A, ops: OpSet): Schema
    /**
     * Build a frozen node. Throws if `args` does not match {@link ROpDef.args} or
     * {@link ROpDef.schema} throws. Checks that need the definitions of the children look them
     * up in `ops`, or in the {@link defaultOps | default op set} if it is not given.
     *
     * Its static schema is the op's rule applied to the type of `args`.
     */
    make<X extends A>(args: X, ops?: OpSet): ROpNode<K, A, Apply<SF, X>>
}

// `AnyVOpDef`, `AnyROpDef` and `NodeOf` give `make` no type parameters. Checking a definition
// against a type whose `make` is generic compares the two generic signatures, which is slow
// enough, over the hundred rules of a compiler, to exhaust TypeScript's memory.

/** Any value op definition. */
export interface AnyVOpDef {
    readonly kind: string
    readonly meta: OpMeta
    readonly args: StandardSchemaV1<unknown, any>
    type(args: any, ops: OpSet): { dtype: DataType; dshape: DataShape }
    make(args: any, ops?: OpSet): IVOp
}

/** Any relational op definition. */
export interface AnyROpDef {
    readonly kind: string
    readonly meta: OpMeta
    readonly args: StandardSchemaV1<unknown, any>
    schema(args: any, ops: OpSet): Schema
    make(args: any, ops?: OpSet): IROp
}

/** Any op definition, value or relational. */
export type AnyOpDef = AnyVOpDef | AnyROpDef

/** The dtype and shape of a value op node. */
export interface VType {
    readonly dtype: DataType
    readonly dshape: DataShape
}

/**
 * The `type` function of a value op defined with {@link defineVOp}'s `type` form. It is generic
 * in the args, so `typeof Op.type<X>` gives the dtype and shape for args of type `X`.
 */
export type VTypeFn<A extends Args> = <X extends A>(args: X, ops: OpSet) => VType

/** The `schema` function of a relational op defined with {@link defineROp}'s function form. */
export type SchemaFn<A extends Args> = <X extends A>(args: X, ops: OpSet) => Schema

/**
 * A value op defined by a `type` function. `F` is that function, kept generic: the dataframe
 * builders read the type of a node from `ReturnType<typeof Op.type<Args>>`.
 */
export interface TypedVOpDef<
    K extends string,
    A extends Args,
    M extends OpMeta,
    F extends VTypeFn<A>,
> {
    readonly kind: K
    readonly meta: OpMeta & M
    /** The shape of the args, which `make` checks before {@link TypedVOpDef.type} runs. */
    readonly args: StandardSchemaV1<unknown, A>
    /** Compute the dtype and shape of a node from its args. Throws if they are invalid. */
    readonly type: F
    /**
     * Build a frozen node, typed with the wide dtype and shape. {@link makerOf} gives a
     * constructor whose nodes have the dtype and shape of their args.
     */
    make(args: A, ops?: OpSet): VOpNode<K, A>
}

/** A relational op defined by a `schema` function. `F` is that function, kept generic. */
export interface TypedROpDef<
    K extends string,
    A extends Args,
    M extends OpMeta,
    F extends SchemaFn<A>,
> {
    readonly kind: K
    readonly meta: OpMeta & M
    /** The shape of the args, which `make` checks before {@link TypedROpDef.schema} runs. */
    readonly args: StandardSchemaV1<unknown, A>
    /** Compute the schema of a node from its args. Throws if they are invalid. */
    readonly schema: F
    /** Build a frozen node, typed with the wide schema. See {@link rmakerOf}. */
    make(args: A, ops?: OpSet): ROpNode<K, A>
}

/**
 * A constructor for the nodes of `def` whose static dtype and shape are those `type` gives for
 * the args. Pass the op's own `type`: TypeScript keeps the type parameter of a generic function
 * only when the function is an argument itself, not a property of one.
 *
 * @example
 * ```ts
 * export const div = makerOf(Div, Div.type)
 * div({ left: float32Col, right: int32Lit }) // IVOp<DTFloat<32>, 'columnar', 'div'>
 * ```
 */
export function makerOf<const K extends string, X extends Args, O extends VType>(
    def: { readonly kind: K; make(args: any, ops?: OpSet): IVOp },
    type: (args: X, ops: OpSet) => O,
): (args: X, ops?: OpSet) => VOpNode<K, X, O['dtype'], O['dshape']> {
    void type
    return (args, ops) => def.make(args, ops) as any
}

/** {@link makerOf} for a relational op: its nodes have the schema `schema` gives for the args. */
export function rmakerOf<const K extends string, X extends Args, S extends Schema>(
    def: { readonly kind: K; make(args: any, ops?: OpSet): IROp },
    schema: (args: X, ops: OpSet) => S,
): (args: X, ops?: OpSet) => ROpNode<K, X, S> {
    void schema
    return (args, ops) => def.make(args, ops) as any
}

/**
 * The node type built by an op definition, for any args: the type a compiler rule or a rewrite
 * sees. Its dtype, shape or schema is the wide one; `make` gives the static one for given args.
 */
export type NodeOf<D> = D extends {
    readonly kind: infer K extends string
    readonly args: StandardSchemaV1<unknown, infer A extends Args>
}
    ? D extends { type(...a: any[]): unknown }
        ? VOpNode<K, A>
        : ROpNode<K, A>
    : never

/** A value, or a function that computes it from an op's args and the op set of its children. */
export type FromArgs<T, A extends Args> = T | ((args: A, ops: OpSet) => T)

function resolve<T, A extends Args>(spec: FromArgs<T, A>, args: A, ops: OpSet): T {
    return typeof spec === 'function' ? (spec as (args: A, ops: OpSet) => T)(args, ops) : spec
}

/**
 * Check `args` against `schema` and return the validated value. Throws an error that names the
 * op and lists every issue. Schemas that validate asynchronously are rejected, since `make` is
 * synchronous.
 */
function checkArgs<A>(kind: string, schema: StandardSchemaV1<unknown, A>, args: unknown): A {
    const result = schema['~standard'].validate(args)
    if (result instanceof Promise) {
        throw new Error(`Op '${kind}' has an args schema that validates asynchronously`)
    }
    if (result.issues) {
        throw new Error(`Invalid args for '${kind}':\n${formatIssues(result.issues)}`)
    }
    return result.value
}

/**
 * Declare a value op, and add it to the {@link defaultOps | default op set}, replacing any op
 * of the same kind there. `args` is a Standard Schema for its args, eg from the kit in
 * `args.ts` or from zod. The op's dtype and shape come in one of two forms.
 *
 * `type` is a function from the args to `{ dtype, dshape }`. Its static return type is the
 * static type of a node, as a function of the types of its args: read the args through the
 * helpers in `argtypes.ts`, eg `dtypeOf(a, 'left')`, so that the return type follows them.
 * `make` types its nodes with the wide dtype and shape; {@link makerOf} gives a constructor
 * typed by `type`, and builders read the type from `ReturnType<typeof Op.type<Args>>`.
 *
 * Or `dtype` and `dshape` are each a constant or a function of the args. A constant is its own
 * static type, a plain function gives its return type, and a combinator from `typefn.ts`, such
 * as `highestDtypeOf('left', 'right')`, gives a type computed from the types of the args.
 *
 * `make` checks the args, then computes the dtype and shape; the functions throw if the args
 * are invalid in a way `args` cannot express.
 *
 * @example
 * ```ts
 * const Div = defineVOp({
 *     kind: 'div',
 *     args: object({ left: vop('int', 'float'), right: vop('int', 'float') }),
 *     type: (a) => ({
 *         dtype: quotientDataType(dtypeOf(a, 'left'), dtypeOf(a, 'right')),
 *         dshape: highestDataShape(dshapeOf(a, 'left'), dshapeOf(a, 'right')),
 *     }),
 * })
 * const div = makerOf(Div, Div.type)
 * div({ left: int32Col, right: float32Lit }) // an IVOp<DTFloat<32>, 'columnar'>
 *
 * const Upper = defineVOp({
 *     kind: 'upper',
 *     args: object({ operand: vop('string') }),
 *     dtype: DTString(),
 *     dshape: shapeOf('operand'),
 * })
 * Upper.make({ operand: name.toOp() }) // an IVOp<DTString> of the operand's shape
 * ```
 */
export function defineVOp<
    const K extends string,
    A extends Args,
    F extends VTypeFn<A>,
    const M extends OpMeta = {},
>(spec: { kind: K; args: StandardSchemaV1<unknown, A>; type: F; meta?: M }): TypedVOpDef<K, A, M, F>
export function defineVOp<
    const K extends string,
    A extends Args,
    const DTS extends FromArgs<DataType, NoInfer<A>>,
    const DSS extends FromArgs<DataShape, NoInfer<A>>,
    const M extends OpMeta = {},
>(spec: {
    kind: K
    args: StandardSchemaV1<unknown, A>
    dtype: DTS
    dshape: DSS
    meta?: M
}): VOpDef<K, A, M, StaticOf<DTS, DataType>, StaticOf<DSS, DataShape>>
export function defineVOp(spec: {
    kind: string
    args: StandardSchemaV1<unknown, Args>
    type?: (args: Args, ops: OpSet) => VType
    dtype?: FromArgs<DataType, Args>
    dshape?: FromArgs<DataShape, Args>
    meta?: OpMeta
}): AnyVOpDef {
    const meta = spec.meta ?? {}
    if (meta.aggregate && meta.ranking) {
        throw new Error(`Op '${spec.kind}' cannot be both an aggregate and a ranking op`)
    }
    // A constant dtype is shared by every node of the op.
    if (spec.dtype !== undefined && typeof spec.dtype !== 'function') Object.freeze(spec.dtype)
    const type =
        spec.type ??
        ((args: Args, ops: OpSet) => ({
            dtype: resolve<DataType, Args>(spec.dtype!, args, ops),
            dshape: resolve<DataShape, Args>(spec.dshape!, args, ops),
        }))
    const def: AnyVOpDef = {
        kind: spec.kind,
        meta,
        args: spec.args,
        type,
        make(args: Args, ops?: OpSet) {
            const checked = checkArgs(spec.kind, spec.args, args)
            const { dtype, dshape } = type(checked, ops ?? defaultOps())
            return Object.freeze({
                kind: spec.kind,
                dtype,
                dshape,
                args: Object.freeze({ ...checked }),
            }) as any
        },
    }
    registerDefaultOp(def)
    return def
}

/**
 * Declare a relational op, and add it to the {@link defaultOps | default op set}, replacing any
 * op of the same kind there. `args` is a Standard Schema for its args, as for {@link defineVOp}.
 * `schema` is a constant or a function of the args, which throws if they are invalid in a way
 * `args` cannot express.
 *
 * A plain function works like `type` for {@link defineVOp}: its static return type is the
 * schema of a node, read with `ReturnType<typeof Op.schema<Args>>` or through
 * {@link rmakerOf}, and `make` types its nodes with the wide schema. A constant, or a
 * combinator from `typefn.ts`, gives the static schema of the nodes `make` builds.
 *
 * @example
 * ```ts
 * const Select = defineROp({
 *     kind: 'select',
 *     args: object({ source: rop(), exprs: record(vop()) }),
 *     schema: (a) => exprsSchema(argOf(a, 'exprs')),
 * })
 * const select = rmakerOf(Select, Select.schema)
 *
 * const Sample = defineROp({
 *     kind: 'sample',
 *     args: object({ source: rop(), n: int() }),
 *     schema: schemaOf('source'),
 * })
 * ```
 */
export function defineROp<
    const K extends string,
    A extends Args,
    // A constant, or a function from the combinators in `typefn.ts`. A plain function takes
    // the next overload, which keeps its own type.
    const SS extends Schema | (FromArgs<Schema, NoInfer<A>> & AnyTyped),
    const M extends OpMeta = {},
>(spec: {
    kind: K
    args: StandardSchemaV1<unknown, A>
    schema: SS
    meta?: M
}): ROpDef<K, A, M, StaticOf<SS, Schema>>
export function defineROp<
    const K extends string,
    A extends Args,
    F extends SchemaFn<A>,
    const M extends OpMeta = {},
>(spec: {
    kind: K
    args: StandardSchemaV1<unknown, A>
    schema: F
    meta?: M
}): TypedROpDef<K, A, M, F>
export function defineROp(spec: {
    kind: string
    args: StandardSchemaV1<unknown, Args>
    schema: FromArgs<Schema, Args>
    meta?: OpMeta
}): AnyROpDef {
    const meta = spec.meta ?? {}
    // A constant schema is shared by every node of the op.
    if (typeof spec.schema !== 'function') Object.freeze(spec.schema)
    const schema = (args: Args, ops: OpSet) => resolve<Schema, Args>(spec.schema, args, ops)
    const def: AnyROpDef = {
        kind: spec.kind,
        meta,
        args: spec.args,
        schema,
        make(args: Args, ops?: OpSet) {
            const checked = checkArgs(spec.kind, spec.args, args)
            return Object.freeze({
                kind: spec.kind,
                schema: schema(checked, ops ?? defaultOps()),
                args: Object.freeze({ ...checked }),
            }) as any
        },
    }
    registerDefaultOp(def)
    return def
}
