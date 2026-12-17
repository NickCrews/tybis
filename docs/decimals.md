# Decimals

A decimal is an exact number with a fixed number of digits, like SQL's `DECIMAL(p, s)` and `NUMERIC(p, s)`. This
is the spec for how tybis represents decimals, what you can do with them, and how each backend runs them. The
reasons for the design are at the end.

The examples assume:

```typescript
import * as ty from '@tybis/core'
```

## The dtype

```typescript
{ typecode: 'decimal', precision: 10, scale: 2, nullable: true }
ty.DTDecimal(10, 2) // the same
```

`precision` is the number of digits, from 1 to 38, and `scale` is how many of them come after the point, from 0 to
`precision`. DECIMAL(10, 2) holds -99999999.99 to 99999999.99.

The `'decimal'` shorthand in a schema is DECIMAL(18, 3), DuckDB's default. Write `ty.DTDecimal(p, s)` for anything
else; it keeps `p` and `s` in the static type, where an object literal's numbers widen to `number`:

```typescript
const orders = ty.table('orders', {
    price: ty.DTDecimal(10, 2),
    qty: 'int32',
})
```

## Values

The JS value of a decimal is a string of its digits, such as `'-12.50'`. A JS `number` holds about 15 significant
digits and no exact 0.1, and a `bigint` holds no fraction and does not survive `JSON.stringify`, which the IR must.

A literal op stores the canonical text: an optional `-`, the digits before the point without leading zeros, and
exactly `scale` digits after it. In DECIMAL(10, 2), `'5'`, `'+5.0'` and `5` are all stored as `'5.00'`, and
`'-0'` as `'0.00'`.

## Creating decimals

`ty.decimal(value)` makes a literal with the narrowest precision and scale that hold the digits as written:

```typescript
ty.decimal('12.50') // DECIMAL(4, 2)
ty.decimal('-0.005') // DECIMAL(4, 3)
ty.decimal(42) // DECIMAL(2, 0)
ty.decimal(10n ** 20n) // DECIMAL(21, 0)
```

`ty.decimal(value, dtype)` and `ty.lit(value, dtype)` make one of a given dtype:

```typescript
ty.lit('5', ty.DTDecimal(10, 2)) // 5.00
ty.lit('1.234', ty.DTDecimal(10, 2)) // throws: more than 2 digits after the point
ty.lit(0.1, ty.DTDecimal(10, 2)) // throws: a number must be a safe integer
```

`value` is a string of digits with an optional sign and point, a `bigint`, or a safe integer `number`. A fractional
`number` is refused, since it is rarely the decimal it was written as. A value with more digits after the point
than the scale is refused rather than rounded, and so is one with more digits before the point than
`precision - scale`.

A comparison with a JS value makes a literal of the column's dtype, so `r.price.gt('9.99')` compares with
DECIMAL(10, 2) 9.99. A `memTable` takes decimal cells as strings.

## Operations

Decimals are numbers: they have the numeric methods, and compare with ints, floats and decimals.

| Expression                | Result, for `a` DECIMAL(p1, s1) and `b` DECIMAL(p2, s2)                               | Op                         |
| ------------------------- | ------------------------------------------------------------------------------------- | -------------------------- |
| `a.add(b)`, `a.sub(b)`    | DECIMAL(max(p1 - s1, p2 - s2) + max(s1, s2) + 1, max(s1, s2))                         | `add`, `sub`               |
| `a.mul(b)`                | DECIMAL(p1 + p2, s1 + s2); an error if s1 + s2 > 38                                   | `mul`                      |
| `a.div(b)`                | `float64`                                                                             | `div`                      |
| `a` with an int           | the int as DECIMAL(3, 0), (5, 0), (10, 0) or (19, 0) for int8 to int64, then as above | `add`, `sub`, `mul`        |
| `a` with a float          | the float                                                                             | `add`, `sub`, `mul`, `div` |
| `a.sum()`                 | DECIMAL(38, s1)                                                                       | `sum`                      |
| `a.mean()`                | `float64`                                                                             | `mean`                     |
| `a.min()`, `a.max()`      | DECIMAL(p1, s1)                                                                       | `min`, `max`               |
| `a.eq(b)`, `a.gt(b)`, ... | `boolean`                                                                             | `eq`, `gt`, ...            |
| `ty.cast(a, dtype)`       | `dtype`: an int, float, decimal or string                                             | `cast`                     |

