# tybis-prql-compiler

Compiles tybis relations to [PRQL](https://prql-lang.org/), written in TypeScript with no native or WASM dependencies.

```typescript
import { toPrql } from 'tybis-prql-compiler'

toPrql(query) // a PRQL string
```

The PRQL compiler supports fewer ops than the SQL compilers (it has no semi- or anti-joins, for example).
A query that uses an unsupported op is a type error naming it.
`prqlCompiler` is the compiler value, for use with `compile`, `canCompile` and `extend` from `tybis`.

Depends on [`tybis`](../tybis) and [`tybis-sql-compiler`](../sql-compiler).
