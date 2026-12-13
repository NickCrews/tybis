# 00: current tybis

The workspace `tybis`, `tybis-sql-compiler` and `tybis-prql-compiler` packages as they are.
Ops are frozen plain-data nodes made by `defineVOp` and `defineROp`. Relations and
expressions are method-chained wrappers that carry the tree's op kinds and dtypes as a
phantom type (`ReqOf`). Compilers are immutable values built from rule lists (`ruleKit`, `extend`); the
SQL compilers plan relational ops into SELECT nodes with a lowering first. A compiler
supports its rules' op kinds and its dtypes; `compile` rejects a tree with a known token
the compiler does not support, and leaves a tree with unknown tokens to the runtime.

- `lib/schema.ts`: maps the fixtures' column types onto tybis dtypes
