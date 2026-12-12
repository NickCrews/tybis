import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { DuckDbSqlCompiler, f, type SqlCompiler, type VOpHandlers } from 'tybis-sql-compiler'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u7-policy/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Only a runtime check is possible, and only by reflecting over internal fields (`_op`), since there is no public traversal. ' +
        'tybis has no random(), so it is defined here like the 3rd-party op.',
}

// --- end-user code --------------------------------------------------------
// tybis has no public traversal. This walks any object graph reachable from a
// relation's internal `_op`, treating everything with a string `kind` as an op.

/** Every op reachable from `root`, found by reflecting over fields, arrays and tuples. */
function opsIn(root: unknown): { readonly kind: string }[] {
    const out: { readonly kind: string }[] = []
    const seen = new Set<unknown>()
    const visit = (v: unknown): void => {
        if (!v || typeof v !== 'object' || seen.has(v)) return
        seen.add(v)
        if (typeof (v as { kind?: unknown }).kind === 'string' && ('dtype' in v || 'schema' in v))
            out.push(v as unknown as { kind: string })
        for (const child of Array.isArray(v) ? v : Object.values(v)) visit(child)
    }
    visit(root)
    return out
}

type F64 = ty.DTFloat<64>
class RandomOp extends ty.BaseVOp<F64, 'columnar'> {
    readonly kind = 'random' as const
    readonly effects = ['nondeterministic'] as const
    constructor() {
        super(ty.dtype('float64') as F64, 'columnar')
    }
}
class UuidOp extends ty.BaseVOp<ty.DTString, 'columnar'> {
    readonly kind = '@acme/uuid' as const
    readonly effects = ['nondeterministic'] as const
    constructor() {
        super(ty.dtype('string') as ty.DTString, 'columnar')
    }
}

const duckdbHandlers = new DuckDbSqlCompiler().vHandlers
class MyDuckdb extends DuckDbSqlCompiler {
    override readonly vHandlers = {
        ...duckdbHandlers,
        random: () => f`random()`,
        '@acme/uuid': () => f`uuid()`,
    } as VOpHandlers<SqlCompiler>
}

// --- end-user policy ---
function materialize(name: string, query: ty.Relation): string {
    const bad = opsIn(query._op)
        .filter(o => (o as { effects?: readonly string[] }).effects?.includes('nondeterministic'))
        .map(o => o.kind)
    if (bad.length) throw new Error(`not deterministic: ${bad.join(', ')}`)
    return `CREATE TABLE "${name}" AS ${query.compile(new MyDuckdb()).sql}`
}

const orders_ = ty.table(orders.name, tybisSchema(orders.schema))
const sampled = orders_.derive(() => ({ r: ty.vOpToVExpr(new RandomOp()) }))
const tagged = orders_.derive(() => ({ id: ty.vOpToVExpr(new UuidOp()) }))
const paid = orders_.filter(r => r.is_paid)

describe('u7: determinism policy', () => {
    it('rejects random() at runtime only', () => {
        expect(() => materialize('sampled', sampled)).toThrow('not deterministic: random')
    })

    it('rejects a 3rd-party nondeterministic op at runtime only', () => {
        expect(() => materialize('tagged', tagged)).toThrow('not deterministic: @acme/uuid')
    })

    it('still compiles random() outside the policy', () => {
        expect(sampled.compile(new MyDuckdb()).sql).toContain('random()')
    })

    it('accepts a deterministic query', async () => {
        expect(materialize('paid', paid)).toMatch(/^CREATE TABLE "paid" AS SELECT/)
        expectSameRows(await run('duckdb', [orders], paid.compile(new MyDuckdb())), expected)
    })
})
