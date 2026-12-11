# Tybis: The typesafe, portable dataframe library for TypeScript

This is very experimental, probably not even alpha stage.
Do don't want to rely on this, I'm changing things all the time.

Tybis provides:

- A lazily-executed dataframe API with full compile-time schema tracking.
  If you rename a column, you get type errors telling you (and AI!) all the places you need to update.
- A clean, chainable expression system inspired by [PRQL](https://prql-lang.org/).
  The expression tree is a public API, you can inspect and transform it as you want, eg add your own optimization or rewrite rules!
  All of the above is in vanilla, dependency-free typescript. Deploy anywhere!
- Compilation of an expression to SQL or PRQL using pure, dependency-free typescript.
  TODO is to also provide clients to natively execute expressions on a real backend,
  eg duckdb, postgres, airtable, or google sheets.
- Escape hatches when we can't provide the functionality you need.

Note: I just (March 6, 2026) was pointed to https://github.com/futu2/teta, which looks like almost the exact same idea.
I will probably hold off on working on this further until I see if we could join efforts with that.

## Example Usage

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
//    SELECT
//      "species",
//      "year",
//       COUNT(*) AS "count",
//       AVG("bill_length_mm") AS "mean_bill"
//    FROM "penguins"
//    WHERE ("year" = 2018) OR ("year" > 2024)
//    GROUP BY "species", "year"
// ) SELECT * FROM _cte_0
//   WHERE "mean_bill" <= 47
//   ORDER BY "count" DESC
//   LIMIT 10
```

Tybis does NOT:

- Provide DDL or DML constructs, eg `INSERT` or `CREATE TABLE`. We focus the equivalent of `SELECT`.
  But, tybis is designed to be extensible, eg you can do `CREATE TABLE AS ${toSql(penguins.filter(r => r.bill_length_mm.gt(40))).sql}`

## Examples

[`packages/examples`](packages/examples) holds runnable examples, which are also what the playground's dropdown lists.
Each folder contains an `example.ts`, whose default export is the relation to compile,
and the `expected.prql` and `expected.sql` that it must compile to.

```sh
pnpm example penguins-filter                  # print an example's PRQL and SQL
pnpm --filter tybis-examples test             # check every example against its expected output
pnpm --filter tybis-examples test -u          # rewrite the expected output after an intended change
```

To add an example, create its folder and add it to the list in [`packages/examples/index.ts`](packages/examples/index.ts).

## API

### `table(name, schema)`

Define a relation backed by a database table or view. The schema maps column names to tybis data types (see below).

```typescript
const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed_at: 'timestamp',
    is_paid: 'boolean',
})
```

**Datatype System**:

These are designed to closely mirror the apache arrow datatypes.

- `integer<8|16|32|64>` (maybe unsigned in the future)
- `float<8|16|32|64>`
- `string`
- `boolean`
- `uuid`
- `date` (JS value: ISO 8601 string, `YYYY-MM-DD`)
- `time` (JS value: ISO 8601 string, `HH:MM:SS[.fffffffff]`, no timezone)
- `timestamp` (an instant in time, not a wall-clock date and time; JS value: `Date`)
- `interval`
- `null`
- `custom` (for holding raw opaque types from the specific backend)

In the future I plan to add arrays, structs, and maps.

### Sources

`table()` is one of several sources a relation can start from.
Every operation below works the same whatever the source,
because operations only depend on the schema.
Building an expression never does IO, so every source is given its schema up front.

| Source                            | Rows come from                             | Compiles to                       |
| --------------------------------- | ------------------------------------------ | --------------------------------- |
| `table(name, schema)`             | A table or view in the backend's catalog   | All SQL dialects, PRQL            |
| `relation(schema)`                | Nowhere yet: a placeholder for `replace()` | Whatever replaces it              |
| `memTable(data, schema?)`         | JS values in memory                        | All SQL dialects, PRQL            |
| `csvFile(path, schema, options?)` | A CSV file, read when the query runs       | DuckDB SQL, PRQL targeting DuckDB |
| `parquetFile(path, schema)`       | A Parquet file, read when the query runs   | DuckDB SQL, PRQL targeting DuckDB |

#### `relation(schema)` and `replace(rel, [[old, new], ...])`

`relation()` makes a placeholder: a relation with a schema and no storage.
Build a pipeline on it once, then use `replace()` to swap in a concrete source
for each place the pipeline runs.

```typescript
const people = ty.relation({ name: 'string', age: 'int32' })
const adults = people.filter(r => r.age.ge(18)).select({ name: true })

