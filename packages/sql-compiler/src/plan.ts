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
    type TablePath,
} from 'tybis'

type Exprs = { readonly [name: string]: IVOp }

/** The child slots of a {@link SqlSelect}. */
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
}

/** The params of a {@link SqlSelect}. */
export type SqlSelectParams = {
    /** The table read, when there is no `source`. */
    readonly table?: TablePath
    readonly limit?: number
    /** The columns of the level's input, which derives that shadow one must list. */
    readonly sourceColumns: readonly string[]
    /** The schema the level produces. */
    readonly schema: Schema
}

/** One SELECT statement. The planner produces these from relational ops. */
export const SqlSelect = defineROp({
    kind: 'sql_select',
    schema: (_args: SqlSelectArgs, params: SqlSelectParams) => params.schema,
    meta: { description: 'A SELECT statement; produced by the SQL planner' },
})
export type SqlSelectOp = NodeOf<typeof SqlSelect>

/** A level under construction. */
interface Level {
    source?: SqlSelectOp
    table?: TablePath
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
    }
    if (lvl.source) args.source = lvl.source
    if (lvl.select) args.select = Object.fromEntries(lvl.select)
    if (lvl.group) {
        args.keys = Object.fromEntries(lvl.group.keys)
        args.aggs = Object.fromEntries(lvl.group.aggs)
    }
    const params: { -readonly [K in keyof SqlSelectParams]: SqlSelectParams[K] } = {
        sourceColumns: lvl.sourceColumns,
        schema: lvl.schema,
    }
    if (lvl.table) params.table = lvl.table
    if (lvl.limit !== undefined) params.limit = lvl.limit
    return SqlSelect.make(args, params)
}

/** Names of the columns that `ops` read. */
function referencedNames(ops: IVOp[]): Set<string> {
    const names = new Set<string>()
    for (const op of ops) {
        walkVOp(op, o => {
            if (o.kind === 'col_ref') names.add(o.params['name'] as string)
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

/** Relational ops in [leaf, …, root] order. */
function flattenChain(root: BuiltinROp): BuiltinROp[] {
    const out: BuiltinROp[] = []
    let cur: BuiltinROp | undefined = root
    while (cur) {
        out.push(cur)
        if (cur.kind === 'from') break
        cur = cur.args.source as BuiltinROp
    }
    return out.reverse()
}

/**
 * Merge a chain of relational ops into SELECT levels. An op starts a new level when SQL
 * cannot express it in the current one, eg a filter after a group or a limit.
 */
export function planSql(root: IROp): SqlSelectOp {
    const chain = flattenChain(root as BuiltinROp)
    const head = chain[0]
    if (!head || head.kind !== 'from') {
        throw new Error(`Expected the relational ops to begin with from, got: ${head?.kind}`)
    }
    let cur: Level = {
        table: head.params.path,
        sourceColumns: Object.keys(head.schema),
        filters: [],
        derives: [],
        schema: head.schema,
    }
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
                throw new Error('from must be the first relational op')
            case 'filter': {
                // WHERE runs before the SELECT list and before LIMIT, so it cannot follow
                // a group, an explicit select, a limit, or read a column derived at this level.
                const condition = op.args.condition
                if (
                    cur.group ||
                    cur.select ||
                    cur.limit !== undefined ||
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
                cur.limit = op.params.n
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
