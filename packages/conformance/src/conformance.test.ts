import { describe, expect, it } from 'vitest'
import {
    ALL_TYPECODES,
    CORE_OPS,
    childNodes,
    extend,
    isROp,
    isVOp,
    rootNode,
    ops,
    type Node,
    type Typecode,
} from '@tybis/core'
import { prqlCompiler } from '@tybis/prql'
import { DIALECT_COMPILERS, duckdbSql, param, sqlKit } from '@tybis/sql'
import {
    compareRows,
    coreCases,
    fileCases,
    resolveStatus,
    runCompilerCase,
    serializeCases,
    type Case,
} from './index.js'
import { describeCompiler } from './vitest.js'

const allCases = [...coreCases, ...fileCases('files')]

/** SQLite and MySQL have no interval type: an interval can only be a constant shift. */
const noIntervalValues = (dialect: string) => {
    const reason = `${dialect} has no interval values`
    return {
        'value/col-ref/interval': reason,
        'value/literal/interval': reason,
        'value/interval-mul': reason,
        'value/eq/interval-month-is-not-30-days': reason,
    }
}
const DIALECT_XFAIL: Record<string, Record<string, string>> = {
    sqlite: noIntervalValues('SQLite'),
    mysql: noIntervalValues('MySQL'),
}
for (const compiler of Object.values(DIALECT_COMPILERS)) {
    describeCompiler(compiler, { cases: allCases, xfail: DIALECT_XFAIL[compiler.name] ?? {} })
}
const emptyRelation = 'PRQL has no syntax for an empty relation literal'
describeCompiler(prqlCompiler, {
    cases: allCases,
    xfail: {
        'relation/sort/nulls-last': 'PRQL has no NULLS FIRST/LAST',
        'relation/sort/desc-nulls-first': 'PRQL has no NULLS FIRST/LAST',
        'value/col-ref/uuid': 'a PRQL relation literal cannot hold a uuid',
        'source/empty-mem-table': emptyRelation,
        'value/count-star/empty': emptyRelation,
        'value/count/empty': emptyRelation,
        'value/sum/empty': emptyRelation,
        'value/mean/empty': emptyRelation,
        'value/max/empty': emptyRelation,
        'value/eq/interval-month-is-not-30-days':
            "PRQL's == compiles to the backend's =, which finds 1 month equal to 30 days",
    },
})

/** Kinds and typecodes no core case uses, each with the reason. */
const UNCOVERED_KINDS: Record<string, string> = {
    from: 'every case reads memTables; table mode swaps them for tables',
    unbound_relation: 'a relation() template runs only once replace() fills it',
    temporal_to_string: 'its format string is passed to the dialect as written',
}
const UNCOVERED_TYPECODES: Record<string, string> = {
    custom: 'a custom dtype means nothing to a core compiler',
}

function walk(cases: readonly Case[]): { kinds: Set<string>; typecodes: Set<Typecode> } {
    const kinds = new Set<string>()
    const typecodes = new Set<Typecode>()
    const seen = new Set<Node>()
    const stack = cases.map(c => rootNode(c.query))
    while (stack.length > 0) {
        const n = stack.pop()!
        if (seen.has(n)) continue
        seen.add(n)
        kinds.add(n.kind)
        if (isVOp(n)) typecodes.add(n.dtype.typecode)
        if (isROp(n)) for (const d of Object.values(n.schema)) typecodes.add(d.typecode)
        stack.push(...childNodes(n))
    }
    return { kinds, typecodes }
}

