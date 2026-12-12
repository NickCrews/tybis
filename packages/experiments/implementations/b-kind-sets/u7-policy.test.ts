import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u7-policy/fixtures.js'
import {
    derive,
    filter,
    random,
    table,
    transform,
    type CompileCheck,
    type EffectKind,
    type Expr,
    type KindsHandledBy,
    type KindsOf,
    type Node,
} from './lib/core.js'
import { duckdb, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

// --- @acme: a 3rd-party op that declares its own effect ---
class Uuid implements Expr<
    '@acme/uuid' | EffectKind<'nondeterministic', '@acme/uuid'>,
    'string',
    'columnar'
> {
    declare readonly __kinds: '@acme/uuid' | EffectKind<'nondeterministic', '@acme/uuid'>
    readonly kind = '@acme/uuid' as const
    readonly effects = ['nondeterministic'] as const
    dtype(): 'string' {
        return 'string'
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

// --- end-user policy, written against the public kind set and node shape ---
type Nondeterministic<Q> = Extract<KindsOf<Q>, `effect:nondeterministic:${string}`>
type Deterministic<Q> = [Nondeterministic<Q>] extends [never]
    ? unknown
    : { error: `not deterministic: ${Nondeterministic<Q>}` }
type DuckdbOk<Q> = CompileCheck<KindsOf<Q>, KindsHandledBy<typeof duckdb>>

function materialize<Q extends Node>(
    name: string,
    query: Q & Deterministic<Q> & DuckdbOk<Q>,
): string {
    const bad: string[] = []
    transform(query, n => {
        if ((n as { effects?: readonly string[] }).effects?.includes('nondeterministic'))
            bad.push(n.kind)
        return n
    })
    if (bad.length) throw new Error(`not deterministic: ${bad.join(', ')}`)
    return `CREATE TABLE "${name}" AS ${toSql<Q, KindsHandledBy<typeof duckdb>>(query, duckdb).sql}`
}

const orders_ = table(orders.name, orders.schema)
const sampled = derive(orders_, () => ({ r: random() }))
const tagged = derive(orders_, () => ({ id: new Uuid() }))
const paid = filter(orders_, c => c.is_paid)

describe('u7: determinism policy', () => {
    it('rejects random(), naming it', () => {
        // @ts-expect-error — not deterministic: effect:nondeterministic:random
        expect(() => materialize('sampled', sampled)).toThrow('not deterministic: random')
    })

    it('rejects a 3rd-party nondeterministic op it never names', () => {
        // @ts-expect-error — not deterministic: effect:nondeterministic:@acme/uuid
        expect(() => materialize('tagged', tagged)).toThrow('not deterministic: @acme/uuid')
    })

    it('still compiles random() outside the policy', () => {
        expect(toSql(sampled, duckdb).sql).toContain('random()')
    })

    it('accepts a deterministic query', async () => {
        expect(materialize('paid', paid)).toMatch(/^CREATE TABLE "paid" AS SELECT/)
        expectSameRows(await run('duckdb', [orders], toSql(paid, duckdb)), expected)
    })
})
