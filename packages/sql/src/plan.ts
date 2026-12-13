import {
    CORE_ROPS,
    CORE_SOURCE_ROPS,
    arg,
    defineROp,
    withoutOps,
    isROp,
    isVOp,
    rewrite,
    childNodes,
    someVOp,
    walkVOp,
    type BuiltinROp,
    type IROp,
    type IVOp,
    type Lowering,
    type Node,
    type NodeOf,
    type OpKindsOf,
    type Schema,
    type JoinHow,
    type ArgSchema,
} from '@tybis/core'

type Exprs = { readonly [name: string]: IVOp }

/**
 * Where a level reads its rows from. The SQL emitter has one implementation per kind.
 * `L` is the type of the levels it reads: `IROp` in a node's args, `SqlSelectOp` while planning.
 */
export type LevelInput<L extends IROp = IROp> =
    /**
     * A relational op with no relational input, such as a `from`, `mem_table` or `parquet_file`.
     * The dialect's rule for its kind emits it, so a dialect without one cannot compile it.
     */
    | { readonly kind: 'leaf'; readonly op: IROp }
    /** The previous level, read as a table name or a CTE. */
    | { readonly kind: 'level'; readonly level: L }
    /** The two inputs of a join, aliased `l` and `r`. `on` is absent for a cross join. */
    | {
          readonly kind: 'join'
          readonly how: JoinHow
          readonly left: L
          readonly right: L
          readonly on?: IVOp
      }
    /** A semi or anti join: the rows of `left`, aliased `l`, for which a row of `right`, aliased `r`, does (or, if `anti`, does not) match `on`. */
    | {
          readonly kind: 'exists'
          readonly anti: boolean
          readonly left: L
          readonly right: L
          readonly on: IVOp
      }

/** The args of a {@link SqlSelect}. */
export type SqlSelectArgs = {
    readonly input: LevelInput
    readonly filters: readonly IVOp[]
    readonly derives: Exprs
    readonly select?: Exprs
    readonly keys?: Exprs
    readonly aggs?: Exprs
    /** `sort_key` ops. */
    readonly sort: readonly IVOp[]
    readonly limit?: number
    /** The columns of the level's input, which derives that shadow one must list. */
    readonly sourceColumns: readonly string[]
    /** The schema the level produces. */
    readonly schema: Schema
}

const EXPRS = arg.record(arg.vop())
const LEVEL_INPUT = arg.union(
    arg.object({ kind: arg.literal('leaf'), op: arg.rop() }),
    arg.object({ kind: arg.literal('level'), level: arg.rop() }),
    arg.object({
        kind: arg.literal('join'),
        how: arg.literal('inner', 'left', 'right', 'full', 'cross'),
        left: arg.rop(),
        right: arg.rop(),
        on: arg.optional(arg.vop('boolean')),
    }),
    arg.object({
        kind: arg.literal('exists'),
        anti: arg.boolean(),
        left: arg.rop(),
        right: arg.rop(),
        on: arg.vop('boolean'),
    }),
)

/** One SELECT statement. The planner produces these from relational ops. */
export const SqlSelect = defineROp({
    kind: 'sql_select',
    args: arg.object({
        input: LEVEL_INPUT,
        filters: arg.array(arg.vop('boolean')),
        derives: EXPRS,
        select: arg.optional(EXPRS),
        keys: arg.optional(EXPRS),
        aggs: arg.optional(EXPRS),
        sort: arg.array(arg.vop()),
        limit: arg.optional(arg.int()),
        sourceColumns: arg.array(arg.string()),
        schema: arg.schema(),
    }) as ArgSchema<SqlSelectArgs>,
    schema: (args: SqlSelectArgs) => args.schema,
    meta: { description: 'A SELECT statement; produced by the SQL planner' },
})
export type SqlSelectOp = NodeOf<typeof SqlSelect>

/** A level under construction. */
interface Level {
    input: LevelInput<SqlSelectOp>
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
        input: lvl.input,
        filters: lvl.filters,
        derives: Object.fromEntries(lvl.derives),
        sort: lvl.sort ?? [],
        sourceColumns: lvl.sourceColumns,
        schema: lvl.schema,
    }
    if (lvl.select) args.select = Object.fromEntries(lvl.select)
    if (lvl.group) {
        args.keys = Object.fromEntries(lvl.group.keys)
        args.aggs = Object.fromEntries(lvl.group.aggs)
    }
    if (lvl.limit !== undefined) args.limit = lvl.limit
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
            const input: LevelInput<SqlSelectOp> = {
                kind: 'join',
                how: first.args.how,
                left: plan(first.args.left),
                right: plan(first.args.right),
                ...(first.args.on ? { on: first.args.on } : {}),
            }
            return { ...base, input, select: Object.entries(first.args.outputs), sourceColumns: [] }
        }
        case 'semi_join':
        case 'anti_join':
            return {
                ...base,
                input: {
                    kind: 'exists',
                    anti: first.kind === 'anti_join',
                    left: plan(first.args.left),
                    right: plan(first.args.right),
                    on: first.args.on,
                },
                sourceColumns: Object.keys(first.schema),
            }
        default:
            return {
                ...base,
                input: { kind: 'leaf', op: first },
                sourceColumns: Object.keys(first.schema),
            }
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
            input: { kind: 'level', level: toNode(cur) },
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

/**
 * The core relational ops the planner merges into SELECT levels: all but the leaves, since each
 * dialect has a rule for the leaves it can read.
 */
const PLANNED_ROPS = withoutOps(CORE_ROPS, ...CORE_SOURCE_ROPS.kinds)

/** The value ops whose `relation` arg is a whole query, which SQL writes as its own statement. */
const SUBQUERY_KINDS: ReadonlySet<string> = new Set(['scalar_subquery', 'in_subquery'])

/** Plan a relation as its own statement, and every subquery inside it. */
function lowerTree(node: Node): Node {
    return planSubqueries(isROp(node) ? planSql(node) : node)
}

/**
 * `node` with the relation of each subquery in it planned. `rewrite` recurses, so a tree with
 * no subquery, which may be nested too deeply for that, is first checked with an explicit stack.
 */
function planSubqueries(node: Node): Node {
    if (!hasSubquery(node)) return node
    return rewrite(node, n => {
        if (!SUBQUERY_KINDS.has(n.kind)) return undefined
        const args: Record<string, unknown> = {}
        for (const [name, value] of Object.entries(n.args)) {
            if (name === 'relation') {
                const relation = value as IROp
                args[name] = relation.kind === SqlSelect.kind ? relation : lowerTree(relation)
            } else {
                args[name] = isVOp(value) ? planSubqueries(value) : value
            }
        }
        return Object.freeze({ ...n, args }) as Node
    })
}

function hasSubquery(root: Node): boolean {
    const seen = new Set<Node>()
    const stack = [root]
    while (stack.length > 0) {
        const n = stack.pop()!
        if (SUBQUERY_KINDS.has(n.kind)) return true
        if (seen.has(n)) continue
        seen.add(n)
        stack.push(...childNodes(n))
    }
    return false
}

/**
 * The lowering that turns the relational ops of a tree into {@link SqlSelect} nodes,
 * including those of the relations that subqueries hold.
 */
export const sqlPlanner: Lowering<OpKindsOf<typeof PLANNED_ROPS>> = {
    kinds: PLANNED_ROPS.kinds,
    lower: lowerTree,
}
