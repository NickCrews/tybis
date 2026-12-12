# F: predicate rules over full tree types

Ops are classes whose generic parameters are their children, so a tree's static type
is the whole tree. A rule is `{ canHandle(op, target): op is Supported, handle }`.
One rule list can serve several dialects: sibling rules declare which target types
they accept. `compile()` walks the tree type and checks every node against the rules
that accept the target. The walk is capped at depth 16.

- `lib/core.ts`: op classes, relational builders, rule machinery, wire codecs, `repr` rules
- `lib/sql.ts`: the `@sql` package (one rule list for DuckDB and SQLite)
