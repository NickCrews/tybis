# @tybis/postgres

Runs tybis queries on Postgres, with a client you construct. tybis depends on no client library.

```typescript
import { PGlite } from '@electric-sql/pglite'
import { execute } from '@tybis/core'
import { pgliteDriver, postgresEngine } from '@tybis/postgres'

const rows = await execute(query, postgresEngine(pgliteDriver(new PGlite())))
```

- `pgliteDriver(db)`: a `PGlite` database.
- `pgDriver(client)`: a `Client` or `Pool` from `pg`. It has the same shape as a PGlite database, but `pg`
  returns dates at local midnight, so use the driver that matches the client.
- `postgresJsDriver(sql)`: the `sql` function of postgres.js.
- `postgresEngine(driver, { compiler? })`: compiles with `postgresSql`, or a compiler extended from it.

Depends on [`@tybis/core`](../core) and [`@tybis/sql`](../sql).
