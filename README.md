# Tybis: Typed, portable relational queries for TypeScript

Tybis is experimental and changes often. Don't depend on it yet.

Tybis is a TypeScript library for representing database queries as data and compiling them to SQL, PRQL, or other targets.

A query in tybis is a tree of plain objects describing steps like
"read the `penguins` table", then "keep the rows where `bill_length_mm > 40`", then "group by `species`".
This tree is an IR (intermediate representation): it says what result you want,
not how any particular database should compute it.
Because it is plain data, you can inspect it, rewrite it, store it with `JSON.stringify`, and send it over the network.
Compilers turn it into query text: tybis ships compilers for DuckDB, Postgres, MySQL and SQLite SQL and for PRQL,
and other packages can add their own ops and compilers.

Writing trees by hand is verbose, so tybis also has a typed dataframe API that builds them.
It tracks the columns and types of every step, so a misspelled column, a type mismatch,
or a query that a compiler cannot handle is a TypeScript error.

Tybis builds and compiles queries; it does not connect to a database or run them.
See [docs/architecture.md](docs/architecture.md) for how the layers fit together.

## Use cases

- **Check queries you didn't write.** When a user or an LLM agent supplies a query as a tree rather than SQL text,
  you can check it before running it: walk it with `childNodes` to allow only certain tables, columns and ops,
  read the result's schema from the root node, and use `canCompile` to reject what your database can't run.
  A rewrite can add to it, eg a `tenant_id = ?` filter on every table it reads.
  Rebuilding validated nodes from untrusted JSON is planned, not built: see [docs/architecture.md](docs/architecture.md).
- **Swap the engine.** Compile one query to Postgres in production, SQLite in tests,
  and DuckDB-WASM or SQLite-WASM in the user's browser.
  If the query uses an op or data type that one of those targets lacks, that is a type error.
- **Save queries built by a UI.** A filter builder or report designer can produce a tree, store it as JSON,
  and load it later, without building SQL by string concatenation.
- **Generate SQL ahead of time.** Write views, SQL files or dbt models from typechecked TypeScript at build time,
  with no database connection. If the database schema changes, TypeScript errors show everywhere you need to fix.

## Overview

Tybis provides:

- **A plain-data IR for relational queries.**
  Every query is a tree of frozen objects (`{ kind, args }` plus a dtype or schema)
  that you can inspect, rewrite, or store with `JSON.stringify`.
  Ops are declared with `defineVOp` and `defineROp`, so third-party packages can add their own.
  Each op definition's `make` builds a node:

    ```typescript
    import * as ty from 'tybis'
    const { From, Filter, Gt, ColRef, FloatLiteral } = ty.ops

    const float64 = ty.dtype('float64')
    const penguinsTable = From.make({
        path: ['penguins'],
        schema: { species: ty.dtype('string'), bill_length_mm: float64 },
    })
    const longBills = Filter.make({
        source: penguinsTable,
        // Nodes don't track dtypes statically, so the boolean condition needs a cast.
        condition: Gt.make({
            left: ColRef.make({ name: 'bill_length_mm', dtype: float64 }),
            right: FloatLiteral.make({ value: 40, dtype: float64 }),
        }) as ty.IVOp<ty.DTBoolean>,
    })
    // {
    //   kind: 'filter',
    //   schema: { species: { typecode: 'string', ... }, bill_length_mm: { typecode: 'float', size: 64, ... } },
    //   args: {
    //     source: { kind: 'from', args: { path: ['penguins'], ... }, ... },
    //     condition: {
    //       kind: 'gt',
    //       dtype: { typecode: 'boolean', nullable: true },
    //       args: {
    //         left: { kind: 'col_ref', args: { name: 'bill_length_mm', ... }, ... },
    //         right: { kind: 'float_literal', args: { value: 40, ... }, ... },
    //       },
    //       ...
    //     },
    //   },
    // }
    ```

