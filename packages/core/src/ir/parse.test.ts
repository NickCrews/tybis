import { describe, expect, expectTypeOf, it } from 'vitest'
import * as arg from './args.js'
import { DTBoolean, DTFloat, DTInt, DTString, ALL_TYPECODES } from './datatype.js'
import { defineVOp, isVOp, type IVOp } from './ir.js'
import { litOp } from './ops/lit.js'
import { CORE_OPS, CORE_VOPS } from './ops/core.js'
import { Filter, From } from './ops/relation.js'
import { ColRef, Gt, LogicalAnd, Sum, Window } from './ops/value.js'
import { opSet, type OpKindsOf } from './opset.js'
import { parse, ParseError } from './parse.js'
import { compile, ruleKit, supports } from './compilers/rules.js'

const t = From.make({ path: ['t'], schema: { a: DTInt(64), s: DTString() } })
const a = ColRef.make({ name: 'a', dtype: DTInt(64) })
const aGt1 = Gt.make({ left: a, right: litOp(1) })
const query = Filter.make({ source: t, condition: aGt1 as IVOp<DTBoolean> })

/** `query` as JSON, after `edit` changes it. */
function json(edit: (q: any) => void = () => {}): unknown {
    const q = JSON.parse(JSON.stringify(query))
    edit(q)
    return q
}

describe('parse()', () => {
    it('rebuilds a tree equal to the one serialized', () => {
        const parsed = parse(json(), CORE_OPS)
        expect(parsed).toEqual(query)
        expect(Object.isFrozen(parsed)).toBe(true)
    })

    it('rejects an unknown kind, suggesting a close one', () => {
        expect(() =>
            parse(
                json(q => (q.args.condition.kind = 'gtt')),
                CORE_OPS,
            ),
        ).toThrow("$.args.condition.kind: unknown op kind 'gtt'; did you mean 'gt'?")
    })

    it('rejects a kind that is not in the given op set', () => {
        expect(() => parse(json(), CORE_VOPS)).toThrow("$.kind: unknown op kind 'filter'")
    })

    it('rejects an arg of the wrong JSON type, with its path', () => {
        const bad = json(q => (q.args.condition.args.left.args.name = 7))
        expect(() => parse(bad, CORE_OPS)).toThrow(
            "$.args.condition.args.left: Invalid args for 'col_ref':\nargs.name: expected a string, got number 7",
        )
    })

    it('rejects a missing child and a child of the wrong sort', () => {
        expect(() =>
            parse(
                json(q => delete q.args.condition.args.right),
                CORE_OPS,
            ),
        ).toThrow('args.right: missing')
        expect(() =>
            parse(
                json(q => (q.args.condition = q.args.source)),
                CORE_OPS,
            ),
        ).toThrow("args.condition: expected a value op, got a 'from' node")
    })

    it('rejects a node-like object without a dtype in a node slot', () => {
        expect(() =>
            parse(
                json(q => delete q.args.condition.dtype),
                CORE_OPS,
            ),
        ).toThrow("args.condition: expected a value op, got a 'gt' node")
    })

    it('rejects args and node keys that the op does not have', () => {
        expect(() =>
            parse(
                json(q => (q.args.limit = 3)),
                CORE_OPS,
            ),
        ).toThrow('args.limit: unknown arg')
        expect(() =>
            parse(
                json(q => (q.extra = 1)),
                CORE_OPS,
            ),
        ).toThrow('$.extra: unknown node key')
    })

    it('rejects a stored dtype or schema that differs from the computed one', () => {
        expect(() =>
            parse(
                json(q => (q.args.condition.dtype.nullable = false)),
                CORE_OPS,
            ),
        ).toThrow('$.args.condition.dtype: stored')
        expect(() =>
            parse(
                json(q => (q.args.condition.dshape = 'scalar')),
                CORE_OPS,
            ),
        ).toThrow('$.args.condition.dshape: stored "scalar"')
        expect(() =>
            parse(
                json(q => (q.schema.a = { typecode: 'string', nullable: true })),
                CORE_OPS,
            ),
        ).toThrow('$.schema: stored')
        // Column order is part of the schema.
        expect(() =>
            parse(
                json(q => (q.schema = { s: q.schema.s, a: q.schema.a })),
                CORE_OPS,
            ),
        ).toThrow('$.schema: stored')
    })

    it("runs each op's own checks", () => {
        const win = JSON.parse(
            JSON.stringify(
                Window.make({ func: Sum.make({ operand: a }), groupBy: [], sortBy: [] }),
            ),
        )
        win.args.func = JSON.parse(JSON.stringify(a))
        expect(() => parse(win, CORE_OPS)).toThrow(
            'A window function must be an aggregate or a ranking function, got: col_ref',
        )
    })

    it('rejects values JSON cannot hold and a __proto__ key', () => {
        const fn = {
            ...query,
            args: { ...query.args, condition: { ...aGt1, args: { ...aGt1.args, x: () => 1 } } },
        }
        expect(() => parse(fn, CORE_OPS)).toThrow('$.args.condition.args.x: expected a JSON value')
        const proto = JSON.parse(
            JSON.stringify(query).replace('"path":["t"]', '"path":["t"],"__proto__":{}'),
        )
        expect(() => parse(proto, CORE_OPS)).toThrow("an args key cannot be '__proto__'")
    })

    it('rejects a cycle', () => {
        const node: any = { kind: 'not', dtype: DTBoolean(), dshape: 'columnar', args: {} }
        node.args.operand = node
        expect(() => parse(node, CORE_OPS)).toThrow('$.args.operand: the tree has a cycle')
    })

    it('rebuilds an object that appears twice once, and keeps it shared', () => {
        const raw = JSON.parse(JSON.stringify(aGt1))
        const both = {
            ...JSON.parse(
                JSON.stringify(
                    LogicalAnd.make({
                        left: aGt1 as IVOp<DTBoolean>,
                        right: aGt1 as IVOp<DTBoolean>,
                    }),
                ),
            ),
        }
        both.args = { left: raw, right: raw }
        const parsed = parse(both, CORE_OPS) as any
        expect(parsed.args.left).toBe(parsed.args.right)
    })

    it('parses a tree nested deeper than the stack allows recursion', () => {
        let cond = aGt1 as IVOp<DTBoolean>
        for (let i = 0; i < 100_000; i++)
            cond = LogicalAnd.make({
                left: cond,
                right: aGt1 as IVOp<DTBoolean>,
            }) as IVOp<DTBoolean>
        const parsed = parse(cond, CORE_OPS)
        expect(parsed.kind).toBe('and')
    })

    it('throws ParseError with the path of the problem', () => {
        try {
            parse(
                json(q => (q.args.source.args.path = [])),
                CORE_OPS,
            )
            expect.unreachable()
        } catch (e) {
            expect(e).toBeInstanceOf(ParseError)
            expect((e as ParseError).path).toBe('$.args.source')
        }
    })
})

