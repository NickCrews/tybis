# Lists

A list column holds a variable-length list of values of one dtype, like Postgres's `T[]` and DuckDB's `LIST`.
Its dtype is `ty.DTList(element)`, where `element` is a dtype or a shorthand:

```typescript
const people = ty.table('people', {
    id: 'int64',
    team: 'string',
    tags: ty.DTList('string'),
    scores: ty.DTList('int32'),
})
people.filter(r => r.tags.hasAny(['volunteer', 'donor']))
people.groupBy({ team: true }).agg(r => ({ ids: r.id.collect() }))
people.derive(r => ({ top: r.scores.filter(s => s.gt(90)).sort('desc') }))
```

The list and each of its elements may be null. A null list and an empty list `[]` are different values, and the
ops below treat them differently.

## Ops

| Expression                     | Result                                                          |
| ------------------------------ | --------------------------------------------------------------- |
| `list.hasAny(values)`          | `boolean`: whether some element equals some element of `values` |
| `list.hasAll(values)`          | `boolean`: whether each element of `values` equals some element |
| `list.length()`                | `int64`: the number of elements                                 |
| `list.filter(x => predicate)`  | the list of elements for which `predicate` is true              |
| `list.map(x => expr)`          | the list of `expr` for each element                             |
| `list.sort(direction?, opts?)` | the list sorted; `direction` is `'asc'` (default) or `'desc'`   |
| `x.collect()`, `ty.collect(x)` | an aggregate: the values of `x` in each group as a list         |
| `ty.list(values, element)`     | a list literal of JS values, eg `ty.list(['a', 'b'], 'string')` |

`values` is an array of JS values, which become literals of the list's element dtype, or a list expression. The two
lists' elements must compare: the same dtype, or both numeric, eg a list of `int32` with a list of `float64`.

## Nulls and empty lists

Every op on a null list gives null, except `collect()`, which takes no list. The tables below were checked on
DuckDB and on Postgres, which give the same results.

### `hasAny` and `hasAll`

Null elements never equal anything, so `hasAny` ignores them on both sides. `hasAll` ignores null elements of
`values`; a null element of the list matches nothing.

| list        | values      | `hasAny` | `hasAll` |
| ----------- | ----------- | -------- | -------- |
| `[1, 2]`    | `[2, 3]`    | true     | false    |
| `[1, 2]`    | `[3]`       | false    | false    |
| `null`      | `[1]`       | null     | null     |
| `[1]`       | `null`      | null     | null     |
| `[]`        | `[1]`       | false    | false    |
| `[1]`       | `[]`        | false    | true     |
| `[]`        | `[]`        | false    | true     |
| `[1, null]` | `[3]`       | false    | false    |
| `[1, null]` | `[1]`       | true     | true     |
| `[1]`       | `[null]`    | false    | true     |
| `[1, null]` | `[null]`    | false    | true     |
| `[1, 2]`    | `[1, null]` | true     | true     |
| `[null]`    | `[1]`       | false    | false    |
| `[1, 1]`    | `[1, 1]`    | true     | true     |

So `hasAny([])` is always false and `hasAll([])` always true, for any non-null list, as for "any" and "every" of an
empty set. Duplicates make no difference.

### `length`

Null elements count: `[null]` has length 1, `[]` has length 0, and a null list has a null length.

### `filter`, `map` and `sort`

| list              | `filter(x => x.gt(1))` | `map(x => x.mul(10))` | `sort()`          | `sort('desc')`    |
| ----------------- | ---------------------- | --------------------- | ----------------- | ----------------- |
| `[3, null, 1, 3]` | `[3, 3]`               | `[30, null, 10, 30]`  | `[1, 3, 3, null]` | `[3, 3, 1, null]` |
| `[]`              | `[]`                   | `[]`                  | `[]`              | `[]`              |
| `null`            | null                   | null                  | null              | null              |

- `filter` keeps the elements in their order and drops those for which the predicate is false **or null**, as
  `.filter()` of a relation drops rows. So `x.gt(1)` drops null elements; `x.isNull().or(x.gt(1))` keeps them. A
  list where nothing matches gives `[]`, not null.
- `map` gives a list of the same length, in the same order. Null elements are passed to the lambda like any other
  value, so `x.mul(10)` of a null is null, and `x.isNull()` of one is true. Its dtype is a list of the lambda's dtype.
