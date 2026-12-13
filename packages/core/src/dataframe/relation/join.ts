import type * as dt from '../../ir/datatype.js'
import type { DataType } from '../../ir/datatype.js'
import { type IVOp } from '../../ir/ir.js'
import { defaultOps, getOp, type OpSet } from '../../ir/opset.js'
import { Coalesce, ColRef, Eq, LogicalAnd, type JoinSide } from '../../ir/ops/value.js'
import type { DtypesComparableTo } from '../value/compare.js'
import { isComparable } from '../value/compare.js'
import { someVOp } from '../../ir/walk.js'
import { suggestColumnName } from '../../utils/typo.js'
import type { Schema } from '../../ir/schema.js'
import type { JoinHow } from '../../ir/ops/relation.js'

type Prettify<T> = { [K in keyof T]: T[K] } & {}

/** The joins that take a predicate and keep columns from both sides. */
export type PairJoinHow = 'inner' | 'left' | 'right' | 'full'

/** `D` with `nullable: true`. */
export type Nullable<D> = { [P in keyof D]: P extends 'nullable' ? true : D[P] }

type MaybeNullable<D, B extends boolean> = B extends true ? Nullable<D> : D

/** `true` if either is `true`, `false` if both are `false`. */
type NullableOr<A, B> = A extends true ? true : B

type NullsLeft<How> = How extends 'right' | 'full' ? true : false
type NullsRight<How> = How extends 'left' | 'full' ? true : false

/** The dtype of a shared key column in the output of a join on that key. */
type KeyDtype<
    L extends Schema,
    R extends Schema,
    K extends keyof L & keyof R,
    How,
> = How extends 'right'
    ? R[K]
    : How extends 'full'
      ? {
            [P in keyof L[K]]: P extends 'nullable'
                ? NullableOr<L[K]['nullable'], R[K]['nullable']>
                : L[K][P]
        }
      : L[K]

/** Column names present in both schemas whose dtypes can be compared with `eq`. */
export type JoinKey<L extends Schema, R extends Schema> = {
    [K in keyof L & keyof R & string]: R[K] extends DtypesComparableTo<L[K]> ? K : never
}[keyof L & keyof R & string]

/** The key names in a shorthand `on`, or `never` for a predicate callback. */
export type KeysOf<On> = On extends string
    ? On
    : On extends readonly (infer K extends string)[]
      ? K
      : never

// Generic mapped types are not provably a Schema; this restates the constraint.
type AsSchema<T> = T extends Schema ? T : never

/**
 * The schema of `left.join(right, on, { how, suffix })`.
 *
 * - Every left column keeps its name.
 * - A right column whose name is also a left column is renamed to `${name}${Suffix}`.
 * - A shorthand key appears once (see {@link KeyDtype}).
 * - The columns of a side that may have no match become nullable.
 */
export type JoinSchema<
    L extends Schema,
    R extends Schema,
    How,
    Keys extends PropertyKey,
    Suffix extends string,
> = AsSchema<
    Prettify<
        {
            [K in keyof L]: K extends Keys & keyof R
                ? KeyDtype<L, R, K, How>
                : MaybeNullable<L[K], NullsLeft<How>>
        } & {
            [
                K in Exclude<keyof R, Keys> as K extends keyof L ? `${K & string}${Suffix}` : K
            ]: MaybeNullable<R[K], NullsRight<How>>
        }
    >
>

/** The suffixed right-column names that would collide with another output column. */
export type SuffixClash<
    L extends Schema,
    R extends Schema,
    Keys extends PropertyKey,
    Suffix extends string,
> = { [K in Exclude<keyof R & keyof L, Keys> & string]: `${K}${Suffix}` }[Exclude<
    keyof R & keyof L,
    Keys
> &
    string] &
    (keyof L | Exclude<keyof R, keyof L>)

function nullable(d: DataType): DataType {
    return { ...d, nullable: true }
}

