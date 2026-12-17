# Intervals

An interval is a span of calendar time, such as 3 months and 4 days. This is the spec for how tybis represents
intervals, what you can do with them, and how each backend runs them. The reasons for the design, and how other
systems do it, are at the end.

The examples assume:

```typescript
import * as ty from '@tybis/core'
```

## Values

An interval is three integers, each of which may be negative:

```typescript
{ months: 3, days: 4, micros: 0 } // 3 months and 4 days
```

The parts are never converted into each other: 1 month is not 30 days, and 1 day is not 24 hours. A month is 28
to 31 days and a day is 23 to 25 hours across a daylight saving change, so how long an interval is depends on the
date it is added to. `micros` is a safe integer, exact up to about 285 years.

## The dtype

```typescript
{ typecode: 'interval', fields: 'month_day', nullable: true }
```

`fields` says which parts may be nonzero:

| `fields`           | Parts that may be nonzero  |
| ------------------ | -------------------------- |
| `'month'`          | `months`                   |
| `'month_day'`      | `months`, `days`           |
| `'month_day_time'` | `months`, `days`, `micros` |

It is part of the static type, so it decides the result type of date arithmetic before the query runs (see
[Operations](#operations)). The `'interval'` shorthand in a schema means `'month_day_time'`, which can hold any
interval. Write the object form for a narrower column:

```typescript
const subscriptions = ty.table('subscriptions', {
    started: 'date',
    term: { typecode: 'interval', fields: 'month', nullable: false },
})
```

## Creating intervals

`ty.interval(parts)` makes an interval literal. Its fields are the narrowest that hold every part it names,
whatever the part's value:

```typescript
ty.interval({ years: 1, months: 3 }) // fields: 'month'
ty.interval({ months: 3, days: 4 }) // fields: 'month_day'
ty.interval({ hours: 36 }) // fields: 'month_day_time'
ty.interval({ months: 1, hours: 0 }) // fields: 'month_day_time'
```

The parts are `years`, `months`, `weeks`, `days`, `hours`, `minutes`, `seconds`, `milliseconds` and
`microseconds`. Each must be an integer; write 1.5 seconds as `{ seconds: 1, milliseconds: 500 }`. Years become
months, weeks become days, and the time parts become micros.

Where a method takes an interval, the parts object works too: `r.started.add({ months: 3 })`.

`ty.lit(parts, dtype)` makes a literal with the fields of `dtype`, and throws if the value does not fit them:

```typescript
ty.lit({ days: 4 }, 'interval') // fields: 'month_day_time'
ty.lit({ days: 4 }, { typecode: 'interval', fields: 'month', nullable: true }) // throws
```

## Operations

| Expression                                 | Result                                                  | Op                               |
| ------------------------------------------ | ------------------------------------------------------- | -------------------------------- |
| `date.add(i)`, `date.sub(i)`               | `date`; `i` must have fields `'month'` or `'month_day'` | `date_add`, `date_sub`           |
| `timestamp.add(i)`, `.sub(i)`              | `timestamp`                                             | `timestamp_add`, `timestamp_sub` |
| `i.add(j)`, `i.sub(j)`                     | `interval` with the wider fields of `i` and `j`         | `interval_add`, `interval_sub`   |
| `i.mul(n)`                                 | `interval` with the fields of `i`; `n` is an int        | `interval_mul`                   |
| `i.eq(j)`                                  | `boolean`                                               | `eq`                             |
| `i.isNull()`, `i.isNotNull()`, `i.count()` | as for any dtype                                        |                                  |

Interval arithmetic works part by part: `{ months: 1, days: 2 }` plus `{ days: 3 }` is `{ months: 1, days: 5 }`, and
times 2 is `{ months: 2, days: 10 }`.

A date plus an interval with a time part is a type error, and an error at runtime: the result would be a wall-clock
date and time, which tybis has no dtype for.

```typescript
r.started.add({ months: 3, days: 4 }) // date
r.started.add(r.term) // date, since term has fields 'month'
r.started.add({ hours: 1 }) // type error
```

### Shifting a date or timestamp

`date_add` and `timestamp_add` apply the months first, then the days, then the micros. `date_sub` and
`timestamp_sub` add the negated interval.

- **Months** keep the day of the month, clamped to the month's last day: 2024-01-31 plus 1 month is 2024-02-29,
  and 2024-03-31 minus 1 month is 2024-02-29.
- **Days** keep the time of day. On a timestamp that is the wall-clock time in the backend's session time zone, so
  across a daylight saving change 1 day is 23 or 25 hours.
- **Micros** add exact time.

Because months come first, the order of the parts matters: 2024-01-30 plus `{ months: 1, days: 1 }` is 2024-03-01
(Feb 29, then a day), where days first would give 2024-02-29 (Jan 31, then a month).

## Equality and order

Two intervals are equal when their months, days and micros are each equal. So 1 month is not 30 days: added to
Jan 1 they give Feb 1 and Jan 31, and added to Feb 1, 2023 they give Mar 1 and Mar 3. Likewise 1 day is not 24
hours.

Intervals have no order. `gt`, `ge`, `lt`, `le`, `min`, `max`, `asc`, `desc` and sorting on an interval are type
errors where the static types allow, and errors at runtime. Whether 1 month is longer than 30 days depends on the
month, so no order agrees with what intervals do; see [Why no order](#why-no-order).

`isIn`, of a list or a subquery, rejects intervals, since the backend's `IN` would compare them with its own equality. Grouping by an
interval does use the backend's equality: on Postgres and DuckDB, one group holds both 1 month and 30 days.

## Backends

| Backend          | Interval values                                           | Shift                                                                     | `eq`                            |
| ---------------- | --------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------- |
| Postgres, DuckDB | literals, columns, arithmetic                             | `x + INTERVAL '3 months 4 days'`; a date result is cast back to `DATE`    | `EXTRACT` of each part, not `=` |
| MySQL            | none                                                      | nested `DATE_ADD`: months, then days, then microseconds                   | not supported                   |
| SQLite           | none                                                      | `date(x, '+3 months', 'floor', '+4 days')`, or `strftime` for a timestamp | not supported                   |
| PRQL             | literals such as `(3months + 4days)`, columns, arithmetic | `(x + i \| as date)` for a date                                           | not supported                   |

MySQL and SQLite have no interval type. There an interval must be a constant: a literal, or sums, differences and
integer multiples of literals, which the compiler folds into the shift. An interval column, or `eq` on intervals,
is a compile error.

SQLite needs version 3.46 or later for the `'floor'` modifier, which clamps month ends; without it 2024-01-31 plus
1 month is 2024-03-02. SQLite works in UTC and keeps time to the millisecond, so an interval with a
sub-millisecond part is a compile error there.

PRQL compiles `==` to the backend's `=`, so `eq` on intervals is a compile error.

## Why

### Why months, days and micros

Every other representation is a subset of this one: MySQL's units, SQLite's modifiers, Ibis's single-unit
intervals, and the SQL standard's two interval classes all fit in it. It is also how Postgres and DuckDB store
intervals, and matches Arrow's `MONTH_DAY_NANO`, which counts the last part in nanoseconds.

Micros rather than nanos, for two reasons:

- The time part is never carried into days, so it can legitimately run past a day: `'5000 hours'` stays 5000 hours
  in Postgres and DuckDB. A JS number is exact to 2^53, which bounds the time part at about 104 days in
  nanoseconds but 285 years in microseconds. A `bigint` would not survive `JSON.stringify`, and the IR must.
- Postgres, DuckDB and MySQL store intervals to the microsecond, and SQLite keeps time to the millisecond, so a
  nanosecond part could not be compiled for any of them.

### Why `fields` is in the dtype

The result type of `date + interval` must be known from the types alone, not from the interval's value at run time.
Postgres and DuckDB always return a timestamp, but theirs has no time zone, while tybis's `timestamp` is an
instant, so converting it would depend on the session time zone. Instead the dtype says which parts may be
nonzero, as the SQL standard's interval qualifiers, Postgres's column field limits, Ibis's interval unit and
MySQL's choice of `DATE` or `DATETIME` by unit do. A date plus months and days stays a date.

### Why `eq` compares each part

Postgres's and DuckDB's `=` compares lengths with 30-day months and 24-hour days, so it finds 1 month equal to 30
days. That rule is not what the intervals do: they land on different dates, as in [Equality and order](#equality-and-order).
Two intervals that give different results when added to the same date are different values.

### Why no order

An order would have to say whether 1 month is longer than 30 days, and the answer depends on the month: from Jan 1,
1 month is 31 days; from Feb 1, 2023, 28. The candidates each fail:

- Ordering by a length with 30-day months and 24-hour days, as Postgres and DuckDB do, makes 1 month equal to
  30 days, which `eq` says it is not.
- Ordering by `(months, days, micros)` as a tuple agrees with `eq`, but puts 1 month after 1000 days.

JS Temporal makes the same choice: it refuses to compare durations with calendar units unless given a reference
date.

### Why separate ops for dates and timestamps

`date_add` and `timestamp_add` behave differently: a date shift involves no time zone and only takes months and
days, while a timestamp shift depends on the session time zone and takes any interval. Each op kind is a
requirement token, so a compiler can support one without the other, and checked statically. Add and subtract are
separate kinds, as for numbers.

### How other systems represent intervals

Most systems split time spans into a fixed-length kind, an exact number of seconds, and a calendar kind, months
and days.

|              | Fixed-length span        | Calendar span                                             | "3 months 4 days" as one value |
| ------------ | ------------------------ | --------------------------------------------------------- | ------------------------------ |
| SQL standard | `INTERVAL DAY TO SECOND` | `INTERVAL YEAR TO MONTH`                                  | No: the two classes do not mix |
| Postgres     | same type                | `interval` = (months, days, µs); columns can limit fields | Yes                            |
| DuckDB       | same type                | `INTERVAL` = (months, days, µs)                           | Yes                            |
| MySQL        | no type                  | no type; `INTERVAL n UNIT` only inside date functions     | No: one unit per `DATE_ADD`    |
| SQLite       | no type                  | no type; modifiers such as `'+3 months'`                  | As a chain of modifiers        |
| Arrow        | `Duration(unit)`         | `Interval(YEAR_MONTH \| DAY_TIME \| MONTH_DAY_NANO)`      | Yes, `MONTH_DAY_NANO`          |
| Ibis         | `interval(unit)`         | `interval(unit)`                                          | No: one unit per dtype         |
| Polars       | `Duration(unit)`         | no dtype; `dt.offset_by("3mo4d")`                         | Only in the offset string      |
| JS Temporal  | `Duration`               | `Duration`                                                | Yes                            |

How the backends behave, checked on Postgres (PGlite), DuckDB and SQLite 3.54; the MySQL column was not run:

| Case                                | Postgres                     | DuckDB          | SQLite                                         | MySQL                                  |
| ----------------------------------- | ---------------------------- | --------------- | ---------------------------------------------- | -------------------------------------- |
| date + interval, result type        | `timestamp` (no time zone)   | `timestamp`     | `date()` gives a date, `datetime()` a datetime | `DATE` for date units, else `DATETIME` |
| Jan 31 + 1 month                    | Feb 29 (2024), clamped       | Feb 29, clamped | Mar 2, unless followed by `'floor'` (3.46+)    | clamped                                |
| `'1 month' = '30 days'`             | true                         | true            | n/a                                            | n/a                                    |
| `'25 hours' = '1 day 1 hour'`       | true                         | true            | n/a                                            | n/a                                    |
| interval × int, interval + interval | part by part                 | part by part    | n/a                                            | n/a                                    |
| order of a mixed shift              | months, then days, then time | same            | modifiers left to right                        | one `DATE_ADD` per unit                |

On Postgres and DuckDB alike, `EXTRACT` reads the stored parts: `YEAR` and `MONTH` split the months (14 months is
year 1, month 2), `DAY` is the days, and `HOUR`, `MINUTE` and `MICROSECONDS` (which includes the seconds) split the
time without carrying hours into days. tybis's `eq` compiles to these.
