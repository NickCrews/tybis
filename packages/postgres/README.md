# @tybis/postgres

Runs tybis queries on Postgres, with a client you construct. tybis depends on no client library.

```typescript
import { PGlite } from '@electric-sql/pglite'
import { execute } from '@tybis/core'
import { pgliteAdapter, postgresEngine } from '@tybis/postgres'

const rows = await execute(query, postgresEngine(pgliteAdapter(new PGlite())))
```

- `pgliteAdapter(db)`: a `PGlite` database.
- `pgAdapter(client)`: a `Client` or `Pool` from `pg`. It has the same shape as a PGlite database, but `pg`
  returns dates at local midnight, so use the adapter that matches the client.
- `postgresJsAdapter(sql)`: the `sql` function of postgres.js.
- `neonHttpAdapter(sql)`: the `sql` function from `neon()` in `@neondatabase/serverless`, which queries
  Neon over HTTP.
- `postgresEngine(adapter, { compiler? })`: compiles with `postgresSql`, or a compiler extended from it.

Depends on [`@tybis/core`](../core) and [`@tybis/sql`](../sql).
