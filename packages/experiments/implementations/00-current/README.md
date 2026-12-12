# 00: current tybis

The published `tybis` and `tybis-sql-compiler` packages as they are, for a baseline.
Ops are frozen plain-data nodes made by `defineVOp` and `defineROp`. Relations and
expressions are method-chained wrappers that carry the tree's op kinds and dtypes as a
phantom type (`ReqOf`). Compilers are classes with handler records keyed by kind and
declare the tokens they support; `Relation.compile` rejects a tree with a known token
the compiler does not declare, and leaves a tree with unknown tokens to the runtime.

- `lib/schema.ts`: maps the fixtures' column types onto tybis dtypes
