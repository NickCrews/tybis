import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import * as ty from '../../index.js'
import { ListExpr, NumericExpr } from './expr.js'

const t = ty.table('t', {
    tags: ty.DTList('string'),
    nums: ty.DTList('int32'),
    ids: ty.DTList('uuid'),
    tag: 'string',
    n: 'int64',
})
const r = t.cols

describe('the list dtype', () => {
    it('is built from an element dtype or shorthand, nullable unless told otherwise', () => {
        expect(ty.DTList('string')).toEqual({
            typecode: 'list',
            element: { typecode: 'string', nullable: true },
            nullable: true,
        })
        expect(ty.DTList(ty.DTList('int32'), { nullable: false })).toEqual({
            typecode: 'list',
            element: {
                typecode: 'list',
                element: { typecode: 'int', size: 32, nullable: true },
                nullable: true,
            },
            nullable: false,
        })
        expectTypeOf(ty.DTList('int32')).toEqualTypeOf<ty.DTList<ty.DTInt<32>>>()
    })

    it('fills in nullability of an object form, the element included', () => {
        expect(ty.dtype({ typecode: 'list', element: { typecode: 'string' } } as never)).toEqual(
            ty.DTList('string'),
        )
    })

    it('gives a list column a ListExpr', () => {
        expect(r.tags).toBeInstanceOf(ListExpr)
        expectTypeOf(r.tags).toEqualTypeOf<
            ListExpr<ty.DTList<ty.DTString>, 'columnar', 'col_ref' | 'dtype:list' | 'dtype:string'>
        >()
    })

    it('needs the dtype tokens of its element', () => {
        expectTypeOf<ty.DtReq<ty.DTList<ty.DTUUID>>>().toEqualTypeOf<'dtype:list' | 'dtype:uuid'>()
        expectTypeOf<ty.DtReq<ty.DTList<ty.DTList<ty.DTDate>>>>().toEqualTypeOf<
            'dtype:list' | 'dtype:date'
        >()
    })
})

describe('ListExpr', () => {
    it('length() is an int64 of the same shape', () => {
        const e = r.tags.length()
        expect(e.toOp().kind).toBe('list_length')
        expect(e.dtype()).toEqual(ty.dtype('int64'))
        expectTypeOf(e).toEqualTypeOf<
            NumericExpr<
                ty.DTInt<64>,
                'columnar',
                'col_ref' | 'dtype:list' | 'dtype:string' | 'list_length' | 'dtype:int'
            >
        >()
    })

    it('hasAny() and hasAll() take JS values of the element dtype', () => {
        const any = r.nums.hasAny([1, 2])
        const all = r.tags.hasAll(['a', null])
        expect(any.dtype()).toEqual(ty.dtype('boolean'))
        expect(any.dshape()).toBe('columnar')
        const values = all.toOp().args['values'] as ty.IVOp
        expect(values.kind).toBe('list_value')
        expect(values.dtype).toEqual(ty.DTList('string'))
        expect((values.args['elements'] as ty.IVOp[]).map(e => e.kind)).toEqual([
            'string_literal',
            'null_literal',
        ])
        // The literals take the element dtype of the column, eg int32 rather than float64.
        const ints = (any.toOp().args['values'] as ty.IVOp).args['elements'] as ty.IVOp[]
        expect(ints.map(e => e.dtype)).toEqual([ty.dtype('int32'), ty.dtype('int32')])
        expectTypeOf<ty.ReqOf<typeof all>>().toEqualTypeOf<
            | 'col_ref'
            | 'dtype:list'
            | 'dtype:string'
            | 'list_has_all'
            | 'list_value'
            | 'string_literal'
            | 'dtype:boolean'
        >()
    })

    it('hasAny() and hasAll() take a list expression', () => {
        const e = r.tags.hasAny(r.tags).and(r.nums.hasAll(ty.list([1, 2], 'int64')))
        expect(e.dshape()).toBe('columnar')
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            | 'col_ref'
            | 'dtype:list'
            | 'dtype:string'
            | 'dtype:int'
            | 'dtype:boolean'
            | 'list_has_any'
            | 'list_has_all'
            | 'list_value'
            | 'int_literal'
            | 'and'
        >()
    })

    it('rejects values of another element dtype', () => {
        // @ts-expect-error a uuid list's values are uuid strings, not numbers
        expect(() => r.ids.hasAny([1])).toThrow()
        expect(() => r.ids.hasAny(['not a uuid'])).toThrow()
        expect(() => r.tags.hasAny(r.nums)).toThrow(
            'list_has_any: cannot compare elements of dtype',
        )
    })

    it('has no order and no eq()', () => {
        // @ts-expect-error lists have no order
        expect(() => r.tags.max()).toThrow('max: lists have no order')
        // @ts-expect-error lists have no order
        expect(() => t.sort(_ => r.tags.desc())).toThrow('lists have no order')
        // @ts-expect-error lists are not comparable with eq()
        expect(() => r.tags.eq(['a'])).toThrow()
    })
})

