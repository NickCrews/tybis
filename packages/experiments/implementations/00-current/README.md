# 00: current tybis

The published `tybis` and `tybis-sql-compiler` packages as they are, for a baseline.
Ops are classes with dtype and shape generics. Relations and expressions are
method-chained wrappers. Compilers are classes with handler records keyed by kind;
`Relation.compile` checks the relational op types, not the value ops inside them.

- `lib/schema.ts`: maps the fixtures' column types onto tybis dtypes
