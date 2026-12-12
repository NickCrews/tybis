# u9: Helper functions written by users

Users factor repeated query logic into their own functions. They write them the way
they write any TypeScript: a parameter typed with the library's expression or relation
type, and a body that calls methods on it. They do not know the library's internal
type parameters, and should not need to.

```ts
// "a float expression" in whatever words the library offers
function withTax(amount: FloatExpr) {
    return amount.mul(lit(1.1, 'float'))
}
// any relation with a boolean `is_paid` column: one type parameter, for the schema
function paidOnly<S extends { is_paid: 'boolean' }>(rel: Relation<S>) {
    return rel.filter(r => r.is_paid)
}
```

Query: from `orders`, `paidOnly`, filter `amount > 50`, derive
`amount_with_tax = withTax(amount)`.

A second helper compares a timestamp column with a fixed date, `recent(at)`, and is
used on the u2 `events` table.

## Success criteria

1. **Plain helpers compile.** `withTax`, written with a non-generic parameter type that
   the library exports, is used in the query, and the query compiles for DuckDB with no
   cast and returns `expected`.
2. **Relation helpers need only the schema.** `paidOnly` has one type parameter, the
   schema, and no others. After `paidOnly(orders)`, `amount` and the other columns keep
   their types, so the filter and derive type-check. (A non-generic parameter cannot do
   this in TypeScript: it would forget the columns it does not name.)
3. **Generic helpers keep the static check.** Written as a generic function, `recent`
   passes the timestamp requirement through: compiling `recent(events.at)` for SQLite is
   a type error.
4. **Plain helpers never produce bad SQL.** Written with a plain parameter type,
   `recent` may lose the static check, but compiling it for SQLite still fails, at
   runtime, before any SQL is produced.
5. The library documents which form to use when, in the docstring of the type the
   plain helper uses.
