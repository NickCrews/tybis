# m1: Type-check cost and soundness at scale

The tree is the u2 predicate made bigger: a timestamp comparison at the bottom, combined
with `and`. Each scenario is one generated file that builds the tree, compiles it for
DuckDB, and, where the implementation gates dialects, compiles it for SQLite under
`@ts-expect-error`. The file is checked alone with `tsc --extendedDiagnostics`.

`at` is a timestamp column, `ts` a timestamp literal, `id` an int column.

| scenario  | tree                                                                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain-N` | `e = gt(at, ts)`, then `e = and(e, gt(id, 0))` N times. With 2: `and(and(gt(at, ts), gt(id, 0)), gt(id, 0))`                                               |
| `wide-D`  | `w = gt(at, ts)`, then `w = and(w, w)` D times: both children are the same object. With 2: `and(and(gt(at, ts), gt(at, ts)), and(gt(at, ts), gt(at, ts)))` |
| `calls-N` | `chain-20`, then `compile(e, duckdb)` N times                                                                                                              |

## Outcomes

- **ok**: the file checks with exactly the expected errors.
- **unsound**: the SQLite call type-checked, so the `@ts-expect-error` went unused.
- **timeout**: the check took over 180 s.

Check time includes the implementation's own library, so compare each row with the
implementation's `chain-1` baseline.
Each number is a single run: differences under about 0.1 s are noise. Instantiation
counts are deterministic.
