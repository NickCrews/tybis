import {
    type BuiltinROp,
    type BuiltinVOp,
    type Compiler,
    type Schema,
    type IROp,
    type JoinOp,
} from 'tybis'

import { RawSqlOp } from './ops.js'

// SortSpec and IVOp aren't re-exported from `tybis` root; use a structural type.
type IVOpLike = { readonly kind: string }
interface SortSpecLike {
    readonly op: IVOpLike
    readonly direction: 'asc' | 'desc'
    readonly nulls?: 'first' | 'last' | undefined
}

/**
 * Full op set the SQL compilers know how to compile: every builtin tybis op
 * plus the SQL-specific {@link RawSqlOp} escape hatch.
 */
export type SqlVOp = BuiltinVOp | RawSqlOp

import { type CompiledQuery, type Param, type Sql, f, joinSql } from './types.js'

// ---------------------------------------------------------------------------
// Handler record types
// ---------------------------------------------------------------------------

/**
 * Handler record keyed by the `kind` discriminator of {@link SqlVOp}.
 *
 * Each handler receives the *full typed op object* — renaming a field on the
 * op class breaks the corresponding handler immediately. Adding a new op kind
 * to {@link SqlVOp} surfaces as a missing-key error wherever the handler
 * record is `satisfies`-checked (see `ANSI_V_HANDLERS`).
 */
export type VOpHandlers<Self> = {
    [K in SqlVOp['kind']]: (this: Self, op: Extract<SqlVOp, { kind: K }>) => Sql
}

/**
 * Handler record keyed by the `kind` discriminator of {@link BuiltinROp}.
 *
 * Each handler is responsible for either merging the incoming op into the
 * current {@link QueryLevel} or closing the level and opening a new one.
 */
export type ROpPlanHandlers<Self> = {
    [K in BuiltinROp['kind']]: (
        this: Self,
        op: Extract<BuiltinROp, { kind: K }>,
        ctx: PlannerCtx,
    ) => void
}

// ---------------------------------------------------------------------------
// Query level / planner context
// ---------------------------------------------------------------------------

/** What a level selects from: a user table, or the CTE of the previous level. */
export type LevelSource = { kind: 'table'; path: readonly string[] } | { kind: 'cte'; name: string }

export interface QueryLevel {
    /** A table or CTE. Ignored when {@link QueryLevel.fromSql} is set. */
    from: LevelSource
    /** A FROM clause body, eg a join of two aliased inputs. */
    fromSql?: Sql
    /** WHERE conditions that are already compiled, eg the EXISTS of a semi join. */
    filterSql?: Sql[]
    /** Schema visible at the start of this level — used for derive-shadow detection. */
    derivesSourceSchema?: Schema
    filters: IVOpLike[]
    derives: [string, IVOpLike][]
    select?: [string, IVOpLike][]
    group?: { keys: [string, IVOpLike][]; aggs: [string, IVOpLike][] }
    sort?: SortSpecLike[]
    limit?: number
}

export interface PlannerCtx {
    /** Already-closed levels, in order. Each becomes a CTE. */
    levels: QueryLevel[]
    /** The level currently being built. */
    current: QueryLevel
    /** Monotonically increasing counter used to mint CTE names. */
    cteCounter: number
}

/** The source of a level whose FROM is set later, or replaced by `fromSql`. */
const PENDING: LevelSource = { kind: 'cte', name: '' }

function newLevel(from: LevelSource, sourceSchema?: Schema): QueryLevel {
    const lvl: QueryLevel = { from, filters: [], derives: [] }
    if (sourceSchema !== undefined) {
        lvl.derivesSourceSchema = sourceSchema
    }
    return lvl
}

/**
 * Close the current level, push it onto the completed list, and start a new
 * level whose `from` is the just-closed level's CTE name.
 */
export function closeLevel(ctx: PlannerCtx, sourceSchema: Schema): string {
    const cteName = `_cte_${ctx.cteCounter++}`
    ctx.levels.push(ctx.current)
    ctx.current = newLevel({ kind: 'cte', name: cteName }, sourceSchema)
    return cteName
}

// ---------------------------------------------------------------------------
// Abstract base compiler
// ---------------------------------------------------------------------------

export abstract class SqlCompiler implements Compiler<Sql, CompiledQuery, SqlVOp, IROp> {
    abstract readonly vHandlers: VOpHandlers<SqlCompiler>
    abstract readonly rHandlers: ROpPlanHandlers<SqlCompiler>

    /** Compile a value op to a {@link Sql} fragment array. */
    compileVOp(op: SqlVOp): Sql {
        // Indexing the handler record reduces precision — cast to the kind-narrowed signature.
        const handler = this.vHandlers[op.kind] as (this: this, op: SqlVOp) => Sql
        if (!handler) throw new Error(`No handler for VOp kind: ${op.kind}`)
        return handler.call(this, op)
    }

    /**
     * Plan an ROp chain into levels, then compile and finalize.
     *
     * Returns a {@link CompiledQuery} so that this method satisfies the public
     * `Compiler<CompiledQuery>` interface.
     */
    compileROp(op: IROp): CompiledQuery {
        const ctx = this.planROp(op as BuiltinROp)
        const sql = this.emitLevels(ctx)
        return this.finalize(sql)
    }

