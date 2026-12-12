import { describe, expect, it } from 'vitest'
import * as ty from 'tybis'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'tybis has no wire format: ops are class instances with private fields and no deserializer. ' +
        'JSON.stringify loses the dtypes, and nothing can rebuild a tree from the result.',
}

describe('u4: saved search', () => {
    it('has no way to rebuild a tree from JSON', () => {
        const vip = ty
            .col('tier', 'string')
            .eq('vip')
            .and(ty.col('lifetime_value', 'float64').gt(1000))
        const text = JSON.stringify(vip.toOp())
        expect(typeof text).toBe('string')
        expect(Object.keys(ty)).not.toContain('parse')
    })
})