describe('parse() with ops from other packages', () => {
    // A hand-written Standard Schema stands in for one from zod or valibot.
    const xy: arg.StandardSchemaV1<unknown, { x: IVOp; y: IVOp }> = {
        '~standard': {
            version: 1,
            vendor: 'test',
            validate: (v: any) =>
                isVOp(v?.x) && isVOp(v?.y) && Object.keys(v).length === 2
                    ? { value: v }
                    : { issues: [{ message: 'expected x and y value ops' }] },
        },
    }
    const Cov = defineVOp({
        kind: '@test/parse_cov',
        args: xy,
        type: () => ({ dtype: DTFloat(64), dshape: 'scalar' }),
        meta: { aggregate: true },
    })
    const stats = opSet(CORE_OPS, Cov)

    it('checks their args with their own schema', () => {
        const cov = JSON.parse(JSON.stringify(Cov.make({ x: a, y: a })))
        expect(parse(cov, stats)).toEqual(Cov.make({ x: a, y: a }))
        delete cov.args.y
        expect(() => parse(cov, stats)).toThrow('args: expected x and y value ops')
    })
})

describe('the type of a parsed tree', () => {
    const repr = ruleKit<string, {}>()
    const small = repr.compiler({
        name: 'small',
        options: {},
        dtypes: ALL_TYPECODES,
        rules: [repr.on(ColRef, op => op.args.name)],
    })

    it('needs supports() before compile, unless the compiler has every kind in the set', () => {
        const tree = parse(JSON.parse(JSON.stringify(a)), CORE_OPS)
        // @ts-expect-error the compiler has no rule for most core ops
        expect(() => compile(tree, small)).not.toThrow()
        if (!supports(tree, small)) throw new Error('unreachable')
        expect(compile(tree, small)).toBe('a')
        expectTypeOf(tree.kind).toEqualTypeOf<OpKindsOf<typeof CORE_OPS>>()
    })
})

describe('the args kit', () => {
    it('reports every issue, each with its path', () => {
        const s = arg.object({ a: arg.int(), b: arg.optional(arg.array(arg.literal('x', 'y'))) })
        const r = s['~standard'].validate({ a: 1.5, b: ['x', 'z'], c: 1 })
        expect(arg.formatIssues((r as { issues: arg.StandardSchemaIssue[] }).issues)).toBe(
            [
                'args.a: expected an integer, got number 1.5',
                'args.b.1: expected one of "x", "y", got the string "z"',
                'args.c: unknown arg',
            ].join('\n'),
        )
        expect(s['~standard'].validate({ a: 1 })).toEqual({ value: { a: 1 } })
    })
})
