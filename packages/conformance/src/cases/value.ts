import {
    cast,
    count,
    countDistinct,
    decimal,
    DTDecimal,
    interval,
    lit,
    type Relation,
    type Schema,
} from '@tybis/core'
import type { Case } from '../case.js'
import {
    calendar,
    castable,
    ids,
    nothing,
    people,
    prices,
    repeats,
    spans,
    tags,
    words,
} from '../fixtures.js'

/**
 * A value case: one expression evaluated on every row of `fixture`, which has an `id` column
 * numbered from 1. The query selects `id` and the expression as `v`, sorted by `id`, so
 * `expected` lists `v` for each row in id order.
 */
function valueCase(
    id: string,
    fixture: Relation<Schema, any>,
    expr: (r: any) => any,
    expected: unknown[],
): Case {
    const query: Relation<any, any> = (fixture as Relation<any, any>)
        .select((r: any) => ({ id: r.id, v: expr(r) }))
        .sort({ id: 'asc' })
    return { id, query, expected: expected.map((v, i) => ({ id: i + 1, v })), ordered: true }
}

/** An aggregate case: one aggregate over every row of `fixture`, as the column `v`. */
function aggCase(
    id: string,
    fixture: Relation<Schema, any>,
    expr: (r: any) => any,
    expected: unknown,
): Case {
    const query = (fixture as Relation<any, any>).agg((r: any) => ({ v: expr(r) }))
    return { id, query, expected: [{ v: expected }], ordered: true }
}

const ts = (iso: string) => new Date(iso)

/** Each column of `people` read back unchanged. */
const columnCases: Case[] = [
    valueCase('value/col-ref/string', people, r => r.name, [
        'Ann',
        "O'Brien",
        '',
        'Zoë 東京',
        null,
    ]),
    valueCase('value/col-ref/int', people, r => r.age, [34, 0, -7, 7, null]),
    valueCase('value/col-ref/float', people, r => r.height, [1.68, 0.5, -1.25, 2, null]),
    valueCase('value/col-ref/boolean', people, r => r.active, [true, false, true, false, null]),
    valueCase('value/col-ref/date', people, r => r.born, [
        '1990-05-17',
        '1969-12-31',
        '1900-01-01',
        '2000-02-29',
        null,
    ]),
    valueCase('value/col-ref/time', people, r => r.wakes, [
        '06:30:00',
        '23:59:59.5',
        '00:00:00',
        '12:00:00',
        null,
    ]),
    valueCase('value/col-ref/timestamp', people, r => r.seen, [
        ts('2024-03-10T06:30:00Z'),
        ts('2024-03-10T07:30:00Z'),
        ts('1965-06-01T12:00:00.250Z'),
        ts('2024-11-03T06:30:00Z'),
        null,
    ]),
    valueCase('value/col-ref/uuid', ids, r => r.uid, [
        'a0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-00000000000f',
        null,
    ]),
    valueCase('value/col-ref/mixed-case-name', people, r => r.billLengthMm, [
        39.1,
        -2.5,
        46,
        0,
        null,
    ]),
]

/** A literal selected on every row. A bare parameter has no type context in the SQL. */
const literalCases: Case[] = [
    valueCase('value/literal/int', words, () => lit(42, 'int64'), [42, 42, 42, 42]),
    valueCase('value/literal/float', words, () => lit(1.5), [1.5, 1.5, 1.5, 1.5]),
    valueCase('value/literal/string', words, () => lit("it's"), ["it's", "it's", "it's", "it's"]),
    valueCase('value/literal/boolean', words, () => lit(true), [true, true, true, true]),
    valueCase('value/literal/null', words, () => lit(null), [null, null, null, null]),
    valueCase('value/literal/date', words, () => lit('2024-02-29', 'date'), [
        '2024-02-29',
        '2024-02-29',
        '2024-02-29',
        '2024-02-29',
    ]),
    valueCase('value/literal/time', words, () => lit('13:45:30.25', 'time'), [
        '13:45:30.25',
        '13:45:30.25',
        '13:45:30.25',
        '13:45:30.25',
    ]),
    valueCase('value/literal/timestamp', words, () => lit(ts('2024-03-10T07:00:00Z')), [
        ts('2024-03-10T07:00:00Z'),
        ts('2024-03-10T07:00:00Z'),
        ts('2024-03-10T07:00:00Z'),
        ts('2024-03-10T07:00:00Z'),
    ]),
    valueCase(
        'value/literal/uuid',
        words,
        () => lit('b0000000-0000-4000-8000-000000000001', 'uuid'),
        [
            'b0000000-0000-4000-8000-000000000001',
            'b0000000-0000-4000-8000-000000000001',
            'b0000000-0000-4000-8000-000000000001',
            'b0000000-0000-4000-8000-000000000001',
        ],
    ),
]

