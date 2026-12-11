import {
    type ROpPlanHandlers,
    type SqlVOp,
    type VOpHandlers,
    type SqlCompiler,
    type QueryLevel,
    JOIN_ALIASES,
    closeLevel,
} from './compiler.js'
import { f, joinSql, param, type Sql } from './types.js'
import { walkVOp, someVOp, type IVOp } from 'tybis'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function infix(self: SqlCompiler, left: SqlVOp, op: string, right: SqlVOp): Sql {
    return f`${self.compileVOp(left)} ${[op]} ${self.compileVOp(right)}`
}

function paren(s: Sql): Sql {
    return f`(${s})`
}

/** Names of the columns that `ops` read. */
function referencedNames(ops: IVOp[]): Set<string> {
    const names = new Set<string>()
    for (const op of ops) {
        walkVOp(op, o => {
            if (o.kind === 'col_ref') names.add((o as unknown as { name: string }).name)
        })
    }
    return names
}

/** Whether any of `ops` reads a column that `level` derives: SQL cannot see those names in the same SELECT. */
function readsDerivedName(level: QueryLevel, ops: IVOp[]): boolean {
    if (level.derives.length === 0) return false
    const names = referencedNames(ops)
    return level.derives.some(([name]) => names.has(name))
}

function hasWindow(ops: IVOp[]): boolean {
    return ops.some(op => someVOp(op, o => o.kind === 'window'))
}

// ---------------------------------------------------------------------------
// VOp handlers — ANSI defaults
// ---------------------------------------------------------------------------

// The explicit return type annotation on the IIFE prevents TS4023/4094 errors
// caused by inferring private/non-exported field types from `tybis`. The
// `satisfies` clause inside enforces exhaustiveness — adding a new
// `SqlVOp` kind without a handler is a compile error here.
export const ANSI_V_HANDLERS: VOpHandlers<SqlCompiler> = {
    // ---- Column reference ----
    col_ref(op) {
        const quote = (name: string) => (this as SqlCompiler)['quoteIdent'](name)
        if (op.side !== undefined) return [`${quote(JOIN_ALIASES[op.side])}.${quote(op.name)}`]
        return [quote(op.name)]
    },

    // ---- Literals ----
    int_literal(op) {
        return [String(op.value)]
    },
    float_literal(op) {
        const v = op.value
        if (Number.isNaN(v)) return [`'NaN'`]
        if (!Number.isFinite(v)) return [v > 0 ? `'Infinity'` : `'-Infinity'`]
        return [String(v)]
    },
    string_literal(op) {
        return [param(op.value)]
    },
    boolean_literal(op) {
        return [op.value ? 'TRUE' : 'FALSE']
    },
    null_literal(_op) {
        return ['NULL']
    },
    timestamp_literal(op) {
        return [param(op.value.toISOString())]
    },
    date_literal(op) {
        return [param(op.value)]
    },
    time_literal(op) {
        return [param(op.value)]
    },
    interval_literal(op) {
        return [param(op.value)]
    },
    uuid_literal(op) {
        return [param(op.value)]
    },

    // ---- Generic ----
    is_null(op) {
        return f`${this.compileVOp(op.operand as SqlVOp)} IS NULL`
    },
    is_not_null(op) {
        return f`${this.compileVOp(op.operand as SqlVOp)} IS NOT NULL`
    },
    coalesce(op) {
        return f`COALESCE(${joinSql(
            op.operands.map(o => this.compileVOp(o as SqlVOp)),
            ', ',
        )})`
    },
    count_star(_op) {
        return ['COUNT(*)']
    },
    count(op) {
        return f`COUNT(${this.compileVOp(op.operand as SqlVOp)})`
    },
    raw_sql(op) {
        return [op.rawSql]
    },

    // ---- Comparison ----
    eq(op) {
        return infix(this, op.left as SqlVOp, '=', op.right as SqlVOp)
    },
    gt(op) {
        return infix(this, op.left as SqlVOp, '>', op.right as SqlVOp)
    },
    ge(op) {
        return infix(this, op.left as SqlVOp, '>=', op.right as SqlVOp)
    },
    lt(op) {
        return infix(this, op.left as SqlVOp, '<', op.right as SqlVOp)
    },
    le(op) {
        return infix(this, op.left as SqlVOp, '<=', op.right as SqlVOp)
    },
    min(op) {
        return f`MIN(${this.compileVOp(op.operand as SqlVOp)})`
    },
    max(op) {
        return f`MAX(${this.compileVOp(op.operand as SqlVOp)})`
    },

    // ---- Boolean logic ----
    not(op) {
        return f`NOT ${paren(this.compileVOp(op.operand as SqlVOp))}`
    },
    and(op) {
        const l = paren(this.compileVOp(op.left as SqlVOp))
        const r = paren(this.compileVOp(op.right as SqlVOp))
        return f`${l} AND ${r}`
    },
    or(op) {
        const l = paren(this.compileVOp(op.left as SqlVOp))
        const r = paren(this.compileVOp(op.right as SqlVOp))
        return f`${l} OR ${r}`
    },

    // ---- Arithmetic ----
    add(op) {
        return paren(infix(this, op.left as SqlVOp, '+', op.right as SqlVOp))
    },
    sub(op) {
        return paren(infix(this, op.left as SqlVOp, '-', op.right as SqlVOp))
    },
    mul(op) {
        return paren(infix(this, op.left as SqlVOp, '*', op.right as SqlVOp))
    },
    div(op) {
        return paren(infix(this, op.left as SqlVOp, '/', op.right as SqlVOp))
    },
    sum(op) {
        return f`SUM(${this.compileVOp(op.operand as SqlVOp)})`
    },
    mean(op) {
        return f`AVG(${this.compileVOp(op.operand as SqlVOp)})`
    },

    // ---- String ----
    upper(op) {
        return f`UPPER(${this.compileVOp(op.operand as SqlVOp)})`
    },
    lower(op) {
        return f`LOWER(${this.compileVOp(op.operand as SqlVOp)})`
    },
    contains(op) {
        return f`POSITION(${this.compileVOp(op.pattern as SqlVOp)} IN ${this.compileVOp(op.operand as SqlVOp)}) > 0`
    },
    starts_with(op) {
        const operand = this.compileVOp(op.operand as SqlVOp)
        const prefix = this.compileVOp(op.prefix as SqlVOp)
        return f`SUBSTRING(${operand} FROM 1 FOR LENGTH(${prefix})) = ${prefix}`
    },
    ends_with(op) {
        const operand = this.compileVOp(op.operand as SqlVOp)
        const suffix = this.compileVOp(op.suffix as SqlVOp)
        return f`SUBSTRING(${operand} FROM LENGTH(${operand}) - LENGTH(${suffix}) + 1) = ${suffix}`
    },

    // ---- Window functions ----
    window(op) {
        const parts: Sql[] = []
        if (op.partitionBy.length > 0) {
            parts.push(
                f`PARTITION BY ${joinSql(
                    op.partitionBy.map(p => this.compileVOp(p as SqlVOp)),
                    ', ',
                )}`,
            )
        }
        if (op.orderBy.length > 0) {
            parts.push(
                f`ORDER BY ${joinSql(
                    op.orderBy.map(s => this.compileSortKey(s)),
                    ', ',
                )}`,
            )
        }
        return f`${this.compileVOp(op.func as SqlVOp)} OVER (${joinSql(parts, ' ')})`
    },
    row_number(_op) {
        return ['ROW_NUMBER()']
    },
    rank(_op) {
        return ['RANK()']
    },
    dense_rank(_op) {
        return ['DENSE_RANK()']
    },

    // ---- Subqueries ----
    scalar_subquery(op) {
        return f`(${this.compileSubquery(op.relation)})`
    },
    in_subquery(op) {
        return f`${this.compileVOp(op.operand as SqlVOp)} IN (${this.compileSubquery(op.relation)})`
    },

    // ---- Temporal ----
    temporal_to_string(op) {
        return f`TO_CHAR(${this.compileVOp(op.operand as SqlVOp)}, ${[param(op.format)]})`
    },
} satisfies VOpHandlers<SqlCompiler>

