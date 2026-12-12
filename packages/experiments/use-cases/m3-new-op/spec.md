# m3: Authoring a new op

A user adds `abs(x)`: numeric in, same dtype and shape out, namespaced as `@me/abs`,
compiled to `ABS(...)` by an extended DuckDB compiler. `measure/new-op.ts` holds all
the code they write. The line count excludes blank lines, comments and imports.
