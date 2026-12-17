import { describe, expect, it } from 'vitest'
import { DTDecimal, dtype } from '@tybis/core'
import { decodeCommon, decodeRows } from './decode.js'

const decode = (value: unknown, into: Parameters<typeof dtype>[0]) =>
    decodeCommon(value, dtype(into))

describe('decodeCommon', () => {
    it('writes a decimal with exactly its scale, no leading zeros and no -0', () => {
        const d = DTDecimal(10, 2)
        expect(decodeCommon('12.5', d)).toBe('12.50')
        expect(decodeCommon('-0.050', d)).toBe('-0.05')
        expect(decodeCommon('007', d)).toBe('7.00')
        expect(decodeCommon('-0.00', d)).toBe('0.00')
        expect(decodeCommon('+.5', d)).toBe('0.50')
        expect(decodeCommon(42n, DTDecimal(5, 0))).toBe('42')
        expect(decodeCommon('1234567890123456789012345678.0123456789', DTDecimal(38, 10))).toBe(
            '1234567890123456789012345678.0123456789',
        )
    })

    it('refuses a decimal it would have to round, or one given as a JS number', () => {
        expect(() => decodeCommon('1.005', DTDecimal(10, 2))).toThrow(/more than 2 digits/)
        expect(() => decodeCommon(12.5, DTDecimal(10, 2))).toThrow(/digits as a string/)
        expect(() => decodeCommon('.', DTDecimal(10, 2))).toThrow(/digits as a string/)
    })

    it('reads ints from numbers, bigints and numeric strings', () => {
        expect([decode(1, 'int64'), decode(2n, 'int64'), decode('-3', 'int64')]).toEqual([1, 2, -3])
    })

    it('throws on an integer beyond 2^53 rather than losing precision', () => {
        expect(() => decode(9007199254740993n, 'int64')).toThrow(/safe integer/)
        expect(() => decode('9007199254740993', 'int64')).toThrow(/safe integer/)
    })

    it("reads floats from Postgres's numeric strings", () => {
        expect(decode('1.50000000000000000000', 'float64')).toBe(1.5)
    })

    it("reads booleans from SQLite's 0 and 1", () => {
        expect([decode(0, 'boolean'), decode(1n, 'boolean')]).toEqual([false, true])
    })

    it('reads a date from a Date at midnight UTC or at local midnight', () => {
        expect(decode(new Date('1950-03-04T00:00:00Z'), 'date')).toBe('1950-03-04')
        expect(decodeCommon(new Date(1950, 2, 4), dtype('date'), { dates: 'local' })).toBe(
            '1950-03-04',
        )
    })

    it("reads a time from DuckDB's microseconds and drops trailing zeros", () => {
        expect(decode(45296500000n, 'time')).toBe('12:34:56.5')
        expect(decode('12:34:56.500000', 'time')).toBe('12:34:56.5')
        expect(decode('00:00:00', 'time')).toBe('00:00:00')
    })

    it('reads a timestamp string with no offset as UTC', () => {
        expect(decode('2024-03-10 10:30:00.123', 'timestamp')).toEqual(
            new Date('2024-03-10T10:30:00.123Z'),
        )
    })

    it('reads a timestamp string with an hour-only offset', () => {
        expect(decode('2024-03-10 03:30:00-07', 'timestamp')).toEqual(
            new Date('2024-03-10T10:30:00Z'),
        )
    })

    it('reads an interval from Postgres text, DuckDB parts and a pg object', () => {
        const want = { months: 14, days: -3, micros: -14706500000 }
        expect(decode('1 year 2 mons -3 days -04:05:06.5', 'interval')).toEqual(want)
        expect(decode({ months: 14, days: -3, micros: -14706500000n }, 'interval')).toEqual(want)
        expect(
            decode(
                {
                    years: 1,
                    months: 2,
                    days: -3,
                    hours: -4,
                    minutes: -5,
                    seconds: -6,
                    milliseconds: -500,
                },
                'interval',
            ),
        ).toEqual(want)
        expect(decode('00:00:00', 'interval')).toEqual({ months: 0, days: 0, micros: 0 })
    })

    it('lowercases uuids', () => {
        expect(decode('A0000000-0000-4000-8000-00000000000F', 'uuid')).toBe(
            'a0000000-0000-4000-8000-00000000000f',
        )
    })

    it('reads null and undefined as null', () => {
        expect([decode(null, 'int64'), decode(undefined, 'string')]).toEqual([null, null])
    })

    it('throws on a value of the wrong type', () => {
        expect(() => decode(1, 'string')).toThrow(/Expected a string/)
    })
})

describe('decodeRows', () => {
    it("keeps the client's column order and leaves columns not in the schema as they are", () => {
        const rows = decodeRows(
            [{ b: '2', a: 1n, extra: 'x' }],
            { a: dtype('int64'), b: dtype('int64') },
            decodeCommon,
        )
        expect(rows).toEqual([{ b: 2, a: 1, extra: 'x' }])
        expect(Object.keys(rows[0]!)).toEqual(['b', 'a', 'extra'])
    })
})
