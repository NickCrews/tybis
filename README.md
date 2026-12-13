# Tybis: the typesafe, portable dataframe library for TypeScript

Tybis is experimental and changes often. Don't depend on it yet.

An IR (intermediate representation) is a description of a program as plain data, which tools can inspect, transform,
and translate into other languages. A relational IR describes queries on tables: a tree of steps like
"read the `penguins` table", "keep the rows where `bill_length_mm > 40`", "group by `species`", "sum `body_mass_g`".
It says what result you want, not how any particular database should compute it.

Tybis is a typed relational IR, plus compilers that turn it into SQL, PRQL, or other targets.
On top of that, we provide a typesafe dataframe API that exposes schema errors at compile time.
See [docs/architecture.md](docs/architecture.md) for how the layers fit together.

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

Tybis does not execute queries yet, and it has no DDL or DML (`INSERT`, `CREATE TABLE`): it covers the equivalent of `SELECT`.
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

## API

### `table(name, schema)`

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

### Data types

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

### Intervals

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

Intervals have no order, since whether 1 month is longer than 30 days depends on the month.
So `gt`, `min`, sorting and the like are type errors on intervals.
Postgres's and DuckDB's `=` finds 1 month equal to 30 days; `eq` compiles to a comparison of each part instead.
Grouping by an interval still uses the backend's equality, so on Postgres and DuckDB one group holds both 1 month
and 30 days. `isIn` would too, so it rejects intervals.

SQLite and MySQL have no interval type. There an interval can only be a constant that shifts a date or timestamp,
which compiles to `date(x, '+3 months', 'floor', '+4 days')` (SQLite 3.46 or later) or nested `DATE_ADD`s.
SQLite keeps time to the millisecond.

### `.select(selections)`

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

### `.derive(derivations)`

Add or replace columns, keeping the others. Takes the same forms as `.select()`.

```typescript
orders.derive({ year_offset: ty.lit(2000) })
orders.derive(r => ({ amount_usd: r.amount.div(100) }))
```

### `.filter(r => condition)`

Keep the rows where a boolean expression is true.

```typescript
orders.filter(r => r.amount.gt(100))
orders.filter(r => r.amount.gt(50).and(r.is_paid.eq(true)))
```

### `.sort(keys)`

The plain-object form maps column names to `'asc'`, `'desc'`, or `{ dir, nulls }`; key order is sort priority.
The callback form takes sort keys built from expressions.

```typescript
orders.sort({ customer_id: 'asc', amount: { dir: 'desc', nulls: 'last' } })
orders.sort(r => [r.customer_id, r.amount.desc()])
```

### `.take(n)`

Keep the first `n` rows.

### `.groupBy(keys).agg(aggregations)` and `.agg(aggregations)`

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

### Aggregate functions

`count`, `sum`, `mean`, `min` and `max`, like SQL's `COUNT`, `SUM`, `AVG`, `MIN` and `MAX`.
Each is both a function and a method: `ty.sum(r.amount)` is `r.amount.sum()`.
`ty.count()` counts rows (`COUNT(*)`); `ty.count(expr)` counts the non-null values of `expr`.

An aggregate is allowed only in `agg()`, unless it has a window (`.over()`, below).

### `.join(right, on, { how, suffix })`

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

### Subqueries: `.asScalar()` and `.isIn(relation)`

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

### Window functions: `.over(window)`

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

### Raw SQL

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
