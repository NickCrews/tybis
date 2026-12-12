# u8: Tooling: introspection and generated docs

The playground needs to show which operations each backend offers, and to grey out a
query that a backend cannot run. The docs site needs an op reference.

## Success criteria

1. At runtime, list the op kinds a compiler supports, for a menu. DuckDB's list includes
   `upper`. A compiler extended with `@stats` glue also lists `@stats/cov`.
2. At type level, get the union of kinds a compiler supports.
3. At type level, get the kinds a tree uses, without running anything.
4. At runtime, `supports(compiler, tree)` answers with a boolean, without throwing: true
   for the u2 predicate on DuckDB, false on SQLite.
5. Op metadata lives on the op definition. A docs generator lists every core and
   `@stats` op with its description, from the definitions alone. The entry for `cov`
   reads `Population covariance`.
