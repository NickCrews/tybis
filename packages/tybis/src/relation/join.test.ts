import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../index.js'
import * as dt from '../datatype.js'

const orders = ty.table('orders', {
    order_id: { typecode: 'int', size: 64, nullable: false },
    customer_id: 'int64',
    amount: 'float64',
})
const customers = ty.table('customers', {
    id: { typecode: 'int', size: 64, nullable: false },
    name: 'string',
})
const shipments = ty.table('shipments', {
    order_id: { typecode: 'int', size: 64, nullable: false },
    amount: 'float64',
    carrier: 'string',
})

type NonNullInt64 = { typecode: 'int'; size: 64; nullable: false }
type NullInt64 = { typecode: 'int'; size: 64; nullable: true }
type NullString = { typecode: 'string'; nullable: true }

describe('Relation.join() with a predicate', () => {
    it('keeps every column of both sides', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id))
        expectTypeOf(q.schema).toEqualTypeOf<{
            order_id: NonNullInt64
            customer_id: dt.DTInt<64>
            amount: dt.DTFloat<64>
            id: NonNullInt64
            name: dt.DTString
        }>()
        expect(Object.keys(q.schema)).toEqual(['order_id', 'customer_id', 'amount', 'id', 'name'])
        expect(q._op.kind).toBe('join')
        expect(q._op.params['how']).toBe('inner')
    })

    it('tags the columns of each side in the predicate', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id))
        expect(q._op.args['on']).toMatchObject({
            kind: 'eq',
            args: {
                left: { kind: 'col_ref', params: { name: 'customer_id', side: 'left' } },
                right: { kind: 'col_ref', params: { name: 'id', side: 'right' } },
            },
        })
    })

    it('rejects a column that does not exist', () => {
        // @ts-expect-error - customers has no 'customer_id'
        expect(() => orders.join(customers, (o, c) => o.customer_id.eq(c.customer_id))).toThrow(
            "Column 'customer_id' does not exist",
        )
    })

    it('rejects a predicate that reads a column outside the callback', () => {
        expect(() => orders.join(customers, (_o, c) => orders.cols.customer_id.eq(c.id))).toThrow(
            'must read columns through the arguments of its callback',
        )
    })

    it('rejects a predicate that is not boolean', () => {
        // @ts-expect-error - the predicate must be boolean
        expect(() => orders.join(customers, o => o.amount)).toThrow('must be a boolean expression')
    })

    it('rejects an aggregate in the predicate', () => {
        expect(() => orders.join(customers, (o, c) => o.amount.sum().gt(c.id))).toThrow(
            'cannot contain an aggregate',
        )
    })

    it('suffixes right columns whose names collide', () => {
        const q = orders.join(shipments, (o, s) => o.order_id.eq(s.order_id))
        expectTypeOf(q.schema).toEqualTypeOf<{
            order_id: NonNullInt64
            customer_id: dt.DTInt<64>
            amount: dt.DTFloat<64>
            order_id_right: NonNullInt64
            amount_right: dt.DTFloat<64>
            carrier: dt.DTString
        }>()
        expect(Object.keys(q.schema)).toEqual([
            'order_id',
            'customer_id',
            'amount',
            'order_id_right',
            'amount_right',
            'carrier',
        ])
    })

    it('takes a custom suffix', () => {
        const q = orders.join(shipments, (o, s) => o.order_id.eq(s.order_id), { suffix: '_s' })
        expectTypeOf(q.schema).toHaveProperty('amount_s')
        expect(Object.keys(q.schema)).toEqual([
            'order_id',
            'customer_id',
            'amount',
            'order_id_s',
            'amount_s',
            'carrier',
        ])
    })

    it('rejects a suffix that produces a duplicate name', () => {
        const a = ty.table('a', { x: 'int64', x_right: 'int64' })
        const b = ty.table('b', { x: 'int64' })
        // @ts-expect-error - b.x would be renamed to x_right, which a already has
        expect(() => a.join(b, (l, r) => l.x.eq(r.x))).toThrow(
            "would be renamed to 'x_right', which is already a column",
        )
    })
})

describe('join nullability', () => {
    it('left: the right columns become nullable', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'left' })
        expectTypeOf(q.schema.id).toEqualTypeOf<NullInt64>()
        expectTypeOf(q.schema.name).toEqualTypeOf<NullString>()
        expectTypeOf(q.schema.order_id).toEqualTypeOf<NonNullInt64>()
        expect(q.schema.id).toEqual({ typecode: 'int', size: 64, nullable: true })
        expect(q.schema.order_id.nullable).toBe(false)
    })

    it('right: the left columns become nullable', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'right' })
        expectTypeOf(q.schema.order_id).toEqualTypeOf<NullInt64>()
        expectTypeOf(q.schema.id).toEqualTypeOf<NonNullInt64>()
        expect(q.schema.order_id.nullable).toBe(true)
        expect(q.schema.id.nullable).toBe(false)
    })

    it('full: both sides become nullable', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'full' })
        expectTypeOf(q.schema.order_id).toEqualTypeOf<NullInt64>()
        expectTypeOf(q.schema.id).toEqualTypeOf<NullInt64>()
        expect(q.schema.order_id.nullable).toBe(true)
        expect(q.schema.id.nullable).toBe(true)
    })

    it('inner: nothing changes', () => {
        const q = orders.join(customers, (o, c) => o.customer_id.eq(c.id), { how: 'inner' })
        expectTypeOf(q.schema.id).toEqualTypeOf<NonNullInt64>()
        expect(q.schema.id.nullable).toBe(false)
    })

    it('a nullable column can be used as a numeric expression after the join', () => {
        const q = orders
            .join(shipments, 'order_id', { how: 'left' })
            .derive(r => ({ total: r.amount.add(r.amount_right) }))
        expect(q.schema.total).toEqual({ typecode: 'float', size: 64, nullable: true })
        expectTypeOf(q.schema.total).toMatchTypeOf<dt.DTFloat<64>>()
    })
})

