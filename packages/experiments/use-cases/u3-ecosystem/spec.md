# u3: 3rd-party op × 3rd-party compiler

Three parties who never coordinate:

- **core** ships the IR, core ops, and a first-party `repr` compiler that renders an
  expression as a readable string;
- **`@stats`** ships a population covariance op `cov(x, y)` and teaches the core
  `repr` compiler about it;
- **`@sql`** ships DuckDB and SQLite compilers for the core ops. It has never heard of
  `@stats`.

The **end user** imports all three and wants `cov` compiled to SQL. DuckDB has
`covar_pop`; SQLite has no covariance function, so there it must be computed as
`avg(x*y) - avg(x)*avg(y)`.

Query: from `readings`, group by `sensor`, aggregate `c = cov(x, y)`.

## Success criteria

All four quadrants work without editing another party's code:

|              | core compiler (`repr`) | 3rd-party compiler (`@sql`) |
| ------------ | ---------------------- | --------------------------- |
| core op      | core                   | `@sql`                      |
| 3rd-party op | `@stats`               | end user                    |

- The `repr` of `cov(x, y)` mentions `cov`.
- DuckDB and SQLite both return the rows in `fixtures.ts`.
- Before the end user's glue, compiling the query with `@sql`'s compilers is a type
  error naming `cov`.
- The op's identity (`kind`) is namespaced so another package's `cov` cannot collide.
