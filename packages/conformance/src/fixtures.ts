import { DTDecimal, memTable } from '@tybis/core'

/**
 * The fixtures the core cases read. Each is a `memTable()`, so a case holds its own data.
 * They are chosen to hit known differences between databases.
 */

/**
 * One column of every typecode a SQL database stores, and:
 * - a null in every nullable column, all on the last row;
 * - an empty string next to a null, and a string with a quote;
 * - negative numbers and zero;
 * - a date before 1970, and a leap day;
 * - timestamps on each side of a US daylight-saving change, and one before 1970;
 * - a non-ASCII string;
 * - a mixed-case column name.
 *
 * Its uuids are in {@link ids}, since PRQL cannot hold a uuid in a relation literal.
 */
export const people = memTable(
    [
        {
            id: 1,
            name: 'Ann',
            age: 34,
            height: 1.68,
            active: true,
            born: '1990-05-17',
            wakes: '06:30:00',
            seen: new Date('2024-03-10T06:30:00Z'),
            billLengthMm: 39.1,
        },
        {
            id: 2,
            name: "O'Brien",
            age: 0,
            height: 0.5,
            active: false,
            born: '1969-12-31',
            wakes: '23:59:59.5',
            seen: new Date('2024-03-10T07:30:00Z'),
            billLengthMm: -2.5,
        },
        {
            id: 3,
            name: '',
            age: -7,
            height: -1.25,
            active: true,
            born: '1900-01-01',
            wakes: '00:00:00',
            seen: new Date('1965-06-01T12:00:00.250Z'),
            billLengthMm: 46,
        },
        {
            id: 4,
            name: 'Zoë 東京',
            age: 7,
            height: 2,
            active: false,
            born: '2000-02-29',
            wakes: '12:00:00',
            seen: new Date('2024-11-03T06:30:00Z'),
            billLengthMm: 0,
        },
        {
            id: 5,
            name: null,
            age: null,
            height: null,
            active: null,
            born: null,
            wakes: null,
            seen: null,
            billLengthMm: null,
        },
    ],
    {
        id: 'int64',
        name: 'string',
        age: 'int32',
        height: 'float64',
        active: 'boolean',
        born: 'date',
        wakes: 'time',
        seen: 'timestamp',
        billLengthMm: 'float64',
    },
)

/** Uuids, one of them uppercase, which comes back lowercase. */
export const ids = memTable(
    [
        { id: 1, uid: 'a0000000-0000-4000-8000-000000000001' },
        { id: 2, uid: 'A0000000-0000-4000-8000-00000000000F' },
        { id: 3, uid: null },
    ],
    { id: 'int64', uid: 'uuid' },
)

/** ASCII strings, for string ops whose non-ASCII behavior is a separate case. */
export const words = memTable(
    [
        { id: 1, w: 'hello' },
        { id: 2, w: 'MiXeD' },
        { id: 3, w: '' },
        { id: 4, w: null },
    ],
    { id: 'int64', w: 'string' },
)

/** No rows: `count()` is 0 and `sum()` is null. */
export const nothing = memTable([], { id: 'int64', x: 'float64' })

export const nums = memTable([{ x: 1 }, { x: 2 }, { x: 3 }, { x: 4 }], { x: 'int64' })

export const orders = memTable(
    [
        { order_id: 1, customer_id: 1, amount: 10 },
        { order_id: 2, customer_id: 1, amount: 20 },
        { order_id: 3, customer_id: 2, amount: 30 },
        { order_id: 4, customer_id: 9, amount: 40 },
    ],
    { order_id: 'int64', customer_id: 'int64', amount: 'float64' },
)

export const customers = memTable(
    [
        { id: 1, name: 'Ann' },
        { id: 2, name: 'Bo' },
        { id: 3, name: 'Cy' },
    ],
    { id: 'int64', name: 'string' },
)

export const employees = memTable(
    [
        { id: 1, name: 'Boss', manager_id: null },
        { id: 2, name: 'Mid', manager_id: 1 },
        { id: 3, name: 'Low', manager_id: 2 },
    ],
    { id: 'int64', name: 'string', manager_id: 'int64' },
)

/** Ties in `amount` within customer 1, for ranking. */
export const events = memTable(
    [
        { id: 1, customer_id: 1, amount: 10 },
        { id: 2, customer_id: 1, amount: 30 },
        { id: 3, customer_id: 1, amount: 30 },
        { id: 4, customer_id: 2, amount: 5 },
    ],
    { id: 'int64', customer_id: 'int64', amount: 'float64' },
)

/** Month ends and a leap year, for shifting dates and timestamps by intervals. */
export const calendar = memTable(
    [
        { id: 1, d: '2024-01-31', ts: new Date('2024-01-31T10:00:00Z') },
        { id: 2, d: '2024-03-31', ts: new Date('2024-03-10T06:30:00Z') },
    ],
    { id: 'int64', d: 'date', ts: 'timestamp' },
)

/** Intervals: 1 month and 30 days, which are not equal. */
export const spans = memTable(
    [
        { id: 1, span: { months: 1, days: 0, micros: 0 } },
        { id: 2, span: { months: 0, days: 30, micros: 0 } },
        { id: 3, span: null },
    ],
    { id: 'int64', span: 'interval' },
)

/**
 * Decimals with a negative, a zero and a null, and a 38-digit column whose values a JS number
 * cannot hold. `qty` divides and multiplies `price`.
 */
export const prices = memTable(
    [
        { id: 1, price: '12.50', qty: 3, wide: '1234567890123456789012345678.0123456789' },
        { id: 2, price: '-0.05', qty: 2, wide: '-0.0000000001' },
        { id: 3, price: '0.00', qty: 4, wide: '0.0000000000' },
        { id: 4, price: null, qty: 1, wide: null },
    ],
    { id: 'int64', price: DTDecimal(10, 2), qty: 'int64', wide: DTDecimal(38, 10) },
)

/** Values to cast: digits in a string, an int and a float, each with a negative and a null. */
export const castable = memTable(
    [
        { id: 1, s: '42', n: 7, x: 2.5 },
        { id: 2, s: '-3', n: -1, x: -0.25 },
        { id: 3, s: null, n: null, x: null },
    ],
    { id: 'int64', s: 'string', n: 'int64', x: 'float64' },
)

/** Two groups with repeated values and nulls, for counting distinct values. */
export const repeats = memTable(
    [
        { id: 1, g: 'a', x: 1 },
        { id: 2, g: 'a', x: 1 },
        { id: 3, g: 'a', x: 2 },
        { id: 4, g: 'a', x: null },
        { id: 5, g: 'b', x: 3 },
        { id: 6, g: 'b', x: null },
    ],
    { id: 'int64', g: 'string', x: 'int64' },
)

/** Tags with a null, for membership in a fixed list. */
export const tags = memTable(
    [
        { id: 1, tag: 'a' },
        { id: 2, tag: 'b' },
        { id: 3, tag: null },
    ],
    { id: 'int64', tag: 'string' },
)
