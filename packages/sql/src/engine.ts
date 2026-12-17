import {
    compile,
    isROp,
    rootNode,
    supports,
    type Compilable,
    type Compiler,
    type Engine,
    type IROp,
    type Schema,
    type SupportedOf,
    type TablePath,
} from '@tybis/core'
import type { SqlSyntax } from './compiler.js'
import type { CompiledQuery, Sql } from './types.js'

/** A compiler built with `sqlKit`, such as `duckdbSql` or one derived from it with `extend`. */
export type SqlCompiler<S extends string = string> = Compiler<
    string,
    S,
    Sql,
    SqlSyntax,
    CompiledQuery
>

/**
 * Adapts one database client library (the adapter, such as `pg` or `@duckdb/node-api`) to the
 * interface a {@link SqlEngine} runs SQL through. Each engine package exports functions that
 * make one from a client the user constructs, eg `pgliteAdapter(new PGlite())`. To use another
 * client, implement this interface.
 */
export interface Adapter {
    /** The client library, eg `'pglite'`. Engines append it to their name: `'postgres/pglite'`. */
    readonly name: string
    /**
     * Run `sql` with `params`, and decode each column that `schema` lists to the JS type of
     * its dtype. Columns stay in the order the database returned them. A statement that
     * returns no rows, such as `CREATE TABLE`, resolves to `[]`.
     */
    query(sql: string, params: unknown[], schema: Schema): Promise<Record<string, unknown>[]>
}

/** An engine that compiles queries to SQL and runs them with an {@link Adapter}. */
export interface SqlEngine<S extends string = string> extends Engine<S> {
    readonly compiler: SqlCompiler
    readonly adapter: Adapter
    /**
     * Create the table `path` and fill it with the rows of `rows`, a `memTable()`. The column
     * types are the dialect's `compileDtype`, the same types the `mem_table` rule casts to.
     *
     * Two statements, `CREATE TABLE` then `INSERT INTO ... SELECT`, rather than
     * `CREATE TABLE ... AS SELECT`, because Postgres takes parameters only in SELECT, INSERT,
     * UPDATE, DELETE, MERGE and VALUES statements.
     */
    loadTable(path: string | TablePath, rows: Compilable): Promise<void>
}

/**
 * An engine that compiles each query with `compiler` and runs it with `adapter`. It supports
 * what `compiler` supports, so a query the compiler cannot compile is a type error in
 * `execute`.
 *
 * @example
 * ```ts
 * const engine = sqlEngine({ name: 'mydialect/duckdb', compiler: myDialectSql, adapter: nodeApiAdapter(conn) })
 * ```
 */
export function sqlEngine<C extends SqlCompiler>(opts: {
    name: string
    compiler: C
    adapter: Adapter
}): SqlEngine<SupportedOf<C>> {
    const { name, compiler, adapter } = opts
    const relationOf = (query: Compilable): IROp => {
        const root = rootNode(query)
        if (!isROp(root)) throw new Error(`${name} runs relations, not a ${root.kind} expression`)
        return root
    }
    return {
        name,
        compiler,
        adapter,
        supports: query => isROp(rootNode(query)) && supports(query, compiler),
        async run(query) {
            const root = relationOf(query)
            const { sql, params } = compile(root, compiler)
            const rows = await adapter.query(sql, params, root.schema)
            checkColumns(rows, root.schema, name)
            return rows
        },
        async loadTable(path, rows) {
            const root = relationOf(rows)
            if (root.kind !== 'mem_table') {
                throw new Error(`loadTable takes a memTable(), got a ${root.kind} relation`)
            }
            const { quoteIdent, compileDtype } = compiler.options
            const table = (typeof path === 'string' ? [path] : path).map(quoteIdent).join('.')
            const columns = Object.entries(root.schema).map(
                ([col, dtype]) => `${quoteIdent(col)} ${compileDtype(dtype)}`,
            )
            await adapter.query(`CREATE TABLE ${table} (${columns.join(', ')})`, [], {})
            const { sql, params } = compile(root, compiler)
            await adapter.query(`INSERT INTO ${table} ${sql}`, params, {})
        },
    }
}

/**
 * Throws unless the rows have exactly the schema's columns, in the schema's order. A client
 * gives every row of a result the same columns, so the first row stands for all of them.
 */
function checkColumns(rows: readonly Record<string, unknown>[], schema: Schema, name: string) {
    if (rows.length === 0) return
    const expected = Object.keys(schema)
    const got = Object.keys(rows[0]!)
    if (got.length !== expected.length || got.some((col, i) => col !== expected[i])) {
        throw new Error(
            `${name} returned columns [${got.join(', ')}], expected [${expected.join(', ')}]`,
        )
    }
}