    /**
     * Walk the op chain leaf-first and produce a populated {@link PlannerCtx}.
     */
    protected planROp(rootOp: BuiltinROp): PlannerCtx {
        const ctx: PlannerCtx = {
            levels: [],
            current: newLevel(PENDING),
            cteCounter: 0,
        }
        this.planInto(ctx, rootOp)
        return ctx
    }

    /**
     * Plan `rootOp` into `ctx`: closed levels are appended to `ctx.levels`,
     * and `ctx.current` becomes the level that produces `rootOp`.
     */
    protected planInto(ctx: PlannerCtx, rootOp: BuiltinROp): void {
        // Flatten the chain leaf-first.
        const chain = flattenChain(rootOp)
        const head = chain[0]
        if (head?.kind === 'from') {
            ctx.current = newLevel({ kind: 'table', path: head.path }, head.schema())
        } else if (head?.kind === 'join') {
            ctx.current = this.planJoin(ctx, head)
        } else {
            throw new Error(
                `Expected ROp chain to begin with a FromOp or JoinOp, got: ${head?.kind}`,
            )
        }
        for (let i = 1; i < chain.length; i++) {
            const op = chain[i]!
            const handler = this.rHandlers[op.kind] as (
                this: this,
                op: BuiltinROp,
                ctx: PlannerCtx,
            ) => void
            if (!handler) throw new Error(`No handler for ROp kind: ${op.kind}`)
            handler.call(this, op, ctx)
        }
    }

    /**
     * Plan one input of a join and return what its FROM clause names:
     * the table itself, or a CTE holding the planned relation.
     */
    protected planJoinInput(ctx: PlannerCtx, op: BuiltinROp): Sql {
        if (op.kind === 'from') return [this.compileLevelSource({ kind: 'table', path: op.path })]
        const outer = ctx.current
        this.planInto(ctx, op)
        const cteName = `_cte_${ctx.cteCounter++}`
        ctx.levels.push(ctx.current)
        ctx.current = outer
        return [cteName]
    }

    /** The level that produces a join. Its inputs are aliased `l` and `r`. */
    protected planJoin(ctx: PlannerCtx, op: JoinOp<Schema>): QueryLevel {
        const left = this.planJoinInput(ctx, op.left as BuiltinROp)
        const right = this.planJoinInput(ctx, op.right as BuiltinROp)
        const l = f`${left} AS ${[this.quoteIdent(JOIN_ALIASES.left)]}`
        const r = f`${right} AS ${[this.quoteIdent(JOIN_ALIASES.right)]}`
        const level = newLevel(PENDING, op.schema())
        const on = op.on === undefined ? undefined : this.compileVOp(op.on as SqlVOp)
        switch (op.how) {
            case 'semi':
            case 'anti': {
                const exists = f`EXISTS (SELECT 1 FROM ${r} WHERE ${on!})`
                level.fromSql = l
                level.filterSql = [op.how === 'anti' ? f`NOT ${exists}` : exists]
                return level
            }
            case 'cross':
                level.fromSql = f`${l} CROSS JOIN ${r}`
                break
            default:
                level.fromSql = f`${l} ${[JOIN_KEYWORDS[op.how]]} ${r} ON ${on!}`
        }
        level.select = op.outputs.slice()
        return level
    }

    /** Compile one ORDER BY item. */
    compileSortKey(s: SortSpecLike): Sql {
        const inner = this.compileVOp(s.op as SqlVOp)
        const withDir: Sql = s.direction === 'desc' ? f`${inner} DESC` : inner
        if (s.nulls === 'first') return f`${withDir} NULLS FIRST`
        if (s.nulls === 'last') return f`${withDir} NULLS LAST`
        return withDir
    }

    /** Compile a relation used inside an expression, eg a scalar subquery, without parentheses. */
    compileSubquery(op: IROp): Sql {
        return this.emitLevels(this.planROp(op as BuiltinROp))
    }

