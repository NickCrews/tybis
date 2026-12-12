# u2: Dialect gating of an unsupported dtype

SQLite has no timestamp type. A query that compares a timestamp column against a
timestamp literal must not silently compile for SQLite, where it would compare
strings.

Starting from the `events` table:

1. filter with `at > 2026-01-01T00:00:00`, combined with 16 further `id > 0`
   conditions using `and`, so the timestamp comparison sits 17 levels below the root
   of the filter expression,
2. group by `kind` and aggregate `n = count()`.

## Success criteria

- Compiling for DuckDB works and returns the rows in `fixtures.ts`.
- Compiling the same query for SQLite is a **type error**, whose message (as printed by
  `tsc`, not only on hover) names the timestamp as the problem.
- The predicate on its own, compiled as an expression for SQLite, is also a type
  error. There the timestamp comparison is 17 levels below the root, with no table
  schema nearby to give it away. The check must not depend on depth.
- Forcing the call past the type checker fails at runtime with the same message,
  before any SQL is sent.