/** A column reference into one side of a join. */
export function sideRef(name: string, dtype: DataType, side: JoinSide): IVOp {
    return ColRef.make({ name, dtype, side })
}

/** The predicate `l.k = r.k AND ...` for shorthand keys. */
export function keysPredicate(left: Schema, right: Schema, keys: string[]): IVOp<dt.DTBoolean> {
    if (keys.length === 0) {
        throw new Error('A join needs at least one key')
    }
    const eqs = keys.map(k => {
        for (const [side, sch] of [
            ['left', left],
            ['right', right],
        ] as const) {
            if (!(k in sch)) {
                const suggestion = suggestColumnName(k, Object.keys(sch))
                throw new Error(
                    `Cannot join on '${k}': the ${side} relation has no such column.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
                )
            }
        }
        if (!isComparable(left[k]!, right[k]!)) {
            throw new Error(
                `Cannot join on '${k}': ${JSON.stringify(left[k])} is not comparable to ${JSON.stringify(right[k])}`,
            )
        }
        return Eq.make({
            left: sideRef(k, left[k]!, 'left'),
            right: sideRef(k, right[k]!, 'right'),
        }) as IVOp<dt.DTBoolean>
    })
    return eqs.reduce((a, b) => LogicalAnd.make({ left: a, right: b }) as IVOp<dt.DTBoolean>)
}

/** Whether `op` is an aggregate or a ranking op, by the `meta` of its definition in `ops`. */
export function isReducingOp(op: IVOp, ops: OpSet = defaultOps()): boolean {
    const meta = getOp(ops, op.kind)?.meta
    return Boolean(meta?.aggregate || meta?.ranking)
}

/** Check that a join predicate is boolean and reads columns only through the callback's two arguments. */
export function checkJoinPredicate(on: IVOp): void {
    if (on.dtype.typecode !== 'boolean') {
        throw new Error(
            `A join predicate must be a boolean expression, got ${JSON.stringify(on.dtype)}`,
        )
    }
    if (someVOp(on, o => o.kind === 'col_ref' && o.args['side'] === undefined)) {
        throw new Error(
            'A join predicate must read columns through the arguments of its callback, eg (l, r) => l.id.eq(r.id)',
        )
    }
    if (someVOp(on, o => o.kind === 'window' || isReducingOp(o))) {
        throw new Error('A join predicate cannot contain an aggregate or a window function')
    }
}

/** The output columns of a join; see {@link JoinSchema}. */
export function joinOutputs(
    left: Schema,
    right: Schema,
    how: JoinHow,
    keys: string[],
    suffix: string,
): Record<string, IVOp> {
    const nullsLeft = how === 'right' || how === 'full'
    const nullsRight = how === 'left' || how === 'full'
    const out = new Map<string, IVOp>()
    for (const [k, d] of Object.entries(left)) {
        if (keys.includes(k)) {
            const r = right[k]!
            if (how === 'right') {
                out.set(k, sideRef(k, r, 'right'))
            } else if (how === 'full') {
                const merged = { ...d, nullable: d.nullable || r.nullable }
                out.set(
                    k,
                    Coalesce.make({
                        operands: [sideRef(k, d, 'left'), sideRef(k, r, 'right')],
                        dtype: merged,
                    }),
                )
            } else {
                out.set(k, sideRef(k, d, 'left'))
            }
        } else {
            out.set(k, sideRef(k, nullsLeft ? nullable(d) : d, 'left'))
        }
    }
    for (const [k, d] of Object.entries(right)) {
        if (keys.includes(k)) continue
        const name = k in left ? `${k}${suffix}` : k
        if (out.has(name) || (name !== k && name in right)) {
            throw new Error(
                `Cannot join: the right column '${k}' would be renamed to '${name}', which is already a column. Pass a different suffix.`,
            )
        }
        out.set(name, sideRef(k, nullsRight ? nullable(d) : d, 'right'))
    }
    return Object.fromEntries(out)
}