const nullCases: Case[] = [
    valueCase('value/is-null', people, r => r.name.isNull(), [false, false, false, false, true]),
    valueCase('value/is-not-null', people, r => r.age.isNotNull(), [true, true, true, true, false]),
]

/** Comparisons. A comparison with null is null. */
const comparisonCases: Case[] = [
    valueCase('value/eq/int', people, r => r.age.eq(0), [false, true, false, false, null]),
    valueCase('value/gt/int', people, r => r.age.gt(0), [true, false, false, true, null]),
    valueCase('value/ge/int', people, r => r.age.ge(0), [true, true, false, true, null]),
    valueCase('value/lt/int', people, r => r.age.lt(7), [false, true, true, false, null]),
    valueCase('value/le/int', people, r => r.age.le(7), [false, true, true, true, null]),
    valueCase('value/gt/float', people, r => r.height.gt(1), [true, false, false, true, null]),
    valueCase('value/eq/string-with-quote', people, r => r.name.eq("O'Brien"), [
        false,
        true,
        false,
        false,
        null,
    ]),
    valueCase('value/eq/empty-string', people, r => r.name.eq(''), [
        false,
        false,
        true,
        false,
        null,
    ]),
    valueCase('value/lt/date', people, r => r.born.lt('1970-01-01'), [
        false,
        true,
        true,
        false,
        null,
    ]),
    valueCase('value/gt/timestamp', people, r => r.seen.gt(ts('2024-03-10T07:00:00Z')), [
        false,
        true,
        false,
        true,
        null,
    ]),
    valueCase('value/ge/time', people, r => r.wakes.ge('12:00'), [false, true, false, true, null]),
]

/** Boolean logic is three-valued: null AND false is false, null OR true is true. */
const logicCases: Case[] = [
    valueCase('value/not', people, r => r.active.not(), [false, true, false, true, null]),
    valueCase('value/and', people, r => r.active.and(r.age.gt(0)), [
        true,
        false,
        false,
        false,
        null,
    ]),
    valueCase('value/and/null-and-false', people, r => r.active.and(r.name.isNotNull()), [
        true,
        false,
        true,
        false,
        false,
    ]),
    valueCase('value/or', people, r => r.active.or(r.age.gt(0)), [true, false, true, true, null]),
    valueCase('value/or/null-or-true', people, r => r.active.or(r.name.isNull()), [
        true,
        false,
        true,
        false,
        true,
    ]),
]

/** Arithmetic. Dividing two ints gives a float64, without truncating. */
const arithmeticCases: Case[] = [
    valueCase('value/add/int', people, r => r.age.add(lit(1, 'int32')), [35, 1, -6, 8, null]),
    valueCase('value/sub/int', people, r => r.age.sub(lit(10, 'int32')), [24, -10, -17, -3, null]),
    valueCase('value/mul/int', people, r => r.age.mul(lit(-2, 'int32')), [-68, 0, 14, -14, null]),
    valueCase('value/add/float', people, r => r.height.add(0.25), [1.93, 0.75, -1, 2.25, null]),
    valueCase('value/div/float', people, r => r.height.div(4), [0.42, 0.125, -0.3125, 0.5, null]),
    valueCase('value/div/int', people, r => r.age.div(lit(2, 'int32')), [17, 0, -3.5, 3.5, null]),
    valueCase('value/div/int-by-float', people, r => r.age.div(r.height), [
        20.238095238095237,
        0,
        5.6,
        3.5,
        null,
    ]),
]

const day = (iso: string) => ts(iso)

/**
 * Intervals. A shift applies months, clamped to the month's last day, then days, then exact
 * time. Engines run in UTC, so a day is 24 hours. SQLite and MySQL have no interval values:
 * there an interval can only be a constant that shifts a date or timestamp.
 */
