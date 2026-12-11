import { type DataType, type Schema } from 'tybis'
import {
    type ROpPlanHandlers,
    type SourceHandlers,
    type SqlVOp,
    type VOpHandlers,
    type SqlCompiler,
    closeLevel,
} from './compiler.js'
import { f, joinSql, param, type Sql } from './types.js'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function infix(self: SqlCompiler, left: SqlVOp, op: string, right: SqlVOp): Sql {
    return f`${self.compileVOp(left)} ${[op]} ${self.compileVOp(right)}`
}

function paren(s: Sql): Sql {
    return f`(${s})`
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
        return [(this as SqlCompiler)['quoteIdent'](op.name)]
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

    // ---- Temporal ----
    temporal_to_string(op) {
        return f`TO_CHAR(${this.compileVOp(op.operand as SqlVOp)}, ${[param(op.format)]})`
    },
} satisfies VOpHandlers<SqlCompiler>

// ---------------------------------------------------------------------------
// ROp planner handlers — level-boundary rules
// ---------------------------------------------------------------------------

export const ANSI_R_HANDLERS: ROpPlanHandlers<SqlCompiler> = {
    filter(op, ctx) {
        const lvl = ctx.current
        // Boundary: filter cannot follow group or an explicit select.
        if (lvl.group || lvl.select) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.filters.push(op.condition)
    },

    derive(op, ctx) {
        const lvl = ctx.current
        if (lvl.group || lvl.select) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        for (const pair of op.derivations) {
            ctx.current.derives.push(pair)
        }
    },

    select(op, ctx) {
        const lvl = ctx.current
        if (lvl.group || lvl.derives.length > 0 || lvl.select) {
            const sourceSchema = op.source.schema()
            closeLevel(ctx, sourceSchema)
        }
        ctx.current.select = op.selections.slice()
    },

    group(op, ctx) {
        const lvl = ctx.current
        if (lvl.group || lvl.derives.length > 0 || lvl.select) {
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

// ---------------------------------------------------------------------------
// Source handlers — what the first level selects from
// ---------------------------------------------------------------------------

/** Alias given to a source emitted as a subquery or table function. */
export const SOURCE_ALIAS = '_src'

export const ANSI_SOURCE_HANDLERS: SourceHandlers<SqlCompiler> = {
    from(op) {
        return { kind: 'table', path: op.path }
    },

    unbound(op) {
        const columns = Object.keys(op.schema()).join(', ')
        throw new Error(
            `Cannot compile a relation() placeholder (columns: ${columns}). ` +
                `Use replace(rel, [[placeholder, source]]) to say where its rows come from.`,
        )
    },

    mem_table(op) {
        const quote = (name: string) => (this as SqlCompiler)['quoteIdent'](name)
        const castTypeName = (dtype: DataType) => (this as SqlCompiler)['castTypeName'](dtype)
        let selects: Sql[]
        if (op.rows.length === 0) {
            // A zero-row relation that still has the right column names.
            const items = op.columns.map(name => [`NULL AS ${quote(name)}`])
            selects = [f`SELECT ${joinSql(items, ', ')} LIMIT 0`]
        } else {
            selects = op.literalRows().map((row, i) => {
                const items: Sql[] = row.map((cell, j) => {
                    const value = this.compileVOp(cell as SqlVOp)
                    // Column names come from the first SELECT of a UNION ALL.
                    return i === 0 ? f`${value} AS ${[quote(op.columns[j]!)]}` : value
                })
                return f`SELECT ${joinSql(items, ', ')}`
            })
        }
        const rows: Sql = f`(${joinSql(selects, ' UNION ALL ')})`

        // The SQL literals only say a value is a string, a number or NULL, eg a date
        // arrives as a string. Cast each column to its dtype after the UNION ALL,
        // since a UNION ALL of a DATE and a string can resolve to a string.
        const sch: Schema = op.schema()
        const typeNames = op.columns.map(name => castTypeName(sch[name]!))
        if (typeNames.every(t => t === undefined)) {
            return { kind: 'expr', sql: rows, alias: SOURCE_ALIAS }
        }
        const items: Sql[] = op.columns.map((name, j) => {
            const typeName = typeNames[j]
            return typeName === undefined
                ? [quote(name)]
                : [`CAST(${quote(name)} AS ${typeName}) AS ${quote(name)}`]
        })
        return {
            kind: 'expr',
            sql: f`(SELECT ${joinSql(items, ', ')} FROM ${rows} AS _rows)`,
            alias: SOURCE_ALIAS,
        }
    },

    csv_file(_op) {
        throw cannotReadFiles(this, 'CSV', 'csvFile()')
    },

    parquet_file(_op) {
        throw cannotReadFiles(this, 'Parquet', 'parquetFile()')
    },
} satisfies SourceHandlers<SqlCompiler>

function cannotReadFiles(compiler: SqlCompiler, format: string, fn: string): Error {
    return new Error(
        `${compiler.constructor.name} cannot read ${format} files; replace the ${fn} with a table, or use a dialect that reads files, eg DuckDB`,
    )
}

/** Quote a string as a SQL string literal, doubling single quotes. */
export function sqlStringLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`
}

/**
 * DuckDB SQL that reads the schema's columns from a Parquet file, each cast to its dtype:
 * `SELECT CAST("a" AS INTEGER) AS "a", ... FROM read_parquet('path')`.
 * Naming the columns makes DuckDB fail if one is missing, and ignore any others.
 */
export function duckDbReadParquet(path: string, sch: Schema): string {
    const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
    // Qualify each column with the file's alias, so a column missing from the file
    // is reported as not found, instead of as a reference to its own output alias.
    const items = Object.entries(sch).map(([name, dtype]) => {
        const col = `_file.${quote(name)}`
        return dtype.typecode === 'null'
            ? `${col} AS ${quote(name)}`
            : `CAST(${col} AS ${duckDbTypeName(dtype)}) AS ${quote(name)}`
    })
    return `SELECT ${items.join(', ')} FROM read_parquet(${sqlStringLiteral(path)}) AS _file`
}

/** The DuckDB name for a tybis dtype, eg for `CAST` or `read_csv(columns = ...)`. */
export function duckDbTypeName(dtype: DataType): string {
    switch (dtype.typecode) {
        case 'string':
            return 'VARCHAR'
        case 'boolean':
            return 'BOOLEAN'
        case 'int':
            return { 8: 'TINYINT', 16: 'SMALLINT', 32: 'INTEGER', 64: 'BIGINT' }[dtype.size]
        case 'float':
            if (dtype.size === 32) return 'FLOAT'
            if (dtype.size === 64) return 'DOUBLE'
            throw new Error(`DuckDB has no float${dtype.size} type`)
        case 'date':
            return 'DATE'
        case 'time':
            return 'TIME'
        case 'timestamp':
            return 'TIMESTAMP'
        case 'interval':
            return 'INTERVAL'
        case 'uuid':
            return 'UUID'
        case 'null':
            throw new Error('DuckDB cannot declare a column of dtype null')
        case 'custom':
            throw new Error('DuckDB cannot declare a column of a custom dtype')
    }
}