toSql(ty.replace(adults, [[people, ty.table(['hr', 'people'], people.schema)]]))
toSql(ty.replace(adults, [[people, ty.memTable([{ name: 'Ann', age: 30 }], people.schema)]]))
```

`replace()` takes a list of `[old, new]` pairs, so one call can fill in every input of a pipeline.
Any relation can be replaced, not only a placeholder: eg swap a `table()` for a `memTable()` in tests.
Relations are matched by identity. Each `new` must have the same column names and dtypes as its `old`,
which is checked by the type checker and again at run time.
Compiling a relation that still contains a placeholder throws.

#### `memTable(data, schema?)`

Rows held in memory, as an array of row objects or an object of column arrays.
Each value is `null` or the JS value for its column's dtype (see the list above).

```typescript
ty.memTable([{ species: 'Adelie', year: 2007 }], { species: 'string', year: 'int32' })
ty.memTable(
    { species: ['Adelie', 'Gentoo'], year: [2007, 2008] },
    { species: 'string', year: 'int32' },
)
ty.memTable([{ species: 'Adelie', bill_length_mm: 39.1 }]) // inferred: { species: string, bill_length_mm: float64 }
```

Without a schema, dtypes are inferred with the same rules as `lit()`
(`number` becomes `float64`, `Date` becomes `timestamp`), and inference throws
for empty data, all-null columns, and columns that mix JS types.
SQL compilers inline the rows as `SELECT ... UNION ALL SELECT ...` and cast each
column to its dtype, eg `CAST("seen" AS DATE)`. SQLite has no date or time types,
so there dates and times stay strings.

#### `csvFile(path, schema, options?)`

A CSV file that the backend reads when the query runs.
The schema doubles as a contract: the backend parses each column as the declared dtype,
and fails if the file does not match.
`options` sets `delimiter`, `header`, and `nullString`; unset options use the backend's defaults.

```typescript
const penguins = ty.csvFile(
    'data/penguins.csv',
    { species: 'string', year: 'int32' },
    { nullString: 'NA' },
)
toSql(penguins, 'duckdb')
// SELECT * FROM read_csv('data/penguins.csv', columns = {'species': 'VARCHAR', 'year': 'INTEGER'}, nullstr = 'NA') AS _src
```

#### `parquetFile(path, schema)`

A Parquet file that the backend reads when the query runs.
A Parquet file stores its own schema, but reading it would be IO, so the schema is still given here.
The backend reads only the schema's columns, casts each to its declared dtype,
and fails if one is missing from the file. Other columns in the file are ignored.

```typescript
const penguins = ty.parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
toSql(penguins, 'duckdb')
// SELECT * FROM (SELECT CAST(_file."species" AS VARCHAR) AS "species", CAST(_file."year" AS INTEGER) AS "year" FROM read_parquet('data/penguins.parquet') AS _file) AS _src
```

Dialects that cannot read files, such as SQLite, throw when compiling a `csvFile()` or `parquetFile()`.

### `.select(selections)`

Analogous to sql SELECT.

If you just need to pick (or drop) existing columns, use the plain-object form:

```typescript
orders.select({
    order_id: true, // keep
    amount: true, // keep
    customer_id: false, // explicitly drop (any column not mentioned is also dropped)
})
```

Use the callback form when you need to compute new column values from
column expressions:

```typescript
orders.select(r => ({
    amount_usd: r.amount.div(100),
    placed_at: true, // keep the existing "placed_at" column
    is_paid: false, // explicitly dropped
    constantly_42: ty.lit(42), // all rows filled with `42`
    constantly_true: ty.lit(true), // all rows filled with `true`
}))
```

### `.derive(derivations)`

Add or overwrite computed columns on each row.
Like `.select()`, but keeps the existing columns.

If your derivation doesn't reference existing columns, use the plain-object form:

```typescript
orders.derive({ year_offset: ty.lit(2000) })
```

Use the callback form to compute new columns from column expressions:

```typescript
orders.derive(r => ({
    amount_usd: r.amount.div(100),
}))
```

### `.filter(r => condition)`

Filter rows. The callback receives a column namespace and must return a `BoolExpr`.

```typescript
orders.filter(r => r.amount.gt(100))
orders.filter(r => r.is_paid.eq(true))
orders.filter(r => r.amount.gt(50).and(r.is_paid.eq(true)))
```

### `.sort(keys)`

Sort rows. The plain-object form takes column names mapped to `'asc'`,
`'desc'`, or `{ dir, nulls }`. Insertion order determines sort priority.

```typescript
orders.sort({ amount: 'desc' })
orders.sort({ customer_id: 'asc', amount: { dir: 'desc', nulls: 'last' } })
```

Use the callback form for sort keys derived from column expressions:

```typescript
orders.sort(r => r.amount.desc())
orders.sort(r => [r.customer_id, r.amount.desc()])
```

### `.take(n)`

Return only the first `n` rows.

```typescript
orders.take(100)
```

### `.groupBy(keys).agg(aggregations)`

Group rows by key columns and apply aggregations. `groupBy` returns a `GroupedRelation`; call `.agg(...)` on it to reduce to one row per group.

Both `groupBy` and `agg` accept either a plain object or a callback.

If you're grouping by existing columns, use the plain-object form of `groupBy`.
Use the callback form of `agg` when your aggregations reference columns:

```typescript
orders.groupBy({ customer_id: true }).agg(r => ({
    order_count: ty.count(),
    total_spent: r.amount.sum(),
    max_order: r.amount.max(),
}))
// A relation with columns customer_id, order_count, total_spent, and max_order
```

Use the callback form of `groupBy` when you need to compute grouping keys from column expressions.
Use the plain-object form of `agg` when your aggregations don't reference columns:

```typescript
orders.groupBy(r => ({ amount_bucket: r.amount.div(100) })).agg({ order_count: ty.count() })
// A relation with columns amount_bucket and order_count
```

### Aggregate functions

`count(expr)`, `sum(expr)`, `mean(expr)`, `min(expr)`, and `max(expr)` are standalone aggregate functions,
analogous to SQL's `COUNT`, `SUM`, `AVG`, `MIN`, and `MAX`.
Each also exists as a method on expressions, eg `ty.sum(r.amount)` is the same as `r.amount.sum()`.
`count()` with no argument counts rows, like SQL's `COUNT(*)`; `count(expr)` counts the non-null values of `expr`.

```typescript
orders.groupBy({ customer_id: true }).agg(r => ({
    n: ty.count(),
    n_placed: r.placed_at.count(),
    total: ty.sum(r.amount),
    average: ty.mean(r.amount),
    first_order: ty.min(r.placed_at),
    last_order: ty.max(r.placed_at),
}))
```

## Type Safety

Tybis tracks the schema of every table expression at compile time. Invalid column names are caught as TypeScript errors:

```typescript
const t = ty.table('t', { x: 'int32', y: 'float64' })

