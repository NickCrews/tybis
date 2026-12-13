# tybis-sql-compiler

Compiles tybis relations to SQL for DuckDB, Postgres, MySQL and SQLite.

```typescript
import { toSql } from 'tybis-sql-compiler'

toSql(query) // DuckDB: { sql, params }
toSql(query, 'postgres') // or 'mysql', 'sqlite'
```

`toSql` returns the SQL text and the parameter values separately; it does not run the query.
A query that uses an op or data type the dialect can't compile is a type error.

The package also exports:

- `duckdbSql`, `postgresSql`, `mysqlSql` and `sqliteSql`, the per-dialect compilers,
  for use with `compile` and `canCompile` from `tybis`.
- `sqlDialect` and `sqlKit`, for building a compiler for another dialect.
- `sql(rawSql, dtype, dshape)`, an escape hatch that embeds a raw SQL expression.
  The dtype and dshape are only used for type checking, so a wrong one compiles but fails or
  gives wrong results when run.
- `RawSql`, the op behind `sql()`, also exported from `tybis-sql-compiler/ops`.

Depends on [`tybis`](../tybis).