const intervalCases: Case[] = [
    valueCase('value/date-add', calendar, r => r.d.add({ months: 1, days: 1 }), [
        '2024-03-01',
        '2024-05-01',
    ]),
    valueCase(
        'value/date-sub/interval-mul',
        calendar,
        r => r.d.sub(interval({ months: 1 }).mul(lit(2, 'int32'))),
        ['2023-11-30', '2024-01-31'],
    ),
    valueCase(
        'value/date-add/interval-add',
        calendar,
        r => r.d.add(interval({ months: 1 }).add(interval({ days: 1 }))),
        ['2024-03-01', '2024-05-01'],
    ),
    valueCase(
        'value/date-add/interval-sub',
        calendar,
        r => r.d.add(interval({ months: 2 }).sub(interval({ months: 1 }))),
        ['2024-02-29', '2024-04-30'],
    ),
    valueCase(
        'value/timestamp-add',
        calendar,
        r => r.ts.add({ months: 1, hours: 1, milliseconds: 500 }),
        [day('2024-02-29T11:00:00.500Z'), day('2024-04-10T07:30:00.500Z')],
    ),
    valueCase('value/timestamp-sub', calendar, r => r.ts.sub({ days: 1 }), [
        day('2024-01-30T10:00:00Z'),
        day('2024-03-09T06:30:00Z'),
    ]),
    valueCase('value/col-ref/interval', spans, r => r.span, [
        { months: 1, days: 0, micros: 0 },
        { months: 0, days: 30, micros: 0 },
        null,
    ]),
    valueCase('value/literal/interval', words, () => interval({ months: 1, days: 2, hours: 3 }), [
        { months: 1, days: 2, micros: 10800000000 },
        { months: 1, days: 2, micros: 10800000000 },
        { months: 1, days: 2, micros: 10800000000 },
        { months: 1, days: 2, micros: 10800000000 },
    ]),
    valueCase(
        'value/eq/interval-month-is-not-30-days',
        spans,
        r => r.span.eq(interval({ days: 30 })),
        [false, true, null],
    ),
    valueCase('value/interval-mul', spans, r => r.span.mul(lit(3, 'int32')), [
        { months: 3, days: 0, micros: 0 },
        { months: 0, days: 90, micros: 0 },
        null,
    ]),
]

const stringCases: Case[] = [
    valueCase('value/upper', words, r => r.w.upper(), ['HELLO', 'MIXED', '', null]),
    valueCase('value/lower', words, r => r.w.lower(), ['hello', 'mixed', '', null]),
    valueCase('value/upper/non-ascii', people, r => r.name.upper(), [
        'ANN',
        "O'BRIEN",
        '',
        'ZOË 東京',
        null,
    ]),
    valueCase('value/contains', words, r => r.w.contains('l'), [true, false, false, null]),
    valueCase('value/contains/empty-pattern', words, r => r.w.contains(''), [
        true,
        true,
        true,
        null,
    ]),
    valueCase('value/starts-with', words, r => r.w.startsWith('he'), [true, false, false, null]),
    valueCase('value/starts-with/empty-prefix', words, r => r.w.startsWith(''), [
        true,
        true,
        true,
        null,
    ]),
    valueCase('value/ends-with', words, r => r.w.endsWith('eD'), [false, true, false, null]),
]

/** Aggregates skip nulls. Over no rows, `count` is 0 and the others are null. */
const aggregateCases: Case[] = [
    aggCase('value/count-star', people, () => count(), 5),
    aggCase('value/count', people, r => r.name.count(), 4),
    aggCase('value/sum/int', people, r => r.age.sum(), 34),
    aggCase('value/sum/float', people, r => r.height.sum(), 2.93),
    aggCase('value/mean/int', people, r => r.age.mean(), 8.5),
    aggCase('value/mean/float', people, r => r.height.mean(), 0.7325),
    aggCase('value/min/int', people, r => r.age.min(), -7),
    aggCase('value/max/int', people, r => r.age.max(), 34),
    aggCase('value/min/string', people, r => r.name.min(), ''),
    aggCase('value/max/string', people, r => r.name.max(), 'Zoë 東京'),
    aggCase('value/min/date', people, r => r.born.min(), '1900-01-01'),
    aggCase('value/max/date', people, r => r.born.max(), '2000-02-29'),
    aggCase('value/min/timestamp', people, r => r.seen.min(), ts('1965-06-01T12:00:00.250Z')),
    aggCase('value/max/timestamp', people, r => r.seen.max(), ts('2024-11-03T06:30:00Z')),
    aggCase('value/count-star/empty', nothing, () => count(), 0),
    aggCase('value/count/empty', nothing, r => r.x.count(), 0),
    aggCase('value/sum/empty', nothing, r => r.x.sum(), null),
    aggCase('value/count-distinct', repeats, r => countDistinct(r.x), 3),
    aggCase('value/mean/empty', nothing, r => r.x.mean(), null),
    aggCase('value/max/empty', nothing, r => r.x.max(), null),
]