- `sort` keeps duplicates. Null elements go last in either direction, as in `.sort()` of a relation; pass
  `{ nulls: 'first' }` to put them first. The element dtype must have an order, so a list of intervals or of lists
  cannot be sorted.

A lambda may read the row's columns and the elements of the lambdas around it:

```typescript
// For each score, how many of the row's other scores are higher.
people.derive(r => ({ rank: r.scores.map(s => r.scores.filter(o => o.gt(s)).length()) }))
```

It may not hold an aggregate or a window function. Each lambda's element is named in the tree by how deeply lambdas
nest inside it (`e1` for one with none inside, `e2` around that, ...), so a query built twice has the same JSON, and
an inner element never hides an outer one.

### `collect`

`collect()` keeps nulls: a group whose values are `1, null, 3` gives a list of three elements, and a group of only
nulls gives `[null, null]`, not null or `[]`. With no rows it gives null, not `[]`, as in `agg()` over an empty
relation. The order of the list is not specified; `.sort()` it for a stable result:

```typescript
people.groupBy({ team: true }).agg(r => ({ ids: r.id.collect().sort() }))
```

Under a window it is the values of the rows in the row's window, and with `sortBy`, of the rows up to and including
the row's peers.

## What lists cannot do

- Lists have no order, so `min()`, `max()` and sorting a relation by a list are type errors, and `eq()` does not take
  a list.
- `memTable()` cannot hold a list column, and lists of intervals cannot be compared with `hasAny` or `hasAll`.

## Backends

Only DuckDB and Postgres have a list type. For SQLite, MySQL and PRQL, a relation that reads or makes a list,
including a `table()` with a list column, is a type error, and throws `sqlite cannot compile: dtype:list` if the
types were bypassed.

| Op               | DuckDB                              | Postgres                                                |
| ---------------- | ----------------------------------- | ------------------------------------------------------- |
| `hasAny(values)` | `list_has_any(x, values)`           | `x && values`                                           |
| `hasAll(values)` | `list_has_all(x, values)`           | `x @> array_remove(values, NULL)`                       |
| `length()`       | `len(x)`                            | `cardinality(x)`                                        |
| `filter(...)`    | `list_filter(x, lambda e: ...)`     | `ARRAY(SELECT e FROM unnest(x) ... WHERE ... ORDER BY)` |
| `map(...)`       | `list_transform(x, lambda e: ...)`  | `ARRAY(SELECT ... FROM unnest(x) ... ORDER BY)`         |
| `sort(...)`      | `list_sort(x, 'ASC', 'NULLS LAST')` | `ARRAY(SELECT e FROM unnest(x) ... ORDER BY e ...)`     |
| `collect()`      | `array_agg(x)`                      | `array_agg(x)`                                          |
| `ty.list(...)`   | `CAST(ARRAY[...] AS T[])`           | `CAST(ARRAY[...] AS T[])`                               |

On Postgres:

- `@>` is false when its right side holds a null, so `hasAll` removes the nulls first.
- `filter`, `map` and `sort` unnest the array `WITH ORDINALITY` to keep its order, and check for a null list first,
  since `ARRAY(...)` of a null list would be `{}`. The list is selected once in a derived table that both read,
  `(SELECT CASE WHEN l IS NULL THEN NULL ELSE ARRAY(... unnest(l) ...) END FROM (SELECT <list> AS l) AS s)`, so a
  chain such as `filter(...).map(...).sort()` writes each op once. Each op is a subquery per row, so on long lists
  they are slower than DuckDB's built-in list functions. A lambda's element is named `_tybis_e1`, `_tybis_e2`, ...,
  so it does not hide a column the lambda reads.
- A window function cannot be unnested, so `filter`, `map` and `sort` of one, eg
  `r.id.collect().over(...).sort()`, throw when compiled for Postgres; the same query builds, and compiles and
  runs on DuckDB. Derive the window in an earlier `.derive()` and sort that column. A lowering
  for Postgres could do that rewrite itself; none does yet.
- A list of strings is `TEXT[]`: Postgres's array operators do not compare a `TEXT[]` with a `VARCHAR[]`, so a column
  compared with a list literal should be `TEXT[]`.
- Postgres has no arrays of arrays, so a list of lists throws, and `collect()` of a list column builds a 2-D array,
  which needs every list to have the same length.
