/**
 * Helpers for the `type` and `schema` functions of op definitions, which read the args of a
 * node and give its dtype and shape, or its schema.
 *
 * Such a function is generic in its args `A`, so that its return type follows the types of the
 * args it is called with. TypeScript types `a.left.dtype` by the bound of `A`, not by `A`, which
 * loses that: read args through these helpers instead, eg `dtypeOf(a, 'left')`, whose type is
 * "the dtype of `A['left']`" until `A` is known.
 *
 * @example
 * ```ts
 * const Div = defineVOp({
 *     kind: 'div',
 *     args: arg.object({ left: arg.vop('int', 'float'), right: arg.vop('int', 'float') }),
 *     type: (a) => ({
 *         dtype: quotientDataType(dtypeOf(a, 'left'), dtypeOf(a, 'right')),
 *         dshape: highestDataShape(dshapeOf(a, 'left'), dshapeOf(a, 'right')),
 *     }),
 * })
 * ```
 */
import type { DataType } from './datatype.js'
import type { DataShape } from './datashape.js'
import type { IROp, IVOp } from './ir.js'
import type { Schema } from './schema.js'

/** The dtype of the value op at arg `K` of args `A`. */
export type DtypeAt<A, K extends keyof A> =
    A[K] extends IVOp<infer D extends DataType, any> ? D : never
/** The shape of the value op at arg `K` of args `A`. */
export type DshapeAt<A, K extends keyof A> =
    A[K] extends IVOp<any, infer S extends DataShape> ? S : never
/** The schema of the relational op at arg `K` of args `A`. */
export type SchemaAt<A, K extends keyof A> = A[K] extends IROp<infer S extends Schema> ? S : never

/** The arg `k` of `a`. */
export function argOf<A, K extends keyof A>(a: A, k: K): A[K] {
    return a[k]
}

/** The dtype of the value op at arg `k` of `a`. */
export function dtypeOf<A, K extends keyof A>(a: A, k: K): DtypeAt<A, K> {
    return (a[k] as IVOp).dtype as any
}

/** The shape of the value op at arg `k` of `a`: 'scalar' or 'columnar'. */
export function dshapeOf<A, K extends keyof A>(a: A, k: K): DshapeAt<A, K> {
    return (a[k] as IVOp).dshape as any
}

/** The schema of the relational op at arg `k` of `a`. */
export function schemaOf<A, K extends keyof A>(a: A, k: K): SchemaAt<A, K> {
    return (a[k] as IROp).schema as any
}

type Prettify<T> = { [K in keyof T]: T[K] } & {}

type Exprs = { readonly [name: string]: IVOp }

/** The schema of a record of named value ops: one column per op, with its name and dtype. */
export type ExprsSchema<E> = string extends keyof E
    ? Schema
    : { -readonly [K in keyof E]: E[K] extends IVOp<infer D extends DataType, any> ? D : never }

/** The schema of `exprs`, a record of named value ops: one column per op, with its dtype. */
export function exprsSchema<E extends Exprs>(exprs: E): ExprsSchema<E> {
    const s: Schema = {}
    for (const [k, v] of Object.entries(exprs)) s[k] = v.dtype
    return s as ExprsSchema<E>
}

/** `schema` with the columns of `exprs` added, replacing any of the same name. */
export function extendSchema<S extends Schema, E extends Exprs>(
    schema: S,
    exprs: E,
): string extends keyof E ? Schema : Prettify<Omit<S, keyof E> & ExprsSchema<E>> {
    return { ...schema, ...exprsSchema(exprs) } as any
}
