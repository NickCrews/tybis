# Dataframe API

The dataframe API is the typed, chainable front end of tybis: the [sources](#sources) such as `table()`, the methods of `Relation`
and `VExpr`, and functions such as `ty.count()` and `ty.lit()`. It builds the IR
described in [architecture.md](./architecture.md), and tracks the schema, dtypes and ops of every
relation in its static type. The design of joins, subqueries and window functions is in
[relational.md](./relational.md).

The examples assume:

```typescript
import * as ty from '@tybis/core'
```

## Data types

Modeled on the Apache Arrow types. Each is an object such as `{ typecode: 'int', size: 32, nullable: true }`;
in a schema you can write the shorthand instead.

| Shorthand                                                | Notes                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `int8`, `int16`, `int32`, `int64` (`int` = 64)           |                                                                                   |
| `float8`, `float16`, `float32`, `float64` (`float` = 64) |                                                                                   |
| `decimal`                                                | DECIMAL(18, 3); `ty.DTDecimal(p, s)` for others; see [decimals.md](./decimals.md) |
| `string`, `boolean`, `uuid`                              |                                                                                   |
| `date`                                                   | JS value: ISO 8601 string, `YYYY-MM-DD`                                           |
| `time`                                                   | JS value: ISO 8601 string, `HH:MM:SS[.fffffffff]`, no time zone                   |
| `timestamp`                                              | an instant, not a wall-clock date and time; JS value: `Date`                      |
| `interval`                                               | months, days and microseconds; see [intervals.md](./intervals.md)                 |
| `null`                                                   |                                                                                   |
| `custom`                                                 | an opaque backend type; object form only                                          |

Shorthands are nullable. For a non-null column use the object form, eg `{ typecode: 'int', size: 64, nullable: false }`.
Ops propagate nullability, and an outer join makes the columns of its outer side nullable.

Structs and maps are planned.

## Intervals

An interval is a span of calendar time: a number of months, a number of days and a number of microseconds, kept
apart because a month is 28 to 31 days and a day 23 to 25 hours. The dtype's `fields` (`'month'`, `'month_day'` or
`'month_day_time'`) says which parts may be nonzero.

```typescript
ty.interval({ months: 3, days: 4 }) // fields: 'month_day'
orders.derive(r => ({
    due: r.placed_on.add({ months: 1 }),
    reminder: r.placed_at.add({ hours: 36 }),
}))
```

| Expression                    | Result                                                  |
| ----------------------------- | ------------------------------------------------------- |
| `date.add(i)`, `date.sub(i)`  | `date`; `i` must have fields `'month'` or `'month_day'` |
| `timestamp.add(i)`, `.sub(i)` | `timestamp`                                             |
| `i.add(j)`, `i.sub(j)`        | `interval`, part by part                                |
| `i.mul(n)`                    | `interval`, part by part; `n` is an int                 |
| `i.eq(j)`                     | `boolean`: whether each part is equal                   |

Intervals have no order, and 1 month is not 30 days. The full spec, including how each backend runs intervals, is
in [intervals.md](./intervals.md).

## Decimals

A decimal is an exact number of `precision` digits, `scale` of them after the point. Its JS value is a string of
digits, eg `'12.50'`, so no digit is lost.

```typescript
const orders = ty.table('orders', { price: ty.DTDecimal(10, 2), qty: 'int32' })
ty.decimal('12.50') // DECIMAL(4, 2)
orders.derive(r => ({ total: r.price.mul(r.qty) })) // DECIMAL(20, 2)
```

Sums and products of decimals and ints are decimals with room for their digits, as in DuckDB; with a float the
result is the float, and `div` gives a `float64`. SQLite and PRQL have no decimal type. The full spec is in
[decimals.md](./decimals.md).

## Casts

`ty.cast(expr, dtype)` converts a number or a string to an int, float, decimal or string, like SQL's `CAST`:

```typescript
ty.cast(r.price, 'float64')
ty.cast(r.amount_text, ty.DTDecimal(10, 2))
ty.cast(r.id, 'string')
```

## Lists

A list column holds a variable-length list of values of one dtype, like Postgres's `T[]` and DuckDB's `LIST`.
Its dtype is `ty.DTList(element)`, where `element` is a dtype or a shorthand, eg `ty.DTList('string')`.

```typescript
const people = ty.table('people', { id: 'int64', team: 'string', tags: ty.DTList('string') })
people.filter(r => r.tags.hasAny(['volunteer', 'donor']))
people.groupBy({ team: true }).agg(r => ({ ids: r.id.collect() }))
```

