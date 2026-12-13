import { describe, expect, it } from 'vitest'
import { DTBoolean, DTInt, DTString, DTTimestamp, type DataType } from './datatype.js'
import { childNodes, defineROp, defineVOp, isROp, isVOp, type IVOp, type Node } from './ir.js'
import { litOp } from './ops/lit.js'
import * as arg from './args.js'
import { Derive, Filter, From, Group, Sort } from './ops/relation.js'
import { Add, ColRef, CountStar, Gt, SortKey, Upper as CoreUpper } from './ops/value.js'

const Upper = defineVOp({
    kind: '@test/upper',
    args: arg.object({ operand: arg.vop('string') }),
    type: args => ({
        dtype: DTString(),
        dshape: args.operand.dshape,
    }),
})

// Nodes carry no static dtype; the casts give them one, as the dataframe API does.
const colRef = <D extends DataType = DTInt<64>>(name: string, dtype: D = DTInt(64) as D) =>
    ColRef.make({ name, dtype }) as IVOp as IVOp<D, 'columnar'>
const gt = (left: IVOp, right: IVOp) => Gt.make({ left, right }) as IVOp<DTBoolean>

describe('defineVOp()', () => {
    it('builds a frozen node whose type comes from the definition', () => {
        const name = colRef('name', DTString())
        const node = Upper.make({ operand: name })
        expect(node).toEqual({
            kind: '@test/upper',
            dtype: { typecode: 'string', nullable: true },
            dshape: 'columnar',
            args: { operand: name },
        })
        expect(Object.isFrozen(node)).toBe(true)
        expect(Object.isFrozen(node.args)).toBe(true)
    })
})

describe('defineROp()', () => {
    const Sample = defineROp({
        kind: '@test/sample',
        args: arg.object({ source: arg.rop(), n: arg.int() }),
        schema: args => args.source.schema,
    })

    it('builds a relational node with the computed schema', () => {
        const source = From.make({ path: ['t'], schema: { a: DTInt(64) } })
        const node = Sample.make({ source, n: 3 })
        expect(node.schema).toEqual(source.schema)
        expect(node.args.n).toBe(3)
        expect(isROp(node)).toBe(true)
        expect(isVOp(node)).toBe(false)
    })
})

describe('childNodes()', () => {
    it('lists the nodes of every slot in order, including lists and records', () => {
        const a = colRef('a')
        const b = colRef('b', DTString())
        const source = From.make({ path: ['t'], schema: { a: a.dtype, b: b.dtype } })
        const filter = Filter.make({ source, condition: gt(a, litOp(1)) })
        const derive = Derive.make({
            source: filter,
            exprs: { c: Add.make({ left: a, right: litOp(1) }), d: CoreUpper.make({ operand: b }) },
        })
        const sort = Sort.make({
            source: derive,
            keys: [SortKey.make({ operand: a, direction: 'desc' })],
        })
        const kinds = (n: Node) => childNodes(n).map(c => c.kind)
        expect(kinds(sort)).toEqual(['derive', 'sort_key'])
        expect(kinds(derive)).toEqual(['filter', 'add', 'upper'])
    })
})

describe('childNodes() with nested args', () => {
    const Pick = defineVOp({
        kind: '@test/pick',
        args: arg.object({
            options: arg.record(arg.object({ weight: arg.number(), value: arg.vop() })),
            fallback: arg.vop(),
            label: arg.object({ kind: arg.string(), args: arg.object({}) }),
        }),
        type: args => ({ dtype: args.fallback.dtype, dshape: args.fallback.dshape }),
    })

    it('finds nodes inside arrays and plain objects, and skips JSON values', () => {
        const a = colRef('a')
        const b = colRef('b')
        const c = litOp(1)
        const node = Pick.make({
            options: { x: { weight: 1, value: a }, y: { weight: 2, value: b } },
            fallback: c,
            label: { kind: 'not a node', args: {} },
        })
        expect(childNodes(node)).toEqual([a, b, c])
    })
})

describe('JSON', () => {
    it('serializes a relation tree with no loss', () => {
        const a = colRef('a')
        const ts = colRef('ts', DTTimestamp())
        const source = From.make({ path: ['s', 't'], schema: { a: a.dtype, ts: ts.dtype } })
        const filter = Filter.make({
            source,
            condition: gt(ts, litOp(new Date('2024-01-01T00:00:00Z'))),
        })
        const rel = Group.make({ source: filter, keys: { a }, aggs: { n: CountStar.make({}) } })
        expect(JSON.parse(JSON.stringify(rel))).toEqual(rel)
    })
})
