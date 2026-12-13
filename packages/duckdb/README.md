# @tybis/duckdb

Runs tybis queries on DuckDB, with a client you construct. tybis depends on no client library.

```typescript
import { DuckDBInstance } from '@duckdb/node-api'
import { execute } from '@tybis/core'
import { duckdbEngine, nodeApiDriver } from '@tybis/duckdb'

const conn = await (await DuckDBInstance.create(':memory:')).connect()
const rows = await execute(query, duckdbEngine(nodeApiDriver(conn)))
```

- `nodeApiDriver(conn)`: a `DuckDBConnection` from `@duckdb/node-api`.
- `duckdbEngine(driver, { compiler? })`: compiles with `duckdbSql`, or a compiler extended from it.

For Arrow or other formats, compile with `toSql(query, 'duckdb')` and pass the SQL and params to your client.

Depends on [`@tybis/core`](../core) and [`@tybis/sql`](../sql).
