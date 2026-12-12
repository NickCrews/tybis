import { describe, it, expect } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { table, type Relation } from '../relation/index.js'
import type { RCompiler } from './base.js'
import type { BuiltinROp, IROp } from '../relation/index.js'
import { SUPPORTS, type AnyDtReq, type ReqOf } from '../req.js'
import type { DTFloat } from '../datatype.js'

const penguins = table('penguins', { species: 'string', bill_length_mm: 'float64' })

describe('Compiler<Result>', () => {
    it('rel.compile returns R for an arbitrary RCompiler<R>', () => {
        type CompiledQuery = { sql: string; params: unknown[] }

        class StubSqlCompiler implements RCompiler<CompiledQuery> {
            compileROp(_op: BuiltinROp): CompiledQuery {
                return { sql: 'SELECT 1', params: [] }
            }
        }
        expectTypeOf<StubSqlCompiler>().toMatchTypeOf<RCompiler<CompiledQuery>>()

        const result = penguins.compile(new StubSqlCompiler())
        expect(result).toEqual({ sql: 'SELECT 1', params: [] })
        expectTypeOf(result).toEqualTypeOf<CompiledQuery>()
    })

    it('Compiler<Result> requires only compileROp', () => {
        // A minimal object with just compileROp satisfies the interface
        const minimal: RCompiler<number> = {
            compileROp: _op => 42,
        }
        expectTypeOf(penguins.compile(minimal)).toEqualTypeOf<number>()
    })
})

describe('Relation.compile() checks requirement tokens', () => {
    type CompiledQuery = { sql: string }
    class NoTimestamps implements RCompiler<CompiledQuery> {
        declare readonly [SUPPORTS]?:
            | 'from'
            | 'filter'
            | 'gt'
            | 'col_ref'
            | 'float_literal'
            | Exclude<AnyDtReq, 'dtype:timestamp'>
        compileROp(_op: IROp): CompiledQuery {
            return { sql: 'SELECT 1' }
        }
    }
    const events = table('events', { id: 'int64', at: 'timestamp' })
    const nums = table('nums', { x: 'float64' })

    it('accepts a relation whose tokens the compiler supports', () => {
        expect(nums.filter(r => r.x.gt(1)).compile(new NoTimestamps())).toEqual({ sql: 'SELECT 1' })
    })

    it('rejects a missing op kind, naming it', () => {
        const q = nums.take(1)
        expectTypeOf<ReqOf<typeof q>>().toEqualTypeOf<'from' | 'dtype:float' | 'take'>()
        // @ts-expect-error cannot compile: take
        q.compile(new NoTimestamps())
    })

    it('rejects a data type anywhere in the tree, including unread columns', () => {
        expectTypeOf<ReqOf<typeof events>>().toEqualTypeOf<
            'from' | 'dtype:int' | 'dtype:timestamp'
        >()
        // @ts-expect-error cannot compile: dtype:timestamp
        events.compile(new NoTimestamps())
    })

    it('leaves a tree whose tokens are unknown to the compiler at runtime', () => {
        const unknownReq = nums as Relation<{ x: DTFloat<64> }, string>
        expect(unknownReq.compile(new NoTimestamps())).toEqual({ sql: 'SELECT 1' })
    })

    it('does not check a compiler that declares no tokens', () => {
        const any: RCompiler<number> = { compileROp: () => 1 }
        expect(events.compile(any)).toBe(1)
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
            .derive(r => ({ y: r.x.mean() }))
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
            | 'sort'
            | 'sort_key'
            | 'take'
        >()
    })
})
