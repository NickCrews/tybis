# Dataframe API

The dataframe API is the typed, chainable front end of tybis: `table()` and the other sources, the methods of `Relation`
and `VExpr`, and functions such as `ty.count()` and `ty.lit()`. It builds the IR
described in [architecture.md](./architecture.md), and tracks the schema, dtypes and ops of every
relation in its static type. The design of joins, subqueries and window functions is in
[relational.md](./relational.md).

The examples assume:

```typescript
import * as ty from 'tybis'
```

## `table(name, schema)`

Define a relation backed by a database table or view. The schema maps column names to data types.

```typescript
const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed_at: 'timestamp',
    is_paid: 'boolean',
})
```

`name` may also be a path, eg `['analytics', 'orders']`.

## Data types

Modeled on the Apache Arrow types. Each is an object such as `{ typecode: 'int', size: 32, nullable: true }`;
in a schema you can write the shorthand instead.

| Shorthand                                                | Notes                                                           |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| `int8`, `int16`, `int32`, `int64` (`int` = 64)           |                                                                 |
| `float8`, `float16`, `float32`, `float64` (`float` = 64) |                                                                 |
| `string`, `boolean`, `uuid`                              |                                                                 |
| `date`                                                   | JS value: ISO 8601 string, `YYYY-MM-DD`                         |
| `time`                                                   | JS value: ISO 8601 string, `HH:MM:SS[.fffffffff]`, no time zone |
| `timestamp`                                              | an instant, not a wall-clock date and time; JS value: `Date`    |
| `interval`, `null`                                       |                                                                 |
| `custom`                                                 | an opaque backend type; object form only                        |

Shorthands are nullable. For a non-null column use the object form, eg `{ typecode: 'int', size: 64, nullable: false }`.
Ops propagate nullability, and an outer join makes the columns of its outer side nullable.

Arrays, structs and maps are planned.

## Sources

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

### `relation(schema)` and `replace(rel, [[old, new], ...])`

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
Each placeholder is the `unbound` op, which no compiler compiles, so compiling a relation that still
contains one is a type error and throws. `replace()` drops `unbound` from the result's ops,
so a relation with a placeholder left unreplaced is not a type error; compiling it still throws.

### `memTable(data, schema?)`

Rows held in memory, as an array of row objects or an object of column arrays.
Each value is `null` or the JS value for its column's dtype (see [Data types](#data-types)).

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
so there dates and times stay strings. PRQL compiles the rows to a relation literal, `from [{...}, ...]`,
which cannot hold uuid values or zero rows.
The rows are stored in the IR as one literal op per cell, so the IR stays JSON.

### `csvFile(path, schema, options?)`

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

### `parquetFile(path, schema)`

A Parquet file that the backend reads when the query runs.
A Parquet file stores its own schema, but reading it would be IO, so the schema is still given here.
The backend reads only the schema's columns, casts each to its declared dtype,
and fails if one is missing from the file. Other columns in the file are ignored.

```typescript
const penguins = ty.parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
toSql(penguins, 'duckdb')
// SELECT * FROM (SELECT CAST(_file."species" AS VARCHAR) AS "species", CAST(_file."year" AS INTEGER) AS "year" FROM read_parquet('data/penguins.parquet') AS _file) AS _src
```

Only DuckDB has rules for the `csv_file` and `parquet_file` ops, so compiling a `csvFile()` or
`parquetFile()` for another dialect, such as SQLite, is a type error and throws `sqlite cannot compile: parquet_file`.

## `.select(selections)`

Like SQL `SELECT`. To keep or drop existing columns, use the plain-object form:

```typescript
orders.select({
    order_id: true, // keep
    amount: true, // keep
    customer_id: false, // drop (any column not mentioned is also dropped)
})
```

To compute new columns, use the callback form:

```typescript
orders.select(r => ({
    amount_usd: r.amount.div(100),
    placed_at: true, // keep the existing "placed_at" column
    constantly_42: ty.lit(42),
}))
```

## `.derive(derivations)`

Add or replace columns, keeping the others. Takes the same forms as `.select()`.

```typescript
orders.derive({ year_offset: ty.lit(2000) })
orders.derive(r => ({ amount_usd: r.amount.div(100) }))
```

## `.filter(r => condition)`

Keep the rows where a boolean expression is true.

```typescript
orders.filter(r => r.amount.gt(100))
orders.filter(r => r.amount.gt(50).and(r.is_paid.eq(true)))
```

## `.sort(keys)`

The plain-object form maps column names to `'asc'`, `'desc'`, or `{ dir, nulls }`; key order is sort priority.
The callback form takes sort keys built from expressions.

```typescript
orders.sort({ customer_id: 'asc', amount: { dir: 'desc', nulls: 'last' } })
orders.sort(r => [r.customer_id, r.amount.desc()])
```

