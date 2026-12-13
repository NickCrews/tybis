# @tybis/sqlite

Runs tybis queries on SQLite, with a client you construct. tybis depends on no client library.

```typescript
import { DatabaseSync } from 'node:sqlite'
import { execute } from '@tybis/core'
import { sqliteEngine, syncPrepareDriver } from '@tybis/sqlite'

const engine = sqliteEngine(syncPrepareDriver(new DatabaseSync(':memory:')))
const rows = await execute(query, engine)
```

- `syncPrepareDriver(db)`: any client whose statements have a synchronous `all(...params)`: `node:sqlite`,
  better-sqlite3 and bun:sqlite.
- `libsqlDriver(client)`: `@libsql/client`.
- `sqliteEngine(driver, { compiler? })`: compiles with `sqliteSql`, or a compiler extended from it.

SQLite has no boolean, date, time or interval types, so `decodeSqlite` decodes by each column's dtype.
Shifting a date by months needs SQLite 3.46 or later; `@libsql/client` bundles 3.45.

Depends on [`@tybis/core`](../core) and [`@tybis/sql`](../sql).