describe('the core cases', () => {
    const { kinds, typecodes } = walk(allCases)

    it('use every core op kind', () => {
        const missing = CORE_OPS.kinds.filter(k => !kinds.has(k) && !(k in UNCOVERED_KINDS))
        expect(missing).toEqual([])
    })

    it('use every typecode', () => {
        const missing = ALL_TYPECODES.filter(t => !typecodes.has(t) && !(t in UNCOVERED_TYPECODES))
        expect(missing).toEqual([])
    })

    it('do use what they say they leave out', () => {
        expect(Object.keys(UNCOVERED_KINDS).filter(k => kinds.has(k))).toEqual([])
        expect(Object.keys(UNCOVERED_TYPECODES).filter(t => typecodes.has(t as Typecode))).toEqual(
            [],
        )
    })

    it('have unique ids', () => {
        const ids = allCases.map(c => c.id)
        expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
    })

    it('serialize to JSON that reads back as the same IR', () => {
        const parsed = JSON.parse(serializeCases(allCases)) as { id: string; query: unknown }[]
        expect(parsed.map(c => c.id)).toEqual(allCases.map(c => c.id))
        expect(parsed.map(c => c.query)).toEqual(
            allCases.map(c => JSON.parse(JSON.stringify(rootNode(c.query)))),
        )
    })
})

describe('runCompilerCase', () => {
    const c = coreCases.find(c => c.id === 'value/eq/string-with-quote')!

    it('fails a SQL compiler whose placeholders do not match its params', () => {
        const broken = extend(duckdbSql, {
            name: 'broken',
            rules: [sqlKit.on(ops.StringLiteral, op => ['$99', param(op.args.value)])],
        })
        const result = runCompilerCase(broken, c)
        expect(result.status).toBe('failed')
        expect(result.message).toMatch(/^the SQL uses placeholders \[1, .*, 99\] for 17 params$/)
    })

    it('reports a query the compiler has no rule for as unsupported', () => {
        expect(
            runCompilerCase(
                prqlCompiler,
                coreCases.find(c => c.id === 'join/anti')!,
            ),
        ).toEqual({
            id: 'join/anti',
            status: 'unsupported',
        })
    })
})

describe('resolveStatus', () => {
    it('reports a listed case that passes as failed, so the list cannot go stale', () => {
        expect(resolveStatus('a', { ok: true }, { a: 'reason' })).toMatchObject({
            status: 'failed',
        })
    })

    it('reports a listed case that fails as an expected failure', () => {
        expect(resolveStatus('a', { ok: false, message: 'boom' }, { a: 'reason' })).toEqual({
            id: 'a',
            status: 'expected failure',
            message: 'reason',
        })
    })
})

describe('compareRows', () => {
    const schema = { a: { typecode: 'int', size: 64, nullable: true } } as const
    const f = { x: { typecode: 'float', size: 64, nullable: true } } as const
    const t = { t: { typecode: 'timestamp', nullable: true } } as const

    it('rejects an int64 an adapter left as a string', () => {
        expect(compareRows([{ a: '1' }], [{ a: 1 }], schema, true)).toMatch(/safe integer/)
    })

    it('rejects columns in the wrong order', () => {
        const two = { ...schema, b: schema.a }
        expect(compareRows([{ b: 1, a: 1 }], [{ a: 1, b: 1 }], two, true)).toMatch(/columns/)
    })

    it('compares floats with a relative tolerance', () => {
        expect(compareRows([{ x: 0.1 + 0.2 }], [{ x: 0.3 }], f, true)).toBeUndefined()
        expect(compareRows([{ x: 0.3001 }], [{ x: 0.3 }], f, true)).toMatch(/differs/)
    })

    it('compares timestamps by epoch milliseconds', () => {
        const at = (iso: string) => [{ t: new Date(iso) }]
        expect(
            compareRows(at('2024-01-01T00:00:00Z'), at('2024-01-01T00:00:00.000Z'), t, true),
        ).toBeUndefined()
    })

    it('compares unordered rows as a multiset', () => {
        const rows = [{ a: 1 }, { a: 2 }, { a: 2 }]
        expect(compareRows([{ a: 2 }, { a: 1 }, { a: 2 }], rows, schema, false)).toBeUndefined()
        expect(compareRows([{ a: 2 }, { a: 1 }, { a: 1 }], rows, schema, false)).toMatch(/differs/)
        expect(compareRows([{ a: 2 }, { a: 1 }, { a: 2 }], rows, schema, true)).toMatch(/differs/)
    })
})
