# u10: Nullable columns and null propagation

`invoices` has a nullable `discount` column. Users must handle the nulls, and the
types should tell them where.

Query: from `invoices`, derive `net = amount - coalesce(discount, 0)` and
`raw = amount - discount`, then filter `net > 50`.

## Success criteria

1. **Schemas declare nullability.** The table declares `discount` nullable and the
   other columns non-null, and the column expressions' static types say so.
2. **Propagation.** `amount - discount` is nullable; `amount * 1.1` is not. The derived
   relation's schema records `raw` as nullable and `net` as non-null.
3. **Coalesce narrows.** `coalesce(discount, 0)` is non-null.
4. **Non-null parameters.** A user helper whose parameter requires a non-null float
   accepts `net` and rejects `discount` with a type error.
5. **Correct rows** on DuckDB and SQLite, nulls included.
6. **3rd-party ops propagate by default.** An op defined outside the core library gets
   nullable-if-any-input-is-nullable without its author writing a nullability rule.
