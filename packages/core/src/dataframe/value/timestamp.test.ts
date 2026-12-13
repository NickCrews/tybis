import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'

describe('TimestampExpr', () => {
    const events = ty.table('events', {
        id: 'int32',
        event_timestamp: 'timestamp',
        description: 'string',
    })

    it('ty.col() with timestamp produces a TimestampExpr', () => {
        const timestampCol = ty.col('event_timestamp', 'timestamp')
        expect(timestampCol.dtype()).toEqual({ typecode: 'timestamp', nullable: true })
        expect(timestampCol.dshape()).toBe('columnar')
        expectTypeOf(timestampCol).toMatchTypeOf<
            ty.IVExpr<{ typecode: 'timestamp'; nullable: boolean }, 'columnar'>
        >()
    })

    it('toString() returns a StringExpr', () => {
        const timestampCol = ty.col('event_timestamp', 'timestamp')
        const strExpr = timestampCol.toString('%Y-%m-%d')
        expect(strExpr.dtype()).toEqual({ typecode: 'string', nullable: true })
        expect(strExpr.dshape()).toBe('columnar')
        expectTypeOf(strExpr).toMatchTypeOf<
            ty.IVExpr<{ typecode: 'string'; nullable: boolean }, 'columnar'>
        >()
    })

    it('eq() comparison constructs a boolean expr', () => {
        const e = events.cols.event_timestamp.eq(events.cols.event_timestamp)
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e).toMatchTypeOf<
            ty.IVExpr<{ typecode: 'boolean'; nullable: boolean }, 'columnar'>
        >()
    })

    it('isNotNull() check constructs a boolean expr', () => {
        const e = events.cols.event_timestamp.isNotNull()
        expect(e.dtype()).toEqual({ typecode: 'boolean', nullable: true })
        expect(e.dshape()).toBe('columnar')
        expectTypeOf(e).toMatchTypeOf<
            ty.IVExpr<{ typecode: 'boolean'; nullable: boolean }, 'columnar'>
        >()
    })
})
