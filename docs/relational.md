# Joins, subqueries and window functions

The semantics of joins, subqueries and window functions in tybis, the decisions behind them,
what they cost in the type system, and what is still open.
[dataframe-api.md](./dataframe-api.md) has the user-facing reference.

Status: DuckDB and SQLite SQL are covered by tests (snapshots for both, and queries run on SQLite through
`node:sqlite`); Postgres and MySQL use the same ANSI rules but are not run.
PRQL output is snapshot-tested; the snapshots were checked against `prqlc` 0.13, which is not a dependency.

## Op representation

Every op is a plain-data node ([architecture.md](./architecture.md#ir)) whose inputs, child nodes and
JSON values alike, are in `args`.

| Op                               | Kind                               | `args`                                                                        |
| -------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `Join` (relational)              | `join`                             | `left`, `right`, `on?` (absent for `cross`), `outputs: { name: expr }`, `how` |
| `SemiJoin`, `AntiJoin`           | `semi_join`, `anti_join`           | `left`, `right`, `on`                                                         |
| `Group` with no keys             | `group`                            | `keys` is `{}`                                                                |
| `ScalarSubquery` (value)         | `scalar_subquery`                  | `relation`                                                                    |
| `InSubquery` (value)             | `in_subquery`                      | `operand`, `relation`                                                         |
| `Window` (value)                 | `window`                           | `func`, `groupBy: expr[]`, `sortBy: sort_key[]`                               |
| `RowNumber`, `Rank`, `DenseRank` | `row_number`, `rank`, `dense_rank` | none; valid only as a window's `func`                                         |
| `Coalesce`                       | `coalesce`                         | `operands: expr[]`, `dtype`; used for the key of a full join                  |

`col_ref` has an optional `args.side: 'left' | 'right'`. It is set only on references inside a join
(`on` and `outputs`); everywhere else a column reference reads the single input of the op that holds it.

`walkVOp()`, `childVOps()` and `someVOp()` visit the value ops in a node's `args`. They do not descend into
relations held by a value op (a subquery's relation is a different scope).

## Joins

### Naming the two sides

The predicate is a callback with one argument per side: `(l, r) => l.customer_id.eq(r.id)`.
Each argument is a typed column namespace, so `r.customer_id` on a relation without that column is a
type error, and a runtime error with a typo suggestion:

```
Property 'customer_id' does not exist on type 'Cols<{ id: DTInt<64>; name: DTString; }>'.
```

The namespaces build `col_ref` nodes tagged with their side. A self-join works without aliasing because the
side tag, not the relation's identity, says which input a column comes from: `employees.join(employees, ...)`
holds the same `from` node twice.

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
    Argument of type 'Relation<{ x: DTInt<64>; }, "from">' is not assignable to parameter of type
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

The output columns are stored on the op as `args.outputs`, value expressions over side-tagged
references by output name. Compilers do not recompute names or nullability; they emit `outputs` as a projection.

### Join kinds

`join()` takes `how: 'inner' | 'left' | 'right' | 'full'` (default `'inner'`). `crossJoin()`,
`semiJoin()` and `antiJoin()` are separate methods: a cross join has no predicate, and semi/anti joins
have a different output schema. The first five are one `join` op with a `how` param; semi and anti joins
are their own kinds, so a compiler that lacks them rejects the tree statically.

`antiJoin` compiles to `NOT EXISTS`, so a left row whose key is null is kept. `x.isIn(sub).not()` is the
SQL `NOT IN` and returns null (drops the row) when the subquery holds a null; the docstrings point
this out.

### Compilation

**SQL.** The planner (a lowering in the SQL compilers) turns relational ops into `sql_select` nodes.
A join starts a new query level. Each input that is a bare table is referenced by name; any
other input is planned into its own CTE. An input that both sides read, as in `paid.join(paid, ...)`,
is one CTE read twice. The inputs are aliased `"l"` and `"r"`, side-tagged references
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
PRQL has no semi or anti join, so the PRQL compiler has no rule for them and `toPrql` of such a relation
is a type error (`cannot compile: semi_join`).

## Subqueries

### Scalar subqueries: `asScalar()`

`relation.asScalar()` returns a `VExpr` with dshape `scalar` and the dtype of the single column, made
nullable (an empty relation gives null).

A relation used as a value must be **provably one column and at most one row**:

- _One column_ is checked by the types, through a `this` parameter:

    ```
    The 'this' context of type 'Relation<{ a: DTFloat<64>; b: DTFloat<64>; }, ...>' is not assignable to
    method's 'this' of type 'Relation<{ 'asScalar() needs a relation with exactly one column': DataType; }, any>'.
    ```

- _At most one row_ is checked when `asScalar()` is called, by walking back from the relation through its
  inputs (the left input of a semi or anti join): it must reach a whole-relation `agg()` (a `group` with no keys) or a `take(n)` with `n <= 1`, through ops that
  do not add rows (filter, sort, derive, select, group, semi/anti join). Otherwise:
  `asScalar() needs a relation with at most one row: end it with agg() or take(1)`.

Row cardinality is not in the types. Tracking it would need a phantom "at most one row" parameter on
`Relation` that every method propagates. See Open questions.

`Relation.agg()` aggregates the whole relation into one row.

### `IN (subquery)`: `expr.isIn(relation)`

`isIn` takes a relation with one column whose dtype is comparable to the expression; both are checked
in the types and at runtime:

```
Argument of type 'Relation<{ id: DTInt<64>; since: DTDate; }, ...>' is not assignable to parameter of type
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
predicate sees both sides. "Compare with an aggregate of my group" is a window (`r.amount.mean().over({ groupBy: r.customer_id })`).

### Compilation

**SQL.** `(SELECT ...)` and `x IN (SELECT ...)`. The rules for `scalar_subquery` and `in_subquery` plan
the held relation with `planSql()` and compile the result. A subquery with CTEs gets its own nested `WITH`,
which DuckDB, SQLite and Postgres accept. Parameters keep their order.

**PRQL** has no scalar or `IN` subqueries, so `toPrql` of a relation that uses one is a type error.

## Window functions

### Where the window spec lives

On the expression: `aggregate.over({ groupBy, sortBy })`. Aggregate methods (`count`, `countDistinct`,
`sum`, `mean`, `min`, `max`) return an `AggregateExpr<DT>`, which is a `VExpr<DT, 'scalar'>` with an `over()` method.
An expression built from an aggregate is a plain `VExpr`, so `r.amount.sum().add(1).over()` and
`r.amount.add(1).over()` are type errors (`Property 'over' does not exist on type 'NumericExpr<...>'`).

Ranking functions (`ty.rowNumber()`, `ty.rank()`, `ty.denseRank()`) return a `RankingFunction`, which is
not an expression: its only method is `over()`, whose spec requires `sortBy`:

```
Property 'sortBy' is missing in type '{ groupBy: NumericExpr<DTInt<64>, "columnar">; }' but required in type '{ sortBy: SortKey | SortKey[]; }'.
```

`groupBy` takes one columnar expression or an array; `sortBy` takes sort keys like `sort()`'s
callback (`r.x`, `r.x.desc({ nulls: 'last' })`) or an array. Both come from the callback's `r`, so the
spec holds its own value expressions.

`groupBy` is SQL's `PARTITION BY`. It is named after `Relation.groupBy` (and ibis's `group_by`, PRQL's
`group`) because it selects the same rows: those with equal key values. Unlike `Relation.groupBy`, it
takes expressions rather than a record, because its keys do not become output columns.

`sortBy` is SQL's `ORDER BY`. tybis uses "sort" for ordering throughout: `Relation.sort()`, the `Sort`
and `SortKey` ops, `SortExpr`. The window key adds `By` to pair with `groupBy`.

Alternative considered: a relation-level window, like `groupBy().agg()`:
`orders.window({ groupBy, sortBy }).derive(r => ({ total: r.amount.sum() }))`. It mirrors PRQL's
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

Ranking ops have shape `scalar` but are never exposed as expressions; `Window` rejects any `func` that is
not an aggregate or a ranking op. Ranking results are `int64` with `nullable: false`.

`scalar` currently means both "one value per group" (an aggregate) and "a constant" (a literal or a scalar
subquery), so the types cannot tell `ty.lit(1)` from `r.x.sum()`. The rules that need the difference are
checked at runtime with the `meta` of the op's definition, looked up by kind in an op set (the
default op set unless one is given).

### Where windows and aggregates may appear

Checked when the relation is built:

| Method                                                | Window function                       | Aggregate without `.over()` |
| ----------------------------------------------------- | ------------------------------------- | --------------------------- |
| `derive`, `select`                                    | allowed                               | rejected                    |
| `filter`, `sort`, `groupBy` keys                      | rejected                              | rejected                    |
| `agg`                                                 | rejected (type and runtime: columnar) | allowed                     |
| join predicate                                        | rejected                              | rejected                    |
| inside a window's `groupBy`/`sortBy`/`func` arguments | rejected                              | rejected in the spec        |

Filtering on a window value means deriving it first (`derive(rn).filter(r => r.rn.le(3))`), which is the
SQL shape anyway (`QUALIFY` is DuckDB-only). An aggregate in `derive()` without `.over()` is rejected with
`derive() cannot contain an aggregate: use agg(), or .over() to evaluate it over a window`.

### Frame

The frame is SQL's default, and tybis does not let you set it yet: without `sortBy` an aggregate sees the
whole group; with `sortBy` it sees the group up to and including the current row's peers
(`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`), ie a running aggregate. Ties in `sortBy`
share a running value.

PRQL's default differs (a sorted window covers the whole group), so the PRQL compiler emits
`window range:..0` for a sorted aggregate to keep the SQL meaning.

### Compilation

**SQL.** `<func> OVER (PARTITION BY ... ORDER BY ...)`. Level boundaries: a filter after a derive that
computes a window starts a new level (otherwise the WHERE would shrink the window's rows); a window
derived after `take()` starts a new level (the window must see only the taken rows).
`countDistinct()` under a window compiles to `COUNT(DISTINCT x) OVER (...)` on DuckDB; Postgres, MySQL and
SQLite do not allow `DISTINCT` in a window function, so their compilers throw.

**PRQL.** Each windowed derivation is its own step,
`group {<group>} (sort {<sort>} | window range:..0 (derive {name = <func>}))`, with `group`, `sort`
and `window` left out when not needed. `rank`/`rank_dense` get a dummy argument (`rank 0`); PRQL's
functions take a column they ignore. Unsupported in PRQL, with a runtime error: a window function inside a
larger expression (`r.x.div(r.x.sum().over())`), windows in `select()`, and a windowed derive in which a
derivation reads a column that an earlier derivation of the same `derive()` replaces (the steps run in
sequence, while tybis's derive evaluates all derivations against the input).
A window with `sortBy` but no `groupBy` compiles to `group {} (sort ...)`, and PRQL then orders the
final result by that key; an earlier `sort()` in the pipeline is lost.

## Type-level costs

- **Variance of `Relation`.** `Relation` is declared covariant in its schema and its requirement tokens
  (`Relation<out S, out R>`), so `Relation<X, 'from'>` is assignable to `Relation<Schema, string>`, and
  TypeScript checks that by comparing type arguments rather than every member. Without the annotation it
  measured `S` and `R` as invariant and compared the whole class structurally on every such call, which
  dominated the typecheck of code that passes relations to helpers (`toSql`, `toPrql`, test helpers).
  TypeScript verifies the annotation and cannot prove covariance through a conditional type of `S` or
  `R`, so a method that needs one reads the schema or tokens from its `this`: the joins take
  `this: Relation<L, R>` and use `L`, `asScalar()` checks `this: Relation<L, R> & OneColumnCheck<L>`, and
  `compile()` checks `this: Self & SupportCheck<ReqOf<Self>, C>`. A new method that breaks this makes the
  annotation a compile error.
- **Generic mapped schemas are not provably a `Schema`.** `JoinSchema` ends in
  `T extends Schema ? T : never` to restate the constraint.
- **Hover readability.** Chained outer joins show nested `Nullable<Nullable<DTFloat<64>>>` in hovers rather
  than `{ typecode: 'float', size: 64, nullable: true }`.
- **Error quality.** Wrong shorthand keys give `Argument of type 'string' is not assignable to parameter
  of type 'JoinOn<{...}, {...}>'` without listing the valid keys. Errors for asScalar/isIn/suffix collisions
  are carried in property names of a required object type, which is readable but indirect.

## How it fits the op-compilation architecture

- **Relational ops with two relational children.** `join` has `left` and `right`, so a query is a DAG
  of relational ops, not a chain. The SQL planner plans each input recursively into a `sql_select`, once
  per node; the emitter names every input that is not a bare table as a CTE, in one `WITH` shared across
  the whole statement.
- **Value ops that hold relations.** `scalar_subquery` and `in_subquery` hold a relational node. Their SQL
  rules plan and compile it with the same compiler. Tree walkers do not treat the held relation as part of
  the enclosing scope.
- **Scoped column references.** A column reference means "column of the input of the enclosing op";
  inside a join it also needs a side. Correlated subqueries would need references that point to an
  outer scope. Any rewrite pass that moves expressions between ops (predicate pushdown, CSE across a join)
  has to update or reinterpret `side`.
- **Context-dependent validity.** Aggregates are allowed only in `agg()` or under a window, ranking ops only
  under a window, windows only in derive/select. Ops declare `meta.aggregate` or `meta.ranking` in their
  definition, and the checks look it up in the default op set, so a third-party aggregate is recognised. These checks run when the relation is built; the
  requirement tokens do not encode context.
- **Nullability changes across an op.** A join changes the dtype of its inputs' columns. `outputs`
  stores the resulting expressions with their new dtypes, so compilers need not know the rule, but a
  serialized join duplicates information derivable from the inputs.
- **Level boundaries depend on op contents.** Whether the SQL planner can merge an op into the current
  SELECT depends on whether its expressions contain windows or read columns derived at that level, so
  planning inspects value trees, not just op kinds.
- **Partial PRQL support.** Semi/anti joins and subqueries have no PRQL rule, so they are type errors.
  Windows inside expressions or in `select()` share the `window` token with supported windows, so they
  are runtime errors.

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
    `IN` subquery to a semi join. Worth adding as PRQL lowerings, or keep them SQL-only?
11. **Join input CTEs.** The same non-table relation used on both sides of a join is planned twice.
    Deduplicate by op identity?