A precision is at most 38: past that it stays 38, and a value that needs more digits is an error when the query
runs. The static type of an arithmetic result is `DTDecimal`, with `precision` and `scale` known only at runtime.

A JS number is a `float64`, so `r.price.mul(2)` is a float. To keep a decimal, multiply by a decimal or an int:
`r.price.mul(ty.decimal(2))` or `r.price.mul(ty.lit(2, 'int32'))`.

### Casts

`ty.cast(expr, dtype)` converts a number or a string to an int, float, decimal or string:

```typescript
ty.cast(r.price, 'float64')
ty.cast(r.qty, ty.DTDecimal(12, 2))
ty.cast(r.amount_text, ty.DTDecimal(10, 2))
ty.cast(r.price, 'string')
```

It compiles to `CAST`, so how a value that does not fit is rounded or truncated, and whether that is an error, is
the backend's. Casting a string that is not a number is an error when the query runs.

## Backends

| Backend  | Type            | Literal                        | Notes                                                                         |
| -------- | --------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| DuckDB   | `DECIMAL(p, s)` | `CAST(12.50 AS DECIMAL(4, 2))` |                                                                               |
| Postgres | `NUMERIC(p, s)` | `CAST(12.50 AS NUMERIC(4, 2))` | arithmetic results are unconstrained `NUMERIC`, with the same digits          |
| MySQL    | `DECIMAL(p, s)` | `CAST(12.50 AS DECIMAL(4, 2))` | scale at most 30                                                              |
| SQLite   | none            |                                | not supported: a type error, and an error at runtime                          |
| PRQL     | none            |                                | not supported; `cast` to an int, float or string is `as int`, `float`, `text` |

A literal's digits are written inline rather than as a parameter, since a parameter would reach the database as a
string or a float. The op checks that they are digits, so nothing else can reach the SQL.

`div` casts its left operand to the dialect's float type unless either operand is a float, since Postgres and MySQL
divide decimals exactly, to a decimal.

The precision tybis computes is the one DuckDB uses, except that DuckDB types a product of two decimals of at most
18 digits as at most 18 digits, eg DECIMAL(10, 2) times an INTEGER as DECIMAL(18, 2) where tybis says DECIMAL(20, 2).
The value is the same.

SQLite has no decimal type: a `NUMERIC` column stores a REAL or an INTEGER, so digits past a `float64`'s would be
lost. PRQL has no decimal type either, so `decimal` is not among the dtypes either compiler supports.

## Why

### Why a string

The value must be exact, survive `JSON.stringify`, and be readable. A string of digits is all three. A `number`
rounds `'12345678901234567890.12'`, and has no exact 0.1. A `bigint` with a separate scale is exact but does not
serialize to JSON, and a pair of integers is harder to read than `'12.50'`. node-postgres returns `NUMERIC`
values as strings for the same reason.

### Why refuse rather than round

`ty.lit('1.235', ty.DTDecimal(10, 2))` could round to 1.24, but the rounding mode would be tybis's choice, not the
backend's, and a literal that silently changes is hard to find. A value that does not fit is an error, and a
`ty.cast()` rounds where the backend does.

### Why DuckDB's rules

Postgres's arithmetic results are unconstrained `NUMERIC`, so it gives no precision to follow. DuckDB's rules give
every result a precision and scale that hold its value: a sum has one more digit than its operands, and a product
as many as both. Following them, a tybis dtype is the dtype DuckDB returns, and on Postgres the values are the same.

### Why `div` is a float

The quotient of two decimals, such as 1/3, has no exact value, and the backends disagree on its scale: Postgres
keeps at least 16 significant digits, MySQL adds 4 to the dividend's scale, and DuckDB returns a `DOUBLE`. tybis
follows DuckDB. `ty.cast(a.div(b), ty.DTDecimal(20, 6))` gives a decimal quotient, rounded by the backend.
