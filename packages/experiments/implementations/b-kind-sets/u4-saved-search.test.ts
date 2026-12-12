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
    CORE_CODECS,
    eq,
    filter,
    gt,
    isOfType,
    lit,
    parse,
    serialize,
    table,
    type CoreKind,
    type Expr,
} from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'The static kind set of a parsed tree is the allow-list the caller passes, not what the payload contains.',
}

const customersRel = table(customers.name, customers.schema)
/** The kinds a saved search may contain: core ops without timestamp leaves. */
const SEARCH_KINDS = [
    'lit:int',
    'lit:float',
    'lit:string',
    'lit:boolean',
    'col:int',
    'col:float',
    'col:string',
    'col:boolean',
    'eq',
    'gt',
    'and',
] as const satisfies readonly CoreKind[]

describe('u4: saved search', () => {
    it('stores a search, reloads it with only the codecs, and runs it', async () => {
        const store = createSavedSearchStore()
        const vip = and(
            eq(new Col('tier', 'string'), lit('vip', 'string')),
            gt(new Col('lifetime_value', 'float'), lit(1000, 'float')),
        )
        const id = store.save(serialize(vip, CORE_CODECS))

        // --- later, in another process that only has the codecs ---
        const loaded = parse(store.load(id), CORE_CODECS, SEARCH_KINDS)
        //    ^?
        // @ts-expect-error — not known to be boolean yet
        void filter(customersRel, () => loaded)
        if (!isOfType(loaded, 'boolean')) throw new Error('saved search is not a predicate')
        const query = filter(customersRel, () => loaded)
        expectSameRows(await run('duckdb', [customers], toSql(query, duckdb)), expectedVip)
        // The allow-list has no timestamp kinds, so SQLite is accepted too.
        void toSql(query, sqlite)
    })

    it('migrates a version-1 payload, where gt used lhs/rhs', async () => {
        const legacy = JSON.stringify({
            versions: { gt: 1, 'col:float': 1, 'lit:float': 1 },
            root: {
                kind: 'gt',
                lhs: { kind: 'col:float', name: 'lifetime_value' },
                rhs: { kind: 'lit:float', value: 2000 },
            },
        })
        const loaded = parse(legacy, CORE_CODECS, SEARCH_KINDS)
        if (!isOfType(loaded, 'boolean')) throw new Error('saved search is not a predicate')
        expectSameRows(
            await run(
                'duckdb',
                [customers],
                toSql(
                    filter(customersRel, () => loaded),
                    duckdb,
                ),
            ),
            expectedLegacy,
        )
    })

    it('rejects an unknown op kind, naming it', () => {
        const payload = JSON.stringify({ versions: {}, root: { kind: '@acme/geo/within' } })
        expect(() => parse(payload, CORE_CODECS, SEARCH_KINDS)).toThrow(
            `unknown op kind '@acme/geo/within'`,
        )
    })

    it('rejects a known kind outside the allow-list', () => {
        const payload = serialize(
            gt(new Col('at', 'timestamp'), lit('2026-01-01', 'timestamp')),
            CORE_CODECS,
        )
        expect(() => parse(payload, CORE_CODECS, SEARCH_KINDS)).toThrow(
            `op kind 'col:timestamp' is not allowed here`,
        )
    })

    it('recomputes types instead of trusting the payload', () => {
        const wire = JSON.parse(
            serialize(gt(new Col('lifetime_value', 'float'), lit(1, 'float')), CORE_CODECS),
        )
        wire.root.dt = 'string'
        const loaded: Expr = parse(JSON.stringify(wire), CORE_CODECS, SEARCH_KINDS)
        expect(loaded.dtype()).toBe('boolean')
    })
})
