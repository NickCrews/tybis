import { type Schema } from './schema.js'
import { defineROp, type IROp, type IVOp, type NodeOf } from '../ir.js'
import type { DTBoolean } from '../datatype.js'
import type { SortKeyOp } from '../value/ops.js'

/**
 * The location of a table: zero or more namespace parts (eg catalog, schema)
 * followed by the table name. Each part is one literal identifier and is never split on `.`.
 */
export type TablePath = readonly [string, ...string[]]

type Exprs = { readonly [name: string]: IVOp }

function exprSchema(exprs: Exprs): Schema {
    const s: Schema = {}
    for (const [k, v] of Object.entries(exprs)) s[k] = v.dtype
    return s
}

/** The rows of a table. */
export const From = defineROp({
    kind: 'from',
    schema: (_args: {}, params: { path: TablePath; schema: Schema }) => {
        if (params.path.length === 0) {
            throw new Error('Table path must have at least one part')
        }
        for (const part of params.path) {
            if (typeof part !== 'string' || part === '') {
                throw new Error(
                    `Table path parts must be non-empty strings, got ${JSON.stringify(params.path)}`,
                )
            }
        }
        return params.schema
    },
})
export type FromOp = NodeOf<typeof From>

/** The rows of `source` where `condition` is true. */
export const Filter = defineROp({
    kind: 'filter',
    schema: (args: { source: IROp; condition: IVOp<DTBoolean> }) => args.source.schema,
})
export type FilterOp = NodeOf<typeof Filter>

/** `source` with the columns of `exprs` added, replacing any of the same name. */
export const Derive = defineROp({
    kind: 'derive',
    schema: (args: { source: IROp; exprs: Exprs }) => ({
        ...args.source.schema,
        ...exprSchema(args.exprs),
    }),
})
export type DeriveOp = NodeOf<typeof Derive>

/** The columns of `exprs`, computed from `source`. */
export const Select = defineROp({
    kind: 'select',
    schema: (args: { source: IROp; exprs: Exprs }) => exprSchema(args.exprs),
})
export type SelectOp = NodeOf<typeof Select>

/** One row per distinct value of `keys`, with the aggregations `aggs` over each group. */
export const Group = defineROp({
    kind: 'group',
    schema: (args: { source: IROp; keys: Exprs; aggs: Exprs }) => ({
        ...exprSchema(args.keys),
        ...exprSchema(args.aggs),
    }),
})
export type GroupOp = NodeOf<typeof Group>

/** The rows of `source`, ordered by `keys`. */
export const Sort = defineROp({
    kind: 'sort',
    schema: (args: { source: IROp; keys: readonly SortKeyOp[] }) => args.source.schema,
})
export type SortOp = NodeOf<typeof Sort>

/** The first `n` rows of `source`. */
export const Take = defineROp({
    kind: 'take',
    schema: (args: { source: IROp }, params: { n: number }) => {
        if (params.n < 0) {
            throw new Error('take requires a non-negative integer for n, got ' + params.n)
        }
        return args.source.schema
    },
})
export type TakeOp = NodeOf<typeof Take>

/** The joins that keep the columns of both sides. */
export type JoinHow = 'inner' | 'left' | 'right' | 'full' | 'cross'

/**
 * The rows of `left` paired with the rows of `right` where `on` is true. The columns are
 * `outputs`, expressions over side-tagged column references; they hold the output names and
 * nullability, so compilers need not recompute them. A cross join has no `on`.
 */
export const Join = defineROp({
    kind: 'join',
    schema: (
        args: { left: IROp; right: IROp; on?: IVOp<DTBoolean>; outputs: Exprs },
        params: { how: JoinHow },
    ) => {
        if ((params.how === 'cross') !== (args.on === undefined)) {
            throw new Error('A cross join has no predicate, and every other join has one')
        }
        return exprSchema(args.outputs)
    },
})
export type JoinOp = NodeOf<typeof Join>

type ExistsArgs = { left: IROp; right: IROp; on: IVOp<DTBoolean> }

/** The rows of `left` that match at least one row of `right`, each once. */
export const SemiJoin = defineROp({
    kind: 'semi_join',
    schema: (args: ExistsArgs) => args.left.schema,
})
export type SemiJoinOp = NodeOf<typeof SemiJoin>

/** The rows of `left` that match no row of `right`. */
export const AntiJoin = defineROp({
    kind: 'anti_join',
    schema: (args: ExistsArgs) => args.left.schema,
})
export type AntiJoinOp = NodeOf<typeof AntiJoin>

export type BuiltinROp =
    | FromOp
    | FilterOp
    | DeriveOp
    | SelectOp
    | GroupOp
    | SortOp
    | TakeOp
    | JoinOp
    | SemiJoinOp
    | AntiJoinOp
