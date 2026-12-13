# @tybis/examples

Runnable example queries. Each folder holds an `example.ts`, whose default export is the relation,
and the `expected.prql` and `expected.sql` it must compile to.
The tests check every example against its expected output, and the [playground](../playground) lists the same examples.

```sh
pnpm example penguins-filter                 # print an example's PRQL and SQL
pnpm --filter @tybis/examples test -u         # rewrite expected output after an intended change
```

To add an example, create its folder and add an entry to `exampleMetas` in [`index.ts`](index.ts).

Private; not published to npm.
