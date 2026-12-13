# tybis op-compilation experiments

Candidate architectures for compiling tybis ops, run side by side through the same use
cases. The goals are in [`docs/requirements.md`](../../docs/requirements.md); the findings
are in [`docs/research/op-compilation-experiments.md`](../../docs/research/op-compilation-experiments.md).
The library has adopted the `g-summaries` design; `00-current` runs the library itself.

## Layout

```
use-cases/<id>/spec.md        what the use case asks for, and its success criteria
use-cases/<id>/fixtures.ts    tables and expected rows, shared by every implementation
use-cases/index.ts            the list of use cases and measurements, tagged with PRD requirements
harness/                      runs compiled SQL on real DuckDB and SQLite; the m1 and m4 generators
implementations/<name>/
    lib/                      the core library and its first-party compilers
    <use-case>.test.ts        one test file per use case, exporting `meta`; any 3rd-party package
                              and end-user code the use case needs is written out in it
    measure/stress.ts         how to spell the m1 and m4 trees in this API
    measure/bundle-entry.ts   m2: the u1 query compiled for DuckDB
    measure/new-op.ts         m3: everything a user writes to add `abs`
archive/                      earlier approaches, kept as type-checked demos
scripts/                      typecheck, measurements, and the results builder
site/                         the comparison site (Vite)
```

| implementation      | idea                                                                           |
| ------------------- | ------------------------------------------------------------------------------ |
| `00-current`        | the workspace `tybis` packages                                                 |
| `b-kind-sets`       | a flat phantom union of the op kinds in each subtree                           |
| `f-predicate-rules` | rules with type predicates, checked by walking the full tree type              |
| `g-summaries`       | plain-data IR with a phantom summary of capability tokens; compilers as values |

## Use cases

Each use case is concrete enough to run and touches several PRD requirements. A test
file's `meta` export says whether the implementation covers it in `full`, `partial`, or
is `unsupported`, with notes on what is missing. Tests then show what works, including
the cases that are expected to fail at type level (`@ts-expect-error`) or at runtime.

- **u1** basic query on two dialects
- **u2** dialect gating: a timestamp comparison must not compile for SQLite, at any depth
- **u3** the four quadrants of core/3rd-party ops × core/3rd-party compilers
- **u4** saved search: serialize, store in a database, migrate, reload
- **u5** optimizer passes written outside the compiler
- **u6** a native implementation per target with a portable fallback
- **u7** a determinism policy for materialized views
- **u8** tooling: list what a compiler supports and what a query uses, generate op docs
- **u9** helper functions written by users, with plain and generic parameter types
- **u10** nullable columns: propagation, `coalesce`, non-null parameters
- **u11** joins, scalar and `IN` subqueries, window functions, and where each is allowed
- **m1** type-check cost and soundness as trees grow
- **m2** bundle size of the u1 query
- **m3** authoring a new op
- **m4** compile time as trees grow deeper, and with shared subtrees

## Commands

```bash
pnpm --filter @tybis/experiments test        # run every implementation's use cases
pnpm --filter @tybis/experiments typecheck   # each implementation under its own tsconfig
pnpm --filter @tybis/experiments measure     # m1–m4 (m1 takes a few minutes)
pnpm --filter @tybis/experiments results     # tests + measurements + annotated code → site/public/generated
pnpm --filter @tybis/experiments dev         # results (reusing measurements) and the site
```

The workspace packages resolve to source (see `tsconfig.base.json` and
`vitest.config.ts`), so no build is needed.

## Adding an implementation

1. Create `implementations/<name>/` with a `tsconfig.json` like the others and a
   `README.md` whose first heading is the display name.
2. Add `lib/` and one `<use-case>.test.ts` per use case. Export
   `meta: UseCaseMeta`. Use `harness/run` and `expectSameRows` to check results, mark
   expected type errors with `@ts-expect-error`, and add `// ^?` under any expression
   whose type the site should show. Every identifier in the rendered code gets a hover
   with its quick info and docstring, as an editor shows them, so document the
   library's exports.
3. Add the three `measure/` files.
