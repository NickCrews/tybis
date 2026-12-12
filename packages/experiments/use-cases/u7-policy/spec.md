# u7: A determinism policy for materialized views

A team materializes some queries as tables, and those must be reproducible. Core ships
`random()`. A 3rd-party package `@acme` ships `uuid()`. Both are nondeterministic, and
each says so where the op is defined.

The end user writes `materialize(name, query)`, which returns the
`CREATE TABLE name AS ...` statement for DuckDB, and must refuse nondeterministic queries.

## Success criteria

1. `materialize` is written by the end user on top of the library's public API. It
   rejects a query containing `random()` with a type error, and also at runtime.
2. The error names the offending op.
3. It rejects a query containing `@acme/uuid` too, although the policy never mentions
   that op: nondeterminism is a property declared on the op, not a list in the policy.
4. Outside the policy the same queries still compile for DuckDB. Determinism is a
   separate axis from dialect support.
5. A deterministic query passes the policy, and its `SELECT` returns `expected`.
