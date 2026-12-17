import type { DataType, DTList, Typecode } from './datatype.js'

/**
 * Requirement tokens.
 *
 * Every expression and relation carries, in its static type only, a union of the tokens it
 * needs a compiler to support: the kind of each op in it (`'add'`, `'col_ref'`) and
 * `dtype:<typecode>` for each data type it produces or reads (`'dtype:timestamp'`).
 * Builders compute the union as the tree is built. A compiler declares the tokens it
 * supports, so checking a tree against a compiler is one `Exclude`, at any depth.
 *
 * The union may over-approximate: a token can stay after the op that needed it is gone.
 */

/** The key of the phantom member that carries requirement tokens. Never set at runtime. */
export const REQ: unique symbol = Symbol('req')

/** Phantom member that carries the requirement tokens `R` of an expression or relation. */
export interface HasReq<R extends string> {
    readonly [REQ]?: R
}

/** The requirement tokens of `T`: an expression or relation, or `string` if `T` carries none. */
export type ReqOf<T> = T extends HasReq<infer R> ? (string extends R ? string : R) : string

/**
 * The token for each data type in `DT`, eg `'dtype:int'`. A list needs its element's tokens too,
 * eg `'dtype:list' | 'dtype:uuid'`.
 */
export type DtReq<DT extends DataType> =
    DT extends DTList<infer E>
        ? // A list of any dtype needs every token; this also stops the recursion at `DataType`.
          'dtype:list' | (DataType extends E ? `dtype:${Typecode}` : DtReq<E>)
        : DT extends DataType
          ? `dtype:${DT['typecode']}`
          : never

/** Every `dtype:*` token. */
export type AnyDtReq = DtReq<DataType>

/** The tokens of every expression in a record. */
export type ReqOfRecord<T> = { [K in keyof T]: ReqOf<T[K]> }[keyof T]

/**
 * Marks the tokens a compiler supports. A compiler declares
 * `declare readonly [SUPPORTS]?: Tokens` and {@link SupportCheck} reads it.
 */
export const SUPPORTS: unique symbol = Symbol('supports')

/** A compiler whose supported tokens are `S`. */
export interface HasSupports<S extends string> {
    readonly [SUPPORTS]?: S
}

/** The tokens compiler `C` supports. A compiler that declares none is not checked: every token. */
export type SupportedOf<C> = C extends HasSupports<infer S> ? S : string

/** The tokens of `R` that compiler `C` does not support. */
export type Unsupported<R extends string, C> = Exclude<R, SupportedOf<C>>

/**
 * `unknown` if compiler `C` supports every token in `R`, or if `R` is unknown (`string` or
 * `any`, as for a tree built by a helper with a plain parameter type), which leaves the check
 * to the compiler at runtime. Otherwise an object type whose `error` field names the missing
 * tokens, which TypeScript prints in the error. Intersect a parameter with it to reject a
 * tree statically.
 */
export type SupportCheck<R extends string, C> = string extends R
    ? unknown
    : [Unsupported<R, C>] extends [never]
      ? unknown
      : { error: `cannot compile: ${Unsupported<R, C> & string}` }