// ---------------------------------------------------------------------------
// ROp planner handlers — level-boundary rules
// ---------------------------------------------------------------------------

export const ANSI_R_HANDLERS: ROpPlanHandlers<SqlCompiler> = {
    from(_op, _ctx) {
        // Handled inline by SqlCompiler.planROp — the chain head is always FromOp
        // and is consumed before this dispatcher is invoked.
        throw new Error('FromOp must be the first op in the chain')
    },

    join(_op, _ctx) {
        // A join starts a chain, so SqlCompiler.planInto plans it before dispatching.
        throw new Error('JoinOp must be the first op in the chain')
    },

    filter(op, ctx) {
        const lvl = ctx.current
        // WHERE runs before the SELECT list and before LIMIT, so it cannot follow
        // a group, an explicit select, a limit, or read a column derived at this level.
        const condition = op.condition as IVOp
        // A window derived at this level must see the rows before this filter.
        const windowDerived = hasWindow(lvl.derives.map(([, v]) => v as IVOp))
        if (
            lvl.group ||
            lvl.select ||
            lvl.limit !== undefined ||
            windowDerived ||
            readsDerivedName(lvl, [condition])
        ) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.filters.push(op.condition)
    },

    derive(op, ctx) {
        const lvl = ctx.current
        const exprs = op.derivations.map(([, v]: [string, IVOp]) => v)
        // A window computed after a LIMIT must only see the limited rows.
        if (
            lvl.group ||
            lvl.select ||
            readsDerivedName(lvl, exprs) ||
            (lvl.limit !== undefined && hasWindow(exprs))
        ) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        for (const pair of op.derivations) {
            ctx.current.derives.push(pair)
        }
    },

    select(op, ctx) {
        const lvl = ctx.current
        const exprs = op.selections.map(([, v]: [string, IVOp]) => v)
        if (
            lvl.group ||
            lvl.derives.length > 0 ||
            lvl.select ||
            (lvl.limit !== undefined && hasWindow(exprs))
        ) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.select = op.selections.slice()
    },

    group(op, ctx) {
        const lvl = ctx.current
        if (lvl.group || lvl.derives.length > 0 || lvl.select || lvl.limit !== undefined) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.group = {
            keys: op.keys.slice(),
            aggs: op.aggregations.slice(),
        }
    },

    sort(op, ctx) {
        const lvl = ctx.current
        if (lvl.limit !== undefined) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.sort = op.keys.slice()
    },

    take(op, ctx) {
        const lvl = ctx.current
        if (lvl.limit !== undefined) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.limit = op.n
    },
} satisfies ROpPlanHandlers<SqlCompiler>
