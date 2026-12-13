import {
    defineROp,
    isROp,
    someVOp,
    walkVOp,
    type BuiltinROp,
    type IROp,
    type IVOp,
    type Lowering,
    type Node,
    type NodeOf,
    type Schema,
    type JoinHow,
} from '@tybis/core'

type Exprs = { readonly [name: string]: IVOp }

/**
 * The args of a {@link SqlSelect}. A level reads exactly one of: a `leaf`, a previous level
 * (`source`), or the inputs of a join (`joinLeft` and `joinRight`).
 */
export type SqlSelectArgs = {
    /** The previous level, read as a table name or a CTE. */
    readonly source?: IROp
    readonly filters: readonly IVOp[]
    readonly derives: Exprs
    readonly select?: Exprs
    readonly keys?: Exprs
    readonly aggs?: Exprs
    /** `sort_key` ops. */
    readonly sort: readonly IVOp[]
    /** The inputs of a join, aliased `l` and `r`; with `join`. */
    readonly joinLeft?: IROp
    readonly joinRight?: IROp
    readonly joinOn?: IVOp
    /** The other relation of a semi or anti join, aliased `r`; the level's input is aliased `l`. */
    readonly existsRight?: IROp
    readonly existsOn?: IVOp
    /**
     * A relational op with no relational input, such as a `from`, `mem_table` or `parquet_file`.
     * The dialect's rule for its kind emits it as the level's FROM item, so a dialect without
     * one cannot compile it.
     */
    readonly leaf?: IROp
    readonly limit?: number
    /** The columns of the level's input, which derives that shadow one must list. */
    readonly sourceColumns: readonly string[]
    /** The schema the level produces. */
    readonly schema: Schema
    readonly join?: JoinHow
    readonly exists?: 'semi' | 'anti'
}

/** One SELECT statement. The planner produces these from relational ops. */
export const SqlSelect = defineROp({
    kind: 'sql_select',
    schema: (args: SqlSelectArgs) => args.schema,
    meta: { description: 'A SELECT statement; produced by the SQL planner' },
})
export type SqlSelectOp = NodeOf<typeof SqlSelect>

/** A level under construction. */
interface Level {
    source?: SqlSelectOp
    leaf?: IROp
    join?: { how: JoinHow; left: SqlSelectOp; right: SqlSelectOp; on?: IVOp }
    exists?: { kind: 'semi' | 'anti'; right: SqlSelectOp; on: IVOp }
    sourceColumns: string[]
    filters: IVOp[]
    derives: [string, IVOp][]
    select?: [string, IVOp][]
    group?: { keys: [string, IVOp][]; aggs: [string, IVOp][] }
    sort?: IVOp[]
    limit?: number
    schema: Schema
}

function toNode(lvl: Level): SqlSelectOp {
    const args: {
        -readonly [K in keyof SqlSelectArgs]: SqlSelectArgs[K]
    } = {
        filters: lvl.filters,
        derives: Object.fromEntries(lvl.derives),
        sort: lvl.sort ?? [],
        sourceColumns: lvl.sourceColumns,
        schema: lvl.schema,
    }
    if (lvl.source) args.source = lvl.source
    if (lvl.join) {
        args.joinLeft = lvl.join.left
        args.joinRight = lvl.join.right
        if (lvl.join.on) args.joinOn = lvl.join.on
    }
    if (lvl.exists) {
        args.existsRight = lvl.exists.right
        args.existsOn = lvl.exists.on
    }
    if (lvl.select) args.select = Object.fromEntries(lvl.select)
    if (lvl.group) {
        args.keys = Object.fromEntries(lvl.group.keys)
        args.aggs = Object.fromEntries(lvl.group.aggs)
    }
    if (lvl.leaf) args.leaf = lvl.leaf
    if (lvl.limit !== undefined) args.limit = lvl.limit
    if (lvl.join) args.join = lvl.join.how
    if (lvl.exists) args.exists = lvl.exists.kind
    return SqlSelect.make(args)
}

/** Names of the columns that `ops` read. */
function referencedNames(ops: IVOp[]): Set<string> {
    const names = new Set<string>()
    for (const op of ops) {
        walkVOp(op, o => {
            if (o.kind === 'col_ref') names.add(o.args['name'] as string)
        })
    }
    return names
}

/** Whether any of `ops` reads a column that `level` derives: SQL cannot see those names in the same SELECT. */
function readsDerivedName(level: Level, ops: IVOp[]): boolean {
    if (level.derives.length === 0) return false
    const names = referencedNames(ops)
    return level.derives.some(([name]) => names.has(name))
}

function hasWindow(ops: IVOp[]): boolean {
    return ops.some(op => someVOp(op, o => o.kind === 'window'))
}

/** The single relational input of `op`, or `undefined` for a leaf or a join. */
function singleInput(op: IROp): IROp | undefined {
    const source = op.args['source']
    return isROp(source) ? source : undefined
}

/**
 * `root` and the ops before it that each read a single input, oldest first. The first op reads
 * no single input: it is a leaf, or a join whose inputs are planned on their own.
 */
function linearRun(root: IROp): BuiltinROp[] {
    const out: IROp[] = [root]
    for (let input = singleInput(root); input; input = singleInput(input)) out.push(input)
    return out.reverse() as BuiltinROp[]
}

