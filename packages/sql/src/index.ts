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
    finalize,
    sqlDialect,
    sqlKit,
} from './compiler.js'
export { SqlSelect, planSql, sqlPlanner, type SqlSelectArgs, type SqlSelectOp } from './plan.js'
export { RawSql, type RawSqlOp } from './ops.js'
export { duckdbSql } from './dialects/duckdb.js'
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

/** Compile a {@link Relation} to a SQL string and params. Every dialect supports the same tokens. */
export function toSql<R extends string>(
    relation: Relation<Schema, R> & SupportCheck<R, typeof duckdbSql>,
    dialect: Dialect = 'duckdb',
): CompiledQuery {
    return compile(relation as Relation<Schema, string>, DIALECT_COMPILERS[dialect])
}
