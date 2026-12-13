import { describe, expect, it } from 'vitest'
import * as ty from '@tybis/core'
import { type UseCaseMeta } from '../../harness/index.js'

export const meta: UseCaseMeta = {
    status: 'unsupported',
    notes:
        'Ops are plain objects, so JSON.stringify keeps the kinds, dtypes and children, but tybis has no `parse`: ' +
        'nothing validates JSON against the op definitions or recomputes the types, and there is no wire version to migrate.',
}

describe('u4: saved search', () => {
    it('round-trips through JSON but cannot validate it', () => {
        const vip = ty
            .col('tier', 'string')
            .eq('vip')
            .and(ty.col('lifetime_value', 'float64').gt(1000))
        const text = JSON.stringify(vip.toOp())
        expect(ty.isVOp(JSON.parse(text))).toBe(true)
        expect(JSON.parse(text)).toEqual(vip.toOp())
        expect(Object.keys(ty)).not.toContain('parse')
    })
})
