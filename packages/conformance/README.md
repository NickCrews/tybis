# @tybis/conformance

Checks an implementation of tybis against tybis's semantics: a new engine, a new SQL dialect compiler, a
compiler that isn't SQL, or an op package's rules.

```typescript
import { coreCases } from '@tybis/conformance'
import { describeCompiler, describeEngine } from '@tybis/conformance/vitest'

describeCompiler(myDialectSql, { cases: coreCases })
describeEngine(myEngine, {
    cases: coreCases,
    tableMode: true,
    xfail: { 'value/upper/non-ascii': 'upper() changes only ASCII letters' },
})
```

- **Compiler suite** (`runCompilerCase`): takes a compiler alone, with no data. It checks that the compiler
  compiles every case it claims to support, repeatably and without changing the tree, that its lowerings
  leave only kinds it handles, and, for SQL, that placeholders match params.
- **Engine suite** (`runEngineCase`): takes an engine alone, runs each case and compares the rows by
  dtype: floats within a relative 1e-9, timestamps by epoch milliseconds, and unordered rows as a multiset.
  With `tableMode`, each fixture is loaded as a table first.

A case is `passed`, `failed`, `unsupported` (the implementation does not claim its tokens), or an
`expected failure`, listed in `xfail` with a reason. A listed case that passes is reported as failed.

- `valueCases`: one expression per case, at least one per core value op.
- `relationCases`: whole queries: joins, windows, subqueries, level boundaries.
- `fileCases(dir)`: read the CSV and Parquet files in [`files`](files).
- `fixtures`: the memTables the cases read.

To check a SQL compiler against a real database, pair it with an adapter:
`sqlEngine({ name, compiler: myDialectSql, adapter: nodeApiAdapter(conn) })`.

The cases are TypeScript, in [`src/cases`](src/cases); read them for what each one expects. For
implementations not written in TypeScript, the build writes them to `dist/cases.json`, exported as
`@tybis/conformance/cases.json`: one case per line, each with its id, its query as IR (which includes the
fixtures' rows, since they are memTables), its expected rows and whether they are ordered. File paths in
it are relative to the package root.

Depends on [`@tybis/core`](../core). The vitest helpers need `vitest`.
