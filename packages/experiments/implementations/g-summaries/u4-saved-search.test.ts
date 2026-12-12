import { describe, expect, it } from 'vitest'
import {
    createSavedSearchStore,
    expectSameRows,
    run,
    type UseCaseMeta,
} from '../../harness/index.js'
import { customers, expectedLegacy, expectedVip } from '../../use-cases/u4-saved-search/fixtures.js'
import { canCompile, CORE_OPS, lit, parse, parsePredicate, serialize, table } from './lib/core.js'
import { duckdb, sqlite, toSql } from './lib/sql.js'

export const meta: UseCaseMeta = { status: 'full' }

const customersRel = table(customers.name, customers.schema)

describe('u4: saved search', () => {
    it('stores a search, reloads it with only the registry, and runs it', async () => {
        const store = createSavedSearchStore()
        const vip = customersRel.cols.tier
            .eq(lit('vip', 'string'))
            .and(customersRel.cols.lifetime_value.gt(lit(1000, 'float')))
        const id = store.save(serialize(vip, CORE_OPS))

        // --- later, in another process that only has the op registry ---
        const loaded = parsePredicate(store.load(id), CORE_OPS)
        const query = customersRel.filter(() => loaded)

        // DuckDB supports everything the core registry can produce: no check needed.
        expectSameRows(await run('duckdb', [customers], toSql(query, duckdb)), expectedVip)

        // SQLite lacks timestamps, which the registry *could* produce...
        // @ts-expect-error — sqlite cannot compile: dtype:timestamp
        void (() => toSql(query, sqlite))
        // ...so a runtime check narrows the type first.
        if (!canCompile(query, sqlite)) throw new Error('unreachable')
        expectSameRows(await run('sqlite', [customers], toSql(query, sqlite)), expectedVip)
    })

    it('migrates a version-1 payload, where gt used lhs/rhs', async () => {
        const legacy = JSON.stringify({
            versions: { gt: 1, col: 1, lit: 1 },
            root: {
                kind: 'gt',
                args: {
                    lhs: {
                        kind: 'col',
                        args: {},
                        params: { name: 'lifetime_value', dtype: 'float' },
                    },
                    rhs: { kind: 'lit', args: {}, params: { value: 2000, dtype: 'float' } },
                },
                params: {},
            },
        })
        const loaded = parsePredicate(legacy, CORE_OPS)
        expectSameRows(
            await run(
                'duckdb',
                [customers],
                toSql(
                    customersRel.filter(() => loaded),
                    duckdb,
                ),
            ),
            expectedLegacy,
        )
    })

    it('rejects an unknown op kind, naming it', () => {
        const payload = JSON.stringify({
            versions: { '@acme/geo/within': 1 },
            root: { kind: '@acme/geo/within', args: {}, params: {} },
        })
        expect(() => parse(payload, CORE_OPS)).toThrow(`unknown op kind '@acme/geo/within'`)
    })

    it('recomputes types instead of trusting the payload', () => {
        const wire = JSON.parse(
            serialize(customersRel.cols.lifetime_value.gt(lit(1, 'float')), CORE_OPS),
        )
        wire.root.dtype = 'string'
        const loaded = parse(JSON.stringify(wire), CORE_OPS)
        expect('dtype' in loaded && loaded.dtype).toBe('boolean')
    })
})
