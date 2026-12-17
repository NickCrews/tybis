import type { SupportCheck, Relation, Schema } from '@tybis/core'
import { compile } from '@tybis/core'
import { duckdbSql } from './dialects/duckdb.js'
import { mysqlSql } from './dialects/mysql.js'
import { postgresSql } from './dialects/postgres.js'
import { sqliteSql } from './dialects/sqlite.js'
import { type CompiledQuery } from './types.js'

export {
    type Param,
    type SqlFragment,
    type Sql,
    type CompiledQuery,
    f,
    joinSql,
    flattenSql,
    param,
} from './types.js'
export {
    type SqlSyntax,
    ANSI_RULES,
    ANSI_SYNTAX,
    SOURCE_ALIAS,
    ansiCompileDtype,
    sqlStringLiteral,
    finalize,
    sqlDialect,
    sqlKit,
} from './compiler.js'
export {
    SqlSelect,
    planSql,
    sqlPlanner,
    type LevelInput,
    type SqlSelectArgs,
    type SqlSelectOp,
} from './plan.js'
export { RawSql, type RawSqlOp } from './ops.js'
export { sqlEngine, type Adapter, type SqlCompiler, type SqlEngine } from './engine.js'
export { decodeRows, decodeCommon, type DecodeValue, type DateMidnight } from './decode.js'
export { duckdbSql, duckdbReadCsv, duckdbReadParquet, duckdbTypeName } from './dialects/duckdb.js'
export { postgresSql } from './dialects/postgres.js'
export { mysqlSql } from './dialects/mysql.js'
export { sqliteSql } from './dialects/sqlite.js'
export { sql } from './vexpr.js'

export const DIALECT_COMPILERS = {
    duckdb: duckdbSql,
    postgres: postgresSql,
    mysql: mysqlSql,
    sqlite: sqliteSql,
} as const
export type Dialect = keyof typeof DIALECT_COMPILERS
export const DIALECTS = Object.keys(DIALECT_COMPILERS) as Dialect[]

/**
 * Compile a {@link Relation} to a SQL string and params. A type error if the dialect cannot
 * compile it, eg a `parquetFile()` for SQLite, which cannot read files.
 */
export function toSql<R extends string, D extends Dialect = 'duckdb'>(
    relation: Relation<Schema, R> & SupportCheck<R, (typeof DIALECT_COMPILERS)[D]>,
    dialect: D = 'duckdb' as D,
): CompiledQuery {
    return compile(relation as Relation<Schema, string>, DIALECT_COMPILERS[dialect])
}