    /** Compile a single {@link QueryLevel} into a SELECT statement (no semicolon). */
    protected emitLevel(level: QueryLevel): Sql {
        const parts: Sql[] = []

        // SELECT projection
        let projection: Sql
        if (level.group) {
            const items: Sql[] = []
            for (const [name, op] of level.group.keys) {
                items.push(this.aliasIfNeeded(this.compileVOp(op as SqlVOp), name))
            }
            for (const [name, op] of level.group.aggs) {
                items.push(this.aliasIfNeeded(this.compileVOp(op as SqlVOp), name))
            }
            projection = joinSql(items, ', ')
        } else if (level.select) {
            const items: Sql[] = level.select.map(([name, op]) =>
                this.aliasIfNeeded(this.compileVOp(op as SqlVOp), name),
            )
            projection = joinSql(items, ', ')
        } else if (level.derives.length > 0) {
            // Determine if any derive shadows an existing column → must list explicitly.
            const sourceSchema = level.derivesSourceSchema ?? {}
            const derivedNames = new Set(level.derives.map(([n]) => n))
            const shadows = [...derivedNames].some(n => n in sourceSchema)
            if (shadows && Object.keys(sourceSchema).length > 0) {
                const items: Sql[] = []
                for (const colName of Object.keys(sourceSchema)) {
                    if (derivedNames.has(colName)) continue
                    items.push([this.quoteIdent(colName)])
                }
                for (const [name, op] of level.derives) {
                    items.push(this.aliasIfNeeded(this.compileVOp(op as SqlVOp), name))
                }
                projection = joinSql(items, ', ')
            } else {
                const items: Sql[] = [['*']]
                for (const [name, op] of level.derives) {
                    items.push(this.aliasIfNeeded(this.compileVOp(op as SqlVOp), name))
                }
                projection = joinSql(items, ', ')
            }
        } else {
            projection = ['*']
        }

        parts.push(f`SELECT `)
        parts.push(projection)
        parts.push(f` FROM ${level.fromSql ?? [this.compileLevelSource(level.from)]}`)

        if (level.filters.length > 0 || level.filterSql) {
            const conds: Sql[] = [
                ...(level.filterSql ?? []),
                ...level.filters.map(c => this.compileVOp(c as SqlVOp)),
            ]
            const wrapped: Sql[] = conds.length === 1 ? [conds[0]!] : conds.map(c => f`(${c})`)
            parts.push(f` WHERE `)
            parts.push(joinSql(wrapped, ' AND '))
        }

        if (level.group && level.group.keys.length > 0) {
            const keyExprs: Sql[] = level.group.keys.map(([_, op]) => this.compileVOp(op as SqlVOp))
            parts.push(f` GROUP BY `)
            parts.push(joinSql(keyExprs, ', '))
        }

        if (level.sort && level.sort.length > 0) {
            const items: Sql[] = level.sort.map(s => this.compileSortKey(s))
            parts.push(f` ORDER BY `)
            parts.push(joinSql(items, ', '))
        }

        if (level.limit !== undefined) {
            parts.push(f` LIMIT ${[String(level.limit)]}`)
        }

        return joinSql(parts, '')
    }

    /** Stitch the closed levels and the current level into a final SQL fragment array. */
    protected emitLevels(ctx: PlannerCtx): Sql {
        if (ctx.levels.length === 0) {
            return this.emitLevel(ctx.current)
        }
        const ctes: Sql[] = ctx.levels.map((lvl, i) => {
            const inner = this.emitLevel(lvl)
            return f`${[`_cte_${i}`]} AS (${inner})`
        })
        const head: Sql = [`WITH `, ...joinSql(ctes, ', ')]
        const tail = this.emitLevel(ctx.current)
        return [...head, ' ', ...tail]
    }

    /** Emit a table as dot-joined quoted identifiers, or a CTE by its bare name. */
    protected compileLevelSource(source: LevelSource): string {
        if (source.kind === 'cte') return source.name
        return source.path.map(part => this.quoteIdent(part)).join('.')
    }

    /**
     * Wrap an expression as `expr AS alias` when the expression isn't already a
     * bare reference to that same identifier. Avoids redundant `name AS name`.
     */
    protected aliasIfNeeded(expr: Sql, alias: string): Sql {
        if (
            expr.length === 1 &&
            typeof expr[0] === 'string' &&
            expr[0] === this.quoteIdent(alias)
        ) {
            return expr
        }
        return f`${expr} AS ${[this.quoteIdent(alias)]}`
    }

    /** Default placeholder style: `$1, $2, …` (postgres). Override per dialect. */
    protected placeholder(n: number): string {
        return `$${n}`
    }

    /** Default identifier quoting: ANSI double-quotes. Override per dialect. */
    protected quoteIdent(name: string): string {
        return `"${name.replace(/"/g, '""')}"`
    }

    /** Collapse a {@link Sql} fragment array into a finished {@link CompiledQuery}. */
    protected finalize(sql: Sql): CompiledQuery {
        const params: unknown[] = []
        let out = ''
        for (const frag of sql) {
            if (typeof frag === 'string') {
                out += frag
            } else {
                params.push((frag as Param).value)
                out += this.placeholder(params.length)
            }
        }
        return { sql: out, params }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The table aliases of the two inputs of a join, which side-tagged column references use. */
export const JOIN_ALIASES = { left: 'l', right: 'r' } as const

const JOIN_KEYWORDS = {
    inner: 'INNER JOIN',
    left: 'LEFT JOIN',
    right: 'RIGHT JOIN',
    full: 'FULL JOIN',
} as const

/** Walk a chained ROp leaf-first; returns ops in [leaf, …, root] order. */
function flattenChain(rootOp: BuiltinROp): BuiltinROp[] {
    const out: BuiltinROp[] = []
    let cur: BuiltinROp | undefined = rootOp
    while (cur) {
        out.push(cur)
        // A join has two inputs, so it starts a chain; SqlCompiler.planJoin plans its inputs.
        if (cur.kind === 'from' || cur.kind === 'join') break
        // All non-from ROps have a `source` field of type IROp.
        cur = (cur as unknown as { source: BuiltinROp }).source
    }
    out.reverse()
    return out
}
