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

### `.agg(aggregations)`

Aggregate the whole relation into one row. Takes the same input as `groupBy(...).agg(...)`.

```typescript
orders.agg(r => ({ order_count: ty.count(), revenue: r.amount.sum() }))
```

### `.join(right, on, { how, suffix })`

Join two relations. `on` is a predicate callback that receives the columns of each side,
or the name (or array of names) of columns both sides share.
`how` is `'inner'` (default), `'left'`, `'right'` or `'full'`.

```typescript
const customers = ty.table('customers', { id: 'int64', name: 'string' })

orders.join(customers, (o, c) => o.customer_id.eq(c.id))
orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
orders.join(shipments, 'order_id') // equi-join on a shared column
orders.join(shipments, ['order_id', 'line_no']) // several shared columns
```

The result has every left column, then every right column:

- A right column whose name is also a left column is renamed with `suffix` (default `'_right'`).
  If the new name is taken too, that is a type error and a runtime error.
- With the shared-name form, each key column appears once.
  It holds the left value for `inner` and `left`, the right value for `right`,
  and the first non-null of the two for `full`.
- The columns of a side that may have no match become nullable (`nullable: true` in the dtype):
  the right side for `left`, the left side for `right`, both for `full`.

A self-join passes the same relation twice; use `suffix` to name the right copy:

```typescript
employees.join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
// id, name, manager_id, id_manager, name_manager, manager_id_manager
```

Also:

```typescript
sizes.crossJoin(colors) // every pair of rows
customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id)) // customers with an order, each once
customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id)) // customers with no order
```

`semiJoin` and `antiJoin` keep only the left columns. PRQL has neither, so they compile to SQL only; passing one to `toPrql` is a type error.

### Subqueries: `.asScalar()` and `.isIn(relation)`

`asScalar()` turns a relation with one column and at most one row into a value.
The types check the column count; the row count is checked when `asScalar()` is called:
the relation must end in a whole-relation `agg()` or a `take(1)`.
The value is null when the relation has no rows.

```typescript
const avgAmount = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
orders.filter(r => r.amount.gt(avgAmount))
```

`expr.isIn(relation)` compiles to `IN (subquery)`; the relation must have one column of a comparable type.

```typescript
const vipIds = customers.filter(r => r.name.startsWith('A')).select({ id: true })
orders.filter(r => r.customer_id.isIn(vipIds))
```

Subqueries are uncorrelated: they cannot read the columns of the relation they are used in.
PRQL has no subqueries, so these compile to SQL only; passing one to `toPrql` is a type error.

### Window functions: `.over(window)`

An aggregate (`count()`, `sum()`, `mean()`, `min()`, `max()`) followed by `.over({ partitionBy, orderBy })`
is evaluated once per row over that row's window instead of reducing the rows.
Without `orderBy` it covers the whole partition; with `orderBy` it is a running aggregate
up to and including the row's peers (SQL's default frame).

`ty.rowNumber()`, `ty.rank()` and `ty.denseRank()` have no value until they get a window, which must have an `orderBy`.

```typescript
orders.derive(r => ({
    customer_total: r.amount.sum().over({ partitionBy: r.customer_id }),
    running_total: r.amount.sum().over({ partitionBy: r.customer_id, orderBy: r.placed_at }),
    rank_in_customer: ty.rank().over({ partitionBy: r.customer_id, orderBy: r.amount.desc() }),
}))
```

Window functions may appear only in `derive()` and `select()`. To filter on one, derive it first:

```typescript
orders
    .derive(r => ({
        rn: ty.rowNumber().over({ partitionBy: r.customer_id, orderBy: r.amount.desc() }),
    }))
    .filter(r => r.rn.le(3)) // each customer's three largest orders
```

An aggregate without `.over()` is allowed only in `agg()`, and a windowed one is not allowed there.

### `count()`

Aggregate function — counts the number of rows. Like the other aggregates, it takes `.over()`.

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
