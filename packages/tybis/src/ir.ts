import { isValidDataType, type DataType } from './datatype.js'
import { isValidDataShape, type DataShape } from './datashape.js'
import type { Schema } from './relation/schema.js'

/** A value that survives `JSON.stringify` and `JSON.parse` unchanged. */
export type Json =
    | null
    | boolean
    | number
    | string
    | readonly Json[]
    | { readonly [k: string]: Json }

/** A child slot: one node, a list of nodes, or nodes by name. */
export type Arg = Node | readonly Node[] | { readonly [name: string]: Node }

/**
 * A node of the IR: a plain, frozen object. Every child node is in `args`, and every
 * other input is JSON in `params`, so generic code can walk and rebuild any tree without
 * knowing its ops.
 */
export interface NodeBase<K extends string = string> {
    readonly kind: K
    readonly args: { readonly [slot: string]: Arg }
    /** JSON-compatible inputs that are not nodes. */
    readonly params: { readonly [name: string]: unknown }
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
    return (
        typeof obj === 'object' &&
        obj !== null &&
        typeof (obj as { kind?: unknown }).kind === 'string' &&
        typeof (obj as { args?: unknown }).args === 'object' &&
        typeof (obj as { params?: unknown }).params === 'object'
    )
}

/** Whether `obj` is a value op: a node with a valid `dtype` and `dshape`. */
export function isVOp(obj: unknown): obj is IVOp {
    return (
        isNode(obj) &&
        isValidDataType((obj as IVOp).dtype) &&
        isValidDataShape((obj as IVOp).dshape)
    )
}

/** Whether `obj` is a relational op: a node with a `schema`. */
export function isROp(obj: unknown): obj is IROp {
    return (
        isNode(obj) &&
        typeof (obj as IROp).schema === 'object' &&
        (obj as IROp).schema !== null &&
        !('dtype' in obj)
    )
}

/** The nodes held in one slot, in order. */
export function argNodes(arg: Arg): readonly Node[] {
    if (Array.isArray(arg)) return arg
    if (isNode(arg)) return [arg]
    return Object.values(arg)
}

/** Every node held in `node.args`, in slot order. */
export function childNodes(node: Node): Node[] {
    const out: Node[] = []
    for (const arg of Object.values(node.args)) out.push(...argNodes(arg))
    return out
}

type Args = { readonly [slot: string]: Arg }
type Params = { readonly [name: string]: unknown }

/** A value op node of kind `K` whose slots are `A` and whose params are `P`. */
export type VOpNode<K extends string, A extends Args, P extends Params> = IVOp<
    DataType,
    DataShape,
    K
> & { readonly args: A; readonly params: P }

/** A relational op node of kind `K` whose slots are `A` and whose params are `P`. */
export type ROpNode<K extends string, A extends Args, P extends Params> = IROp<Schema, K> & {
    readonly args: A
    readonly params: P
}

/** Metadata for documentation, tooling and validation. */
export interface OpMeta {
    readonly description?: string
    /** The op reduces rows to one value, like `sum`: it is valid in `agg()` or as the function of a window. */
    readonly aggregate?: boolean
    /** The op ranks rows, like `row_number`: it is valid only as the function of a window. */
    readonly ranking?: boolean
}

const META = new Map<string, OpMeta>()

/** The metadata of the op definition of `kind`, if one has been made. */
export function opMeta(kind: string): OpMeta | undefined {
    return META.get(kind)
}

/** The definition of a value op: its kind, how to compute its type, and a constructor. */
export interface VOpDef<K extends string, A extends Args, P extends Params> {
    readonly kind: K
    readonly meta: OpMeta
    /** Compute the type of a node from its children and params. Throws if they are invalid. */
    type(args: A, params: P): { dtype: DataType; dshape: DataShape }
    /** Build a frozen node. */
    make(args: A, params: P): VOpNode<K, A, P>
}

/** The definition of a relational op: its kind, how to compute its schema, and a constructor. */
export interface ROpDef<K extends string, A extends Args, P extends Params> {
    readonly kind: K
    readonly meta: OpMeta
    /** Compute the schema of a node from its children and params. Throws if they are invalid. */
    schema(args: A, params: P): Schema
    /** Build a frozen node. */
    make(args: A, params: P): ROpNode<K, A, P>
}

/** The node type built by an op definition. */
export type NodeOf<D> =
    D extends VOpDef<infer K, infer A, infer P>
        ? VOpNode<K, A, P>
        : D extends ROpDef<infer K, infer A, infer P>
          ? ROpNode<K, A, P>
          : never

/**
 * Declare a value op.
 *
 * @example
 * ```ts
 * const Upper = defineVOp({
 *     kind: 'upper',
 *     type: (args: { operand: IVOp<DTString> }) => ({ dtype: DTString(), dshape: args.operand.dshape }),
 * })
 * Upper.make({ operand: name.toOp() }, {})
 * ```
 */
export function defineVOp<const K extends string, A extends Args, P extends Params = {}>(spec: {
    kind: K
    type: (args: A, params: P) => { dtype: DataType; dshape: DataShape }
    meta?: OpMeta
}): VOpDef<K, A, P> {
    const meta = spec.meta ?? {}
    META.set(spec.kind, meta)
    return {
        kind: spec.kind,
        meta,
        type: spec.type,
        make(args, params) {
            const { dtype, dshape } = spec.type(args, params)
            return Object.freeze({
                kind: spec.kind,
                dtype,
                dshape,
                args: Object.freeze({ ...args }),
                params: Object.freeze({ ...params }),
            }) as unknown as VOpNode<K, A, P>
        },
    }
}

/**
 * Declare a relational op.
 *
 * @example
 * ```ts
 * const Sample = defineROp({
 *     kind: 'sample',
 *     schema: (args: { source: IROp }, _params: { n: number }) => args.source.schema,
 * })
 * ```
 */
export function defineROp<const K extends string, A extends Args, P extends Params = {}>(spec: {
    kind: K
    schema: (args: A, params: P) => Schema
    meta?: OpMeta
}): ROpDef<K, A, P> {
    const meta = spec.meta ?? {}
    META.set(spec.kind, meta)
    return {
        kind: spec.kind,
        meta,
        schema: spec.schema,
        make(args, params) {
            return Object.freeze({
                kind: spec.kind,
                schema: spec.schema(args, params),
                args: Object.freeze({ ...args }),
                params: Object.freeze({ ...params }),
            }) as unknown as ROpNode<K, A, P>
        },
    }
}
