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
    type TablePath,
} from 'tybis'

type Exprs = { readonly [name: string]: IVOp }

/** The args of a {@link SqlSelect}. */
export type SqlSelectArgs = {
    /** The previous level, which the emitter writes as a CTE. Absent when reading a table. */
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
    /** The table read, when there is no `source`. */
    readonly table?: TablePath
    /**
     * A relational op with no input relation that the planner does not handle itself,
     * eg a `mem_table` or `parquet_file`. The dialect's rule for it emits the FROM item.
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
    table?: TablePath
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
    if (lvl.table) args.table = lvl.table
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

const HEADS = new Set(['from', 'join', 'semi_join', 'anti_join'])

/**
 * Relational ops from the head of the chain to `root`. The head is a table, a join, or a
 * leaf: an op with no `source` relation, eg a `mem_table`.
 */
function flattenChain(root: BuiltinROp): BuiltinROp[] {
    const out: BuiltinROp[] = []
    let cur: BuiltinROp | undefined = root
    while (cur) {
        out.push(cur)
        if (HEADS.has(cur.kind)) break
        const source: unknown = (cur.args as { source?: unknown }).source
        cur = isROp(source) ? (source as BuiltinROp) : undefined
    }
    return out.reverse()
}

/** The first level of a chain, from its head. */
function headLevel(head: BuiltinROp): Level {
    const base = { filters: [], derives: [], schema: head.schema }
    switch (head.kind) {
        case 'from':
            return { ...base, table: head.args.path, sourceColumns: Object.keys(head.schema) }
        case 'join': {
            const join: NonNullable<Level['join']> = {
                how: head.args.how,
                left: planSql(head.args.left),
                right: planSql(head.args.right),
            }
            if (head.args.on) join.on = head.args.on
            return { ...base, join, select: Object.entries(head.args.outputs), sourceColumns: [] }
        }
        case 'semi_join':
        case 'anti_join':
            return {
                ...base,
                source: planSql(head.args.left),
                exists: {
                    kind: head.kind === 'semi_join' ? 'semi' : 'anti',
                    right: planSql(head.args.right),
                    on: head.args.on,
                },
                sourceColumns: Object.keys(head.schema),
            }
        default:
            // A leaf the planner knows nothing about: the dialect's rule for it emits the
            // FROM item, and a dialect without one cannot compile it.
            return { ...base, leaf: head, sourceColumns: Object.keys(head.schema) }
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
 * Merge a chain of relational ops into SELECT levels. An op starts a new level when SQL
 * cannot express it in the current one, eg a filter after a group or a limit.
 */
export function planSql(root: IROp): SqlSelectOp {
    const chain = flattenChain(root as BuiltinROp)
    let cur: Level = headLevel(chain[0]!)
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
    for (const op of chain.slice(1)) {
        switch (op.kind) {
            case 'from':
            case 'unbound':
            case 'mem_table':
            case 'csv_file':
            case 'parquet_file':
            case 'join':
            case 'semi_join':
            case 'anti_join':
                throw new Error(`${op.kind} must begin a chain`)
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

const RELATIONAL_KINDS = [
    'from',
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
