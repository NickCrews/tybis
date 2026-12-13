# Dataframe API

The dataframe API is the typed, chainable front end of tybis: `table()`, the methods of `Relation`
and `VExpr`, and functions such as `ty.count()` and `ty.lit()`. It builds the IR
described in [architecture.md](./architecture.md), and tracks the schema, dtypes and ops of every
relation in its static type. The design of joins, subqueries and window functions is in
[relational.md](./relational.md).

The examples assume:

```typescript
import * as ty from '@tybis/core'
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
| `interval`                                               | months, days and microseconds; see [Intervals](#intervals)      |
| `null`                                                   |                                                                 |
| `custom`                                                 | an opaque backend type; object form only                        |

Shorthands are nullable. For a non-null column use the object form, eg `{ typecode: 'int', size: 64, nullable: false }`.
Ops propagate nullability, and an outer join makes the columns of its outer side nullable.

Arrays, structs and maps are planned.

## Intervals

An interval is a span of calendar time, stored as Postgres and DuckDB do: a number of months, a number of days,
and a number of microseconds. They are kept apart because a month is 28 to 31 days, and a day is 23 to 25 hours
across a daylight saving change, so 3 months and 4 days is `{ months: 3, days: 4, micros: 0 }`.

The dtype's `fields` says which parts may be nonzero: `'month'`, `'month_day'` or `'month_day_time'`.
It decides the result type of date arithmetic before the query runs.
The `interval` shorthand is `'month_day_time'`.
`ty.interval(parts)` takes the narrowest fields that hold the parts it names:

```typescript
ty.interval({ months: 3, days: 4 }) // fields: 'month_day'
ty.interval({ hours: 36 }) // fields: 'month_day_time'
```

Parts are integers and may be negative: `years`, `months`, `weeks`, `days`, `hours`, `minutes`, `seconds`,
`milliseconds`, `microseconds`. Years become months and weeks become days. Months never become days, and days
never become hours.

| Expression                    | Result                                                        |
| ----------------------------- | ------------------------------------------------------------- |
| `date.add(i)`, `date.sub(i)`  | `date`; `i` must have fields `'month'` or `'month_day'`       |
| `timestamp.add(i)`, `.sub(i)` | `timestamp`                                                   |
| `i.add(j)`, `i.sub(j)`        | `interval`, part by part, with the wider fields of the two    |
| `i.mul(n)`                    | `interval`, part by part; `n` is an int                       |
| `i.eq(j)`                     | `boolean`: whether the months, days and micros are each equal |

A date or timestamp is shifted by months first, then days, then microseconds.
Adding months keeps the day of the month, clamped to the month's last day: Jan 31 plus 1 month is Feb 29 in 2024.
On a timestamp, months and days keep the wall-clock time in the backend's session time zone, and microseconds add
exact time; SQLite works in UTC.

Intervals have no order, because how long an interval is depends on the date it is added to.
From Jan 1, 1 month is 31 days, longer than 30 days; from Feb 1, 2023 it is 28 days, shorter.
Likewise 1 day is 23 or 25 hours across a daylight saving change.
No order agrees with that: ordering by a length with 30-day months, as Postgres and DuckDB do, makes 1 month equal
to 30 days, which `eq` says it is not; ordering by (months, days, micros) agrees with `eq` but puts 1 month after
1000 days. So `gt`, `min`, sorting and the like are type errors on intervals.
Postgres's and DuckDB's `=` finds 1 month equal to 30 days; `eq` compiles to a comparison of each part instead.
Grouping by an interval still uses the backend's equality, so on Postgres and DuckDB one group holds both 1 month
and 30 days. `isIn` would too, so it rejects intervals.

SQLite and MySQL have no interval type. There an interval can only be a constant that shifts a date or timestamp,
which compiles to `date(x, '+3 months', 'floor', '+4 days')` (SQLite 3.46 or later) or nested `DATE_ADD`s.
SQLite keeps time to the millisecond.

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