## `.take(n)`

Keep the first `n` rows.

## `.groupBy(keys).agg(aggregations)` and `.agg(aggregations)`

`groupBy` returns a `GroupedRelation`; `.agg(...)` on it gives one row per group.
`.agg(...)` on a relation aggregates the whole relation into one row.
Both `groupBy` and `agg` accept a plain object or a callback.

```typescript
orders.groupBy({ customer_id: true }).agg(r => ({
    order_count: ty.count(),
    total_spent: r.amount.sum(),
    max_order: r.amount.max(),
}))
// columns: customer_id, order_count, total_spent, max_order

orders.groupBy(r => ({ amount_bucket: r.amount.div(100) })).agg({ order_count: ty.count() })

orders.agg(r => ({ order_count: ty.count(), revenue: r.amount.sum() }))
```

## Aggregate functions

`count`, `sum`, `mean`, `min` and `max`, like SQL's `COUNT`, `SUM`, `AVG`, `MIN` and `MAX`.
Each is both a function and a method: `ty.sum(r.amount)` is `r.amount.sum()`.
`ty.count()` counts rows (`COUNT(*)`); `ty.count(expr)` counts the non-null values of `expr`.

An aggregate is allowed only in `agg()`, unless it has a window (`.over()`, below).

## `.join(right, on, { how, suffix })`

`on` is a predicate callback that receives the columns of each side,
or the name (or array of names) of columns both sides share.
`how` is `'inner'` (default), `'left'`, `'right'` or `'full'`.

```typescript
const customers = ty.table('customers', { id: 'int64', name: 'string' })

orders.join(customers, (o, c) => o.customer_id.eq(c.id))
orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
orders.join(shipments, 'order_id') // equi-join on a shared column
orders.join(shipments, ['order_id', 'line_no'])
```

The result has every left column, then every right column:

- A right column whose name is also a left column is renamed with `suffix` (default `'_right'`).
  If the new name is taken too, that is a type error and a runtime error.
- With the shared-name form, each key column appears once.
  It holds the left value for `inner` and `left`, the right value for `right`,
  and the first non-null of the two for `full`.
- The columns of a side that may have no match become nullable:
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

`semiJoin` and `antiJoin` keep only the left columns. PRQL has neither, so they compile to SQL only.

## Subqueries: `.asScalar()` and `.isIn(relation)`

`asScalar()` turns a relation with one column and at most one row into a value, which is null when the relation is empty.
The types check the column count. The row count is checked when `asScalar()` is called:
the relation must end in a whole-relation `agg()` or a `take(1)`.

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
PRQL has no subqueries, so these compile to SQL only.

## Window functions: `.over(window)`

An aggregate followed by `.over({ groupBy, sortBy })` is evaluated once per row over that row's window.
Without `sortBy` the window is the whole group; with `sortBy` it is a running aggregate
up to and including the row's peers (SQL's default frame).

`ty.rowNumber()`, `ty.rank()` and `ty.denseRank()` have no value until they get a window, which must have an `sortBy`.

```typescript
orders.derive(r => ({
    customer_total: r.amount.sum().over({ groupBy: r.customer_id }),
    running_total: r.amount.sum().over({ groupBy: r.customer_id, sortBy: r.placed_at }),
    rank_in_customer: ty.rank().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
}))
```

Window functions may appear only in `derive()` and `select()`. To filter on one, derive it first:

```typescript
orders
    .derive(r => ({
        rn: ty.rowNumber().over({ groupBy: r.customer_id, sortBy: r.amount.desc() }),
    }))
    .filter(r => r.rn.le(3)) // each customer's three largest orders
```

## Raw SQL

`sql(text, dtype, dshape)` from `tybis-sql-compiler` is an expression whose SQL you write yourself:

```typescript
import { sql } from 'tybis-sql-compiler'

events.derive({
    year: sql(
        'EXTRACT(YEAR FROM occurred_at)',
        { typecode: 'int', size: 32, nullable: true },
        'columnar',
    ),
})
```

## Type safety

Every relation's schema is in its static type, so a missing column is a type error:

```typescript
const t = ty.table('t', { x: 'int32', y: 'float64' })

t.filter(r => r.z.gt(0))
// Property 'z' does not exist on type 'Cols<{ x: DTInt<32>; y: DTFloat<64>; }>'.
```

Every method updates the schema:

```typescript
const result = t.groupBy({ x: true }).agg(r => ({ mean_y: r.y.mean() }))
// Relation<{ x: DTInt<32>; mean_y: DTFloat<64>; }, ...>
```

The type also checks data types (`r.x.add(r.name)` with a string `name` is an error),
where aggregates may appear, and, as above, which compilers can compile the relation.
