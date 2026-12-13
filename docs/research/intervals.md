# Intervals: how other systems represent them

Notes behind tybis's interval dtype, described in the [dataframe API reference](../dataframe-api.md#intervals).

The question: how to represent "3 months and 4 days", when a month is 28 to 31 days and a day is 23 to 25 hours
across a daylight saving change. Most systems split time spans into a fixed-length kind (an exact number of
seconds) and a calendar kind (months and days, whose length depends on where they are applied).

## Representation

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

## Behavior

Checked on Postgres (PGlite), DuckDB, and SQLite 3.54 unless marked otherwise.

| Case                                | Postgres                     | DuckDB          | SQLite                                         | MySQL (not run)                        |
| ----------------------------------- | ---------------------------- | --------------- | ---------------------------------------------- | -------------------------------------- |
| date + interval, result type        | `timestamp` (no time zone)   | `timestamp`     | `date()` gives a date, `datetime()` a datetime | `DATE` for date units, else `DATETIME` |
| Jan 31 + 1 month                    | Feb 29 (2024), clamped       | Feb 29, clamped | Mar 2, unless followed by `'floor'` (3.46+)    | clamped                                |
| `'1 month' = '30 days'`             | true                         | true            | n/a                                            | n/a                                    |
| `'25 hours' = '1 day 1 hour'`       | true                         | true            | n/a                                            | n/a                                    |
| interval × int, interval + interval | part by part                 | part by part    | n/a                                            | n/a                                    |
| order of a mixed shift              | months, then days, then time | same            | modifiers left to right                        | one `DATE_ADD` per unit                |

`EXTRACT` reads the stored parts on Postgres and DuckDB alike: `YEAR` and `MONTH` split the months (14 months is
year 1, month 2), `DAY` is the days, and `HOUR`, `MINUTE` and `MICROSECONDS` (which includes the seconds) split the
time without carrying hours into days. tybis's `eq` compiles to these, so `'1 month'` and `'30 days'` differ.

## Choices

- **Value: months, days, micros.** It holds everything the other systems can express, and matches Postgres, DuckDB
  and Arrow's `MONTH_DAY_NANO` (up to nanoseconds). Microseconds rather than nanoseconds:
    - The time part is never carried into days, since a day is 23 to 25 hours across a daylight saving change, so
      it can legitimately exceed a day: `'5000 hours'` stays 5000 hours in Postgres and DuckDB. A JS number is exact
      to 2^53, which bounds the time part at about 104 days in nanoseconds but 285 years in microseconds. A
      `bigint` would not survive `JSON.stringify`.
    - Postgres, DuckDB and MySQL store intervals to the microsecond, and SQLite keeps time to the
      millisecond, so a nanosecond part could not be compiled for any of them.
- **`fields` on the dtype.** The result type of `date + interval` must not depend on the interval's value. Postgres
  and DuckDB always return a timestamp; that timestamp has no time zone, while tybis's `timestamp` is an instant,
  so making it one would depend on the session time zone. Instead the dtype says which parts may be nonzero, like
  the SQL standard's qualifiers, Postgres's column field limits, Ibis's unit, and MySQL's choice of `DATE` or
  `DATETIME` by unit. A date plus months and days is a date; a date plus a time part is a type error until tybis
  has a wall-clock datetime dtype.
- **Equality part by part, no order.** An interval's length depends on the date it is added to (1 month is 28 to 31
  days, 1 day 23 to 25 hours), so no order agrees with what intervals do. Postgres and DuckDB order by a length
  with 30-day months and 24-hour days, which makes 1 month equal to 30 days; a tuple order on (months, days, micros)
  agrees with part-by-part equality but puts 1 month after 1000 days. Temporal refuses to compare calendar
  durations without a reference date.
