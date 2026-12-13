import { isValidDataType, type DataType } from './datatype.js'
import { isValidDataShape, type DataShape } from './datashape.js'
import type { Schema } from './schema.js'
import { defaultOps, registerDefaultOp, type OpSet } from './opset.js'
import { formatIssues, type StandardSchemaV1 } from './args.js'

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

/** A value op node of kind `K` whose args are `A`. */
export type VOpNode<K extends string, A extends Args> = IVOp<DataType, DataShape, K> & {
    readonly args: A
}

/** A relational op node of kind `K` whose args are `A`. */
export type ROpNode<K extends string, A extends Args> = IROp<Schema, K> & { readonly args: A }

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

/** The definition of a value op: its kind, how to compute its type, and a constructor. */
export interface VOpDef<K extends string, A extends Args, M extends OpMeta = OpMeta> {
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
     */
    make(args: A, ops?: OpSet): VOpNode<K, A>
}

/** The definition of a relational op: its kind, how to compute its schema, and a constructor. */
export interface ROpDef<K extends string, A extends Args, M extends OpMeta = OpMeta> {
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
     */
    make(args: A, ops?: OpSet): ROpNode<K, A>
}

/** Any op definition, value or relational. */
export type AnyOpDef = VOpDef<string, any, OpMeta> | ROpDef<string, any, OpMeta>

/** The node type built by an op definition. */
export type NodeOf<D> =
    D extends VOpDef<infer K, infer A, OpMeta>
        ? VOpNode<K, A>
        : D extends ROpDef<infer K, infer A, OpMeta>
          ? ROpNode<K, A>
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
 * `args.ts` or from zod.
 *
 * `dtype` and `dshape` are each a constant or a function of the args, which get the type that
 * `args` validates to. `make` checks the args, then computes `dtype`, then `dshape`; either
 * function throws if the args are invalid in a way `args` cannot express.
 *
 * @example
 * ```ts
 * const Upper = defineVOp({
 *     kind: 'upper',
 *     args: object({ operand: vop('string') }),
 *     dtype: DTString(),
 *     dshape: a => a.operand.dshape,
 * })
 * Upper.make({ operand: name.toOp() })
 * ```
 */
export function defineVOp<
    const K extends string,
    A extends Args,
    const M extends OpMeta = {},
>(spec: {
    kind: K
    args: StandardSchemaV1<unknown, A>
    dtype: FromArgs<DataType, NoInfer<A>>
    dshape: FromArgs<DataShape, NoInfer<A>>
    meta?: M
}): VOpDef<K, A, M> {
    const meta = (spec.meta ?? {}) as M
    if (meta.aggregate && meta.ranking) {
        throw new Error(`Op '${spec.kind}' cannot be both an aggregate and a ranking op`)
    }
    // A constant dtype is shared by every node of the op.
    if (typeof spec.dtype !== 'function') Object.freeze(spec.dtype)
    const type = (args: A, ops: OpSet) => ({
        dtype: resolve(spec.dtype, args, ops),
        dshape: resolve(spec.dshape, args, ops),
    })
    const def: VOpDef<K, A, M> = {
        kind: spec.kind,
        meta,
        args: spec.args,
        type,
        make(args: A, ops?: OpSet) {
            const checked = checkArgs(spec.kind, spec.args, args)
            const { dtype, dshape } = type(checked, ops ?? defaultOps())
            return Object.freeze({
                kind: spec.kind,
                dtype,
                dshape,
                args: Object.freeze({ ...checked }),
            }) as unknown as VOpNode<K, A>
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
 * @example
 * ```ts
 * const Sample = defineROp({
 *     kind: 'sample',
 *     args: object({ source: rop(), n: int() }),
 *     schema: a => a.source.schema,
 * })
 * ```
 */
export function defineROp<
    const K extends string,
    A extends Args,
    const M extends OpMeta = {},
>(spec: {
    kind: K
    args: StandardSchemaV1<unknown, A>
    schema: FromArgs<Schema, NoInfer<A>>
    meta?: M
}): ROpDef<K, A, M> {
    const meta = (spec.meta ?? {}) as M
    // A constant schema is shared by every node of the op.
    if (typeof spec.schema !== 'function') Object.freeze(spec.schema)
    const schema = (args: A, ops: OpSet) => resolve(spec.schema, args, ops)
    const def: ROpDef<K, A, M> = {
        kind: spec.kind,
        meta,
        args: spec.args,
        schema,
        make(args: A, ops?: OpSet) {
            const checked = checkArgs(spec.kind, spec.args, args)
            return Object.freeze({
                kind: spec.kind,
                schema: schema(checked, ops ?? defaultOps()),
                args: Object.freeze({ ...checked }),
            }) as unknown as ROpNode<K, A>
        },
    }
    registerDefaultOp(def)
    return def
}
