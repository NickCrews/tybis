# Development

The repository is a pnpm workspace; the packages are listed in the [README](../README.md#repository-layout).

```sh
pnpm install
pnpm test                                     # every package's tests
pnpm typecheck
pnpm lint && pnpm format:check
pnpm playground                               # run the playground locally

pnpm example penguins-filter                  # print an example's PRQL and SQL
pnpm --filter @tybis/examples test -u          # rewrite the examples' expected output after an intended change
```

## Examples

Each folder in `packages/examples` has an `example.ts`, whose default export is the relation to compile,
and the `expected.prql` and `expected.sql` it must compile to. The playground's dropdown lists the same examples.
To add one, create its folder and add it to [`packages/examples/index.ts`](../packages/examples/index.ts).
