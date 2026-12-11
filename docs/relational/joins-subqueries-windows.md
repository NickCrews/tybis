# Joins, subqueries and window functions

This document describes the API and semantics of joins, subqueries and window functions in tybis,
the decisions behind them, what they cost in the type system, and what is still open.
The README has the user-facing reference; this is the design record.

Status: DuckDB and SQLite SQL are covered by tests (snapshots for both, and queries run on SQLite through
`node:sqlite`); Postgres and MySQL use the same ANSI handlers but are not run.
PRQL output is snapshot-tested; the snapshots were checked against `prqlc` 0.13, which is not a dependency.

## API at a glance

```ts
const orders = ty.table('orders', {
    order_id: 'int64',
    customer_id: 'int64',
    amount: 'float64',
    placed_at: 'timestamp',
})
const customers = ty.table('customers', { id: 'int64', name: 'string' })

// Joins
orders.join(customers, (o, c) => o.customer_id.eq(c.id)) // inner
orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
orders.join(shipments, 'order_id', { how: 'full' }) // shared-key shorthand
employees.join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
sizes.crossJoin(colors)
customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))

// Whole-relation aggregate (needed for scalar subqueries)
orders.agg(r => ({ avg: r.amount.mean() }))

// Subqueries
const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
orders.filter(r => r.amount.gt(avg))
orders.filter(r => r.customer_id.isIn(customers.select({ id: true })))

// Window functions
orders.derive(r => ({
    customer_total: r.amount.sum().over({ partitionBy: r.customer_id }),
    running_total: r.amount.sum().over({ partitionBy: r.customer_id, orderBy: r.placed_at }),
    rn: ty.rowNumber().over({ partitionBy: r.customer_id, orderBy: r.amount.desc() }),
}))
```

## Op representation

| Op                                     | Kind                               | Children                                                                               |
| -------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------- |
| `JoinOp` (relational)                  | `join`                             | `left: IROp`, `right: IROp`, `how`, `on: IVOp \| undefined`, `outputs: [name, IVOp][]` |
| `GroupOp` with no keys                 | `group`                            | as before; `keys` is `[]`                                                              |
| `ScalarSubqueryOp` (value)             | `scalar_subquery`                  | `relation: IROp`                                                                       |
| `InSubqueryOp` (value)                 | `in_subquery`                      | `operand: IVOp`, `relation: IROp`                                                      |
| `WindowOp` (value)                     | `window`                           | `func: IVOp`, `partitionBy: IVOp[]`, `orderBy: SortSpec[]`                             |
| `RowNumberOp`, `RankOp`, `DenseRankOp` | `row_number`, `rank`, `dense_rank` | none; valid only as a `WindowOp.func`                                                  |
| `CoalesceOp`                           | `coalesce`                         | `operands: IVOp[]`; used for the key of a full join                                    |

`ColRefOp` has an optional `side: 'left' | 'right'`. It is set only on references inside a `JoinOp`
(`on` and `outputs`); everywhere else a column reference reads the single input of the op that holds it.

