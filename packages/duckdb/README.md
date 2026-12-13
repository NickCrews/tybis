# @tybis/duckdb

Runs tybis queries on DuckDB, with a client you construct. tybis depends on no client library.

```typescript
import { DuckDBInstance } from '@duckdb/node-api'
import { execute } from '@tybis/core'
import { duckdbEngine, nodeApiAdapter } from '@tybis/duckdb'

const conn = await (await DuckDBInstance.create(':memory:')).connect()
const rows = await execute(query, duckdbEngine(nodeApiAdapter(conn)))
```

- `nodeApiAdapter(conn)`: a `DuckDBConnection` from `@duckdb/node-api`.
- `wasmAdapter(conn)`: a duckdb-wasm connection, the browser's `AsyncDuckDBConnection` or the blocking
  Node build's `DuckDBConnection`. duckdb-wasm returns Apache Arrow tables, which cannot hold DuckDB's
  intervals, so the adapter casts interval columns to text in SQL and decodes the text.
- `duckdbEngine(adapter, { compiler? })`: compiles with `duckdbSql`, or a compiler extended from it.

For Arrow or other formats, compile with `toSql(query, 'duckdb')` and pass the SQL and params to your client.

Depends on [`@tybis/core`](../core) and [`@tybis/sql`](../sql).
