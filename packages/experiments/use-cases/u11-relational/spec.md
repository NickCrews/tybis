# u11: Joins, subqueries and window functions

The API and semantics follow `docs/relational/joins-subqueries-windows.md` on the
`claude/relational-joins` branch, which implements them on current tybis. This use case
checks whether an architecture can represent them: relational ops with two relation
children, value ops that hold a relation, column references scoped to one side of a
join, window specs with their own child expressions, and ops that are valid only in
some contexts.

Tables: `orders(order_id, customer_id, amount, day)`, `customers(id, name)`,
`shipments(order_id, carrier)` and `employees(id, name, manager_id?)`.

```ts
orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
orders.join(shipments, 'order_id', { how: 'full' })
employees.join(employees, (e, m) => e.manager_id.eq(m.id), { how: 'left', suffix: '_manager' })
customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))

const avg = orders.agg(r => ({ avg: r.amount.mean() })).asScalar()
orders.filter(r => r.amount.gt(avg))
orders.filter(r => r.customer_id.isIn(customers.select('id')))

orders.derive(r => ({
    customer_total: r.amount.sum().over({ partitionBy: [r.customer_id] }),
    rn: rowNumber().over({ partitionBy: [r.customer_id], orderBy: [r.amount.desc()] }),
}))
```

## Success criteria

1. **Joins.** Inner, left, right, full, cross, semi and anti joins return the expected
   rows. The output is the left columns, then the right columns; a right column whose
   name collides with a left one gets the suffix (default `_right`).
2. **Join nullability.** The columns of a side that may have no match are nullable, in
   the static schema and at runtime.
3. **Key shorthand.** `join(r, 'order_id')` keeps one `order_id`: the left value for
   inner and left joins, the right value for right joins, and `coalesce` of both for
   full joins.
4. **Self-join.** A relation joined with itself needs no aliasing; `suffix` names the
   right copy.
5. **Scalar subquery.** A one-row, one-column relation used as a value. More than one
   column is a type error; more than one possible row is an error when it is built. The
   value is nullable.
6. **`IN` subquery.** `x.isIn(rel)` with a one-column relation.
7. **Windows.** Aggregates take `.over({ partitionBy, orderBy })`; ranking functions
   require `orderBy` in their type.
8. **Context validity.** An aggregate without `.over()` in `derive()` or `filter()`, a
   window in `filter()`, and a window in `agg()` are type errors, and are rejected at
   runtime too. A 3rd-party aggregate gets the same checks by declaring that it reduces
   rows.
9. **Requirements flow through.** A timestamp used only inside a subquery or one join
   input still makes the query a type error for SQLite.
10. **Correlated references are rejected.** A subquery that reads a column of the outer
    relation is an error when it is built, not a silently wrong query.
