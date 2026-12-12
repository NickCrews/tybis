# u5: Optimizer passes outside the compiler

An application runs two clean-up passes over every query before compiling it:

- **constant folding**: `add` or `mul` of two literals becomes one literal;
- **filter merging**: `filter(filter(t, p), q)` becomes `filter(t, and(p, q))`.

Query: from `orders`, filter `is_paid`, then filter `amount > 25 + 25`, then derive
`amount_with_tax = amount * (1 + 0.1)`.

## Success criteria

1. Both passes are ordinary functions from tree to tree, written by the application,
   outside the library and outside any compiler.
2. Each pass only mentions the ops it changes. Everything else (`from`, `derive`,
   columns, comparisons) is carried through by a generic traversal the library provides.
3. After the passes the tree has no `add`, the folded literals are `50` and `1.1`, and
   there is one `filter`.
4. The rewritten tree compiles for DuckDB with no cast and returns `expected`.
5. The rewritten tree's static type stays truthful. Filter merging introduces `and`; the
   type must account for it, either because the library infers it or because the pass
   declares it and the library checks the declaration at runtime.
