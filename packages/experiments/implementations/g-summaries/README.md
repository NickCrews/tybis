# G: summarized requirements

Plain-data IR (`{ kind, dtype, dshape, args, params }`). Each node's static type
carries a union of capability tokens (`'add' | 'col' | 'dtype:timestamp'`) built up
by the builder functions, instead of the tree itself. A compiler is an immutable value
whose phantom type lists the tokens it supports, so the dialect check is one
`Exclude<Req, Supported>`. Lowering passes are typed and can ship with the op that
needs them.

- `lib/core.ts`: IR, op definitions, `Expr`/`Relation` API, compiler machinery, wire format, `repr` compiler
- `lib/sql.ts`: the `@sql` package (DuckDB and SQLite compilers)