t.filter(r => r.z.gt(0))
//              ^
// Property 'z' does not exist on type 'Cols<{ x: 'int32'; y: 'float64' }>'
```

Schema changes from all methods, such as `groupBy` and `derive` are also tracked:

```typescript
const result = t.groupBy(r => ({ x: true })).agg(r => ({ mean_y: r.y.mean() }))
// result: Relation<{ x: 'int32', mean_y: 'float64' }>
```

## Motivation and related work

I help maintain [Ibis](https://github.com/ibis-project/ibis), which is a python dataframe library
that provides a dataframe API to build up lazy expressions that can be compiled to SQL.
But there were a few things that I learned while working and using ibis daily:

- Python's typing system isn't advanced enough to be able to track the schema of tables through operations.
  It is too easy for a column rename to break some very distant functionality.
- Ibis is python, I want to be able to run this more easily on the web.
- Ibis doesn't have great separation between the compile and execute stages.
  You can have a Backend object, eg a DuckdbBackend object, but that both compiles to SQL
  and actually executes against a provided backend.
  I want this project to have more explicit separation between these steps,
  so that you could generate queries offline without access to an actual database,
  eg to generate SQL or dbt pipelines.
- I like in ibis the separation between an Operation, eg `Add(left, right)`,
  and the actual compilation step of turning that into eg SQL.
  That is what allows ibis to target different SQL backends, and even non-sql backends
  like polars.
  It also allows for optimization and rewrite steps to be injected
  after the expression is built but before it is compiled.
  Tybis should do the same.
- Ibis calls relations Tables. This caused name overloading problems when differentiating between
  physical tables/views and the more general selection/projectsion.
  eg physical tables have a name/location in the backend ("myschema.mytable") and
  you can perform DDL/DML on them, but pselections/projections you can't.
  So, I named the main object in tybis "Relation".
  Maybe pedantic, but we'll see if it actually is confusing.