- **A typed, chainable dataframe API, inspired by [PRQL](https://prql-lang.org/).**
  It builds the same IR, and tracks the schema, dtypes, and ops of every relation at compile time:
  rename a column and the type checker lists every place that needs updating.
  This builds exactly the `longBills` tree above:

    ```typescript
    const penguins = ty.table('penguins', { species: 'string', bill_length_mm: 'float64' })
    const query = penguins.filter(r => r.bill_length_mm.gt(40))
    ```

- **Compilers as values.**
  A compiler is a list of rules, one per op, plus lowering passes.
  Tybis ships compilers to SQL (DuckDB, Postgres, MySQL, SQLite) and PRQL, in dependency-free TypeScript that runs anywhere.
  Derive one with `extend()` to add ops or change a dialect, or write one for a new target:

    ```typescript
    const repr = ty.ruleKit<string, {}>()
    const reprCompiler = repr.compiler({
        name: 'repr',
        target: {},
        dtypes: ty.ALL_TYPECODES,
        rules: [
            repr.on(ty.ops.From, op => op.args.path.join('.')),
            repr.on(
                ty.ops.Filter,
                (op, c) => `${c.compile(op.args.source)} | filter ${c.compile(op.args.condition)}`,
            ),
            repr.on(
                ty.ops.Gt,
                (op, c) => `${c.compile(op.args.left)} > ${c.compile(op.args.right)}`,
            ),
            repr.on(ty.ops.ColRef, op => op.args.name),
            repr.on(ty.ops.FloatLiteral, op => String(op.args.value)),
        ],
    })
    ty.compile(query, reprCompiler)
    // 'penguins | filter bill_length_mm > 40'
    ```

    The same query with the built-in SQLite compiler:

    ```typescript
    import { toSql } from 'tybis-sql-compiler'

    toSql(query, 'sqlite')
    // { sql: 'SELECT * FROM "penguins" WHERE "bill_length_mm" > 40', params: [] }
    ```

    Because the dataframe API tracks which ops and dtypes a query uses, passing a query to a compiler
    that cannot handle it is a type error. `reprCompiler` has no rule for `eq`:

    ```typescript
    ty.compile(
        penguins.filter(r => r.species.eq('Adelie')),
        reprCompiler,
    )
    // error: ... '{ error: "cannot compile: string_literal" | "cannot compile: eq"; }'
    ```

- **Escape hatches** for what tybis doesn't cover.

Tybis has no DDL or DML (`INSERT`, `CREATE TABLE`): it covers the equivalent of `SELECT`.
You can embed its output in your own statements, eg `` `CREATE TABLE big AS ${toSql(penguins.filter(r => r.bill_length_mm.gt(40))).sql}` ``.

Try it in the [playground](https://nickcrews.github.io/tybis/).

## Example

```typescript
import * as ty from 'tybis'
import { toSql } from 'tybis-sql-compiler'

const penguins = ty.table('penguins', {
    species: 'string',
    year: 'int32',
    bill_length_mm: 'float64',
})

const result = penguins
    .filter(r => r.year.eq(2018).or(r.year.ge(2024)))
    .groupBy({ species: true, year: true })
    .agg(r => ({
        count: ty.count(),
        mean_bill: r.bill_length_mm.mean(),
    }))
    .filter(r => r.mean_bill.le(47))
    .sort({ count: 'desc' })
    .take(10)

console.log(toSql(result).sql)
// WITH _cte_0 AS (
//     SELECT "species", "year", COUNT(*) AS "count", AVG("bill_length_mm") AS "mean_bill"
//     FROM "penguins"
//     WHERE ("year" = 2018) OR ("year" >= 2024)
//     GROUP BY "species", "year"
// )
// SELECT * FROM _cte_0 WHERE "mean_bill" <= 47 ORDER BY "count" DESC LIMIT 10
```

(Output reformatted; `toSql` emits one line.)

## Compiling

```typescript
import { toSql } from 'tybis-sql-compiler'
import { toPrql } from 'tybis-prql-compiler'

toSql(result) // DuckDB: { sql, params }
toSql(result, 'sqlite') // or 'postgres', 'mysql'
toPrql(result) // a PRQL string
```

Each compiler declares the ops and data types it supports, and each relation carries, in its static type,
the ops and data types it uses. A relation that uses something a compiler lacks is a type error naming it:

```typescript
toPrql(customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id)))
// error: ... '{ error: "cannot compile: semi_join"; }'
```

Lower level, `compile(tree, compiler)` and `canCompile(tree, compiler)` from `tybis` work with any compiler,
and `extend(compiler, { name, rules })` derives a compiler with more or different rules.
See [docs/architecture.md](docs/architecture.md).

## Dataframe API

The full reference, from `table()` through joins, subqueries and window functions, is in
[docs/dataframe-api.md](docs/dataframe-api.md).

## Repository layout

| Package                                            | npm name              | Contents                                                    |
| -------------------------------------------------- | --------------------- | ----------------------------------------------------------- |
| [`packages/tybis`](packages/tybis)                 | `tybis`               | ops, expressions, relations, data types, compiler machinery |
| [`packages/sql-compiler`](packages/sql-compiler)   | `tybis-sql-compiler`  | SQL dialect compilers and `toSql`                           |
| [`packages/prql-compiler`](packages/prql-compiler) | `tybis-prql-compiler` | the PRQL compiler and `toPrql`                              |
| [`packages/examples`](packages/examples)           | (private)             | runnable examples with their expected PRQL and SQL          |
| [`packages/playground`](packages/playground)       | (private)             | the web playground                                          |
| [`packages/experiments`](packages/experiments)     | (private)             | side-by-side prototypes of op-compilation designs           |

Design documents are in [`docs`](docs):

- [`dataframe-api.md`](docs/dataframe-api.md): reference for the dataframe API
- [`architecture.md`](docs/architecture.md): the IR, requirement tokens, and compilers
- [`relational.md`](docs/relational.md): design of joins, subqueries and window functions
- [`requirements.md`](docs/requirements.md): requirements for the op-compilation system
- [`research/op-compilation-experiments.md`](docs/research/op-compilation-experiments.md): what the experiments measured

## Development

```sh
pnpm install
pnpm test                                     # every package's tests
pnpm typecheck
pnpm lint && pnpm format:check
pnpm playground                               # run the playground locally

pnpm example penguins-filter                  # print an example's PRQL and SQL
pnpm --filter tybis-examples test -u          # rewrite the examples' expected output after an intended change
```

Each folder in `packages/examples` has an `example.ts`, whose default export is the relation to compile,
and the `expected.prql` and `expected.sql` it must compile to. The playground's dropdown lists the same examples.
To add one, create its folder and add it to [`packages/examples/index.ts`](packages/examples/index.ts).

## Motivation and related work

I help maintain [Ibis](https://github.com/ibis-project/ibis), a Python dataframe library
that builds lazy expressions and compiles them to SQL. Tybis comes from what I learned using it daily:

- Python's type system cannot track a table's schema through operations,
  so a column rename can break distant code without warning.
- I want to run this on the web, which is easier from TypeScript.
- Ibis's backend objects both compile and execute. Tybis keeps those steps apart,
  so you can generate queries offline, without a database, eg for SQL files or dbt models.
- Ibis separates an operation, eg `Add(left, right)`, from how a backend compiles it.
  That lets it target many SQL dialects and non-SQL engines like Polars,
  and lets rewrite passes run between building and compiling. Tybis does the same.
- Ibis calls relations tables, which blurs physical tables and views (which have a location
  and accept DDL and DML) with selections and projections (which don't).
  Tybis calls the general object a `Relation`.

[teta](https://github.com/futu2/teta) is a similar project.
