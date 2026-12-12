# B: kind sets

Every node carries a phantom union of the op kinds in its subtree. A composite's set
is its own kind plus its children's sets, computed once at construction, so checking
a tree against a compiler is one flat union comparison at any depth. Dtypes a dialect
may lack are folded into leaf kinds (`lit:timestamp`, `col:timestamp`).

Compilers are records of handlers keyed by kind. `KindMap`, open to declaration
merging, gives each handler the concrete class of its op. `extend` returns a new
compiler with more handlers.

- `lib/core.ts`: op classes, relational builders, `Compiler`, wire codecs, `repr`
- `lib/sql.ts`: the `@sql` package (`duckdb`, `sqlite`, `toSql`)