/** The first level of a run, from its first op. `plan` plans the inputs of a join. */
function firstLevel(first: BuiltinROp, plan: (node: IROp) => SqlSelectOp): Level {
    const base = { filters: [], derives: [], schema: first.schema }
    switch (first.kind) {
        case 'join': {
            const join: NonNullable<Level['join']> = {
                how: first.args.how,
                left: plan(first.args.left),
                right: plan(first.args.right),
            }
            if (first.args.on) join.on = first.args.on
            return { ...base, join, select: Object.entries(first.args.outputs), sourceColumns: [] }
        }
        case 'semi_join':
        case 'anti_join':
            return {
                ...base,
                source: plan(first.args.left),
                exists: {
                    kind: first.kind === 'semi_join' ? 'semi' : 'anti',
                    right: plan(first.args.right),
                    on: first.args.on,
                },
                sourceColumns: Object.keys(first.schema),
            }
        default:
            return { ...base, leaf: first, sourceColumns: Object.keys(first.schema) }
    }
}

/** Whether `level` computes a window function. */
function computesWindow(level: Level): boolean {
    return hasWindow([
        ...level.derives.map(([, e]) => e),
        ...(level.select ?? []).map(([, e]) => e),
    ])
}

/**
 * Plan the relational ops under `root` into SELECT levels.
 *
 * The ops form a DAG: a leaf reads no relation, most ops read one (`source`), and a join reads two.
 * Each run of single-input ops is merged into as few levels as SQL allows; an op starts a new level
 * when SQL cannot express it in the current one, eg a filter after a group or a limit. The inputs of
 * a join are planned the same way. A node reached twice, as in a self-join, is planned once, so the
 * emitter writes it as one CTE.
 */
export function planSql(root: IROp): SqlSelectOp {
    const planned = new Map<IROp, SqlSelectOp>()
    const plan = (node: IROp): SqlSelectOp => {
        let out = planned.get(node)
        if (out === undefined) {
            out = planRun(node, plan)
            planned.set(node, out)
        }
        return out
    }
    return plan(root)
}

/** Plan the run of single-input ops that ends at `root`. */
function planRun(root: IROp, plan: (node: IROp) => SqlSelectOp): SqlSelectOp {
    const run = linearRun(root)
    let cur: Level = firstLevel(run[0]!, plan)
    /** Close the current level and start one that reads it. */
    const close = (sourceSchema: Schema): void => {
        cur = {
            source: toNode(cur),
            sourceColumns: Object.keys(sourceSchema),
            filters: [],
            derives: [],
            schema: sourceSchema,
        }
    }
    for (const op of run.slice(1)) {
        switch (op.kind) {
            case 'filter': {
                // WHERE runs before the SELECT list and before LIMIT, so it cannot follow
                // a group, an explicit select, a limit, or read a column derived at this level.
                const condition = op.args.condition
                // It also cannot follow a window, whose rows it would shrink.
                if (
                    cur.group ||
                    cur.select ||
                    cur.limit !== undefined ||
                    computesWindow(cur) ||
                    readsDerivedName(cur, [condition])
                ) {
                    close(op.args.source.schema)
                }
                cur.filters.push(condition)
                break
            }
            case 'derive': {
                const exprs = Object.values(op.args.exprs)
                // A window computed after a LIMIT must only see the limited rows.
                if (
                    cur.group ||
                    cur.select ||
                    readsDerivedName(cur, exprs) ||
                    (cur.limit !== undefined && hasWindow(exprs))
                ) {
                    close(op.args.source.schema)
                }
                cur.derives.push(...Object.entries(op.args.exprs))
                break
            }
            case 'select': {
                const exprs = Object.values(op.args.exprs)
                if (
                    cur.group ||
                    cur.derives.length > 0 ||
                    cur.select ||
                    (cur.limit !== undefined && hasWindow(exprs))
                ) {
                    close(op.args.source.schema)
                }
                cur.select = Object.entries(op.args.exprs)
                break
            }
            case 'group': {
                if (cur.group || cur.derives.length > 0 || cur.select || cur.limit !== undefined) {
                    close(op.args.source.schema)
                }
                cur.group = {
                    keys: Object.entries(op.args.keys),
                    aggs: Object.entries(op.args.aggs),
                }
                break
            }
            case 'sort': {
                if (cur.limit !== undefined) close(op.args.source.schema)
                cur.sort = op.args.keys.slice()
                break
            }
            case 'take': {
                if (cur.limit !== undefined) close(op.args.source.schema)
                cur.limit = op.args.n
                break
            }
            default:
                throw new Error(`No SQL plan for relational op: ${(op as IROp).kind}`)
        }
        cur.schema = op.schema
    }
    return toNode(cur)
}

// `from` and the other leaves are not here: each dialect has a rule for the leaves it can read.
const RELATIONAL_KINDS = [
    'join',
    'semi_join',
    'anti_join',
    'filter',
    'derive',
    'select',
    'group',
    'sort',
    'take',
] as const satisfies readonly BuiltinROp['kind'][]

/** The lowering that turns the relational ops of a tree into {@link SqlSelect} nodes. */
export const sqlPlanner: Lowering<(typeof RELATIONAL_KINDS)[number]> = {
    kinds: RELATIONAL_KINDS,
    lower: (node: Node) => (isROp(node) ? planSql(node) : node),
}
