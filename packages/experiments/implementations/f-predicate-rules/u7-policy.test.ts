import { describe, expect, it } from 'vitest'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u7-policy/fixtures.js'
import {
    compile,
    derive,
    filter,
    random,
    table,
    transform,
    type IVOp,
    type Op,
    type OpsIn,
} from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'The policy walks the tree type, so it inherits the depth cap: a nondeterministic op more than 16 levels down passes. ' +
        'Inside a generic function the dialect check cannot be stated, so `materialize` compiles with a cast.',
}

// --- @acme: a 3rd-party op that declares its own effect ---
class Uuid implements IVOp<'@acme/uuid'> {
    readonly kind = '@acme/uuid' as const
    readonly effects = ['nondeterministic'] as const
    dtype(): 'string' {
        return 'string'
    }
    dshape(): 'columnar' {
        return 'columnar'
    }
}

// --- end-user policy, written against the tree type ---
type Nondeterministic<Q> =
    OpsIn<Q> extends infer O
        ? O extends {
              readonly kind: infer K extends string
              readonly effects: readonly ['nondeterministic']
          }
            ? K
            : never
        : never
type Deterministic<Q> = [Nondeterministic<Q>] extends [never]
    ? unknown
    : { error: `not deterministic: ${Nondeterministic<Q>}` }

const duckdb = { dialect: 'duckdb' } as const
function materialize<Q extends Op>(name: string, query: Q & Deterministic<Q>): string {
    const bad: string[] = []
    transform(query, o => {
        if ((o as { effects?: readonly string[] }).effects?.includes('nondeterministic'))
            bad.push(o.kind)
        return o
    })
    if (bad.length) throw new Error(`not deterministic: ${bad.join(', ')}`)
    return `CREATE TABLE "${name}" AS ${finalize(compile(query as never, duckdb, SQL_RULES), duckdb).sql}`
}

const orders_ = table(orders.name, orders.schema)
const sampled = derive(orders_, () => ({ r: random() }))
const tagged = derive(orders_, () => ({ id: new Uuid() }))
const paid = filter(orders_, c => c.is_paid)

describe('u7: determinism policy', () => {
    it('rejects random(), naming it', () => {
        // @ts-expect-error — not deterministic: random
        expect(() => materialize('sampled', sampled)).toThrow('not deterministic: random')
    })

    it('rejects a 3rd-party nondeterministic op it never names', () => {
        // @ts-expect-error — not deterministic: @acme/uuid
        expect(() => materialize('tagged', tagged)).toThrow('not deterministic: @acme/uuid')
    })

    it('still compiles random() outside the policy', () => {
        expect(finalize(compile(sampled, duckdb, SQL_RULES), duckdb).sql).toContain('random()')
    })

    it('accepts a deterministic query', async () => {
        expect(materialize('paid', paid)).toMatch(/^CREATE TABLE "paid" AS SELECT/)
        expectSameRows(
            await run('duckdb', [orders], finalize(compile(paid, duckdb, SQL_RULES), duckdb)),
            expected,
        )
    })
})
