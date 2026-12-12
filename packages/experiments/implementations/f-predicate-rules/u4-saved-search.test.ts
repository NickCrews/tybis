import { describe, expect, it } from 'vitest'
import {
    createSavedSearchStore,
    expectSameRows,
    run,
    type UseCaseMeta,
} from '../../harness/index.js'
import { customers, expectedLegacy, expectedVip } from '../../use-cases/u4-saved-search/fixtures.js'
import {
    and,
    Col,
    compile,
    CORE_CODECS,
    eq,
    filter,
    gt,
    lit,
    parse,
    serialize,
    table,
    type IVOp,
} from './lib/core.js'
import { finalize, SQL_RULES } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        'A parsed tree is just `Op`: its static type, which the dialect check depends on, is gone. ' +
        'Reaching compile() needs an unchecked cast, and canHandle() cannot narrow because its return type is computed from the static tree.',
}

const customersRel = table(customers.name, customers.schema)
const duckdb = { dialect: 'duckdb' } as const

describe('u4: saved search', () => {
    it('stores a search, reloads it with only the codecs, and runs it', async () => {
        const store = createSavedSearchStore()
        const vip = and(
            eq(new Col('tier', 'string'), lit('vip', 'string')),
            gt(new Col('lifetime_value', 'float'), lit(1000, 'float')),
        )
        const id = store.save(serialize(vip, CORE_CODECS))

        // --- later, in another process that only has the codecs ---
        const loaded = parse(store.load(id), CORE_CODECS)
        // @ts-expect-error — `Op` is not a boolean expression as far as the types know
        void filter(customersRel, () => loaded)
        const query = filter(customersRel, () => loaded as IVOp & { dtype(): 'boolean' })
        // @ts-expect-error — the cast type matches no rule
        void (() => compile(query, duckdb, SQL_RULES))
        // The only way through is an unchecked cast.
        const sql = finalize(compile(query as never, duckdb, SQL_RULES), duckdb)
        expectSameRows(await run('duckdb', [customers], sql), expectedVip)
    })

    it('migrates a version-1 payload, where gt used lhs/rhs', async () => {
        const legacy = JSON.stringify({
            versions: { gt: 1, col: 1, lit: 1 },
            root: {
                kind: 'gt',
                lhs: { kind: 'col', name: 'lifetime_value', dt: 'float' },
                rhs: { kind: 'lit', value: 2000, dt: 'float' },
            },
        })
        const loaded = parse(legacy, CORE_CODECS) as IVOp & { dtype(): 'boolean' }
        const sql = finalize(
            compile(filter(customersRel, () => loaded) as never, duckdb, SQL_RULES),
            duckdb,
        )
        expectSameRows(await run('duckdb', [customers], sql), expectedLegacy)
    })

    it('rejects an unknown op kind, naming it', () => {
        const payload = JSON.stringify({ versions: {}, root: { kind: '@acme/geo/within' } })
        expect(() => parse(payload, CORE_CODECS)).toThrow(`unknown op kind '@acme/geo/within'`)
    })

    it('recomputes types instead of trusting the payload', () => {
        const wire = JSON.parse(
            serialize(gt(new Col('lifetime_value', 'float'), lit(1, 'float')), CORE_CODECS),
        )
        wire.root.dt = 'string'
        expect((parse(JSON.stringify(wire), CORE_CODECS) as IVOp).dtype()).toBe('boolean')
    })
})
