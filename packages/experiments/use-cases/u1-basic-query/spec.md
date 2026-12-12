# u1: Basic query on two dialects

An analyst asks for paid revenue per customer, including tax.

Starting from the `orders` table:

1. keep paid orders over 50,
2. add `customer_upper = upper(customer)` and `amount_with_tax = amount * 1.1`,
3. group by `customer_upper` and aggregate `n = count()` and `total = sum(amount_with_tax)`.

The same query object is compiled for **DuckDB** and for **SQLite**, and each result
is run against a real database loaded with the fixture rows.

## Success criteria

- The query is written once; only the compiler differs per dialect.
- Both dialects return the rows in `fixtures.ts`.
- The output schema is known statically (`n` and `total` are typed).
- Writing an aggregate where a row-level expression is expected, or vice versa, is
  rejected while writing the query (shown where the implementation supports it).
