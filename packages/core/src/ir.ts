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
export interface VOpDef<K extends string, A extends Args> {
    readonly kind: K
    readonly meta: OpMeta
    /** Compute the type of a node from its args. Throws if they are invalid. */
    type(args: A): { dtype: DataType; dshape: DataShape }
    /** Build a frozen node. */
    make(args: A): VOpNode<K, A>
}

/** The definition of a relational op: its kind, how to compute its schema, and a constructor. */
export interface ROpDef<K extends string, A extends Args> {
    readonly kind: K
    readonly meta: OpMeta
    /** Compute the schema of a node from its args. Throws if they are invalid. */
    schema(args: A): Schema
    /** Build a frozen node. */
    make(args: A): ROpNode<K, A>
}

/** The node type built by an op definition. */
export type NodeOf<D> =
    D extends VOpDef<infer K, infer A>
        ? VOpNode<K, A>
        : D extends ROpDef<infer K, infer A>
          ? ROpNode<K, A>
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
 * Upper.make({ operand: name.toOp() })
 * ```
 */
export function defineVOp<const K extends string, A extends Args = {}>(spec: {
    kind: K
    type: (args: A) => { dtype: DataType; dshape: DataShape }
    meta?: OpMeta
}): VOpDef<K, A> {
    const meta = spec.meta ?? {}
    META.set(spec.kind, meta)
    return {
        kind: spec.kind,
        meta,
        type: spec.type,
        make(args) {
            const { dtype, dshape } = spec.type(args)
            return Object.freeze({
                kind: spec.kind,
                dtype,
                dshape,
                args: Object.freeze({ ...args }),
            }) as unknown as VOpNode<K, A>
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
 *     schema: (args: { source: IROp; n: number }) => args.source.schema,
 * })
 * ```
 */
export function defineROp<const K extends string, A extends Args = {}>(spec: {
    kind: K
    schema: (args: A) => Schema
    meta?: OpMeta
}): ROpDef<K, A> {
    const meta = spec.meta ?? {}
    META.set(spec.kind, meta)
    return {
        kind: spec.kind,
        meta,
        schema: spec.schema,
        make(args) {
            return Object.freeze({
                kind: spec.kind,
                schema: spec.schema(args),
                args: Object.freeze({ ...args }),
            }) as unknown as ROpNode<K, A>
        },
    }
}
