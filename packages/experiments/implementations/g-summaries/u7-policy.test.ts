import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u7-policy/fixtures.js'
import {
    defineOp,
    mapChildren,
    random,
    table,
    wrap,
    type AnyNode,
    type Built,
    type CompileCheck,
    type EffectReq,
    type NoParams,
    type ReqOf,
    type SupportsOf,
} from './lib/core.js'
import { duckdb, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

// --- @acme: a 3rd-party op that declares its own effect ---
const Uuid = defineOp({
    kind: '@acme/uuid',
    slots: {},
    type: (_a, _p: NoParams) => ({ dtype: 'string' as const, dshape: 'columnar' as const }),
    meta: { description: 'A random UUID per row', effects: ['nondeterministic'] },
})
const uuid = (): Built<
    '@acme/uuid' | EffectReq<'nondeterministic', '@acme/uuid'>,
    'string',
    'columnar',
    never
> => wrap(Uuid.make({}, {})) as any

// --- end-user policy, written against the public summary and node shape ---
type Nondeterministic<Q> = Extract<ReqOf<Q>, `effect:nondeterministic:${string}`>
type Deterministic<Q> = [Nondeterministic<Q>] extends [never]
    ? unknown
    : { error: `not deterministic: ${Nondeterministic<Q>}` }

type DuckdbOk<Q> = CompileCheck<Q, 'duckdb', SupportsOf<typeof duckdb>>

function materialize<Q extends { readonly node: AnyNode }>(
    name: string,
    query: Q & Deterministic<Q> & DuckdbOk<Q>,
): string {
    const bad: string[] = []
    const visit = (n: AnyNode): AnyNode => {
        if (n.effects?.includes('nondeterministic')) bad.push(n.kind)
        return mapChildren(n, visit)
    }
    visit(query.node)
    if (bad.length) throw new Error(`not deterministic: ${bad.join(', ')}`)
    const { sql } = toSql<Q, 'duckdb', SupportsOf<typeof duckdb>>(query, duckdb)
    return `CREATE TABLE "${name}" AS ${sql}`
}

const orders_ = table(orders.name, orders.schema)
const sampled = orders_.derive(() => ({ r: random() }))
const tagged = orders_.derive(() => ({ id: uuid() }))
const paid = orders_.filter(r => r.is_paid)

describe('u7: determinism policy', () => {
    it('rejects random(), naming it', () => {
        // @ts-expect-error — not deterministic: effect:nondeterministic:random
        expect(() => materialize('sampled', sampled)).toThrow('not deterministic: random')
    })

    it('rejects a 3rd-party nondeterministic op it never names', () => {
        // @ts-expect-error — not deterministic: effect:nondeterministic:@acme/uuid
        expect(() => materialize('tagged', tagged)).toThrow('not deterministic: @acme/uuid')
    })

    it('still compiles those queries outside the policy', () => {
        expect(toSql(sampled, duckdb).sql).toContain('random()')
    })

    it('accepts a deterministic query', async () => {
        expect(materialize('paid', paid)).toMatch(/^CREATE TABLE "paid" AS SELECT/)
        expectSameRows(await run('duckdb', [orders], toSql(paid, duckdb)), expected)
    })
})