describe('Relation.join() with shared key names', () => {
    it('keeps one copy of the key', () => {
        const q = orders.join(shipments, 'order_id')
        expectTypeOf(q.schema).toEqualTypeOf<{
            order_id: NonNullInt64
            customer_id: dt.DTInt<64>
            amount: dt.DTFloat<64>
            amount_right: dt.DTFloat<64>
            carrier: dt.DTString
        }>()
        expect(Object.keys(q.schema)).toEqual([
            'order_id',
            'customer_id',
            'amount',
            'amount_right',
            'carrier',
        ])
        expect(q._op.args['on']).toMatchObject({
            kind: 'eq',
            args: {
                left: { params: { name: 'order_id', side: 'left' } },
                right: { params: { name: 'order_id', side: 'right' } },
            },
        })
    })

    it('takes several keys, compared with AND', () => {
        const q = orders.join(shipments, ['order_id', 'amount'])
        expect(Object.keys(q.schema)).toEqual(['order_id', 'customer_id', 'amount', 'carrier'])
        expect((q._op.args['on'] as ty.Node).kind).toBe('and')
    })

    it('reads the key from the right side in a right join', () => {
        const q = orders.join(shipments, 'order_id', { how: 'right' })
        expect(Object.entries(q._op.args['outputs']!)[0]).toMatchObject([
            'order_id',
            { kind: 'col_ref', params: { side: 'right' } },
        ])
        expectTypeOf(q.schema.order_id).toEqualTypeOf<NonNullInt64>()
        expectTypeOf(q.schema.customer_id).toEqualTypeOf<NullInt64>()
    })

    it('coalesces the key in a full join', () => {
        const q = orders.join(shipments, 'order_id', { how: 'full' })
        expect(Object.entries(q._op.args['outputs']!)[0]).toMatchObject([
            'order_id',
            { kind: 'coalesce' },
        ])
        // Both keys are non-null, so the coalesced key is too.
        expectTypeOf(q.schema.order_id).toEqualTypeOf<NonNullInt64>()
        expect(q.schema.order_id.nullable).toBe(false)
        expectTypeOf(q.schema.carrier).toEqualTypeOf<NullString>()
    })

    it('rejects a key missing from one side', () => {
        // @ts-expect-error - customers has no 'order_id'
        expect(() => orders.join(customers, 'order_id')).toThrow(
            'the right relation has no such column',
        )
    })

    it('rejects a key whose dtypes are not comparable', () => {
        const a = ty.table('a', { k: 'int64' })
        const b = ty.table('b', { k: 'string' })
        // @ts-expect-error - int64 and string are not comparable
        expect(() => a.join(b, 'k')).toThrow("Cannot join on 'k'")
    })
})

describe('self-join', () => {
    const employees = ty.table('employees', {
        id: { typecode: 'int', size: 64, nullable: false },
        name: 'string',
        manager_id: 'int64',
    })

    it('joins a relation to itself', () => {
        const q = employees.join(employees, (e, m) => e.manager_id.eq(m.id), {
            how: 'left',
            suffix: '_manager',
        })
        expectTypeOf(q.schema).toEqualTypeOf<{
            id: NonNullInt64
            name: dt.DTString
            manager_id: dt.DTInt<64>
            id_manager: NullInt64
            name_manager: NullString
            manager_id_manager: NullInt64
        }>()
        expect(q._op.args['left']).toBe(q._op.args['right'])
    })
})

describe('Relation.crossJoin()', () => {
    it('pairs every row and has no predicate', () => {
        const sizes = ty.table('sizes', { size: 'string' })
        const colors = ty.table('colors', { color: 'string' })
        const q = sizes.crossJoin(colors)
        expectTypeOf(q.schema).toEqualTypeOf<{ size: dt.DTString; color: dt.DTString }>()
        expect(q._op.params['how']).toBe('cross')
        expect(q._op.args['on']).toBeUndefined()
    })
})

describe('Relation.semiJoin() and antiJoin()', () => {
    it('keeps only the left columns', () => {
        const q = customers.semiJoin(orders, (c, o) => c.id.eq(o.customer_id))
        expectTypeOf(q.schema).toEqualTypeOf(customers.schema)
        expect(q.schema).toEqual(customers.schema)
        expect(q._op.kind).toBe('semi_join')
        expect(customers.antiJoin(orders, (c, o) => c.id.eq(o.customer_id))._op.kind).toBe(
            'anti_join',
        )
    })

    it('takes shared key names', () => {
        const q = orders.semiJoin(shipments, 'order_id')
        expect(q.schema).toEqual(orders.schema)
    })
})