| Expression                     | Result                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------- |
| `list.hasAny(values)`          | `boolean`: whether the list has an element equal to one of `values`                   |
| `list.hasAll(values)`          | `boolean`: whether the list has an element equal to each of `values`                  |
| `list.length()`                | `int64`: the number of elements, nulls included; 0 for an empty list                  |
| `x.collect()`, `ty.collect(x)` | an aggregate: the values of `x` in each group as a list, nulls included, in any order |
| `ty.list(values, element)`     | a list literal of JS values, eg `ty.list(['a', 'b'], 'string')`                       |

`values` is an array of JS values, which become literals of the list's element dtype, or a list expression whose
elements compare with the list's, eg a list of `int32` with a list of `float64`. Null elements match nothing: `hasAny`
is false for no values, and `hasAll` ignores null values, so it is true for no values. Both are null when either
list is null. `collect()` is null when there are no rows, as in `agg()` over an empty relation, and works under a
window like any aggregate.

Lists have no order, so `min()`, `max()` and sorting by a list are type errors, and `eq()` does not take a list.
`memTable()` cannot hold a list column, and lists of intervals cannot be compared.

Only DuckDB and Postgres have a list type. For SQLite, MySQL and PRQL, a relation that reads or makes a list,
including a `table()` with a list column, is a type error, and throws `sqlite cannot compile: dtype:list` if the
types were bypassed.

| Op               | DuckDB                    | Postgres                          |
| ---------------- | ------------------------- | --------------------------------- |
| `hasAny(values)` | `list_has_any(x, values)` | `x && values`                     |
| `hasAll(values)` | `list_has_all(x, values)` | `x @> array_remove(values, NULL)` |
| `length()`       | `len(x)`                  | `cardinality(x)`                  |
| `collect()`      | `array_agg(x)`            | `array_agg(x)`                    |
| `ty.list(...)`   | `CAST(ARRAY[...] AS T[])` | `CAST(ARRAY[...] AS T[])`         |

On Postgres a list of strings is `TEXT[]`: its array operators do not compare a `TEXT[]` with a `VARCHAR[]`, so a
column compared with a list literal should be `TEXT[]`. Postgres has no arrays of arrays, so a list of lists throws,
and `collect()` of a list column builds a 2-D array, which needs every list to have the same length.

## Sources

A relation starts from a source, which says where its rows come from. Every operation below works
the same whatever the source, since operations only depend on the schema. Building a query never does
IO, so every source is given its schema up front.

| Source                            | Rows come from                           | Compiles to                       |
| --------------------------------- | ---------------------------------------- | --------------------------------- |
| `table(name, schema)`             | A table or view in the backend's catalog | All SQL dialects, PRQL            |
| `memTable(data, schema?)`         | JS values, inlined into the query        | All SQL dialects, PRQL            |
| `csvFile(path, schema, options?)` | A CSV file, read when the query runs     | DuckDB SQL, PRQL targeting DuckDB |
| `parquetFile(path, schema)`       | A Parquet file, read when the query runs | DuckDB SQL, PRQL targeting DuckDB |
| `relation(schema)`                | Nowhere: a placeholder for `replace()`   | Nothing until it is replaced      |

Compiling a source for a target that cannot read it, such as `toSql(csvFile(...), 'sqlite')`, is a
type error, and throws `sqlite cannot compile: csv_file` if the types were bypassed.

### `table(name, schema)`

