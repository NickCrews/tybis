import { describe, expect, it } from 'vitest'
import * as ty from './index.js'
import { DTString } from './datatype.js'

const Upper = ty.defineVOp({
    kind: '@test/upper',
    type: (args: { operand: ty.IVOp<DTString> }) => ({
        dtype: DTString(),
        dshape: args.operand.dshape,
    }),
})

describe('defineVOp()', () => {
    it('builds a frozen node whose type comes from the definition', () => {
        const name = ty.col('name', 'string').toOp()
        const node = Upper.make({ operand: name }, {})
        expect(node).toEqual({
            kind: '@test/upper',
            dtype: { typecode: 'string', nullable: true },
            dshape: 'columnar',
            args: { operand: name },
            params: {},
        })
        expect(Object.isFrozen(node)).toBe(true)
        expect(Object.isFrozen(node.args)).toBe(true)
    })

    it('makes nodes that expressions can wrap, given their static type', () => {
        const node = Upper.make({ operand: ty.col('name', 'string').toOp() }, {})
        const expr = ty.vOpToVExpr(node as ty.IVOp<DTString, 'columnar'>)
        expect(expr.eq('X').toOp().kind).toBe('eq')
    })
})

describe('defineROp()', () => {
    const Sample = ty.defineROp({
        kind: '@test/sample',
        schema: (args: { source: ty.IROp }, _params: { n: number }) => args.source.schema,
    })

    it('builds a relational node with the computed schema', () => {
        const source = ty.table('t', { a: 'int64' })._op
        const node = Sample.make({ source }, { n: 3 })
        expect(node.schema).toEqual(source.schema)
        expect(node.params.n).toBe(3)
        expect(ty.isROp(node)).toBe(true)
        expect(ty.isVOp(node)).toBe(false)
    })
})

describe('childNodes()', () => {
    it('lists the nodes of every slot in order, including lists and records', () => {
        const t = ty.table('t', { a: 'int64', b: 'string' })
        const rel = t
            .filter(r => r.a.gt(1))
            .derive(r => ({ c: r.a.add(1), d: r.b.upper() }))
            .sort(r => r.a.desc())
        const kinds = (n: ty.Node) => ty.childNodes(n).map(c => c.kind)
        expect(kinds(rel._op)).toEqual(['derive', 'sort_key'])
        const derive = ty.childNodes(rel._op)[0]!
        expect(kinds(derive)).toEqual(['filter', 'add', 'upper'])
    })
})

describe('JSON', () => {
    it('serializes a relation tree with no loss', () => {
        const rel = ty
            .table(['s', 't'], { a: 'int64', ts: 'timestamp' })
            .filter(r => r.ts.gt(new Date('2024-01-01T00:00:00Z')))
            .groupBy({ a: true })
            .agg({ n: ty.count() })
        expect(JSON.parse(JSON.stringify(rel._op))).toEqual(rel._op)
    })
})