describe('ty.list()', () => {
    it('is a scalar list of JS values converted to the element dtype', () => {
        const e = ty.list(['x', null], 'string')
        expect(e.dtype()).toEqual(ty.DTList('string'))
        expect(e.dshape()).toBe('scalar')
        expectTypeOf(e).toEqualTypeOf<
            ListExpr<
                ty.DTList<ty.DTString>,
                'scalar',
                'list_value' | 'dtype:list' | 'dtype:string' | 'string_literal'
            >
        >()
        expect(ty.list([], 'int32').toOp().args['elements']).toEqual([])
    })

    it('rejects values the element dtype cannot hold', () => {
        expect(() => ty.list(['not a date'], 'date')).toThrow()
        expect(() => ty.lit(['a'] as never, ty.DTList('string'))).toThrow('use ty.list()')
    })
})

describe('collect()', () => {
    it('is an aggregate list of the operand dtype', () => {
        const q = t
            .groupBy({ tag: true })
            .agg(r => ({ ns: r.n.collect(), all: ty.collect(r.tags) }))
        expect(q.schema).toEqual({
            tag: ty.dtype('string'),
            ns: ty.DTList('int64'),
            all: ty.DTList(ty.DTList('string')),
        })
        expectTypeOf(q.schema.ns).toEqualTypeOf<ty.DTList<ty.DTInt<64>>>()
        expectTypeOf(q.schema.all).toEqualTypeOf<ty.DTList<ty.DTList<ty.DTString>>>()
    })

    it('works under a window', () => {
        const q = t.derive(r => ({ peers: r.tag.collect().over({ groupBy: r.n }) }))
        expect(q.schema.peers).toEqual(ty.DTList('string'))
    })
})

describe('memTable()', () => {
    it('rejects a list column', () => {
        expect(() =>
            ty.memTable([{ tags: [] }] as never, { tags: ty.DTList('string') } as never),
        ).toThrow("memTable() column 'tags' has a list dtype")
    })
})

describe('filter(), map() and sort()', () => {
    it('filter() keeps the list dtype and binds the element as e1', () => {
        const e = r.tags.filter(x => x.startsWith('v'))
        expect(e.dtype()).toEqual(ty.DTList('string'))
        const op = e.toOp()
        expect(op.kind).toBe('list_filter')
        expect(op.args['element']).toEqual(
            ty.ops.ListElement.make({ name: 'e1', dtype: ty.dtype('string') }),
        )
        expectTypeOf<ty.ReqOf<typeof e>>().toEqualTypeOf<
            | 'col_ref'
            | 'dtype:list'
            | 'dtype:string'
            | 'list_filter'
            | 'list_element'
            | 'starts_with'
            | 'string_literal'
            | 'dtype:boolean'
        >()
    })

    it('map() is a list of the dtype the lambda returns', () => {
        const e = r.nums.map(x => x.isNull())
        expect(e.dtype()).toEqual(ty.DTList('boolean'))
        expectTypeOf(e.dtype()).toEqualTypeOf<ty.DTList<ty.DTBoolean>>()
        expect(
            ty
                .list([1], 'int32')
                .map(x => x.mul(r.n))
                .dshape(),
        ).toBe('columnar')
        expect(
            ty
                .list([1], 'int32')
                .map(x => x.isNull())
                .dshape(),
        ).toBe('scalar')
    })

    it('names a lambda one more than the lambdas inside it, so names never shadow', () => {
        const e = r.nums.map(x => r.nums.filter(y => y.gt(x)).length())
        const outer = e.toOp() as ty.NodeOf<typeof ty.ops.ListMap>
        expect(outer.args.element.args.name).toBe('e2')
        const inner = (outer.args.body.args['operand'] as ty.NodeOf<typeof ty.ops.ListFilter>).args
        expect(inner.element.args.name).toBe('e1')
        // The inner predicate reads both elements.
        expect(JSON.stringify(inner.predicate)).toContain('"name":"e1"')
        expect(JSON.stringify(inner.predicate)).toContain('"name":"e2"')
    })

    it('builds the same tree each time', () => {
        const build = () => r.tags.filter(x => x.eq('a')).toOp()
        expect(JSON.stringify(build())).toBe(JSON.stringify(build()))
    })

    it('rejects an aggregate or a window in a lambda', () => {
        expect(() => r.nums.filter(_ => r.n.sum().gt(1))).toThrow(
            'list_filter: the lambda cannot contain an aggregate or a window function',
        )
        expect(() => r.nums.map(_ => ty.rowNumber().over({ sortBy: r.n }))).toThrow(
            'list_map: the lambda cannot contain an aggregate or a window function',
        )
    })

    it('sort() takes a direction and a null order', () => {
        const op = r.nums.sort('desc', { nulls: 'first' }).toOp()
        expect(op.args).toMatchObject({ direction: 'desc', nulls: 'first' })
        expect(r.nums.sort().toOp().args).toEqual({ operand: r.nums.toOp(), direction: 'asc' })
    })

    it('sort() needs elements with an order', () => {
        const u = ty.table('u', { ls: ty.DTList(ty.DTList('int32')) })
        // @ts-expect-error lists have no order, so a list of lists cannot be sorted
        expect(() => u.cols.ls.sort()).toThrow('list_sort: lists have no order')
    })

    it('round-trips through parse()', () => {
        const q = t.select(r => ({
            x: r.nums.map(x =>
                r.nums
                    .filter(y => y.gt(x))
                    .sort()
                    .length(),
            ),
        }))
        const json = JSON.parse(JSON.stringify(q._op))
        expect(ty.parse(json, ty.CORE_OPS)).toEqual(q._op)
    })
})
