import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { duckdbSql, f, sqlKit } from '@tybis/sql'
import { expectSameRows, run, type UseCaseMeta } from '../../harness/index.js'
import { expected, orders } from '../../use-cases/u7-policy/fixtures.js'
import { tybisSchema } from './lib/schema.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'Only a runtime check is possible, by walking the tree with `childNodes`. Ops carry no effects, so the policy keeps ' +
        'its own list of nondeterministic kinds, which a new 3rd-party op must be added to. ' +
        'tybis has no random(), so it is defined here like the 3rd-party op.',
}

type F64 = ty.DTFloat<64>
const Random = ty.defineVOp({
    kind: 'random',
    args: ty.arg.object({}),
    type: () => ({ dtype: ty.dtype('float64'), dshape: 'columnar' }),
})
const Uuid = ty.defineVOp({
    kind: '@acme/uuid',
    args: ty.arg.object({}),
    type: () => ({ dtype: ty.dtype('string'), dshape: 'columnar' }),
})

// --- end-user code --------------------------------------------------------
// Ops carry no effects, so the policy keeps its own list of nondeterministic kinds.
const NONDETERMINISTIC = new Set<string>([Random.kind, Uuid.kind])

/** Every node in the tree under `root`. */
function nodesIn(root: ty.Node): ty.Node[] {
    return [root, ...ty.childNodes(root).flatMap(nodesIn)]
}

const myDuckdb = ty.extend(duckdbSql, {
    name: 'duckdb+random',
    rules: [sqlKit.on(Random, () => f`random()`), sqlKit.on(Uuid, () => f`uuid()`)],
})

// --- end-user policy ---
function materialize(name: string, query: ty.Relation): string {
    const bad = nodesIn(query._op)
        .filter(o => NONDETERMINISTIC.has(o.kind))
        .map(o => o.kind)
    if (bad.length) throw new Error(`not deterministic: ${bad.join(', ')}`)
    return `CREATE TABLE "${name}" AS ${query.compile(myDuckdb).sql}`
}

const orders_ = ty.table(orders.name, tybisSchema(orders.schema))
const sampled = orders_.derive(() => ({
    r: ty.vOpToVExpr(Random.make({}) as ty.IVOp<F64, 'columnar'>),
}))
const tagged = orders_.derive(() => ({
    id: ty.vOpToVExpr(Uuid.make({}) as ty.IVOp<ty.DTString, 'columnar'>),
}))
const paid = orders_.filter(r => r.is_paid)

describe('u7: determinism policy', () => {
    it('rejects random() at runtime only', () => {
        expect(() => materialize('sampled', sampled)).toThrow('not deterministic: random')
    })

    it('rejects a 3rd-party nondeterministic op at runtime only', () => {
        expect(() => materialize('tagged', tagged)).toThrow('not deterministic: @acme/uuid')
    })

    it('still compiles random() outside the policy', () => {
        expect(sampled.compile(myDuckdb).sql).toContain('random()')
    })

    it('accepts a deterministic query', async () => {
        expect(materialize('paid', paid)).toMatch(/^CREATE TABLE "paid" AS SELECT/)
        expectSameRows(await run('duckdb', [orders], paid.compile(myDuckdb)), expected)
    })
})