A table or view in the database. The schema maps column names to [data types](#data-types).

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

### `memTable(data, schema?)`

Rows given as JS values: an array of row objects, or an object of column arrays. Each value is `null`
or the JS value for its column's dtype, as listed in [Data types](#data-types).

```typescript
ty.memTable([{ species: 'Adelie', year: 2007 }], { species: 'string', year: 'int32' })
ty.memTable(
    { species: ['Adelie', 'Gentoo'], year: [2007, 2008] },
    { species: 'string', year: 'int32' },
)
ty.memTable([{ species: 'Adelie', bill_length_mm: 39.1 }]) // inferred: { species: string, bill_length_mm: float64 }
```

Without a schema, each column's dtype is inferred with the same rules as `lit()`: a `number` is
`float64` and a `Date` is a `timestamp`. Inference throws for empty data, a column of only nulls, and a
column that mixes JS types; pass a schema for those, or for ints and dates.

The rows are stored in the query as one literal per cell, so a query with a `memTable()` still
serializes to JSON. SQL compilers write them as `SELECT ... UNION ALL SELECT ...` and cast each column to
the dialect's type for its dtype, eg `CAST("seen" AS DATE)`; SQLite, which has no date or time types,
casts dates and times to `TEXT`. The PRQL compiler writes a relation literal, `from [{...}, ...]`, which cannot hold uuid values
or zero rows, so those throw.

### `csvFile(path, schema, options?)`

A CSV file that the backend reads when the query runs. The backend parses each column as its declared
dtype and fails if the file does not match. `options` sets `delimiter`, `header` and `nullString`; unset
options use the backend's defaults. `options.backend` passes options to one backend's reader; see
[Backend options](#backend-options).

```typescript
const penguins = ty.csvFile(
    'data/penguins.csv',
    { species: 'string', year: 'int32' },
    { nullString: 'NA' },
)
toSql(penguins, 'duckdb')
// SELECT * FROM read_csv('data/penguins.csv', columns = {'species': 'VARCHAR', 'year': 'INTEGER'}, nullstr = 'NA') AS _src
```

### `parquetFile(path, schema, options?)`

A Parquet file that the backend reads when the query runs. The file stores its own schema, but reading
it would be IO, so the schema is given here too. The backend reads only the schema's columns, casts each
to its declared dtype, and fails if one is missing from the file. Other columns in the file are ignored.
`options.backend` passes options to one backend's reader; see [Backend options](#backend-options).

```typescript
const penguins = ty.parquetFile('data/penguins.parquet', { species: 'string', year: 'int32' })
toSql(penguins, 'duckdb')
// SELECT * FROM (SELECT CAST(_file."species" AS VARCHAR) AS "species", CAST(_file."year" AS INTEGER) AS "year" FROM read_parquet('data/penguins.parquet') AS _file) AS _src
```

### Backend options

Each backend's file readers take more options than tybis has portable names for. `options.backend`
passes them through, keyed by dialect name:

```typescript
const sales = ty.csvFile(
    'data/sales.csv',
    { day: 'date', amount: 'float64' },
    { header: true, backend: { duckdb: { dateformat: '%d/%m/%Y', sample_size: -1 } } },
)
toSql(sales, 'duckdb')
// SELECT * FROM read_csv('data/sales.csv', columns = {...}, header = true, dateformat = '%d/%m/%Y', sample_size = -1) AS _src
```

A backend writes its own entries into the reader call as named arguments, after the portable options,
and ignores the other backends' entries, so the query stays portable. tybis does not check them against
the backend: it checks only that names are identifiers and values are strings, finite numbers or booleans.
The PRQL compiler, whose file reads run on DuckDB, uses the `duckdb` entries.

### `relation(schema)` and `replace(query, [[old, new], ...])`

`relation()` makes a placeholder: a relation with a schema and no storage. Build a query on it once,
then use `replace()` to give it rows for each place the query runs.

```typescript
const people = ty.relation({ name: 'string', age: 'int32' })
const adults = people.filter(r => r.age.ge(18)).select({ name: true })

toSql(ty.replace(adults, [[people, ty.table(['hr', 'people'], people.schema)]]))
toSql(
    ty.replace(adults, [[people, ty.memTable([{ name: 'Ann', age: 30 }], people.schema)]]),
    'sqlite',
)
```

`replace()` returns a copy of `query` with each `old` relation swapped for its `new` one, wherever it
appears: on either side of a join, inside a subquery, or in several places at once. One call can fill
every input of a query. `old` is matched by a key that depends on what it is:

| `old`                      | Matched by                                 | So                                                                     |
| -------------------------- | ------------------------------------------ | ---------------------------------------------------------------------- |
| a `relation()` placeholder | its id, a random UUID made by `relation()` | it is found in a copy of the query, such as one read back from JSON    |
| a `table()`                | its path                                   | `ty.table('people', schema)` matches every `people` table in the query |
| any other relation         | identity: the same object                  | an equal relation built separately does not match                      |

Two `relation()` calls with the same schema make two placeholders with different ids, which can be
joined to each other and replaced separately. A table can be used as a named input: the query runs
against the real table unless a test replaces it, eg with a `memTable()`. Unlike a placeholder, a table
left unreplaced compiles.

Each `new` must have the same column names and dtypes as its `old`, which is checked by the type checker
and again at run time. A placeholder or table matched in the query must also have the schema of `old`.
`replace()` throws for an `old` that is not in the query or is listed twice.

No compiler compiles a placeholder, so compiling a query that contains one is a type error. The result of
`replace()` is typed as having no placeholders, even if one was left unreplaced; compiling it then throws.

### `canonicalIds(query)`

The random ids make a query's JSON differ from run to run. `canonicalIds()` returns a copy with its
placeholder ids renumbered `$0`, `$1`, ... in the order a walk of the query first reaches them, so two
queries built the same way serialize identically. Use it for snapshots, hashes and diffs.

```typescript
const a = ty.relation({ id: 'int32' })
const q = a.join(ty.relation({ id: 'int32' }), (l, r) => l.id.eq(r.id))
ty.canonicalIds(q) // the placeholders' ids are '$0' and '$1'
```

The new ids are unique only within the query, so do not combine the placeholders of two queries that
were each passed through `canonicalIds()`.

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

`div()` never truncates: dividing two ints or decimals gives a `float64`, on every dialect.

## `.filter(r => condition)`

Keep the rows where a boolean expression is true.

```typescript
orders.filter(r => r.amount.gt(100))
orders.filter(r => r.amount.gt(50).and(r.is_paid.eq(true)))
```

### `.isIn([...values])`

`expr.isIn(values)` is whether the value equals one of `values`: JS values, which become literals of the
expression's dtype, or expressions of a comparable dtype, such as other columns or `.asScalar()` subqueries.
A value of an incomparable dtype is a type error. `values` must be an array; spread a `Set` into one.

```typescript
orders.filter(r => r.status.isIn(['shipped', 'delivered']))
orders.filter(r => r.status.isIn(['shipped', 'delivered']).not())
orders.filter(r => r.status.isIn(['shipped']).or(r.status.isNull())) // also keep nulls
```

It compiles to SQL's `x IN (a, b)` and PRQL's `x | in [a, b]`. Nulls follow Polars rather than SQL: a null in
the list matches nothing and is left out of the compiled list, and a null `x` gives null for any list.

| `x`    | `[1, 2]` | `[1, null]` | `[]`  | `[]`, then `.not()` |
| ------ | -------- | ----------- | ----- | ------------------- |
| `1`    | true     | true        | false | true                |
| `2`    | false    | false       | false | true                |
| `null` | null     | null        | null  | null                |

Other libraries and the databases differ on nulls and empty lists:

| Case                  | tybis | Polars | Ibis  | pandas | DuckDB, Postgres   | SQLite |
| --------------------- | ----- | ------ | ----- | ------ | ------------------ | ------ |
| `2` in `[1, null]`    | false | false  | null  | false  | null               | null   |
| `null` in `[1, 2]`    | null  | null   | null  | false  | null               | null   |
| `null` in `[]`        | null  | null   | false | false  | `IN ()` is invalid | false  |
| `null` in `[1, null]` | null  | null   | null  | false  | null               | null   |

So an empty list compiles to `CASE WHEN x IS NULL THEN NULL ELSE FALSE END`, or to `FALSE` when `x`'s dtype
is not nullable.

- A null `x` gives null, so both `isIn` and `isIn().not()` drop the row in a filter; add `.or(x.isNull())` to keep it.
- An expression in `values` that is null at runtime, such as a nullable column, is passed to SQL as is: when
  nothing matches, the result is null.
- Each JS string, date, time, timestamp and uuid is a query parameter. A list of tens of thousands of them
  can pass a backend's limit on parameters (65,535 on Postgres and MySQL, 32,766 on SQLite by default);
  for a list that long, `semiJoin` a `memTable()` instead.
- Intervals have no `isIn`; see [intervals.md](./intervals.md#equality-and-order).

`.isIn(relation)` tests membership in a subquery instead; see [Subqueries](#subqueries-asscalar-and-isinrelation).

## `.sort(keys)`

The plain-object form maps column names to `'asc'`, `'desc'`, or `{ dir, nulls }`; key order is sort priority.
The callback form takes sort keys built from expressions.
Nulls sort last in either direction, on every dialect, unless `nulls: 'first'` is given.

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

`count`, `countDistinct`, `sum`, `mean`, `min`, `max` and `collect`, like SQL's `COUNT`,
`COUNT(DISTINCT ...)`, `SUM`, `AVG`, `MIN`, `MAX` and `array_agg`.
Each is both a function and a method: `ty.sum(r.amount)` is `r.amount.sum()`.
`ty.count()` counts rows (`COUNT(*)`); `ty.count(expr)` counts the non-null values of `expr`;
`ty.countDistinct(expr)` counts its distinct non-null values and returns an int64.

```typescript
orders.groupBy({ region: true }).agg(r => ({ customers: r.customer_id.countDistinct() }))
```

`countDistinct` rejects intervals: SQL's `DISTINCT` finds 1 month and 30 days equal, while `eq` does not.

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

`sql(text, dtype, dshape)` from `@tybis/sql` is an expression whose SQL you write yourself:

```typescript
import { sql } from '@tybis/sql'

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
