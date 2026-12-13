import { describe, expect, it } from 'vitest'
import { duckdbSql, sqliteSql, f, sqlKit } from '@tybis/sql'
import * as ty from '@tybis/core'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'partial',
    notes:
        "A compiler's rules can be listed at runtime, its tokens (`SupportedOf`) and a tree's (`ReqOf`) are types, " +
        'and `supports` checks a tree. Ops carry only a description, and the core has no registry of ops for docs.',
}

const Cov = ty.defineVOp({
    kind: '@stats/cov',
    args: ty.arg.object({}),
    type: () => ({ dtype: ty.dtype('float64'), dshape: 'scalar' }),
    meta: { description: 'Population covariance' },
})
const myDuckdb = ty.extend(duckdbSql, {
    name: 'duckdb+stats',
    rules: [sqlKit.on(Cov, () => f`covar_pop(x, y)`)],
})
const kindsOf = (c: { rules: readonly { def: { kind: string } }[] }) => [
    ...new Set(c.rules.map(r => r.def.kind)),
]

describe('u8: tooling', () => {
    it('lists the ops a compiler supports at runtime', () => {
        expect(kindsOf(duckdbSql)).toContain('upper')
        expect(kindsOf(myDuckdb)).toContain('@stats/cov')
        expect(Cov.meta.description).toBe('Population covariance')
    })

    it("has each compiler's supported tokens as a type", () => {
        type Supported = ty.SupportedOf<typeof myDuckdb>
        const kinds: Supported[] = ['upper', '@stats/cov', 'dtype:timestamp']
        // @ts-expect-error — sqlite has no rule for cov
        const missing: ty.SupportedOf<typeof sqliteSql> = '@stats/cov'
        expect([kinds, missing]).toHaveLength(2)
    })

    it('checks a tree against a compiler at runtime', () => {
        const t = ty.table('t', { x: 'float64' })
        expect(ty.supports(t, sqliteSql)).toBe(true)
        const covTree = Cov.make({})
        expect(ty.supports(covTree, sqliteSql)).toBe(false)
        expect(ty.supports(covTree, myDuckdb)).toBe(true)
    })

    it("exposes a tree's tokens as a type", () => {
        const t = ty.table('t', { s: 'string' }).filter(r => r.s.upper().eq('A'))
        type Tokens = ty.ReqOf<typeof t>
        const upper: Tokens = 'upper'
        // @ts-expect-error — the tree has no `take`
        const take: Tokens = 'take'
        expect([upper, take]).toHaveLength(2)
    })
})