/** Decimals are exact: each value is its digits with the dtype's scale. */
const decimalCases: Case[] = [
    valueCase('value/col-ref/decimal', prices, r => r.price, ['12.50', '-0.05', '0.00', null]),
    valueCase('value/col-ref/decimal-38-digits', prices, r => r.wide, [
        '1234567890123456789012345678.0123456789',
        '-0.0000000001',
        '0.0000000000',
        null,
    ]),
    valueCase('value/literal/decimal', prices, () => decimal('-12.50'), [
        '-12.50',
        '-12.50',
        '-12.50',
        '-12.50',
    ]),
    valueCase('value/add/decimal', prices, r => r.price.add(r.price), [
        '25.00',
        '-0.10',
        '0.00',
        null,
    ]),
    valueCase('value/mul/decimal-int', prices, r => r.price.mul(r.qty), [
        '37.50',
        '-0.10',
        '0.00',
        null,
    ]),
    valueCase('value/div/decimal-int', prices, r => r.price.div(r.qty), [
        12.5 / 3,
        -0.025,
        0,
        null,
    ]),
    valueCase('value/gt/decimal', prices, r => r.price.gt('9.99'), [true, false, false, null]),
    aggCase('value/sum/decimal', prices, r => r.price.sum(), '12.45'),
]

/**
 * `isIn([...values])` follows SQL's `IN`: null for a null operand, nulls in the list never
 * match, and no match against a list holding a null is null.
 */
const inValuesCases: Case[] = [
    valueCase('value/in-values', tags, r => r.tag.isIn(['a', 'c']), [true, false, null]),
    valueCase('value/in-values/empty', tags, r => r.tag.isIn([]), [false, false, null]),
    valueCase('value/in-values/null-in-list', tags, r => r.tag.isIn(['a', null]), [
        true,
        false,
        null,
    ]),
    valueCase('value/in-values/only-null', tags, r => r.tag.isIn([null]), [false, false, null]),
    valueCase('value/in-values/null-at-runtime', tags, r => lit('z').isIn([r.tag]), [
        false,
        false,
        null,
    ]),
    valueCase('value/in-values/not', tags, r => r.tag.isIn(['a']).not(), [false, true, null]),
    valueCase('value/in-values/not-empty', tags, r => r.tag.isIn([]).not(), [true, true, null]),
    valueCase('value/in-values/int-with-floats', tags, r => r.id.isIn([2.0, lit(3.5)]), [
        false,
        true,
        false,
    ]),
]

/** `cast` between ints, floats, decimals and strings. */
const castCases: Case[] = [
    valueCase('value/cast/string-to-int', castable, r => cast(r.s, 'int64'), [42, -3, null]),
    valueCase('value/cast/int-to-string', castable, r => cast(r.n, 'string'), ['7', '-1', null]),
    valueCase('value/cast/int-to-float', castable, r => cast(r.n, 'float64'), [7, -1, null]),
    valueCase('value/cast/float-to-string', castable, r => cast(r.x, 'string'), [
        '2.5',
        '-0.25',
        null,
    ]),
    valueCase('value/cast/float-to-decimal', castable, r => cast(r.x, DTDecimal(12, 3)), [
        '2.500',
        '-0.250',
        null,
    ]),
    valueCase('value/cast/string-to-decimal', castable, r => cast(r.s, DTDecimal(10, 2)), [
        '42.00',
        '-3.00',
        null,
    ]),
    valueCase('value/cast/decimal-to-float', prices, r => cast(r.price, 'float64'), [
        12.5,
        -0.05,
        0,
        null,
    ]),
]

/** One expression over a small fixture per case: at least one per core value op. */
export const valueCases: readonly Case[] = [
    ...columnCases,
    ...literalCases,
    ...nullCases,
    ...comparisonCases,
    ...logicCases,
    ...arithmeticCases,
    ...intervalCases,
    ...stringCases,
    ...decimalCases,
    ...castCases,
    ...inValuesCases,
    ...aggregateCases,
]
