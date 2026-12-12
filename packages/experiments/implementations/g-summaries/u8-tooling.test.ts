import { describe, expect, it } from 'vitest'
import { expectTypeOf } from 'expect-type'
import { type UseCaseMeta } from '../../harness/index.js'
import { COV_DESCRIPTION } from '../../use-cases/u8-tooling/fixtures.js'
import {
    canCompile,
    col,
    CORE_OPS,
    defineOp,
    extend,
    lit,
    opDocs,
    supportedKinds,
    type NoParams,
    type ReqOf,
    type SupportsOf,
} from './lib/core.js'
import { duckdb, sql, sqlf, sqlite } from './lib/sql.js'

export const meta: UseCaseMeta = {
    status: 'full',
    notes: 'The supported set mixes op kinds and dtype tokens (`dtype:timestamp`), which a menu has to split.',
}

// --- @stats: a 3rd-party package --------------------------------------------

const Cov = defineOp({
    kind: '@stats/cov',
    slots: { x: 'numeric', y: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: { description: 'Population covariance', since: '1.0.0' },
})
const VarPop = defineOp({
    kind: '@stats/var_pop',
    slots: { x: 'numeric' },
    type: (_args, _p: NoParams) => ({ dtype: 'float' as const, dshape: 'scalar' as const }),
    meta: { description: 'Population variance', since: '1.1.0' },
})
/** Every `@stats` op definition, for registries and docs. */
const STATS_OPS = [Cov, VarPop] as const

const duckdbStats = extend(duckdb, {
    name: 'duckdb+stats',
    rules: [
        sql.on(Cov, (op, c) => sqlf`covar_pop(${c.compile(op.args.x)}, ${c.compile(op.args.y)})`),
    ],
})
const predicate = col('at', 'timestamp')
    .gt(lit('2026-01-01T00:00:00', 'timestamp'))
    .and(col('id', 'int').gt(lit(0, 'int')))

describe('u8: tooling', () => {
    it('lists the ops a compiler supports at runtime', () => {
        expect(supportedKinds(duckdb)).toContain('upper')
        expect(supportedKinds(duckdb)).not.toContain('@stats/cov')
        expect(supportedKinds(duckdbStats)).toContain('@stats/cov')
    })

    it('gives the supported set as a type', () => {
        type SqliteSupports = SupportsOf<typeof sqlite>
        //   ^?
        expectTypeOf<'dtype:timestamp'>().not.toMatchTypeOf<SqliteSupports>()
        expectTypeOf<'@stats/cov'>().toMatchTypeOf<SupportsOf<typeof duckdbStats>>()
    })

    it('gives the kinds a tree uses as a type', () => {
        type Used = ReqOf<typeof predicate>
        //   ^?
        expectTypeOf<Used>().toEqualTypeOf<
            'col' | 'lit' | 'gt' | 'and' | 'dtype:timestamp' | 'dtype:int' | 'dtype:boolean'
        >()
    })

    it('answers supports() without throwing', () => {
        expect(canCompile(predicate, duckdb)).toBe(true)
        expect(canCompile(predicate, sqlite)).toBe(false)
    })

    it('generates an op reference from the definitions', () => {
        const docs = opDocs([...CORE_OPS, ...STATS_OPS])
        expect(docs).toContain(`\`@stats/cov\`: ${COV_DESCRIPTION}`)
        expect(docs).not.toContain('(undocumented)')
        expect(docs).toContain(
            '`random`: A uniform random number in [0, 1) per row (since 0.1.0, nondeterministic)',
        )
    })
})
