import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { table, type Relation } from '../relation/index.js'
import { Filter, From, Take } from '../relation/rops.js'
import { ColRef, Gt, Add } from '../value/ops.js'
import { FloatLiteral, IntLiteral } from '../value/lit.js'
import { col, lit } from '../value/expr.js'
import { ALL_TYPECODES } from '../datatype.js'
import { compile, canCompile, extend, ruleKit, type Lowering } from './rules.js'
import type { ReqOf } from '../req.js'
import type { DTFloat } from '../datatype.js'
import type { Node } from '../ir.js'

const repr = ruleKit<string, { quote: string }>()
const RULES = [
    repr.on(From, op => op.params.path.join('.')),
    repr.on(
        Filter,
        (op, c) => `${c.compile(op.args.source)} | filter ${c.compile(op.args.condition)}`,
    ),
    repr.on(Gt, (op, c) => `${c.compile(op.args.left)} > ${c.compile(op.args.right)}`),
    repr.on(ColRef, (op, c) => `${c.target.quote}${op.params.name}${c.target.quote}`),
    repr.on(FloatLiteral, op => String(op.params.value)),
] as const
const noTimestamps = repr.compiler({
    name: 'repr',
    target: { quote: '' },
    dtypes: ['int', 'float', 'string', 'boolean'],
    rules: RULES,
})

const nums = table('nums', { x: 'float64' })
const events = table('events', { id: 'int64', at: 'timestamp' })

describe('compilers from rules', () => {
    it('folds a tree with the rules', () => {
        const q = nums.filter(r => r.x.gt(1.5))
        expect(q.compile(noTimestamps)).toBe('nums | filter x > 1.5')
        expect(compile(q, noTimestamps)).toBe('nums | filter x > 1.5')
        expectTypeOf(q.compile(noTimestamps)).toEqualTypeOf<string>()
    })

    it('compiles a value expression', () => {
        expect(compile(col('x', 'float64').gt(2.5), noTimestamps)).toBe('x > 2.5')
    })

    it('applies finish to the result', () => {
        const counted = ruleKit<string, {}, number>(out => out.length)
        const c = counted.compiler({
            name: 'len',
            target: {},
            dtypes: ALL_TYPECODES,
            rules: [counted.on(From, op => op.params.path.join('.'))],
        })
        expect(compile(nums, c)).toBe(4)
    })

    it('extends a compiler with rules and a target without changing the base', () => {
        const quoted = extend(noTimestamps, {
            name: 'repr+add',
            target: { quote: '"' },
            rules: [
                repr.on(Add, (op, c) => `${c.compile(op.args.left)} + ${c.compile(op.args.right)}`),
            ],
        })
        const e = col('x', 'float64').add(1.5)
        expect(compile(e, quoted)).toBe('"x" + 1.5')
        // @ts-expect-error cannot compile: add
        expect(() => compile(e, noTimestamps)).toThrow('repr cannot compile: add')
    })

    it('uses the last rule whose guard accepts the node', () => {
        const c = extend(noTimestamps, {
            name: 'repr+guard',
            rules: [
                repr.on(
                    FloatLiteral,
                    op => `${op.params.value}f`,
                    op => op.params.value > 2,
                ),
            ],
        })
        expect(compile(lit(1.5), c)).toBe('1.5')
        expect(compile(lit(2.5), c)).toBe('2.5f')
    })

    it('runs lowerings before the rules', () => {
        const dropTake: Lowering<'take'> = {
            kinds: ['take'],
            lower: function strip(n: Node): Node {
                return n.kind === 'take' ? strip(n.args['source'] as Node) : n
            },
        }
        const c = repr.compiler({
            name: 'no-take',
            target: { quote: '' },
            dtypes: ['float'],
            rules: RULES,
            lowerings: [dropTake],
        })
        expect(nums.take(3).compile(c)).toBe('nums')
    })

    it('checks dtypes at runtime', () => {
        const unknownReq = events as Relation<
            typeof events extends Relation<infer S, string> ? S : never,
            string
        >
        expect(() => unknownReq.compile(noTimestamps)).toThrow(
            'repr cannot compile: dtype:timestamp',
        )
    })

    it('canCompile checks kinds and dtypes and narrows', () => {
        const unknownReq = nums.filter(r => r.x.gt(1.5)) as Relation<{ x: DTFloat<64> }, string>
        expect(canCompile(unknownReq, noTimestamps)).toBe(true)
        expect(canCompile(nums.take(1), noTimestamps)).toBe(false)
        expect(canCompile(events, noTimestamps)).toBe(false)
        expect(canCompile(Take.make({ source: nums._op }, { n: 1 }), noTimestamps)).toBe(false)
        expect(
            canCompile(
                IntLiteral.make(
                    {},
                    { value: 1, dtype: { typecode: 'int', size: 64, nullable: true } },
                ),
                noTimestamps,
            ),
        ).toBe(false)
    })
})

describe('Relation.compile() checks requirement tokens', () => {
    it('rejects a missing op kind, naming it', () => {
        const q = nums.take(1)
        expectTypeOf<ReqOf<typeof q>>().toEqualTypeOf<'from' | 'dtype:float' | 'take'>()
        // @ts-expect-error cannot compile: take
        expect(() => q.compile(noTimestamps)).toThrow('repr cannot compile: take')
    })

    it('rejects a data type anywhere in the tree, including unread columns', () => {
        expectTypeOf<ReqOf<typeof events>>().toEqualTypeOf<
            'from' | 'dtype:int' | 'dtype:timestamp'
        >()
        // @ts-expect-error cannot compile: dtype:timestamp
        expect(() => events.compile(noTimestamps)).toThrow('repr cannot compile: dtype:timestamp')
    })

    it('leaves a tree whose tokens are unknown to the runtime check', () => {
        const unknownReq = nums as Relation<{ x: DTFloat<64> }, string>
        expect(unknownReq.compile(noTimestamps)).toBe('nums')
    })
})

describe('requirement tokens of expressions', () => {
    const t = table('t', { x: 'float64', s: 'string', b: 'boolean' })

    it('collects op kinds, literal kinds and data types', () => {
        expectTypeOf<ReqOf<ReturnType<typeof t.cols.x.add<5>>>>().toEqualTypeOf<
            'col_ref' | 'dtype:float' | 'add' | 'float_literal'
        >()
        const e = t.cols.s.upper().startsWith('A').and(t.cols.b)
        expectTypeOf<ReqOf<typeof e>>().toEqualTypeOf<
            | 'col_ref'
            | 'dtype:string'
            | 'upper'
            | 'starts_with'
            | 'string_literal'
            | 'dtype:boolean'
            | 'and'
        >()
    })

    it('flows through relational ops', () => {
        const q = t
            .derive(r => ({ y: r.x.mean().over() }))
            .sort(r => r.y.desc())
            .take(3)
        expectTypeOf<ReqOf<typeof q>>().toEqualTypeOf<
            | 'from'
            | 'dtype:float'
            | 'dtype:string'
            | 'dtype:boolean'
            | 'derive'
            | 'col_ref'
            | 'mean'
            | 'window'
            | 'sort'
            | 'sort_key'
            | 'take'
        >()
    })
})