`walkVOp()`, `childVOps()` and `someVOp()` (exported from `tybis`) find the operands of any value op by
looking for properties that are value ops, arrays of them, or sort keys. They do not descend into
relations held by an op (a subquery's relation is a different scope). The validation below and the SQL
planner use them.

## Joins

### Naming the two sides

The predicate is a callback with one argument per side: `(l, r) => l.customer_id.eq(r.id)`.
Each argument is a typed column namespace, so `r.customer_id` on a relation without that column is a
type error, and a runtime error with a typo suggestion:

```
Property 'customer_id' does not exist on type 'Cols<{ id: DTInt<64>; name: DTString; }>'.
```

The namespaces build `ColRefOp`s tagged with their side. A self-join works without aliasing because the
side tag, not the relation's identity, says which input a column comes from: `employees.join(employees, ...)`
holds the same `FromOp` twice.

A predicate that reads a column through anything other than the callback's arguments
(eg `orders.cols.customer_id`, which has no side) is rejected when the join is built, as is a predicate
that contains an aggregate or a window function, or is not boolean.

Alternatives considered:

- _Columns bound to their relation_ (Ibis style: `orders.customer_id == customers.id`). This needs a
  relation identity in every column reference, and a self-join needs an explicit `.view()` to make two
  identities. tybis column references are name + dtype, and the callback style is already how every
  other method reads columns.
- _A single namespaced argument_ (`r => r.left.customer_id.eq(r.right.id)`). Equivalent, more verbose.

### Equi-join shorthand

`on` may be a column name both sides have, or an array of them: `orders.join(shipments, 'order_id')`.
It builds `l.k = r.k AND ...`. The types only accept names present on both sides whose dtypes are
comparable (`JoinKey<L, R>`). Shared names with different names on each side are not supported by the
shorthand; use the callback. An object form (`{ customer_id: 'id' }`) was left out to keep one shorthand.

### Output columns

The result is a flat relation: every left column, then every right column, in schema order.

- **Collisions.** A right column whose name is also a left column is renamed to `${name}${suffix}`;
  `suffix` defaults to `'_right'` (as in Ibis). If the renamed column collides again, that is a type
  error on the `right` argument and a runtime error:

    ```
    Argument of type 'Relation<{ x: DTInt<64>; }, FromOp<{ x: DTInt<64>; }>>' is not assignable to parameter of type
    'Relation<{ x: DTInt<64>; }, any> & { "Renaming a right column to 'x_right' collides with another column; pass a different suffix": never; }'.
    ```

    Alternatives considered: _error on any collision_ forces a `select()` rename before every self-join and
    most real joins; _namespaced output_ (`r.left.id`, `r.right.id` after the join) means every later op
    needs two levels of access, and SQL output still needs flat names.

- **Shorthand keys appear once**, as with SQL `USING`. For `inner` and `left` the key holds the left
  value, for `right` the right value, and for `full` `COALESCE(l.k, r.k)`. With the callback form, both
  key columns are kept (the predicate is not analysed).
- **Nullability.** The columns of a side that may have no match become `nullable: true`, in the static
  dtype and at runtime: the right side for `left`, the left side for `right`, both for `full`. A
  coalesced full-join key is nullable if either key is. Inner joins change nothing, although an inner
  equi-join's keys can never be null (see Open questions). The predicate sees the original dtypes.
- `semiJoin` and `antiJoin` return the left schema unchanged.

The output columns are stored on the op as `outputs: [name, IVOp][]`, value expressions over side-tagged
references. Compilers do not recompute names or nullability; they emit `outputs` as a projection.

### Join kinds

`join()` takes `how: 'inner' | 'left' | 'right' | 'full'` (default `'inner'`). `crossJoin()`,
`semiJoin()` and `antiJoin()` are separate methods: a cross join has no predicate, and semi/anti joins
have a different output schema. All seven are one `JoinOp` with a `how` field.

`antiJoin` compiles to `NOT EXISTS`, so a left row whose key is null is kept. `x.isIn(sub).not()` is the
SQL `NOT IN` and returns null (drops the row) when the subquery holds a null; the docstrings point
this out.

### Compilation

**SQL.** A join starts a new query level. Each input that is a bare table is referenced by name; any
other input is planned into its own CTE. The inputs are aliased `"l"` and `"r"`, side-tagged references
compile to `"l"."col"` / `"r"."col"`, and the level's SELECT list is the join's `outputs`:

```sql
SELECT "l"."order_id" AS "order_id", ..., "r"."amount" AS "amount_right"
FROM "orders" AS "l" LEFT JOIN "shipments" AS "r" ON "l"."order_id" = "r"."order_id"
```

Because the level has an explicit SELECT list, a following filter, derive or group reads the output
names from a CTE. Semi and anti joins compile to `SELECT * FROM <left> AS "l" WHERE [NOT] EXISTS (SELECT 1 FROM <right> AS "r" WHERE ...)`;
later filters join that WHERE. Fixed aliases are safe because every join input is either a table or a
CTE, so an alias never needs to reach into a nested SELECT.

**PRQL.** `from l = <left>`, `join side:<how> r = <right> (<predicate>)`, then `select { ... }`.
A non-table input is a parenthesized pipeline. Cross joins compile to `join r = ... true`.
PRQL has no semi or anti join; `toPrql` throws `PRQL has no semi join`.

## Subqueries

### Scalar subqueries: `asScalar()`

`relation.asScalar()` returns a `VExpr` with dshape `scalar` and the dtype of the single column, made
nullable (an empty relation gives null).

A relation used as a value must be **provably one column and at most one row**:

- _One column_ is checked by the types, through a `this` parameter:

    ```
    The 'this' context of type 'Relation<{ a: DTFloat<64>; b: DTFloat<64>; }, GroupOp<...>>' is not assignable to
    method's 'this' of type 'Relation<{ 'asScalar() needs a relation with exactly one column': DataType; }, any>'.
    ```

- _At most one row_ is checked when `asScalar()` is called, by walking the op chain: the relation must
  reach a whole-relation `agg()` (a `GroupOp` with no keys) or a `take(n)` with `n <= 1`, through ops that
  do not add rows (filter, sort, derive, select, group, semi/anti join). Otherwise:
  `asScalar() needs a relation with at most one row: end it with agg() or take(1)`.

Row cardinality is not in the types. Tracking it would need a phantom "at most one row" parameter on
`Relation` that every method propagates, or reading it from the op type `O` (which loses information
because ops like `FilterOp<S>` do not carry their source's op type). See Open questions.

`Relation.agg()` (aggregate the whole relation) was added for this: before, `groupBy()` required a key,
so there was no way to build a one-row aggregate.

### `IN (subquery)`: `expr.isIn(relation)`

`isIn` takes a relation with one column whose dtype is comparable to the expression; both are checked
in the types and at runtime:

```
Argument of type 'Relation<{ id: DTInt<64>; since: DTDate; }, FromOp<...>>' is not assignable to parameter of type
'Relation<...> & { 'isIn() needs a relation with exactly one column': never; }'.
```

It has the shape of its operand (columnar for a column). It accepts any structural `{ _op, schema }`, so
`value/expr.ts` does not import `Relation`.

### Correlation

Subqueries are **uncorrelated**: the relation is compiled on its own. A subquery cannot read the columns
of the relation it is used in. This is not enforced, and cannot be with name-based column references:

```ts
// Wrong: inside the subquery, `o.customer_id` is just the name `customer_id`,
// so the predicate compiles to customer_id = customer_id.
orders.filter(o =>
    o.amount.gt(
        orders
            .filter(i => i.customer_id.eq(o.customer_id))
            .agg(r => ({ m: r.amount.mean() }))
            .asScalar(),
    ),
)
```

The correlated cases that matter most (existence tests) are covered by `semiJoin` / `antiJoin`, whose
predicate sees both sides. "Compare with an aggregate of my group" is a window (`r.amount.mean().over({ partitionBy: r.customer_id })`).

### Compilation

**SQL.** `(SELECT ...)` and `x IN (SELECT ...)`, compiled by `SqlCompiler.compileSubquery()`, which plans
the relation with a fresh planner. A subquery with CTEs gets its own nested `WITH`, which DuckDB, SQLite
and Postgres accept. Parameters keep their order.

**PRQL** has no scalar or `IN` subqueries; `toPrql` throws `PRQL has no scalar subqueries` /
`PRQL has no IN (subquery); use a join`.

## Window functions

### Where the window spec lives

On the expression: `aggregate.over({ partitionBy, orderBy })`. Aggregate methods (`count`, `sum`, `mean`,
`min`, `max`) return an `AggregateExpr<DT>`, which is a `VExpr<DT, 'scalar'>` with an `over()` method.
An expression built from an aggregate is a plain `VExpr`, so `r.amount.sum().add(1).over()` and
`r.amount.add(1).over()` are type errors (`Property 'over' does not exist on type 'NumericExpr<...>'`).

Ranking functions (`ty.rowNumber()`, `ty.rank()`, `ty.denseRank()`) return a `RankingFunction`, which is
not an expression: its only method is `over()`, whose spec requires `orderBy`:

```
Property 'orderBy' is missing in type '{ partitionBy: NumericExpr<DTInt<64>, "columnar">; }' but required in type '{ orderBy: SortKey | SortKey[]; }'.
```

`partitionBy` takes one columnar expression or an array; `orderBy` takes sort keys like `sort()`'s
callback (`r.x`, `r.x.desc({ nulls: 'last' })`) or an array. Both come from the callback's `r`, so the
spec holds its own value expressions.

Alternative considered: a relation-level window, like `groupBy().agg()`:
`orders.window({ partitionBy, orderBy }).derive(r => ({ total: r.amount.sum() }))`. It mirrors PRQL's
`group (sort | window (derive))` and needs no per-expression `over()`, but every derive gets one window,
and a ranking function would need a third data shape to keep it out of `agg()`. The expression-level spec
matches SQL and puts the windowed value's shape in its type.

### Data shape

An aggregate has shape `scalar` (one value per group). `.over()` gives shape `columnar`: one value per
row. So `agg()`, which requires `scalar`, rejects a windowed aggregate in the types:

```
Type 'NumericExpr<DTFloat<64>, "columnar">' is not assignable to type 'IVExpr<any, "scalar">'.
  The types returned by 'dshape()' are incompatible between these types.
    Type '"columnar"' is not assignable to type '"scalar"'.
```

Ranking ops have shape `scalar` but are never exposed as expressions; `WindowOp` rejects any `func` that is
not an aggregate or a ranking op. Ranking results are `int64` with `nullable: false`.

`scalar` currently means both "one value per group" (an aggregate) and "a constant" (a literal or a scalar
subquery), so the types cannot tell `ty.lit(1)` from `r.x.sum()`. The rules that need the difference are
checked at runtime with `isAggregateOp()`.

### Where windows and aggregates may appear

Checked when the relation is built:

| Method                                                     | Window function                       | Aggregate without `.over()` |
| ---------------------------------------------------------- | ------------------------------------- | --------------------------- |
| `derive`, `select`                                         | allowed                               | rejected                    |
| `filter`, `sort`, `groupBy` keys                           | rejected                              | rejected                    |
| `agg`                                                      | rejected (type and runtime: columnar) | allowed                     |
| join predicate                                             | rejected                              | rejected                    |
| inside a window's `partitionBy`/`orderBy`/`func` arguments | rejected                              | rejected in the spec        |

Filtering on a window value means deriving it first (`derive(rn).filter(r => r.rn.le(3))`), which is the
SQL shape anyway (`QUALIFY` is DuckDB-only). Rejecting aggregates outside `agg()` is new: before, `derive(r => ({ t: r.x.sum() }))`
was accepted and compiled to invalid SQL (and to a whole-relation window in PRQL). It is now
`derive() cannot contain an aggregate: use agg(), or .over() to evaluate it over a window`.

### Frame

The frame is SQL's default, and tybis does not let you set it yet: without `orderBy` an aggregate sees the
whole partition; with `orderBy` it sees the partition up to and including the current row's peers
(`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`), ie a running aggregate. Ties in `orderBy`
share a running value.

PRQL's default differs (a sorted window covers the whole partition), so the PRQL compiler emits
`window range:..0` for an ordered aggregate to keep the SQL meaning.

### Compilation

**SQL.** `<func> OVER (PARTITION BY ... ORDER BY ...)`. Level boundaries: a filter after a derive that
computes a window starts a new level (otherwise the WHERE would shrink the window's rows); a window
derived after `take()` starts a new level (the window must see only the taken rows).

**PRQL.** Each windowed derivation is its own step,
`group {<partition>} (sort {<order>} | window range:..0 (derive {name = <func>}))`, with `group`, `sort`
and `window` left out when not needed. `rank`/`rank_dense` get a dummy argument (`rank 0`); PRQL's
functions take a column they ignore. Unsupported in PRQL, with an error: a window function inside a
larger expression (`r.x.div(r.x.sum().over())`), windows in `select()`, and a windowed derive in which a
derivation reads a column that an earlier derivation of the same `derive()` replaces (the steps run in
sequence, while tybis's derive evaluates all derivations against the input).
A window with `orderBy` but no `partitionBy` compiles to `group {} (sort ...)`, and PRQL then orders the
final result by that key; an earlier `sort()` in the pipeline is lost.

## Fixes made along the way

- The SQL planner put a filter or group after `take()` into the same SELECT as the LIMIT, so it ran before
  the limit. It now starts a new level.
- A filter or derive reading a column derived at the same level referenced the select alias in the same
  SELECT, which SQLite and Postgres reject, and a filter on a shadowed column read the old value. Such ops
  now start a new level.
- `HighestDataType` (the result type of arithmetic) compared whole dtypes, so `add()` on a column with
  `nullable: true` or `nullable: false` in its static type gave `never`. Join outputs have such types, so
  this broke arithmetic after a left join. It now compares typecode and size.

## Type-level costs

- **Variance of `Relation`.** `toSql(relation: Relation<Schema, BuiltinROp>)` relies on `Relation<X>`
  being assignable to `Relation<Schema>`. A method with a non-generic parameter typed by `S` breaks that:
  `semiJoin(right, on: JoinOn<S, R>)` gave
  `Types of parameters 'on' and 'on' are incompatible. Type 'string' is not assignable to type 'JoinOn<{ species: DTString; ... }, any>'`
  at every `toSql()` call. Making `on` a type parameter (`On extends JoinOn<S, R>`) fixed it. The first
  version of `asScalar()` used a conditional rest parameter
  (`...args: IsOneColumn<S> extends true ? [] : [msg]`) and broke the same assignability
  (`Target signature provides too few arguments`); a `this` parameter does not. Every new method on
  `Relation` has to be written with this in mind.
- **Generic mapped schemas are not provably a `Schema`.** `Relation<JoinSchema<...>>` failed with
  `Type '{ [K in keyof (...)]: ... }' does not satisfy the constraint 'Schema'`; `JoinSchema` ends in
  `T extends Schema ? T : never` to restate the constraint.
- **`derive()` loses the op type.** `derive()` returns `Relation<S>` with `O = IROp<S>`, so
  `toSql(rel.derive(...))` is a type error unless the relation passes through another method first.
  This predates joins; tests work around it.
- **Hover readability.** Chained outer joins show nested `Nullable<Nullable<DTFloat<64>>>` in hovers rather
  than `{ typecode: 'float', size: 64, nullable: true }`.
- **Error quality.** Wrong shorthand keys give `Argument of type 'string' is not assignable to parameter
  of type 'JoinOn<{...}, {...}>'` without listing the valid keys. Errors for asScalar/isIn/suffix collisions
  are carried in property names of a required object type, which is readable but indirect.
- **Check time.** `tsc --noEmit` on `packages/tybis` goes from 254,841 to 296,347 instantiations (about
  12.9 s to 13.4 s, dominated by the existing op-compilation stress tests); most of the increase is the new
  test files. A chain of eight joins plus a windowed derive adds about 4,500 instantiations and no depth
  errors.

## Constraints for the op-compilation redesign

- **Relational ops with two relational children.** `JoinOp` has `left` and `right`. The SQL planner
  assumed a linear chain ending in `FromOp`; it now treats a join as the start of a chain and plans
  each input recursively into CTEs. A handler-per-kind design must let a relational handler recurse into
  more than one child and share CTE naming across them.
- **Value ops that hold relations.** `ScalarSubqueryOp` and `InSubqueryOp` hold an `IROp`. A value
  compiler must be able to call the relational compiler (`compileSubquery()`), so value and relational
  compilation cannot be independent. Tree walkers must not treat the held relation as part of the
  enclosing scope.
- **Scoped column references.** A column reference means "column of the input of the enclosing op";
  inside a join it also needs a side. Correlated subqueries would need references that point to an
  outer scope. Any rewrite pass that moves expressions between ops (predicate pushdown, CSE across a join)
  has to update or reinterpret `side`.
- **Window specs carry child expressions.** `WindowOp` has `partitionBy: IVOp[]` and `orderBy: SortSpec[]`
  besides `func`. Generic walking needs a way to find these; `childVOps()` finds them by structure
  (properties that are ops, arrays of ops, or `{ op }`), which works for unknown ops but is a convention,
  not a declared interface.
- **Context-dependent validity.** Whether an op is allowed depends on where it is: aggregates only in
  `agg()` or under a window, ranking ops only under a window, windows only in derive/select. This is
  checked with a closed set of aggregate kinds (`isAggregateOp()`); a third-party aggregate is not
  recognised. Ops need to declare "I reduce rows" (and "I need a window") themselves (R2, R16).
- **Nullability changes across an op.** A join changes the dtype of its inputs' columns. `outputs`
  stores the resulting expressions with their new dtypes, so compilers need not know the rule, but a
  serialized `JoinOp` duplicates information derivable from the inputs.
- **Level boundaries depend on op contents.** Whether the SQL planner can merge an op into the current
  SELECT depends on whether its expressions contain windows or read columns derived at that level, so
  planning inspects value trees, not just op kinds.
- **Partial PRQL support.** semi/anti joins, subqueries, windows in expressions and in `select()` are not
  expressible in PRQL. These are exactly the R3 (dialect-safety) cases: today they throw at compile time.

## Open questions

1. **Inner-join key nullability.** Matched keys of an inner equi-join are never null. Should the output
   key be `nullable: false`? It is accurate, but makes the output dtype depend on the predicate's form.
2. **Suffix scheme.** Only the right side is renamed, with one suffix. Ibis uses `lname`/`rname`
   templates. Is one suffix enough, and is `_right` the right default?
3. **Shorthand with different names** (`{ customer_id: 'id' }`)? Should such keys also be deduplicated?
4. **Key deduplication for callback predicates.** `(l, r) => l.id.eq(r.id)` keeps both `id` and
   `id_right`; the shorthand keeps one. Should tybis detect simple equality predicates and deduplicate?
5. **Cardinality in the types.** Should `Relation` carry an "at most one row" flag so `asScalar()` is
   checked statically? It would cost a third type parameter on every method.
6. **Correlated subqueries.** Are they needed beyond semi/anti joins and windows? If so, column
   references need a scope (relation identity or a depth index), and the self-correlation case above has
   to be rejected or made explicit.
7. **Window frames.** Expose `rows`/`range` frames (`over({ ..., rows: [-2, 0] })`)? PRQL supports both.
8. **`scalar` shape.** Split it into "aggregate" and "constant" so the aggregate rules move from runtime
   checks into the types?
9. **Filtering on window values.** Allow `filter(r => ty.rowNumber().over(...).le(3))` by having the
   compiler derive the window into a hidden column (or emit `QUALIFY` on DuckDB)?
10. **PRQL gaps.** Semi joins could compile to a `join` plus `distinct` on the left columns, and an
    `IN` subquery to a semi join. Worth lowering, or keep them SQL-only and make that a type error (R3)?
11. **Join input CTEs.** The same non-table relation used on both sides of a join is planned twice.
    Deduplicate by op identity?
