# u6: Native implementation with a portable fallback

`@stats` ships `var_pop(x)`, the population variance, together with a portable lowering
to core ops: `mean(x*x) - mean(x)*mean(x)`.

DuckDB 1.x has a native `var_pop`; pretend DuckDB 0.8 did not. SQLite has none. The end
user wants each compiler to use the best implementation available:

| compiler            | implementation      |
| ------------------- | ------------------- |
| DuckDB, version 1.1 | native `var_pop(x)` |
| DuckDB, version 0.8 | the lowering        |
| SQLite              | the lowering        |

Query: from `readings`, group by `sensor`, aggregate `v = var_pop(x)`.

## Success criteria

1. The native rule and the lowering coexist in one DuckDB compiler. Which one applies is
   decided per node from the target (the DuckDB version), not by keeping two copies of
   the compiler's rules.
2. DuckDB 1.1's SQL calls `var_pop`; DuckDB 0.8's and SQLite's do not. All three return
   `expected`.
3. The lowering is written once, by `@stats`, and adopted into any compiler with one
   generic call.
4. Adopting the lowering is checked statically: a compiler must support every op the
   lowering produces.
5. Before adopting anything, compiling the query is a type error naming `var_pop`.
