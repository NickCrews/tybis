# m4: Compile time

How long it takes to turn a tree into the final SQL string for DuckDB, at runtime. The
trees are spelled with the same API calls as m1, and every implementation compiles
through to a single string, placeholders included.

`at` is a timestamp column, `ts` a timestamp literal, `id` an int column.

| scenario           | tree                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `leaf`             | `gt(at, ts)`: the fixed cost of a compile call                                                                                                         |
| `chain-N`          | `e = gt(at, ts)`, then `e = and(e, gt(id, 0))` N times. With 2: `and(and(gt(at, ts), gt(id, 0)), gt(id, 0))`                                           |
| `wide-12`          | `w = gt(at, ts)`, then `w = and(w, w)` 12 times: both children are the same object, so 13 objects in memory and 4096 copies of `gt(at, ts)` in the SQL |
| `wide-12-unshared` | the same tree with a new object per node: `w(0) = gt(at, ts)`, `w(k) = and(w(k-1), w(k-1))`, 8191 objects                                              |

## Reading the results

- **Scaling with depth**: `chain-2000` ÷ `chain-200`. Linear compile time gives 10 to
  20 (the bigger tree also costs more in allocation and garbage collection); quadratic
  gives about 100. The matrix marks anything under 25 as linear.
- **Shared subtrees**: if `wide-12` is about as slow as `wide-12-unshared`, the
  compiler visits a shared subtree once per path to it rather than once. The SQL itself
  repeats each shared subtree, so emitting it is exponential in depth unless the
  compiler writes shared subtrees as CTEs.
- **Build** is the time to construct the tree with the builder functions.

## Timing

The program is generated per implementation and run with `tsx` against the libraries'
TypeScript sources. Each scenario is warmed up, then timed in 7 rounds of about 60 ms;
the number shown is the median time per call. Run-to-run variation is about 20%.
