import {
    type ROpPlanHandlers,
    type SqlVOp,
    type VOpHandlers,
    type SqlCompiler,
    type QueryLevel,
    closeLevel,
} from './compiler.js'
import { f, param, type Sql } from './types.js'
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
            if (o.kind === 'col_ref') names.add(o.params['name'] as string)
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
        return [(this as SqlCompiler)['quoteIdent'](op.params.name)]
    },

    // ---- Literals ----
    int_literal(op) {
        return [String(op.params.value)]
    },
    float_literal(op) {
        const v = op.params.value
        if (Number.isNaN(v)) return [`'NaN'`]
        if (!Number.isFinite(v)) return [v > 0 ? `'Infinity'` : `'-Infinity'`]
        return [String(v)]
    },
    string_literal(op) {
        return [param(op.params.value)]
    },
    boolean_literal(op) {
        return [op.params.value ? 'TRUE' : 'FALSE']
    },
    null_literal(_op) {
        return ['NULL']
    },
    timestamp_literal(op) {
        return [param(op.params.value)]
    },
    date_literal(op) {
        return [param(op.params.value)]
    },
    time_literal(op) {
        return [param(op.params.value)]
    },
    interval_literal(op) {
        return [param(op.params.value)]
    },
    uuid_literal(op) {
        return [param(op.params.value)]
    },

    // ---- Generic ----
    is_null(op) {
        return f`${this.compileVOp(op.args.operand as SqlVOp)} IS NULL`
    },
    is_not_null(op) {
        return f`${this.compileVOp(op.args.operand as SqlVOp)} IS NOT NULL`
    },
    count_star(_op) {
        return ['COUNT(*)']
    },
    count(op) {
        return f`COUNT(${this.compileVOp(op.args.operand as SqlVOp)})`
    },
    raw_sql(op) {
        return [op.params.rawSql]
    },

    // ---- Comparison ----
    eq(op) {
        return infix(this, op.args.left as SqlVOp, '=', op.args.right as SqlVOp)
    },
    gt(op) {
        return infix(this, op.args.left as SqlVOp, '>', op.args.right as SqlVOp)
    },
    ge(op) {
        return infix(this, op.args.left as SqlVOp, '>=', op.args.right as SqlVOp)
    },
    lt(op) {
        return infix(this, op.args.left as SqlVOp, '<', op.args.right as SqlVOp)
    },
    le(op) {
        return infix(this, op.args.left as SqlVOp, '<=', op.args.right as SqlVOp)
    },
    min(op) {
        return f`MIN(${this.compileVOp(op.args.operand as SqlVOp)})`
    },
    max(op) {
        return f`MAX(${this.compileVOp(op.args.operand as SqlVOp)})`
    },

    // ---- Boolean logic ----
    not(op) {
        return f`NOT ${paren(this.compileVOp(op.args.operand as SqlVOp))}`
    },
    and(op) {
        const l = paren(this.compileVOp(op.args.left as SqlVOp))
        const r = paren(this.compileVOp(op.args.right as SqlVOp))
        return f`${l} AND ${r}`
    },
    or(op) {
        const l = paren(this.compileVOp(op.args.left as SqlVOp))
        const r = paren(this.compileVOp(op.args.right as SqlVOp))
        return f`${l} OR ${r}`
    },

    // ---- Arithmetic ----
    add(op) {
        return paren(infix(this, op.args.left as SqlVOp, '+', op.args.right as SqlVOp))
    },
    sub(op) {
        return paren(infix(this, op.args.left as SqlVOp, '-', op.args.right as SqlVOp))
    },
    mul(op) {
        return paren(infix(this, op.args.left as SqlVOp, '*', op.args.right as SqlVOp))
    },
    div(op) {
        return paren(infix(this, op.args.left as SqlVOp, '/', op.args.right as SqlVOp))
    },
    sum(op) {
        return f`SUM(${this.compileVOp(op.args.operand as SqlVOp)})`
    },
    mean(op) {
        return f`AVG(${this.compileVOp(op.args.operand as SqlVOp)})`
    },

    // ---- String ----
    upper(op) {
        return f`UPPER(${this.compileVOp(op.args.operand as SqlVOp)})`
    },
    lower(op) {
        return f`LOWER(${this.compileVOp(op.args.operand as SqlVOp)})`
    },
    contains(op) {
        return f`POSITION(${this.compileVOp(op.args.pattern as SqlVOp)} IN ${this.compileVOp(op.args.operand as SqlVOp)}) > 0`
    },
    starts_with(op) {
        const operand = this.compileVOp(op.args.operand as SqlVOp)
        const prefix = this.compileVOp(op.args.prefix as SqlVOp)
        return f`SUBSTRING(${operand} FROM 1 FOR LENGTH(${prefix})) = ${prefix}`
    },
    ends_with(op) {
        const operand = this.compileVOp(op.args.operand as SqlVOp)
        const suffix = this.compileVOp(op.args.suffix as SqlVOp)
        return f`SUBSTRING(${operand} FROM LENGTH(${operand}) - LENGTH(${suffix}) + 1) = ${suffix}`
    },

    // ---- Sort keys ----
    sort_key(op) {
        const inner = this.compileVOp(op.args.operand as SqlVOp)
        const withDir: Sql = op.params.direction === 'desc' ? f`${inner} DESC` : inner
        if (op.params.nulls === 'first') return f`${withDir} NULLS FIRST`
        if (op.params.nulls === 'last') return f`${withDir} NULLS LAST`
        return withDir
    },

    // ---- Temporal ----
    temporal_to_string(op) {
        return f`TO_CHAR(${this.compileVOp(op.args.operand as SqlVOp)}, ${[param(op.params.format)]})`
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

    filter(op, ctx) {
        const lvl = ctx.current
        // WHERE runs before the SELECT list and before LIMIT, so it cannot follow
        // a group, an explicit select, a limit, or read a column derived at this level.
        const condition = op.args.condition
        if (
            lvl.group ||
            lvl.select ||
            lvl.limit !== undefined ||
            readsDerivedName(lvl, [condition])
        ) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.filters.push(op.args.condition)
    },

    derive(op, ctx) {
        const lvl = ctx.current
        const exprs = Object.values(op.args.exprs)
        // A window computed after a LIMIT must only see the limited rows.
        if (
            lvl.group ||
            lvl.select ||
            readsDerivedName(lvl, exprs) ||
            (lvl.limit !== undefined && hasWindow(exprs))
        ) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        for (const pair of Object.entries(op.args.exprs)) {
            ctx.current.derives.push(pair)
        }
    },

    select(op, ctx) {
        const lvl = ctx.current
        const exprs = Object.values(op.args.exprs)
        if (
            lvl.group ||
            lvl.derives.length > 0 ||
            lvl.select ||
            (lvl.limit !== undefined && hasWindow(exprs))
        ) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.select = Object.entries(op.args.exprs)
    },

    group(op, ctx) {
        const lvl = ctx.current
        if (lvl.group || lvl.derives.length > 0 || lvl.select || lvl.limit !== undefined) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.group = {
            keys: Object.entries(op.args.keys),
            aggs: Object.entries(op.args.aggs),
        }
    },

    sort(op, ctx) {
        const lvl = ctx.current
        if (lvl.limit !== undefined) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.sort = op.args.keys.slice()
    },

    take(op, ctx) {
        const lvl = ctx.current
        if (lvl.limit !== undefined) {
            const sourceSchema = op.args.source.schema
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.limit = op.params.n
    },
} satisfies ROpPlanHandlers<SqlCompiler>
